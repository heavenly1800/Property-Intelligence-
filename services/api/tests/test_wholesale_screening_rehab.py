import unittest
from datetime import date
from unittest.mock import MagicMock, patch

from app.services.wholesale_screening_rehab import (
    BASE_CATEGORIES, SEED_ITEMS, catalog_revision, estimate_screening_rehab,
    load_screening_catalog,
)

TODAY = date(2026, 12, 27)


def fixture_catalog():
    profile = {"profile_id":"fixture-local","profile_name":"Akron local example", "state":"OH",
               "county":"Summit","city":"Akron","zip_code":"44312","effective_date":"2026-07-01","is_default":False,
               "source_notes":"Synthetic labor/material fixture, not real prices"}
    items = []
    for category, unit, national, _ in SEED_ITEMS:
        low, high, minimum_low, minimum_high = national
        if category == "windows":
            low, high, minimum_low, minimum_high = 1000, 2000, 500, 1000
        items.append({"profile_id":"fixture-local","category":category,"unit_type":unit,
                      "cost_low_per_unit":low,"cost_high_per_unit":high,"minimum_job_cost_low":minimum_low,
                      "minimum_job_cost_high":minimum_high,"effective_date":"2026-07-01","contingency_percentage":0})
    items.append({"profile_id":"fixture-local","category":"general contingency","unit_type":"percentage contingency",
                  "contingency_percentage":15,"effective_date":"2026-07-01"})
    return {"profiles":[profile],"items":items}


def estimate(text=None, state="OH", county="Summit", **kwargs):
    listing = dict(kwargs.pop("listing", {}))
    if text is not None:
        listing["remarks"] = text
    return estimate_screening_rehab(1000, 1, state, county, listing=listing, today=TODAY, **kwargs)


class DescriptionRehabEvidenceTest(unittest.TestCase):
    def test_missing_and_generic_listing_text_never_imply_condition_or_zero_rehab(self):
        amount, evidence = estimate()
        self.assertGreater(amount, 0)
        self.assertFalse(evidence["description_available"])
        self.assertIn("No listing description", evidence["basis"])
        self.assertIn("National", evidence["profile"])
        self.assertIn("local rates unavailable", evidence["rate_profile_match"])
        _, generic = estimate("Spacious home showing by appointment")
        self.assertTrue(generic["description_available"])
        self.assertFalse(generic["listing_repair_claims"])
        self.assertIn("does not establish good condition", generic["basis"])

    def test_paint_and_carpet_stretching_are_not_full_carpet_replacement(self):
        baseline, _ = estimate()
        total, evidence = estimate("Needs paint and carpet stretching.")
        self.assertEqual(total, baseline) # protective planning floor unchanged until verified
        self.assertEqual([item["category"] for item in evidence["listing_repair_claims"]], ["interior paint"])
        self.assertEqual(evidence["listing_repair_claims"][0]["additional_allowance"], 0)
        stretch = next(item for item in evidence["unpriced_or_unquantified_claims"] if item["category"] == "carpet stretching")
        self.assertIn("not carpet replacement", stretch["reason"])
        self.assertTrue(evidence["scope_verification_required"])
        self.assertIn("Protective cosmetic-refresh planning allowance", evidence["basis"])

    def test_recent_roof_replacement_optional_wall_removal_and_hedged_repairs_are_not_required(self):
        baseline, _ = estimate()
        for text in ("Sold as-is; roof recently replaced.", "Needs TLC; wall removal optional.",
                     "Roof was recently replaced. No plumbing work needed.", "Could need new roof.",
                     "Nearby homes need roof replacement.", "Carpet stretching has been completed.", "Fully renovated; move-in ready."):
            with self.subTest(text=text):
                amount, evidence = estimate(text)
                self.assertEqual(amount, baseline)
                self.assertFalse(evidence["listing_repair_claims"])
                self.assertEqual(evidence["additional_allowance"], 0)

    def test_specific_scope_adds_only_new_categories_and_keeps_unknown_extent_explicit(self):
        baseline, _ = estimate()
        amount, evidence=estimate("Needs paint. Requires a new roof. Needs 3 windows. Damaged drywall needs repair.")
        self.assertGreater(amount, baseline)
        claims = {item["category"]:item for item in evidence["listing_repair_claims"]}
        self.assertEqual(claims["windows"]["quantity"], 3)
        self.assertEqual(claims["windows"]["estimated_allowance"], 3675)
        self.assertEqual(claims["interior paint"]["additional_allowance"], 0)
        self.assertEqual(claims["roofing surface"]["estimated_allowance"], 3400)
        self.assertIsNone(claims["roofing surface"]["quantity"])
        self.assertIn("Minimum-job allowance only", claims["roofing surface"]["basis"])
        self.assertTrue(evidence["scope_verification_required"])
        self.assertGreater(evidence["repair_contingency_cost"], 0)

    def test_quantities_have_units_and_repeated_sources_are_not_double_counted(self):
        _, evidence=estimate("Needs 3 windows. Needs 100 square feet of damaged drywall.",
                            listing={"description":"Needs 3 windows.","listingDescription":"Needs 3 windows."})
        claims={item["category"]:item for item in evidence["listing_repair_claims"]}
        self.assertEqual(len(claims), 2)
        self.assertEqual(claims["windows"]["quantity"], 3)
        self.assertEqual(claims["drywall"]["quantity"], 100)
        self.assertEqual(claims["drywall"]["quantity_unit"],"square foot")
        self.assertEqual(claims["drywall"]["estimated_allowance"],1000)
        self.assertEqual(set(evidence["description_fields"]),{"description","listingDescription","remarks"})

    def test_major_hidden_work_not_invented(self):
        _, evidence=estimate("Fire damage. Foundation issues. Needs major electrical work.")
        self.assertTrue(evidence["scope_verification_required"])
        self.assertEqual(evidence["description_priced_allowance"], 0)
        self.assertTrue(all(item["category"] == "major/hidden scope" for item in evidence["unpriced_or_unquantified_claims"]))
        self.assertIn("required specialist work unknown", evidence["basis"])

    def test_saved_city_rate_only_for_matching_location_and_seed_county_fallback(self):
        catalog=fixture_catalog()
        _, local=estimate("Needs 3 windows.", catalog=catalog, listing={"city":"Akron","zipCode":"44312"})
        self.assertIn("Akron local example",local["profile"])
        self.assertEqual(local["rate_profile_match"],"city and ZIP")
        self.assertEqual(local["listing_repair_claims"][0]["estimated_allowance"],4500)
        self.assertIn("Synthetic labor/material fixture",local["rate_source"])
        _, remote=estimate("Needs 3 windows.",state="NV",county="Washoe",catalog=catalog,listing={"city":"Reno"})
        self.assertIn("National",remote["profile"])
        self.assertEqual(remote["listing_repair_claims"][0]["estimated_allowance"],3675)
        _, regional=estimate("Needs 3 windows.",state="CA",county="San Bernardino County")
        self.assertIn("San Bernardino",regional["profile"])
        self.assertGreater(regional["listing_repair_claims"][0]["estimated_allowance"],3675)

    def test_incomplete_stored_catalog_fails_to_labeled_seed_not_fake_local_rates(self):
        catalog=fixture_catalog()
        catalog["items"]=[item for item in catalog["items"] if item["category"]!="interior paint"]
        _, evidence=estimate("Needs 3 windows.",catalog=catalog,listing={"city":"Akron","zipCode":"44312"})
        self.assertIn("National",evidence["profile"])
        self.assertIn("unavailable or incomplete",evidence["rate_source"])
        self.assertNotIn("Akron local example",evidence["profile"])

    def test_catalog_revision_order_independent_and_changed_rates_detected(self):
        catalog=fixture_catalog()
        stamp=catalog_revision(catalog)
        self.assertEqual(len(stamp),64)
        self.assertEqual(stamp,catalog_revision({"profiles":list(reversed(catalog["profiles"])),"items":list(reversed(catalog["items"]))}))
        catalog["items"][0]["cost_low_per_unit"]+=1
        self.assertNotEqual(stamp,catalog_revision(catalog))
        self.assertNotEqual(stamp,catalog_revision(None))


