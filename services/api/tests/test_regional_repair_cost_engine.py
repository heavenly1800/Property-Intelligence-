import unittest
from unittest.mock import AsyncMock, patch

from pydantic import ValidationError

from app.schemas.wholesale_repair import RepairScope
from app.services.repair_cost_service import RepairCostService
from app.services.vision_analysis_service import PropertyConditionAnalysisService


PROFILES = [
    {"profile_id": "city", "profile_name": "Twentynine Palms", "state": "CA", "county": "San Bernardino", "city": "Twentynine Palms", "zip_code": "92277", "effective_date": "2026-07-01", "confidence": .65, "is_default": False},
    {"profile_id": "national", "profile_name": "National", "effective_date": "2026-07-01", "confidence": .45, "is_default": True},
]
ITEMS = [
    {"category": "flooring", "unit_type": "square foot", "cost_low_per_unit": 4, "cost_high_per_unit": 10, "minimum_job_cost_low": 500, "minimum_job_cost_high": 1000, "labor_material_notes": "Underwriting allowance", "contingency_percentage": 0},
    {"category": "general contingency", "unit_type": "percentage contingency", "cost_low_per_unit": 0, "cost_high_per_unit": 0, "minimum_job_cost_low": 0, "minimum_job_cost_high": 0, "labor_material_notes": "Contingency", "contingency_percentage": 15},
]


