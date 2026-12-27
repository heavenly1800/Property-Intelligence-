import unittest
from time import perf_counter
from unittest.mock import Mock, patch

from fastapi import FastAPI, HTTPException
from fastapi.testclient import TestClient
from pydantic import ValidationError

from app.routers import wholesale_rentcast, wholesale_scanner_router
from app.schemas.wholesale_underwriting import WholesaleUnderwritingInput
from app.routers.wholesale_engine import apply_underwriting, rank_rows
from app.schemas.wholesale_underwriting import UnderwritingCase, UnderwritingTerms
from app.services.wholesale_underwriting_service import analyze_wholesale, solve_case
from test_wholesale_valuation_v4 import analyze, listing, sale


def inputs(*, terms=None, cases=None, **overrides):
    values = {"conservative": 180_000, "central": 200_000, "optimistic": 220_000}
    scenarios = {
        name: {"resale_value": value, **(cases or {}).get(name, {})}
        for name, value in values.items()
    }
    return WholesaleUnderwritingInput(
        asking_price=120_000, terms=terms or {}, scenarios=scenarios, **overrides,
    )


DETAILED = {
    "mode": "detailed", "assignment_fee": 15_000, "own_cost": 2_000, "target_fee": 10_000,
    "wholesaler_earnest": 4_000, "buyer_earnest": 5_000, "buy_rate": .02,
    "purchase_closing_fixed": 1_500, "investor_margin": .10,
    "monthly_taxes": 100, "monthly_insurance": 80, "monthly_utilities": 70, "monthly_other": 50,
    "loan_fraction": .8, "annual_interest_rate": .12, "points_rate": .02, "origination_fee": 500,
    "resale_closing_rate": .03, "commission_rate": .05, "resale_other": 1_000,
}


