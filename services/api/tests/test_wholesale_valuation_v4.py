import json
import math
import unittest
from datetime import date, timedelta
from unittest.mock import Mock, patch
from urllib.parse import urlencode

from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.routers import wholesale_engine, wholesale_rentcast, wholesale_scanner_router
from app.routers.wholesale_scanner_router import ScanInput
from app.routers.wholesale_valuation_v4 import evaluate_matches, weighted_percentile


TODAY = date(2026, 12, 10)


def listing(**overrides):
    return {
        "id": "listing", "formattedAddress": "10 Subject St", "status": "Active",
        "price": 100_000, "squareFootage": 1_000, "latitude": 41.0, "longitude": -83.0,
        "propertyType": "Single Family", "bedrooms": 3, "bathrooms": 2, "unitCount": 1,
        "daysOnMarket": 10, "remarks": "Showings by appointment", **overrides,
    }


def sale(index, price=200_000, *, day=TODAY, age=None, **overrides):
    return {
        "id": f"sale-{index}", "formattedAddress": f"{index} Comparable St",
        "lastSalePrice": price, "squareFootage": 1_000, "latitude": 41.0 + index / 1_000,
        "longitude": -83.0, "propertyType": "Single Family", "bedrooms": 3, "bathrooms": 2,
        "unitCount": 1, "lastSaleDate": (day - timedelta(days=index if age is None else age)).isoformat(),
        **overrides,
    }


def assumptions(**overrides):
    return ScanInput(city="Fixture", state="OH", **overrides)


def analyze(listings, sales, **overrides):
    return wholesale_engine.analyze(listings, sales, assumptions(**overrides), today=TODAY)


class WeightedValuationTest(unittest.TestCase):
    def test_weighted_median_and_stress_range(self):
        matches = [
            (0.05, 5, 180, {"squareFootage": 1_000}),
            (0.25, 125, 200, {"squareFootage": 1_000}),
            (0.35, 150, 230, {"squareFootage": 1_000}),
        ]
        estimate = evaluate_matches(matches, 1_000)
        self.assertEqual((estimate["low"], estimate["base"], estimate["high"]), (162_000, 180_000, 200_000))
        self.assertAlmostEqual(sum(estimate["weights"]), 1)
        self.assertGreater(estimate["weights"][0], 0.5)
        self.assertGreater(estimate["score"], 0)
        self.assertLessEqual(estimate["score"], 100)
        self.assertEqual(set(estimate["components"]), {
            "proximity", "recency", "size_similarity", "sample_size", "price_consistency",
        })

    def test_each_similarity_factor_independently_reduces_weight_and_evidence(self):
        comparable = (0.1, 5, 200, {"squareFootage": 1_000})
        baseline = evaluate_matches([comparable] * 5, 1_000)
        cases = [
            ("proximity", (2.5, 5, 200, {"squareFootage": 1_000})),
            ("recency", (0.1, 170, 200, {"squareFootage": 1_000})),
            ("size_similarity", (0.1, 5, 200, {"squareFootage": 1_250})),
        ]
        for component, weaker_match in cases:
            with self.subTest(component=component):
                estimate = evaluate_matches([weaker_match] + [comparable] * 4, 1_000)
                self.assertLess(estimate["weights"][0], estimate["weights"][1])
                self.assertLess(estimate["components"][component], baseline["components"][component])
                self.assertLess(estimate["components"]["sample_size"], baseline["components"]["sample_size"])

    def test_identical_sale_values_keep_a_stress_range(self):
        result = evaluate_matches([(0.1, 5, 200, {"squareFootage": 1_000})] * 3, 1_000)
        self.assertEqual((result["low"], result["base"], result["high"]), (180_000, 200_000, 220_000))

    def test_percentile_validation_and_large_finite_weights(self):
        self.assertEqual(weighted_percentile([1, 2, 3], [1e308, 1e308, 0], 0.75), 2)
        self.assertEqual(weighted_percentile([0, 1], [0, 1], 0), 1)
        self.assertEqual(weighted_percentile([1, 2], [1e308, 1e-308], 1), 2)
        for values, weights, quantile in [
            ([1], [], 0.5), ([1], [0], 0.5), ([1], [-1], 0.5), ([1], [math.inf], 0.5),
            ([math.nan], [1], 0.5), ([1], [1], 1.1), ([1], [1], math.nan), (None, [], 0.5),
        ]:
            with self.subTest(values=values, weights=weights, quantile=quantile):
                self.assertIsNone(weighted_percentile(values, weights, quantile))

    def test_sparse_malformed_and_non_finite_evidence_fails_closed(self):
        valid = (0.1, 5, 200, {"squareFootage": 1_000})
        cases = [
            ([valid] * 2, 1_000), ([valid] * 3, None), ([valid] * 3, 0), ([valid] * 3, math.nan),
            ([valid] * 3, 10**400), ([valid] * 3, True), ([valid] * 2 + [None], 1_000),
            ([valid] * 2 + [(0.1, 5, 200, [])], 1_000), ([valid] * 2 + [(math.inf, 5, 200, {})], 1_000),
            ([(0.1, 5, 1.7e308, {"squareFootage": 1})] * 3, 1),
            ([(0.1, 5, 1e308, {"squareFootage": 1_000})] * 3, 1_000),
        ]
        for matches, sqft in cases:
            with self.subTest(matches=matches, sqft=sqft):
                result = evaluate_matches(matches, sqft)
                self.assertEqual(result["quality"], "insufficient")
                self.assertIsNone(result["base"])
                self.assertEqual(result["weights"], [])


