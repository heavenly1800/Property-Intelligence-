"""Offline provider taxonomy, cache keys, and research-only safety regressions."""
import unittest
from datetime import date
from urllib.parse import urlencode
from unittest.mock import patch

from fastapi import HTTPException
from pydantic import ValidationError

from app.routers import wholesale_engine
from app.schemas.wholesale_opportunity import ScanInput, SaveOpportunityInput
from app.services.wholesale_opportunity_service import market_requests, save_opportunity
from test_wholesale_valuation_v4 import listing, sale, TODAY


class PropertyTypeTest(unittest.TestCase):
    def inputs(self, kind):
        return ScanInput(city="Fixture", state="OH", property_type=kind)

    def test_exact_provider_type_two_requests_and_legacy_cache_identity(self):
        common = {"city": "Fixture", "state": "OH", "propertyType": "Single Family", "limit": 500}
        expected = (
            ("listings/sale", {**common, "status": "Active"}),
            ("properties", {**common, "saleDateRange": 180}),
        )
        self.assertEqual(market_requests(" Fixture ", "oh"), expected)
        def keys(requests):
            return [endpoint + "?" + urlencode(sorted(params.items())) for endpoint, params in requests]
        all_keys = set()
        for kind in ("Single Family", "Condo", "Townhouse", "Manufactured", "Multi-Family", "Apartment", "Land"):
            self.assertEqual(self.inputs(kind).property_type, kind)
            requests = market_requests("Fixture", "OH", kind)
            self.assertEqual(len(requests), 2)
            self.assertTrue(all(params["propertyType"] == kind for _, params in requests))
            all_keys.update(keys(requests))
        self.assertEqual(len(all_keys), 14)
        for kind in ("Commercial", "Mixed Use", "land", "Single Family,Condo"):
            with self.assertRaises(ValidationError):
                self.inputs(kind)

    def test_residential_screen_never_mixes_asset_types(self):
        for kind in ("Condo", "Townhouse", "Manufactured", "Multi-Family"):
            selected = listing(propertyType=kind, lotSize=1800)
            comps = [sale(i, propertyType=kind) for i in range(1, 4)]
            rows, evidence = wholesale_engine.analyze([selected, listing(id="other")], comps + [sale(4)], self.inputs(kind), today=TODAY)
            self.assertEqual(len(rows), 1)
            self.assertEqual(rows[0]["property_type"], kind)
            self.assertEqual(rows[0]["sold_comp_count"], 3)
            self.assertEqual(rows[0]["lot_size"], 1800)
            self.assertEqual(len(evidence), 3)

    def test_research_only_never_underwrites_or_uses_house_comps(self):
        for kind in ("Land", "Apartment"):
            data = self.inputs(kind)
            subject = listing(propertyType=kind, squareFootage=None if kind == "Land" else 6000, lotSize=12000)
            rows, comps = wholesale_engine.analyze([subject], [sale(i) for i in range(1, 4)], data, today=date.today())
            self.assertEqual((rows, comps), ([], []))
            research = wholesale_engine.research_inventory([
                subject, subject, listing(id="wrong-type"), listing(id="inactive", status="Inactive", propertyType=kind),
                listing(id="over-budget", price=9999999, propertyType=kind),
            ], data)
            self.assertEqual(len(research), 1)
            self.assertTrue(research[0]["research_only"])
            self.assertEqual(research[0]["lot_size"], 12000)
            self.assertNotIn("net_assignment_at_asking_proxy", research[0])
            self.assertNotIn("market_value_proxy", research[0])
            with patch("app.services.wholesale_opportunity_service.market_cache") as cache:
                with self.assertRaises(HTTPException) as caught:
                    save_opportunity(SaveOpportunityInput(scanner_id=research[0]["property_id"], city="Fixture", state="OH",
                                                          assumptions=data.model_dump(exclude={"city", "state", "allow_live"})), "org", "actor")
                self.assertEqual(caught.exception.status_code, 422)
                cache.assert_not_called()