class ScopedCatalogIntegrationTest(unittest.TestCase):
    def test_loader_uses_only_request_scoped_client_not_privileged_fallback(self):
        from app.infrastructure.database import supabase
        with patch.object(supabase,"request_supabase",side_effect=RuntimeError("No scoped client")), patch.object(supabase,"service_supabase") as service:
            self.assertIsNone(load_screening_catalog())
            service.table.assert_not_called()
        catalog=fixture_catalog()
        mock=MagicMock()
        mock.table.return_value.select.return_value.limit.return_value.execute.return_value.data=catalog["profiles"]
        mock.table.return_value.select.return_value.in_.return_value.limit.return_value.execute.return_value.data=catalog["items"]
        with patch.object(supabase,"request_supabase",return_value=mock),patch.object(supabase,"service_supabase") as service:
            loaded=load_screening_catalog()
            self.assertEqual(loaded,catalog)
            service.table.assert_not_called()
            self.assertEqual(mock.table.call_count,2)

    def test_engine_prices_listing_scope_in_underwriting_and_manual_override_unchanged(self):
        from app.routers import wholesale_engine
        from test_wholesale_valuation_v4 import assumptions, listing, sale
        baseline=listing(id="base",formattedAddress="Base")
        repaired=listing(id="repair",formattedAddress="Roof",remarks="Needs new roof; needs 3 windows.")
        a=assumptions(auto_repair=True,target_fee=0)
        rows,_=wholesale_engine.analyze([baseline,repaired],[sale(i) for i in range(1,6)],a,today=TODAY)
        rows={row["address"]:row for row in rows}
        self.assertGreater(rows["Roof"]["rehab_assumption"],rows["Base"]["rehab_assumption"])
        self.assertLess(rows["Roof"]["downside_net"],rows["Base"]["downside_net"])
        self.assertIn("not fully priced",rows["Roof"]["flags"])
        self.assertEqual(rows["Roof"]["property_condition"],"unknown")
        manual,_=wholesale_engine.analyze([repaired],[],assumptions(auto_repair=False,repair=17500),today=TODAY)
        self.assertEqual(manual[0]["rehab_assumption"],17500)
        self.assertNotIn("rehab_estimate_evidence",manual[0])
        self.assertEqual(manual[0]["listing_condition_evidence"]["status"],"repair")
        self.assertEqual(manual[0]["property_condition"],"unknown")

    def test_scan_server_owns_revision_and_does_not_make_provider_calls_for_costs(self):
        from types import SimpleNamespace
        from fastapi import FastAPI
        from fastapi.testclient import TestClient
        from app.routers import wholesale_scanner_router as router, wholesale_rentcast
        from test_wholesale_valuation_v4 import listing, sale
        catalog=fixture_catalog()
        subject=listing(city="Akron",state="OH",county="Summit",zipCode="44312",remarks="Needs 3 windows.")
        cached_sales=[sale(i,day=date.today()) for i in (1,2,3)]
        budget={"remaining":35,"live_enabled":True}
        app=FastAPI(); app.include_router(router.router)
        with TestClient(app) as client, patch.object(router,"local_only"), \
                patch.object(router,"require_permission",return_value=SimpleNamespace(role="owner",user_id="fixture")), \
                patch.object(router,"budget",return_value=budget), patch.object(router,"live_allowance",return_value=-1), \
                patch.object(router,"personal_budget",return_value=budget), patch.object(router,"market_cache",return_value={}), \
                patch.object(router,"fetch",side_effect=[([subject],0),(cached_sales,0)]), \
                patch.object(router,"load_screening_catalog",return_value=catalog) as load, \
                patch.object(wholesale_rentcast,"build_opener") as provider:
            response=client.post("/wholesale-scanner/scan",json={"city":"Akron","state":"OH","auto_repair":True,
                "allow_live":False,"repair_catalog_revision":"f"*64})
        self.assertEqual(response.status_code,200,response.text)
        self.assertEqual(response.json()["underwriting_inputs"]["repair_catalog_revision"],catalog_revision(catalog))
        self.assertEqual(response.json()["rows"][0]["rehab_estimate_evidence"]["listing_repair_claims"][0]["estimated_allowance"],4500)
        self.assertEqual(response.json()["requests_made"],0)
        load.assert_called_once(); provider.assert_not_called()

    def test_auto_repair_save_refuses_missing_or_changed_catalog_revision_and_reconstructs_exact_baseline(self):
        from datetime import datetime, timedelta, timezone
        from fastapi import HTTPException
        from app.routers import wholesale_engine, wholesale_rentcast
        from app.schemas.wholesale_opportunity import SaveOpportunityInput
        from app.services import wholesale_opportunity_service as service
        from app.infrastructure.database.wholesale_opportunity_repository import WholesaleOpportunityRepository
        from test_wholesale_valuation_v4 import listing, sale
        subject=listing(city="Akron",state="OH",county="Summit",zipCode="44312",isAuction=False,remarks="Needs 3 windows.")
        scanner_id=wholesale_engine.property_identity(subject,subject["formattedAddress"],wholesale_engine.coordinates(subject))
        fetched=(datetime.now(timezone.utc)-timedelta(minutes=45)).isoformat()
        cache={"listings/sale":{"payload":[subject],"fetched":fetched},
               "properties":{"payload":[sale(i,day=date.today()) for i in (1,2,3)],"fetched":fetched}}
        catalog=fixture_catalog()
        with patch.object(WholesaleOpportunityRepository,"find_scanner",return_value=None), \
                patch.object(service,"market_cache",return_value=cache), patch.object(service,"load_screening_catalog",return_value=catalog), \
                patch.object(WholesaleOpportunityRepository,"save",return_value={"created":True}) as save, \
                patch.object(wholesale_rentcast,"build_opener") as provider:
            for revision in (None,"f"*64):
                data=SaveOpportunityInput(scanner_id=scanner_id,city="Akron",state="OH",
                    assumptions={"auto_repair":True,"repair_catalog_revision":revision})
                with self.assertRaises(HTTPException) as failure:
                    service.save_opportunity(data,"fixture-org","fixture-actor")
                self.assertEqual(failure.exception.status_code,409)
                save.assert_not_called()
            data=SaveOpportunityInput(scanner_id=scanner_id,city="Akron",state="OH",
                assumptions={"auto_repair":True,"repair_catalog_revision":catalog_revision(catalog)})
            self.assertTrue(service.save_opportunity(data,"fixture-org","fixture-actor")["created"])
            payload=save.call_args.args[0]
            row=payload["p_market"]["row"]
            self.assertEqual(row["rehab_estimate_evidence"]["listing_repair_claims"][0]["estimated_allowance"],4500)
            self.assertEqual(payload["p_original"]["assumptions"]["rehab_allowance"],row["rehab_assumption"])
            self.assertEqual(payload["p_market"]["underwriting_inputs"]["repair_catalog_revision"],catalog_revision(catalog))
            provider.assert_not_called()