class WholesaleAnalysisTest(unittest.TestCase):
    def test_listing_contact_is_provider_representative_only(self):
        rows, _ = analyze([listing(listingAgent={"name": "Example Agent", "phone": "(555) 555-0101",
            "email": "agent@example.test"}, listingOffice={"name": "Example Office",
            "phone": "invalid", "email": "javascript:invalid"}, owner={"name": "Not a listing contact"})], [])
        self.assertEqual(rows[0]["listing_contacts"], [
            {"role": "Listing agent", "name": "Example Agent", "phone": "(555) 555-0101", "email": "agent@example.test"},
            {"role": "Listing brokerage", "name": "Example Office", "phone": None, "email": None},
        ])

    def test_automatic_rehab_uses_size_and_regional_assumptions(self):
        rows, _ = analyze([
            listing(id="small", formattedAddress="Small", bathrooms=1),
            listing(id="large", formattedAddress="Large", squareFootage=2000, bathrooms=3),
            listing(id="local", formattedAddress="Local", state="CA", county="San Bernardino", bathrooms=1),
        ], [], auto_repair=True, target_fee=0)
        by_address = {row["address"]: row for row in rows}
        small, large, local = (by_address[name] for name in ("Small", "Large", "Local"))
        self.assertGreater(large["rehab_assumption"], small["rehab_assumption"])
        self.assertGreater(local["rehab_assumption"], small["rehab_assumption"])
        self.assertEqual(small["rehab_estimate_basis"], "automatic_screening_allowance")
        self.assertIn("National", small["rehab_estimate_evidence"]["profile"])
        self.assertIn("San Bernardino", local["rehab_estimate_evidence"]["profile"])
        self.assertIn("not live bids", small["rehab_estimate_evidence"]["basis"])
        self.assertEqual(small["property_condition"], "unknown")
        self.assertEqual(small["rehab_assumption"], small["rehab_scenarios"]["central"])

    def test_optional_target_has_no_division_by_zero_and_retains_repair_override(self):
        rows, _ = analyze([listing()], [sale(i) for i in (1, 2, 3)],
                          repair=17_500, auto_repair=False, target_fee=0)
        row = rows[0]
        self.assertEqual(row["rehab_assumption"], 17_500)
        self.assertEqual(row["target_net_income"], 0)
        self.assertEqual(row["rehab_estimate_basis"], "underwriting_assumption")
        self.assertIsNotNone(row["risk_adjusted_score"])
        self.assertIsNotNone(row["net_assignment_at_asking_proxy"])

    def test_auto_rehab_initial_underwriting_preserves_screened_allowance(self):
        from app.services.wholesale_opportunity_service import initial_underwriting
        a = assumptions(auto_repair=True, target_fee=0)
        rows, _ = wholesale_engine.analyze([listing()], [sale(i) for i in (1, 2, 3)], a, today=TODAY)
        draft = initial_underwriting(rows[0], a)
        self.assertEqual(draft.rehab_allowance, rows[0]["rehab_assumption"])
        self.assertEqual(draft.terms.target_fee, 0)

    def test_filters_duplicates_outliers_grouped_sales_and_incompatible_records(self):
        valid = [sale(index) for index in (1, 2, 3)]
        sales = valid + [
            sale(10, id="sale-1", latitude=41.004),
            sale(11, formattedAddress="  1 COMPARABLE   ST ", latitude=41.004),
            sale(4, 500_000),
            sale(5, 205_000, age=10), sale(6, 205_000, age=10), sale(7, 205_000, age=10),
            sale(8, latitude=41.002, propertyType="Condo"), sale(9, unitCount=2),
            sale(12, latitude=41.002, bedrooms=6), sale(13, latitude=41.002, bathrooms=4),
            sale(14, latitude=41.002, squareFootage=1_300),
            sale(15, latitude=41.002, age=181), sale(16, latitude=41.002, age=-1),
            sale(17, latitude=41.06), sale(18, latitude=41.002, id="listing"),
        ]
        rows, comps = analyze([listing()], sales)
        row = rows[0]
        self.assertEqual(row["sold_comp_count"], 3)
        self.assertEqual(row["excluded_grouped_sales"], 3)
        self.assertEqual(row["excluded_outlier_sales"], 1)
        self.assertEqual({comp["source_id"] for comp in comps}, {item["id"] for item in valid})
        self.assertEqual(row["market_value_base"], 200_000)
        self.assertAlmostEqual(sum(item["valuation_weight"] for item in comps), 1)

    def test_widens_search_after_nearer_outlier_is_removed(self):
        sales = [sale(1), sale(2), sale(3, 500_000), sale(4, latitude=41.010)]
        rows, comps = analyze([listing()], sales)
        self.assertEqual(rows[0]["market_value_proxy"], 200_000)
        self.assertEqual([comp["source_id"] for comp in comps], ["sale-1", "sale-2", "sale-4"])

    def test_closer_neighborhood_takes_precedence_over_more_distant_sales(self):
        rows, comps = analyze([listing()], [sale(1), sale(2), sale(3), sale(4, latitude=41.025)])
        self.assertEqual(rows[0]["sold_comp_count"], 3)
        self.assertNotIn("sale-4", [comp["source_id"] for comp in comps])

    def test_invalid_cache_records_do_not_hide_valid_listings_or_leak_nan(self):
        listings = [None, {}, listing(price=True), listing(formattedAddress=[]), listing(squareFootage=10**400),
                    listing(latitude="bad", daysOnMarket=math.nan), listing(id="valid", formattedAddress="Valid St")]
        sales = [None, [], sale(1), sale(2), sale(3), sale(4, lastSaleDate=[]), sale(5, math.inf),
                 sale(6, latitude=math.nan), sale(7, latitude=180), sale(8, squareFootage=1e-310),
                 sale(9, id={}, formattedAddress=[])]
        rows, comps = analyze(listings, sales)
        self.assertEqual(len(rows), 2)
        self.assertEqual(rows[0]["address"], "Valid St")
        self.assertEqual(rows[0]["sold_comp_count"], 3)
        self.assertEqual(rows[1]["category"], "Insufficient evidence")
        self.assertIn("location", rows[1]["missing_listing_fields"])
        self.assertIsNone(rows[1]["days_on_market"])
        json.dumps((rows, comps), allow_nan=False)

    def test_insufficient_sales_leave_valuation_and_finance_null(self):
        rows, comps = analyze([listing()], [sale(1), sale(2)])
        row = rows[0]
        self.assertEqual(row["sold_comp_count"], 2)
        self.assertEqual(row["comparable_evidence_score"], 0)
        for key in ("market_value_low", "market_value_proxy", "market_value_high", "verified_arv",
                    "risk_adjusted_score", "net_assignment_at_asking_proxy", "max_seller_offer_for_target_fee"):
            self.assertIsNone(row[key], key)
        self.assertTrue(all(comp["valuation_weight"] is None for comp in comps))

    def test_unverified_condition_and_complete_cost_formula(self):
        rows, comps = analyze(
            [listing(remarks="Seller says renovated", condition="renovated")],
            [sale(i, condition="updated") for i in range(1, 6)],
            repair=20_000, holding=5_000, buy_rate=0.03, resale_rate=0.08, investor_margin=0.12,
            own_cost=2_000, target_fee=9_000,
        )
        row = rows[0]
        self.assertIsNone(row["verified_arv"])
        self.assertEqual(row["arv_verification_status"], "unverified_no_renovation_evidence")
        self.assertEqual(row["property_condition"], "unknown")
        self.assertEqual(row["rehab_estimate_basis"], "underwriting_assumption")
        self.assertEqual(row["rehab_scenarios"], {"conservative": 45_000, "central": 20_000, "optimistic": 5_000})
        self.assertTrue(all(comp["condition"] == "unverified" for comp in comps))
        for key, expected in {
            "buyer_max_price_proxy": 131_068, "buyer_purchase_closing_estimate": 3_932,
            "buyer_resale_cost_estimate": 16_000, "gross_assignment_spread_at_asking": 31_068,
            "net_assignment_at_asking_proxy": 29_068, "max_seller_offer_for_target_fee": 120_068,
            "net_margin_at_asking_pct": 29.07, "downside_net": -10_738, "upside_net": 59_165,
            "downside_max_seller_offer": 80_262, "downside_required_seller_discount_pct": 19.74,
        }.items():
            self.assertEqual(row[key], expected, key)

    def test_ranking_gates_listing_anomalies_and_weak_comps_before_upside(self):
        listings = [listing(), listing(id="auction", formattedAddress="Auction St", price=90_000,
                                       latitude=41.2, remarks="Auction starting bid"),
                    listing(id="distant", formattedAddress="Distant St", price=90_000, latitude=41.4)]
        sales = [sale(i, 280_000) for i in range(1, 7)]
        sales += [sale(i, 900_000, latitude=41.2 + i / 1_000) for i in range(1, 7)]
        sales += [sale(i, 900_000, latitude=41.43 + i / 1_000, age=160 + i) for i in range(1, 4)]
        rows, _ = analyze(listings, sales, repair=20_000, holding=5_000)
        self.assertEqual(rows[0]["address"], "10 Subject St")
        self.assertEqual(rows[0]["category"], "Meets target provisionally")
        for risky in rows[1:]:
            self.assertGreater(risky["upside_net"], rows[0]["upside_net"])
            self.assertEqual(risky["category"], "Verification required")
        self.assertEqual(next(row for row in rows if row["address"] == "Distant St")["comparable_evidence_quality"], "weak")

    def test_conservative_profit_discount_and_completeness_prioritize_opportunities(self):
        listings = [listing(id="strong", formattedAddress="Complete St", price=105_000),
                    listing(id="incomplete", formattedAddress="A Incomplete St", price=105_000, remarks=None),
                    listing(id="higher-ask", formattedAddress="Higher Ask St", price=150_000)]
        rows, _ = analyze(listings, [sale(i, 220_000) for i in range(1, 7)])
        self.assertEqual([row["address"] for row in rows], ["Complete St", "A Incomplete St", "Higher Ask St"])
        self.assertGreater(rows[0]["risk_adjusted_score"], rows[1]["risk_adjusted_score"])
        self.assertGreater(rows[0]["downside_net"], rows[2]["downside_net"])
        self.assertLess(rows[0]["downside_required_seller_discount_pct"], rows[2]["downside_required_seller_discount_pct"])
        self.assertGreater(rows[2]["upside_net"], rows[2]["downside_net"])


