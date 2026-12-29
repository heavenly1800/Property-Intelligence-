import unittest
from datetime import datetime, timezone
from unittest.mock import patch
from pydantic import ValidationError
from app.schemas.wholesale_opportunity import SaveOpportunityInput, UpdateOpportunityInput
from app.schemas.wholesale_underwriting import WholesaleUnderwritingInput
from app.services import wholesale_opportunity_service as service
from app.infrastructure.database.wholesale_opportunity_repository import WholesaleOpportunityRepository

ENTRY={"status":"Verified by user","finding":"Reviewed listing terms","reference":"Fixture source"}
RESEARCH={"Listing identity and status":ENTRY}
class ResearchPersistenceTest(unittest.TestCase):
    def setUp(self):
        self.draft=WholesaleUnderwritingInput(asking_price=100000, scenarios={"conservative":{"resale_value":150000},"central":{"resale_value":180000},"optimistic":{"resale_value":200000}})
        self.old={"version":2,"original_underwriting":service.snapshot(self.draft),
                  "current_underwriting":{**service.snapshot(self.draft),"research":RESEARCH}}

    def test_schema_validation(self):
        for value in ({"Wrong topic":ENTRY},{"Listing identity and status":{**ENTRY,"status":"Definitely true"}},{"Listing identity and status":{**ENTRY,"finding":"x"*301}},{"Listing identity and status":{**ENTRY,"extra":"not allowed"}}):
            with self.assertRaises(ValidationError):
                UpdateOpportunityInput(expected_version=2,underwriting=self.draft,research=value)

    def test_revision_reopen_preserve_and_explicit_clear(self):
        for requested,expected in [(None,RESEARCH),({},{}),({"Full purchase price":ENTRY},{"Full purchase price":ENTRY})]:
            data=UpdateOpportunityInput(expected_version=2,underwriting=self.draft,research=requested)
            with patch.object(WholesaleOpportunityRepository,"get",return_value=self.old),patch.object(WholesaleOpportunityRepository,"update",return_value={"version":3}) as update:
                service.update_opportunity("fixture-org","fixture-member","fixture-property",data)
                args=update.call_args.args
                self.assertEqual(args[:4],("fixture-org","fixture-member","fixture-property",2))
                self.assertEqual(args[4]["research"],expected)
                self.assertEqual(self.old["current_underwriting"]["research"],RESEARCH)

    def test_optional_dated_review_roundtrip_and_invalid_dates(self):
        today=datetime.now(timezone.utc).date().isoformat()
        dated={**ENTRY,"reviewed_on":today}
        for value in ("2026-02-30","9999-12-31","invalid","2026-12-01T01:00:00Z",123):
            with self.assertRaises(ValidationError):
                UpdateOpportunityInput(expected_version=2,underwriting=self.draft,research={"Listing identity and status":{**ENTRY,"reviewed_on":value}})
        data=UpdateOpportunityInput(expected_version=2,underwriting=self.draft,research={"Listing identity and status":dated})
        with patch.object(WholesaleOpportunityRepository,"get",return_value=self.old),patch.object(WholesaleOpportunityRepository,"update",return_value={"version":3}) as update:
            service.update_opportunity("fixture-org","fixture-member","fixture-property",data)
            self.assertEqual(update.call_args.args[4]["research"],{"Listing identity and status":dated})
            self.assertEqual(self.old["current_underwriting"]["research"],RESEARCH)