class WholesaleUnderwritingTest(unittest.TestCase):
    def test_contingency_reserve_deducted_once_and_thresholds_reconcile(self):
        terms = UnderwritingTerms(**DETAILED, buyer_contingency_rate=.1)
        case = UnderwritingCase(resale_value=200_000, seller_price=110_000)
        result = solve_case(120_000, case, terms, 20_000)
        self.assertAlmostEqual(result["buyer_contingency_basis"], 51_300)
        self.assertAlmostEqual(result["buyer_contingency_cost"], 5_130)
        self.assertAlmostEqual(result["buyer_project_cost"], 181_430)
        self.assertAlmostEqual(result["investor_net_profit"], 18_570)
        self.assertEqual(result["net_wholesale_income"], 13_000)
        self.assertAlmostEqual(result["cash"]["buyer_peak_cash_before_resale"], 64_430)
        self.assertAlmostEqual(result["break_even_resale"], (125_000 + 35_300 * 1.1) / (1 - .08 * 1.1))
        thresholds = result["optimization"]["thresholds"]
        for changes, repair in [
            ({"seller_price": thresholds["max_seller_price"]["value"]}, 20_000),
            ({"resale_value": thresholds["min_resale"]["value"]}, 20_000),
            ({}, thresholds["max_rehab"]["value"]),
        ]:
            corrected = solve_case(120_000, case.model_copy(update=changes), terms, repair)
            self.assertAlmostEqual(corrected["investor_net_profit"], corrected["investor_required_profit"])
        self.assertAlmostEqual(result["break_even_buyer_price"],
                               (200_000 * (1 - .08 * 1.1) - 24_800 * 1.1) / (1 + .084 * 1.1))

    def test_reserve_with_unknown_resale_does_not_understate_cash(self):
        result = solve_case(120_000, UnderwritingCase(seller_price=110_000), UnderwritingTerms(**DETAILED, buyer_contingency_rate=.1), 20_000)
        self.assertIsNone(result["buyer_contingency_cost"])
        self.assertIsNone(result["cash"]["buyer_peak_cash_before_resale"])
        self.assertIsNotNone(result["cash"]["buyer_cash_due_at_closing"])

    def test_reserve_scanner_matches_detail_and_new_expenses_optional(self):
        self.assertEqual(UnderwritingTerms().own_cost, 0)
        self.assertEqual(UnderwritingTerms().buyer_contingency_rate, 0)  # legacy omitted rate
        row = analyze([listing()], [sale(index) for index in range(1, 6)], buyer_contingency_rate=.1)[0][0]
        data = inputs(terms={"buyer_contingency_rate": .1}, cases={name: {"seller_price": row["asking_price"]} for name in ("conservative", "central", "optimistic")})
        results = analyze_wholesale(data)["scenarios"]
        self.assertEqual(round(results["central"]["net_at_buyer_ceiling"]), row["net_assignment_at_asking_proxy"])
        self.assertEqual(round(results["central"]["buyer_contingency_at_ceiling"]), row["buyer_contingency_estimate"])
        self.assertGreater(row["buyer_contingency_estimate"], 0)
        old = solve_case(100_000, UnderwritingCase(resale_value=200_000), UnderwritingTerms(assignment_fee=12000, own_cost=1500), 20_000)
        new = solve_case(100_000, UnderwritingCase(resale_value=200_000), UnderwritingTerms(assignment_fee=12000), 20_000)
        self.assertEqual(old["net_wholesale_income"], 10_500)
        self.assertEqual(new["net_wholesale_income"], 12_000)
        with self.assertRaises(ValidationError):
            UnderwritingTerms(bundled_resale_rate=.8, investor_margin=.1, buyer_contingency_rate=.2)

    def test_optimization_classes_and_missing_evidence(self):
        terms = UnderwritingTerms()
        case = UnderwritingCase(resale_value=200_000)
        result = solve_case(120_000, case, terms, 35_000)
        limit = result["optimization"]["thresholds"]["max_seller_price"]["value"]
        at_price = lambda price: solve_case(120_000, case.model_copy(update={"seller_price": price}), terms, 35_000)["optimization"]
        self.assertEqual(at_price(limit)["classification"], "Target achieved provisionally")
        self.assertEqual(at_price(limit + .001)["criteria"]["net_income"]["status"], "violated")
        self.assertEqual(at_price(limit + 500)["classification"], "Near target")
        self.assertAlmostEqual(at_price(limit + 500)["criteria"]["net_income"]["shortfall"], 500)
        self.assertIn("Significant restructuring", at_price(190_000)["classification"])
        missing = solve_case(120_000, UnderwritingCase(), terms, 35_000)["optimization"]
        self.assertEqual(missing["classification"], "Insufficient data")
        self.assertIsNone(missing["thresholds"])
        self.assertEqual(missing["criteria"]["net_income"]["status"], "unavailable")

    def test_detailed_thresholds_reconcile_with_financing_and_margin(self):
        terms = UnderwritingTerms(**DETAILED)
        case = UnderwritingCase(resale_value=200_000)
        original = solve_case(120_000, case, terms, 20_000)
        diagnostic = original["optimization"]
        threshold = lambda key: diagnostic["thresholds"][key]["value"]
        self.assertEqual(diagnostic["criteria"]["net_income"]["status"], "satisfied")
        self.assertEqual(diagnostic["criteria"]["investor_profit"]["status"], "violated")
        self.assertEqual(diagnostic["thresholds"]["income_only_seller_price"]["status"], "not_applicable")
        for changes, repair in [
            ({"seller_price": threshold("max_seller_price")}, 20_000),
            ({"resale_value": threshold("min_resale")}, 20_000),
            ({}, threshold("max_rehab")),
        ]:
            adjusted = solve_case(120_000, case.model_copy(update=changes), terms, repair)
            self.assertAlmostEqual(adjusted["investor_net_profit"], adjusted["investor_required_profit"])
            self.assertEqual(adjusted["optimization"]["classification"], "Target achieved provisionally")
        insufficient = solve_case(120_000, case.model_copy(update={"seller_price": 115_000}), terms, 20_000)
        self.assertEqual(insufficient["optimization"]["criteria"]["investor_profit"]["status"], "violated")

    def test_combined_savings_and_holding_thresholds(self):
        terms = UnderwritingTerms(assignment_fee=11_500)
        case = UnderwritingCase(resale_value=200_000, seller_price=105_000)
        original = solve_case(120_000, case, terms, 30_000)
        thresholds = original["optimization"]["thresholds"]
        holding = thresholds["holding_savings"]["value"]
        self.assertGreater(holding, 0)
        self.assertAlmostEqual(thresholds["rehab_savings"]["value"], holding)
        self.assertAlmostEqual(thresholds["combined_expense_savings"]["value"], holding)
        for savings, repair in [(holding, 30_000), (0, 30_000 - holding), (holding / 2, 30_000 - holding / 2)]:
            adjusted = solve_case(120_000, case.model_copy(update={"holding_savings": savings}), terms, repair)
            self.assertAlmostEqual(adjusted["investor_net_profit"], adjusted["investor_required_profit"])
        self.assertEqual(original["resale_value"], 200_000)
        self.assertEqual(solve_case(120_000, case.model_copy(update={"holding_savings": 30_000}), terms, 30_000)
                         ["holding"]["bundled_holding_and_financing"], 0)

    def test_impossible_thresholds_and_valuation_divergence(self):
        terms = UnderwritingTerms(assignment_fee=1_000)
        fixed = solve_case(120_000, UnderwritingCase(resale_value=200_000), terms, 35_000)
        for key in ("max_seller_price", "max_rehab", "max_holding", "min_resale"):
            self.assertEqual(fixed["optimization"]["thresholds"][key], {"status": "impossible", "value": None})
        impossible = solve_case(120_000, UnderwritingCase(resale_value=100), UnderwritingTerms(), 35_000)
        self.assertEqual(impossible["optimization"]["thresholds"]["seller_reduction"]["status"], "impossible")
        results = analyze_wholesale(inputs())["scenarios"]
        self.assertGreater(results["optimistic"]["optimization"]["thresholds"]["max_seller_price"]["value"],
                           results["conservative"]["optimization"]["thresholds"]["max_seller_price"]["value"])
        with self.assertRaises(ValidationError):
            UnderwritingCase(holding_savings=float("nan"))

    def test_optimization_batch_preserves_flagged_ranking(self):
        source = analyze([listing()], [sale(index, 280_000) for index in range(1, 6)])[0][0]
        rows = [dict(source, asking_price=100_000 + index * 100) for index in range(410)]
        flagged = rows[-1]
        flagged.update(asking_price=1, listing_anomalies=["extreme asking price"])
        started = perf_counter()
        for row in rows:
            apply_underwriting(row, 35_000, UnderwritingTerms())
        rank_rows(rows, 10_000)
        elapsed = perf_counter() - started
        print(f"\n410-row underwriting and ranking: {elapsed:.3f}s")
        self.assertEqual(len(rows), 410)
        self.assertTrue(all(row["optimization"]["classification"] for row in rows))
        self.assertNotEqual(rows[0]["asking_price"], 1)
        self.assertEqual(flagged["category"], "Verification required")
        self.assertIn("extreme asking price", flagged["listing_anomalies"])
        self.assertLess(elapsed, 5)

    def test_detailed_acquisition_holding_financing_disposition_and_return(self):
        central = {"seller_price": 110_000, "repair_override": 20_000}
        result = analyze_wholesale(inputs(terms=DETAILED, cases={"central": central}))["scenarios"]["central"]
        self.assertEqual(result["buyer_acquisition_price"], 125_000)
        self.assertEqual(result["gross_assignment_spread"], 15_000)
        self.assertEqual(result["net_wholesale_income"], 13_000)
        self.assertEqual(result["acquisition"]["buyer_purchase_closing"], 4_000)
        self.assertEqual(result["holding"], {"taxes": 600, "insurance": 480, "utilities": 420, "other": 300})
        self.assertEqual(result["financing"], {"principal": 100_000, "interest": 6_000, "points": 2_000, "origination": 500})
        self.assertEqual(result["disposition"], {"closing": 6_000, "commission": 10_000, "other": 1_000})
        self.assertEqual(result["buyer_project_cost"], 176_300)
        self.assertEqual(result["investor_net_profit"], 23_700)
        self.assertAlmostEqual(result["investor_roi_pct"], 100 * 23_700 / 176_300)
        self.assertAlmostEqual(result["break_even_resale"], 160_300 / .92)
        self.assertAlmostEqual(result["break_even_buyer_price"], (184_000 - 20_000 - 4_800) / 1.084)
        self.assertAlmostEqual(result["buyer_ceiling"], 139_200 / 1.084)
        self.assertAlmostEqual(result["max_seller_offer"], 139_200 / 1.084 - 15_000)
        self.assertEqual(result["break_even_seller_price"], result["max_seller_offer"])
        self.assertEqual(result["cash"], {
            "buyer_cash_due_at_closing": 26_500, "buyer_peak_cash_before_resale": 59_300,
            "wholesaler_earnest": 4_000, "buyer_earnest": 5_000, "wholesaler_upfront": 6_000,
        })
        self.assertLessEqual(result["negotiation_range"]["recommended"], result["max_seller_offer"])

    def test_deposits_change_cash_only(self):
        case = {"central": {"seller_price": 110_000, "repair_override": 20_000}}
        with_deposits = analyze_wholesale(inputs(terms=DETAILED, cases=case))["scenarios"]["central"]
        without = analyze_wholesale(inputs(terms={**DETAILED, "wholesaler_earnest": 0, "buyer_earnest": 0}, cases=case))["scenarios"]["central"]
        for key in ("investor_net_profit", "net_wholesale_income", "buyer_ceiling", "break_even_resale", "max_seller_offer"):
            self.assertEqual(with_deposits[key], without[key])
        self.assertEqual(without["cash"]["wholesaler_upfront"], 2_000)
        self.assertEqual(without["cash"]["buyer_cash_due_at_closing"], 31_500)
        self.assertEqual(without["cash"]["buyer_peak_cash_before_resale"], with_deposits["cash"]["buyer_peak_cash_before_resale"])

    def test_expense_modes_replace_other_mode_amounts(self):
        case = {"central": {"seller_price": 110_000, "repair_override": 20_000}}
        standard = analyze_wholesale(inputs(terms=DETAILED, cases=case))
        extra_bundles = analyze_wholesale(inputs(terms={**DETAILED, "bundled_holding": 999_999, "bundled_resale_rate": .90}, cases=case))
        self.assertEqual(standard, extra_bundles)
        simple_only = {key: DETAILED[key] for key in ("buy_rate", "investor_margin", "assignment_fee", "own_cost",
                                                      "target_fee", "wholesaler_earnest", "buyer_earnest")}
        simple = analyze_wholesale(inputs(terms=simple_only, cases=case))
        detailed_values_present = analyze_wholesale(inputs(terms={**DETAILED, "mode": "simple"}, cases=case))
        self.assertEqual(simple, detailed_values_present)
        result = simple["scenarios"]["central"]
        self.assertIsNone(result["financing"]["interest"])
        self.assertEqual(result["holding"], {"bundled_holding_and_financing": 12_000})

    def test_simple_scenarios_and_v4_scanner_use_same_ceiling(self):
        row = analyze([listing()], [sale(index) for index in range(1, 6)])[0][0]
        data = inputs(cases={name: {"seller_price": row["asking_price"]} for name in ("conservative", "central", "optimistic")})
        scenarios = analyze_wholesale(data)["scenarios"]
        self.assertEqual(round(scenarios["central"]["net_at_buyer_ceiling"]), row["net_assignment_at_asking_proxy"])
        self.assertEqual(round(scenarios["central"]["max_seller_offer"]), row["max_seller_offer_for_target_fee"])
        self.assertEqual(round(scenarios["conservative"]["net_at_buyer_ceiling"]), row["downside_net"])
        self.assertEqual(round(scenarios["optimistic"]["net_at_buyer_ceiling"]), row["upside_net"])
        self.assertLess(scenarios["conservative"]["buyer_ceiling"], scenarios["central"]["buyer_ceiling"])
        self.assertLess(scenarios["central"]["buyer_ceiling"], scenarios["optimistic"]["buyer_ceiling"])
        self.assertEqual(scenarios["conservative"]["rehab_cost"], 60_000)

    def test_target_floor_fixed_fee_shortfall_and_invalid_inputs(self):
        data = inputs(terms={**DETAILED, "assignment_fee": 3_000, "minimum_investor_profit": 40_000})
        result = analyze_wholesale(data)["scenarios"]["central"]
        self.assertEqual(result["investor_required_profit"], 40_000)
        self.assertEqual(result["max_seller_offer"], 0)
        self.assertIsNone(result["negotiation_range"])
        self.assertTrue(any("short" in warning for warning in result["warnings"]))
        for kwargs in (
            {"terms": {"monthly_taxes": -100}}, {"terms": {"loan_fraction": 1.01}},
            {"terms": {"assignment_fee": True}}, {"terms": {"holding_months": False}},
            {"terms": {"bundled_resale_rate": .9, "investor_margin": .15}},
            {"terms": {"renovation_months": 9}},
            {"cases": {"central": {"resale_value": float("inf")}}},
            {"cases": {"central": {"holding_months": 2, "repair_override": 0}}},
            {"cases": {"central": {"valuation_basis": "verified_arv"}}},
        ):
            with self.subTest(kwargs=kwargs), self.assertRaises(ValidationError):
                inputs(**kwargs)

    def test_itemized_scope_and_manual_zero_override_never_verify_condition_or_arv(self):
        data = inputs(
            cases={"central": {"resale_value": 210_000, "valuation_basis": "manual_assumption", "repair_override": 0}},
            repair_scope={"profile_name": "Regional fixture", "contingency_rate": .1,
                          "items": [{"category": "flooring", "unit": "sf", "quantity": 100, "unit_cost_low": 5, "unit_cost_high": 10}]},
        )
        result = analyze_wholesale(data)
        self.assertIsNone(result["verified_arv"])
        self.assertEqual(result["condition"], "unknown")
        self.assertEqual(result["rehab"]["totals"], {"low": 550, "central": 825, "high": 1100})
        self.assertEqual(result["scenarios"]["conservative"]["rehab_cost"], 1100)
        self.assertEqual(result["scenarios"]["optimistic"]["rehab_cost"], 550)
        self.assertEqual(result["scenarios"]["central"]["rehab_cost"], 0)
        self.assertEqual(result["scenarios"]["central"]["rehab_basis"], "manual_override")
        self.assertEqual(result["scenarios"]["central"]["valuation_basis"], "manual_assumption")

    def test_unknown_resale_keeps_offer_unknown_and_fixed_fee_cash_separate(self):
        data = inputs(terms={"assignment_fee": 12_000, "own_cost": 1500}, cases={"central": {"resale_value": None}})
        result = analyze_wholesale(data)["scenarios"]["central"]
        self.assertIsNone(result["max_seller_offer"])
        self.assertIsNone(result["investor_net_profit"])
        self.assertIsNone(result["buyer_ceiling"])
        self.assertIsNotNone(result["break_even_resale"])
        self.assertEqual(result["net_wholesale_income"], 10_500)
        unknown_fee = analyze_wholesale(inputs(cases={"central": {"resale_value": None}}))["scenarios"]["central"]
        self.assertIsNone(unknown_fee["net_wholesale_income"])
        self.assertIsNone(unknown_fee["break_even_resale"])

    def test_sensitivity_stresses_each_assumption_against_central_case(self):
        outcome = analyze_wholesale(inputs(terms=DETAILED, cases={"central": {
            "seller_price": 110_000, "repair_override": 20_000,
        }}))
        center = outcome["scenarios"]["central"]
        lower_value, higher_rehab, lower_price, longer_hold, higher_finance = outcome["sensitivity"]
        for stress in (lower_value, higher_rehab, longer_hold, higher_finance):
            self.assertLess(stress["investor_net_profit"], center["investor_net_profit"])
            self.assertLess(stress["max_seller_offer"], center["max_seller_offer"])
        self.assertGreater(lower_price["investor_net_profit"], center["investor_net_profit"])
        self.assertGreater(lower_price["net_at_buyer_ceiling"], center["net_at_buyer_ceiling"])

    def test_negligible_cost_basis_keeps_return_serializable(self):
        result = analyze_wholesale(inputs(terms={
            "assignment_fee": 0, "bundled_holding": 0, "buy_rate": 0, "bundled_resale_rate": 0,
        }, cases={"central": {"seller_price": 1e-310, "repair_override": 0}}))["scenarios"]["central"]
        self.assertIsNone(result["investor_roi_pct"])
        self.assertGreater(result["investor_net_profit"], 0)