class WholesaleScannerCompatibilityTest(unittest.TestCase):
    def scan(self, *, cache_miss=False, **fields):
        today = date.today()
        page = {"city": "Fixture", "state": "OH", "propertyType": "Single Family", "limit": 500}
        sold = [sale(i, day=today) for i in range(1, 6)]
        sold[0]["lastSaleDate"] += "T12:30:00Z"
        cached = {
            "listings/sale?" + urlencode(sorted({**page, "status": "Active"}.items())): [listing()],
            "properties?" + urlencode(sorted({**page, "saleDateRange": 180}.items())): sold,
        }
        if cache_miss:
            cached.clear()

        def table(name):
            query = Mock()

            def eq(column, value):
                if name == "wholesale_api_budget" and (column, value) == ("id", 1):
                    data = [{"used": 7, "live_enabled": True}]
                elif name == "wholesale_live_search_allowances" and column == "user_id":
                    data = [{"remaining": -1}]
                elif name == "wholesale_rentcast_cache" and column == "query":
                    data = [{"payload": cached[value]}] if value in cached else []
                else:
                    raise AssertionError((name, column))
                return Mock(execute=Mock(return_value=Mock(data=data)))

            query.select.return_value.eq.side_effect = eq
            return query

        database = Mock()
        database.table.side_effect = table
        app = FastAPI()
        app.include_router(wholesale_scanner_router.router)
        with patch.dict("os.environ", {"PI_CLOUD_WHOLESALE_SCANNER": "1"}), \
                patch.object(wholesale_scanner_router, "require_permission") as permission, \
                patch.object(wholesale_scanner_router, "service_supabase", database), \
                patch.object(wholesale_rentcast, "service_supabase", database), \
                patch.object(wholesale_rentcast, "build_opener", side_effect=AssertionError("external request")) as opener:
            result = TestClient(app).post("/wholesale-scanner/scan", json={"city": "Fixture", "state": "oh", **fields})
        self.assertEqual([c.args for c in permission.call_args_list], [("analysis.read",), ("analysis.manage",)])
        database.rpc.assert_not_called()
        opener.assert_not_called()
        return result

    def test_cache_hit_keeps_old_api_fields_and_adds_v4_metadata(self):
        response = self.scan()
        self.assertEqual(response.status_code, 200, response.text)
        data = response.json()
        self.assertEqual((data["city"], data["state"], data["listing_count"], data["sold_count"], data["screened"]),
                         ("Fixture", "OH", 1, 5, 1))
        self.assertEqual(data["budget"], {"reserved": 7, "cap": 45, "remaining": 38, "live_enabled": True, "live_searches_remaining": None, "scan_allowed": True})
        self.assertEqual(data["requests_made"], 0)
        self.assertEqual(data["valuation_type"], "provisional market-value proxy; not verified ARV")
        self.assertEqual(data["coverage"], "one Supabase cached page per endpoint")
        self.assertEqual(data["valuation_engine_version"], "4.0")
        row = data["rows"][0]
        self.assertTrue(set("""
            address asking_price sqft days_on_market sold_comp_count market_value_proxy verified_arv rehab_assumption
            buyer_purchase_closing_estimate buyer_resale_cost_estimate buyer_max_price_proxy
            max_seller_offer_for_target_fee net_assignment_at_asking_proxy net_margin_at_asking_pct
            required_seller_discount_pct downside_net upside_net downside_max_seller_offer comp_quality
            excluded_grouped_sales flags status gross_assignment_spread_at_asking wholesaler_expenses target_net_income
            required_seller_discount_dollars category listing_search_url
        """.split()).issubset(row))
        self.assertEqual(row["market_value_proxy"], row["market_value_base"])
        self.assertEqual(row["valuation_engine_version"], "4.0")
        self.assertTrue(set("subject comp_address sale_price sale_date sqft distance_miles condition source source_id"
                            .split()).issubset(data["comparables"][0]))
        self.assertTrue(data["comparables"][0]["sale_date"].endswith("T12:30:00Z"))
        self.assertAlmostEqual(sum(comp["valuation_weight"] for comp in data["comparables"]), 1)

    def test_automatic_repair_and_no_minimum_income_in_cached_route(self):
        response = self.scan(auto_repair=True, target_fee=0, allow_live=False)
        self.assertEqual(response.status_code, 200, response.text)
        data = response.json()
        self.assertEqual(data["requests_made"], 0)
        self.assertEqual(data["budget"]["remaining"], 38)
        self.assertEqual(data["underwriting_inputs"]["target_fee"], 0)
        self.assertTrue(data["underwriting_inputs"]["auto_repair"])
        self.assertEqual(data["rows"][0]["rehab_estimate_basis"], "automatic_screening_allowance")

    def test_cache_miss_without_consent_never_reserves_or_contacts_provider(self):
        response = self.scan(cache_miss=True)
        self.assertEqual(response.status_code, 409)
        self.assertIn("Live search approval required", response.json()["detail"])
