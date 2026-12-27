import unittest
from datetime import date, timedelta
from time import perf_counter

from pydantic import ValidationError

from app.routers.wholesale_engine import apply_underwriting, reference_from_listing
from app.schemas.wholesale_strategy import ListingReference, WholesaleStrategy
from app.schemas.wholesale_underwriting import UnderwritingCase, UnderwritingTerms, WholesaleUnderwritingInput
from app.services.wholesale_opportunity_service import canonical_underwriting
from app.services.wholesale_underwriting_service import analyze_wholesale, evaluate_strategy_case, solve_case

TODAY = date(2026, 12, 11)
REFERENCE = ListingReference(last_seen_on=TODAY)
LISTED = WholesaleStrategy(mode="listed_assignment", buyer_discount=10, max_seller_discount_rate=.25)


def evaluate(*, price=100_000, resale=200_000, repair=20_000, terms=None, strategy=LISTED, reference=REFERENCE):
    return evaluate_strategy_case(price, UnderwritingCase(resale_value=resale),
                                  terms or UnderwritingTerms(own_cost=1500), repair, strategy, reference, today=TODAY)


class WholesaleStrategyTest(unittest.TestCase):
    def test_buyer_discount_binds_and_net_clears_target(self):
        result = evaluate()
        listed = result["strategy"]
        self.assertEqual(listed["buyer_discount_ceiling"], 90_000)
        self.assertEqual(listed["max_buyer_acquisition_price"], 90_000)
        self.assertEqual(listed["binding_constraints"], ["buyer_discount"])
        self.assertEqual(listed["max_seller_contract_price"], 78_500)
        self.assertAlmostEqual(listed["required_seller_discount_pct"], 21.5)
        proposed = listed["proposed"]
        self.assertEqual(proposed["buyer_acquisition_price"], 90_000)
        self.assertEqual(proposed["assignment_fee"], 11_500)
        self.assertEqual(proposed["net_wholesale_income"], 10_000)
        self.assertGreaterEqual(proposed["investor_net_profit"], proposed["investor_required_profit"])
        self.assertEqual(listed["status"], "Potential negotiation opportunity within configured constraints")
        self.assertLess(result["net_wholesale_income"], 10_000)

    def test_investor_ceiling_binds_and_financed_proposal_satisfies_costs(self):
        terms = UnderwritingTerms(mode="detailed", loan_fraction=.75, annual_interest_rate=.12,
                                  points_rate=.02, buy_rate=.02, purchase_closing_fixed=1_000)
        result = evaluate(resale=135_000, terms=terms)
        listed = result["strategy"]
        self.assertEqual(listed["binding_constraints"], ["investor_return"])
        self.assertLess(listed["max_buyer_acquisition_price"], 90_000)
        self.assertLess(listed["max_seller_contract_price"], result["optimization"]["thresholds"]["income_only_seller_price"]["value"])
        self.assertAlmostEqual(result["investor_buyer_ceiling"], (135_000 * .78 - 21_000) / 1.08)
        self.assertGreaterEqual(listed["proposed"]["investor_net_profit"], listed["proposed"]["investor_required_profit"])
        self.assertLessEqual(listed["proposed"]["buyer_acquisition_price"], listed["max_buyer_acquisition_price"])

    def test_dollars_zero_discount_and_preferred_seller_limit(self):
        dollars = LISTED.model_copy(update={"buyer_discount_unit": "dollars", "buyer_discount": 7_501,
                                           "max_seller_discount_rate": .10})
        listed = evaluate(strategy=dollars)["strategy"]
        self.assertEqual(listed["buyer_discount_ceiling"], 92_499)
        self.assertEqual(listed["status"], "Negotiation exceeding preferred discount limits")
        zero = evaluate(strategy=dollars.model_copy(update={"buyer_discount": 0}))["strategy"]
        self.assertEqual(zero["buyer_discount_ceiling"], 99_999.99)

    def test_discount_boundary_recalculates_actual_assignment_without_rounding_up(self):
        strategy = LISTED.model_copy(update={"buyer_discount_unit": "dollars", "buyer_discount": 5_000})
        for seller, net in [(64_000, 9_500), (63_200, 10_300)]:
            outcome = evaluate_strategy_case(80_000, UnderwritingCase(resale_value=240_000, seller_price=seller),
                                             UnderwritingTerms(own_cost=1500), 20_000, strategy, REFERENCE, today=TODAY)
            self.assertEqual(outcome["net_wholesale_income"], net)
            self.assertEqual(outcome["buyer_acquisition_price"], 75_000)
            self.assertEqual(outcome["strategy"]["max_seller_contract_price"], 63_500)

    def test_low_price_is_impossible_only_under_listed_strategy(self):
        listed = evaluate(price=5_888)["strategy"]
        self.assertEqual(listed["status"], "Mathematically impossible under selected strategy")
        self.assertIsNone(listed["max_seller_contract_price"])
        self.assertIsNone(listed["proposed"])
        self.assertIsNone(evaluate(price=5_888)["max_seller_offer"])
        legacy = evaluate(price=5_888, strategy=None)
        self.assertGreater(legacy["buyer_acquisition_price"], 5_888)
        self.assertGreater(legacy["net_wholesale_income"], 10_000)
        self.assertTrue(legacy["strategy"]["legacy"])
        self.assertIsNone(evaluate(terms=UnderwritingTerms(assignment_fee=8_000))["strategy"]["proposed"])

    def test_cost_improvements_and_reference_validation(self):
        limited = evaluate(resale=135_000)["strategy"]
        self.assertEqual(limited["status"], "Requires verified cost improvements")
        self.assertGreater(limited["expense_savings_at_preferred_seller_price"], 0)
        for reference, status in [(None, "missing"), (ListingReference(last_seen_on=TODAY-timedelta(days=31)), "stale"),
                                  (reference_from_listing("2026-12-11 invalid"), "invalid"),
                                  (ListingReference(last_seen_on=TODAY+timedelta(days=1)), "invalid")]:
            output = evaluate(reference=reference)["strategy"]
            self.assertEqual(output["reference_status"], status)
            self.assertEqual(output["status"], "Requires listing or valuation verification")
        actual = reference_from_listing("2026-12-11T01:20:00Z")
        self.assertEqual(actual.last_seen_on, TODAY)
        self.assertEqual(actual.last_seen_at.isoformat(), "2026-12-11T01:20:00+00:00")
        with self.assertRaises(ValidationError):
            WholesaleStrategy(mode="listed_assignment", buyer_discount=float("nan"))
        with self.assertRaises(ValidationError):
            WholesaleStrategy(mode="listed_assignment", buyer_discount=100)
        self.assertEqual(WholesaleStrategy(mode="investor_value", buyer_discount=100).mode, "investor_value")

    def test_historical_underwriting_and_reference_canonicalization(self):
        legacy = WholesaleUnderwritingInput(asking_price=100_000, scenarios={
            "central": {"resale_value": 200_000}, "conservative": {"resale_value": 150_000},
            "optimistic": {"resale_value": 220_000}})
        baseline = legacy.model_copy(update={"listing_reference": REFERENCE})
        proposed = legacy.model_copy(update={"asking_price": 75_000, "strategy": LISTED,
                                              "listing_reference": ListingReference(last_seen_on=TODAY+timedelta(days=1))})
        canonical = canonical_underwriting(proposed, baseline)
        self.assertEqual(canonical.asking_price, 100_000)
        self.assertEqual(canonical.listing_reference, REFERENCE)
        self.assertEqual(canonical.strategy, LISTED)
        self.assertTrue(analyze_wholesale(legacy)["scenarios"]["central"]["strategy"]["legacy"])
        self.assertLess(evaluate(resale=125_000)["strategy"]["max_seller_contract_price"],
                        evaluate(resale=200_000)["strategy"]["max_seller_contract_price"])

    def test_buyer_profit_range_uses_one_purchase_price_and_preserves_risk(self):
        row = {"asking_price":114_900, "market_value_proxy":220_000, "market_value_low":105_000,
               "market_value_high":255_000,"listing_reference":REFERENCE.model_dump(mode="json")}
        terms = UnderwritingTerms(bundled_holding=12_000, buyer_contingency_rate=.10)
        apply_underwriting(row, 35_000, terms, LISTED, today=TODAY)
        result = row["buyer_profit_range"]
        buyer_price = row["strategy_analysis"]["central"]["max_buyer_acquisition_price"]
        self.assertEqual(result["buyer_price"], buyer_price)
        values = []
        for name,key in (("conservative","market_value_low"),("central","market_value_proxy"),("optimistic","market_value_high")):
            result_at_price = solve_case(row["asking_price"], UnderwritingCase(resale_value=row[key], seller_price=buyer_price),
                                         terms.model_copy(update={"assignment_fee":0}), row["rehab_scenarios"][name])
            values.append(result_at_price["investor_net_profit"])
        self.assertEqual(result["low"], min(values))
        self.assertEqual(result["central"], values[1])
        self.assertEqual(result["high"], max(values))
        self.assertLess(result["low"], 0)
        row["market_value_proxy"] = None
        apply_underwriting(row,35_000,terms,LISTED,today=TODAY)
        self.assertIsNone(row["buyer_profit_range"])

    def test_scanner_batch_stays_bounded_and_preserves_flags(self):
        started = perf_counter()
        for index in range(410):
            row = {"asking_price": 100_000 + index, "market_value_proxy": 220_000, "market_value_low": 170_000,
                   "market_value_high": 250_000, "listing_reference": REFERENCE.model_dump(mode="json"),
                   "listing_anomalies": ["fixture anomaly"]}
            apply_underwriting(row, 35_000, UnderwritingTerms(), LISTED, today=TODAY)
            self.assertEqual(row["listing_anomalies"], ["fixture anomaly"])
            self.assertEqual(len(row["strategy_analysis"]), 3)
        elapsed = perf_counter() - started
        self.assertLess(elapsed, 5)
        print(f"\n410 three-band listed-strategy rows: {elapsed:.3f}s")