class WholesaleWorkspaceContractTest(unittest.TestCase):
    def test_listing_identity_is_stable_and_comp_evidence_uses_that_id(self):
        records = [listing(id="distinct-a", yearBuilt=1953, lastSeenDate="2026-12-09T00:00:00Z",
                           listingUrl="https://example.test/property?access_token=secret&another=1"),
                   listing(id="distinct-b"), listing(id="DISTINCT-A")]
        sales = [sale(1), sale(2), sale(3), sale(4, 600_000)]
        result, comps = analyze(records, sales)
        self.assertEqual(len(result), 2)
        self.assertEqual(len({row["property_id"] for row in result}), 2)
        self.assertTrue(all(row["address"] == result[0]["address"] for row in result))
        self.assertEqual({comp["subject_property_id"] for comp in comps}, {row["property_id"] for row in result})
        first = next(row for row in result if row["year_built"] == 1953)
        renamed = analyze([listing(id="DISTINCT-A", formattedAddress="Renamed St")], sales)[0][0]
        self.assertEqual(first["property_id"], renamed["property_id"])
        self.assertEqual(first["listing_source_url"], "https://example.test/property")
        self.assertEqual(first["listing_last_seen_at"], "2026-12-09")
        self.assertIn("tolerance", first["excluded_comparables"][0]["reason"])

    def test_underwrite_and_catalog_obey_access_controls_without_provider_or_reservation(self):
        app = FastAPI()
        app.include_router(wholesale_scanner_router.router)
        database = Mock()
        with patch.dict("os.environ", {"PI_CLOUD_WHOLESALE_SCANNER": "1"}), \
                patch.object(wholesale_scanner_router, "require_permission") as permission, \
                patch.object(wholesale_scanner_router, "fetch") as fetch, \
                patch.object(wholesale_scanner_router, "budget") as budget, \
                patch.object(wholesale_rentcast, "service_supabase", database), \
                patch.object(wholesale_rentcast, "build_opener") as provider, \
                patch.object(wholesale_scanner_router.RepairCostService, "scenario_catalog", return_value={"items": []}) as catalog:
            client = TestClient(app)
            response = client.post("/wholesale-scanner/underwrite", json=inputs().model_dump())
            self.assertEqual(response.status_code, 200, response.text)
            self.assertIsNone(response.json()["verified_arv"])
            self.assertEqual([c.args for c in permission.call_args_list], [("analysis.read",), ("analysis.manage",)])
            catalog.assert_not_called()
            self.assertEqual(client.get("/wholesale-scanner/repair-catalog", params={"city": "Toledo", "state": "OH"}).status_code, 200)
            self.assertEqual(permission.call_args.args, ("analysis.read",))
            catalog.assert_called_once_with({"city": "Toledo", "state": "OH", "county": "", "zip_code": ""})
            permission.side_effect = HTTPException(403, "Permission required")
            self.assertEqual(client.post("/wholesale-scanner/underwrite", json=inputs().model_dump()).status_code, 403)
            self.assertEqual(client.get("/wholesale-scanner/repair-catalog", params={"state": "OH"}).status_code, 403)
            provider.assert_not_called()
            fetch.assert_not_called()
            budget.assert_not_called()
            database.rpc.assert_not_called()
            database.table.assert_not_called()