class RegionalRepairCostEngineTest(unittest.IsolatedAsyncioTestCase):
    def test_exact_city_match(self):
        profile, confidence, reason = RepairCostService.select_profile({"city": "Twentynine Palms", "zip_code": "92277", "county": "San Bernardino", "state": "CA"}, PROFILES)
        self.assertEqual(profile["profile_id"], "city"); self.assertEqual(confidence, 1); self.assertEqual(reason, "exact city/zip match")

    def test_county_fallback(self):
        profile, confidence, reason = RepairCostService.select_profile({"city": "Joshua Tree", "zip_code": "92252", "county": "San Bernardino", "state": "CA"}, PROFILES)
        self.assertEqual(profile["profile_id"], "city"); self.assertEqual(confidence, .85); self.assertEqual(reason, "county match")

    def test_national_fallback(self):
        profile, confidence, reason = RepairCostService.select_profile({"city": "Reno", "state": "NV"}, PROFILES)
        self.assertEqual(profile["profile_id"], "national"); self.assertEqual(confidence, .4); self.assertEqual(reason, "default national fallback")

    def test_city_only_profile_and_unrelated_city_do_not_replace_state_fallback(self):
        city = {"profile_id": "toledo", "city": "Toledo", "state": "OH"}
        state = {"profile_id": "oh", "state": "OH"}
        profiles = [city, state, *PROFILES]
        self.assertEqual(RepairCostService.select_profile({"city": "Toledo", "state": "OH"}, profiles)[2], "city/state match")
        self.assertEqual(RepairCostService.select_profile({"city": "Dayton", "state": "OH"}, profiles)[0], state)
        self.assertEqual(RepairCostService.select_profile({"city": "Toledo", "state": "OR"}, profiles)[0]["profile_id"], "national")

    def test_catalog_returns_only_rate_items_and_separate_contingency(self):
        with patch("app.services.repair_cost_service.RepairCostRepository.list_profiles", return_value=PROFILES), \
                patch("app.services.repair_cost_service.RepairCostRepository.list_items", return_value=ITEMS) as get_items:
            catalog = RepairCostService.scenario_catalog({"state": "OH"})
        get_items.assert_called_once_with("national")
        self.assertEqual(catalog["items"], ITEMS[:1])
        self.assertEqual(catalog["contingency_pct"], 15)

    def test_wholesale_scope_prices_minimums_overrides_and_contingency(self):
        allowance = {"category": "flooring", "unit": "square foot", "quantity": 200,
                     "unit_cost_low": 4, "unit_cost_high": 10, "minimum_low": 1000, "minimum_high": 1100}
        scope = RepairScope(contingency_rate=.10, items=[allowance, {**allowance, "quantity": 0},
                                                       {**allowance, "override": 500}, {**allowance, "override": 0}])
        result = RepairCostService.price_scenario(scope)
        self.assertEqual(result["totals"], {"low": 1650, "central": 2200, "high": 2750})
        self.assertEqual([item["central"] for item in result["items"]], [1500, 0, 500, 0])
        self.assertEqual(result["condition"], "unknown")
        self.assertEqual(RepairCostService.price_scenario(scope.model_copy(update={"contingency_rate": 0}))["totals"]["central"], 2000)
        for invalid in ({"quantity": float("inf")}, {"quantity": -1}, {"unit_cost_high": 3}, {"override": -1}):
            with self.subTest(invalid=invalid), self.assertRaises(ValidationError):
                RepairScope(items=[{**allowance, **invalid}])

    def test_itemized_material_labor_and_source_are_assumptions_not_extra_costs(self):
        allowance = {"category": "flooring", "unit": "square foot", "quantity": 100,
                     "unit_cost_low": 5, "unit_cost_high": 9, "minimum_low": 700, "minimum_high": 750,
                     "source_kind": "contractor_quote", "source_detail": "Fixture user-entered quote",
                     "material_labor": {"material_low": 3, "material_high": 4, "labor_low": 2, "labor_high": 5}}
        scope = RepairScope(items=[allowance, {**allowance, "override": 0}], contingency_rate=.10)
        result = RepairCostService.price_scenario(scope)
        self.assertEqual(result["totals"], {"low":770, "central":880, "high":990})
        self.assertEqual(result["items"][0]["source_kind"], "contractor_quote")
        self.assertEqual(result["items"][0]["material_labor"], allowance["material_labor"])
        self.assertEqual(result["condition"], "unknown")
        for invalid in (
            {"source_kind": "verified_contractor_actual"},
            {"source_detail": "x"*241},
            {"unit_cost_low": 6},
            {"material_labor": {**allowance["material_labor"], "labor_low": 8}},
            {"material_labor": {**allowance["material_labor"], "labor_high": -1}},
        ):
            with self.subTest(invalid=invalid), self.assertRaises(ValidationError):
                RepairScope(items=[{**allowance, **invalid}])
        with self.assertRaises(ValidationError):
            RepairScope(items=[{"category": "fixture", "unit": "sf", "quantity": 100_000,
                                "unit_cost_low": 100_000, "unit_cost_high": 1_000_000}])

    def test_minimum_job_cost_for_unknown_quantity(self):
        result = RepairCostService.price_analysis([{"category": "flooring", "description": "Visible damage", "area": "room"}], {}, PROFILES, ITEMS)
        self.assertEqual(result["items"][0]["extended_cost_low"], 500); self.assertEqual(result["items"][0]["extended_cost_high"], 1000)
        self.assertTrue(result["items"][0]["minimum_job_cost_applied"])

    def test_quantity_estimate_and_contingency(self):
        item = {"category": "flooring", "description": "Replace floor", "area": "room", "estimated_quantity_low": 200, "estimated_quantity_high": 300, "quantity_unit": "square foot", "quantity_confidence": .6}
        result = RepairCostService.price_analysis([item], {}, PROFILES, ITEMS)
        self.assertEqual(result["visible_repair_subtotal_low"], 800); self.assertEqual(result["visible_repair_subtotal_high"], 3000)
        self.assertEqual(result["contingency_low"], 120); self.assertEqual(result["contingency_high"], 450)
        self.assertEqual(result["total_low"], 920); self.assertEqual(result["total_high"], 3450)

    async def test_aggregation_deduplicates_and_does_not_overwrite_manual_rehab(self):
        repair = {"category": "flooring", "area": "kitchen", "description": "Replace damaged floor", "extended_cost_low": 800, "extended_cost_high": 2000}
        base = {"condition_rating": "fair", "rent_ready_status": "minor_work", "analyzed_at": "2026-07-01T00:00:00Z", "analysis_confidence": .7, "estimated_repair_items": [repair], "observed_issues": [], "unknown_inspection_items": [], "regional_profile_id": "city", "regional_profile_name": "Twentynine Palms", "profile_match_confidence": 1, "profile_match_reason": "exact city/zip match", "cost_assumption_effective_date": "2026-07-01", "cost_limitations": [], "visible_repair_subtotal_low": 800, "visible_repair_subtotal_high": 2000, "contingency_low": 120, "contingency_high": 300}
        with patch("app.services.vision_analysis_service.PropertyMediaAnalysisRepository.list_for_property", return_value=[{**base, "media_id": "one"}, {**base, "media_id": "two"}]), patch("app.services.vision_analysis_service.PropertyMediaAnalysisRepository.upsert_summary", side_effect=lambda value: value) as save, patch("app.services.vision_analysis_service.PropertyRepository.update") as property_update:
            result = await PropertyConditionAnalysisService.aggregate("PROP-001")
        self.assertEqual(result["visible_repair_subtotal_low"], 800); self.assertEqual(len(result["visible_repair_items"]), 1)
        property_update.assert_not_called(); save.assert_called_once()


if __name__ == "__main__": unittest.main()
