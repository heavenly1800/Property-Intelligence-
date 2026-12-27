import unittest
import json
from time import perf_counter
from unittest.mock import patch

from app.services.wholesale_listing_evidence import listing_evidence
from test_wholesale_valuation_v4 import analyze, listing, sale


def evaluate(raw, *, price=100_000, value=150_000, days=12):
    evidence, flags = listing_evidence(raw, price=price, market_value=value, days_on_market=days)
    return {(signal["kind"], signal["certainty"]) for signal in evidence["transactions"]}, evidence, flags


class ListingEvidenceTest(unittest.TestCase):
    def test_structured_sale_types_and_boolean_indicators(self):
        for raw, kind in [
            ({"transactionType": "Traditional sale"}, "traditional"), ({"isREO": True}, "reo"),
            ({"saleType": "Bank-owned"}, "reo"), ({"saleType": "Completed foreclosure"}, "foreclosure"),
            ({"saleType": "Pre-foreclosure"}, "pre_foreclosure"), ({"saleType": "Auction"}, "auction"),
            ({"saleType": "Sheriff's sale"}, "sheriff"), ({"saleType": "Tax sale"}, "tax"),
            ({"saleType": "Short sale"}, "short_sale"), ({"saleType": "Fractional ownership"}, "fractional"),
            ({"assignable": False}, "non_assignable"),
        ]:
            with self.subTest(raw=raw):
                self.assertIn((kind, "reported"), evaluate(raw)[0])

    def test_negation_ambiguity_and_conflicting_sources(self):
        signals, _, flags = evaluate({"isAuction": True, "remarks": "Not an auction. Not in foreclosure."})
        self.assertEqual(signals, {("auction", "reported"), ("auction", "negated"), ("foreclosure_unspecified", "negated")})
        self.assertFalse(flags)
        signals, _, _ = evaluate({"remarks": "Possible auction. Pre-foreclosure. Assignment is not permitted."})
        self.assertEqual(signals, {("auction", "uncertain"), ("pre_foreclosure", "explicit"), ("non_assignable", "explicit")})
        self.assertIn(("foreclosure_unspecified", "uncertain"), evaluate({"remarks": "In foreclosure."})[0])
        self.assertFalse(evaluate({"remarks": "No assignment fees. Non-assignable loan."})[0])

    def test_price_anomalies_do_not_assert_ownership(self):
        signals, evidence, flags = evaluate({"remarks": "Asking price is the down payment. Land only. Partial ownership."},
                                           price=5_888)
        self.assertEqual(signals, {("fractional", "explicit")})
        self.assertIn("down payment advertised", evidence["price_warnings"])
        self.assertIn("land-only sale", evidence["price_warnings"])
        self.assertIn("partial ownership advertised", evidence["price_warnings"])
        self.assertTrue(flags[0].startswith("extreme asking price"))
        signals, _, _ = evaluate({}, price=5_888)
        self.assertFalse(signals)
        self.assertIn("monthly payment advertised", evaluate({"remarks": "Price shown is the monthly payment"})[1]["price_warnings"])
        self.assertIn("full purchase price unclear", evaluate({"remarks": "Contact agent for full price"})[1]["price_warnings"])

    def test_rentcast_listing_type_preserves_source_and_uncertainty(self):
        for raw, kind in (("Standard", "traditional"), ("Foreclosure", "foreclosure_unspecified"),
                          ("New Construction", "new_construction"), ("Short Sale", "short_sale")):
            signals, evidence, _ = evaluate({"listingType": raw})
            self.assertEqual(signals, {(kind, "reported")})
            self.assertEqual(evidence["provider_listing_type"], raw)
            self.assertEqual(evidence["transactions"][0]["source"], "RentCast listingType")
            self.assertFalse(evidence["remarks_available"])
        signals, evidence, _ = evaluate({"listingType": "Unrecognized"})
        self.assertFalse(signals)
        self.assertEqual(evidence["provider_listing_type"], "Unrecognized")
        signals, _, _ = evaluate({"listingType": "Foreclosure", "remarks": "Not in foreclosure."})
        self.assertEqual(signals, {("foreclosure_unspecified", "reported"), ("foreclosure_unspecified", "negated")})

    def test_research_observations_and_price_history_are_attributed(self):
        _, evidence, _ = evaluate({
            "remarks": "Motivated seller. Bring offers. Property is vacant. Fixer-upper. Estate sale. Back on market.",
            "history": {"2026-01-01": {"event": "Sale Listing", "price": 120_000},
                        "2026-01-20": {"event": "Price Change", "price": 100_000}},
        }, days=105)
        indicators = {item["kind"]: item["source"] for item in evidence["indicators"]}
        self.assertEqual(indicators["price_reduction"], "listing price history")
        self.assertEqual(indicators["market_exposure"], "days on market")
        for kind in ("motivated_seller", "offers_requested", "vacancy", "condition", "estate_sale", "back_on_market"):
            self.assertEqual(indicators[kind], "listing remarks")
        _, missing, _ = evaluate({"history": {"2026-99-99": {"event": "Price Change", "price": 1}}})
        self.assertFalse(missing["remarks_available"])
        self.assertFalse(missing["price_history_available"])

    def test_410_listing_batch_preserves_financial_results(self):
        sales = [sale(index, 280_000) for index in range(1, 7)]
        raw = [listing(id=f"listing-{i}", formattedAddress=f"{i} Fixture St", price=100_000,
                       remarks="Traditional sale. Bring offers.") for i in range(410)]
        raw[-1]["saleType"] = "Bank-owned"
        started = perf_counter()
        rows, _ = analyze(raw, sales)
        elapsed = perf_counter() - started
        self.assertEqual(len(rows), 410)
        self.assertEqual(len({row["net_assignment_at_asking_proxy"] for row in rows}), 1)
        self.assertTrue(any(row["downside_target_met"] for row in rows))
        self.assertTrue(any(any(signal["kind"] == "reo" for signal in row["acquisition_evidence"]["transactions"])
                            for row in rows))
        print(f"\n410 synthetic listings with valuation, underwriting and evidence: {elapsed:.3f}s")
        self.assertLess(elapsed, 5)


class AuctionScreenTest(unittest.TestCase):
    def test_documented_auction_overrides_generic_standard_label(self):
        key = "42 fixture ave example oh 43611"
        review = {key: {"status":"auction","source":"https://auction.example/detail","observation":"Minimum bid, not asking price."}}
        with patch.dict("os.environ", {"WHOLESALE_SALE_METHOD_REVIEWS": json.dumps(review)}):
            _, evidence, _ = evaluate({"formattedAddress": "42 Fixture Avenue, Example, Ohio 43611", "listingType": "Standard"})
            self.assertEqual(evidence["auction_screen"]["status"], "auction")
            self.assertEqual(evidence["auction_screen"]["source"], "https://auction.example/detail")

    def test_missing_terms_and_generic_standard_never_clear(self):
        for raw in ({}, {"listingType":"Standard"}, {"remarks":"Showings by appointment"}, {"listingAgent":{"name":"Agent"}}):
            self.assertEqual(evaluate(raw)[1]["auction_screen"]["status"], "unverified")

    def test_named_contacts_support_likely_but_not_verified_sale(self):
        for raw in (
            {"listingType": "Standard", "listingAgent": {"name": "Alex Fixture"}},
            {"listingOffice": {"name": "Fixture Realty"}},
            {"ownerName": "Morgan Fixture"},
            {"listingOwner": {"name": "Morgan Fixture"}},
        ):
            with self.subTest(raw=raw):
                self.assertEqual(evaluate(raw)[1]["auction_screen"]["status"], "likely_non_auction")
        for raw in (
            {"listingAgent": {"email": "agent@example.test"}},
            {"listingAgent": {"name": "Unknown"}},
            {"listingOffice": {"name": "Fixture Auction Company"}},
            {"listingAgent": {"name": "Alex Fixture"}, "listingType": "Foreclosure"},
            {"listingAgent": {"name": "Alex Fixture"}, "remarks": "Pre-foreclosure"},
            {"listingAgent": {"name": "Alex Fixture"}, "remarks": "Foreclosure property available"},
            {"listingAgent": {"name": "Alex Fixture"}, "remarks": "Price shown is the down payment"},
            {"listingAgent": {"name": "Alex Fixture"}, "isAuction": True},
        ):
            with self.subTest(raw=raw):
                self.assertIn(evaluate(raw)[1]["auction_screen"]["status"], {"unverified", "auction"})
        self.assertEqual(evaluate({"listingAgent": {"name": "Alex Fixture"}, "isAuction": False})[1]["auction_screen"]["status"], "non_auction_reported")

    def test_structured_and_text_auction_indicators_override_nonauction_claims(self):
        for raw in ({"listingType":"Auction"}, {"priceType":"Minimum Bid"}, {"remarks":"Minimum bid $100,000"},
                    {"remarks":"Opening bid $98,000"}, {"isAuction":True}, {"remarks":"Buyer’s premium 10%"},
                    {"isAuction":False,"remarks":"Possible auction"}, {"isAuction":False,"remarks":"Bidding ends tomorrow"}):
            with self.subTest(raw=raw):
                self.assertEqual(evaluate(raw)[1]["auction_screen"]["status"], "auction")

    def test_explicit_nonauction_evidence(self):
        for raw in ({"isAuction":False}, {"saleType":"Traditional sale"}, {"remarks":"This is not an auction."}):
            self.assertEqual(evaluate(raw)[1]["auction_screen"]["status"], "non_auction_reported")

    def test_independently_reviewed_regular_sale_is_exact_price_and_expiry_bound(self):
        raw = {"formattedAddress": "21 Fixture Drive, Example, OH 43611", "listingType": "Standard"}
        review = {"21 fixture dr example oh 43611": {"status":"non_auction_reported","source":"https://broker.example/listing","observation":"Active, cash or conventional", "price":94500,"checked_on":"2026-12-27","expires_on":"2027-01-03"}}
        from datetime import datetime, timezone
        with patch("app.services.wholesale_listing_evidence.datetime") as clock, patch.dict("os.environ", {"WHOLESALE_SALE_METHOD_REVIEWS":json.dumps(review)}):
            clock.now.return_value = datetime(2026, 12, 27, tzinfo=timezone.utc)
            self.assertEqual(evaluate(raw, price=94500)[1]["auction_screen"]["status"], "non_auction_reported")
            self.assertEqual(evaluate(raw, price=94501)[1]["auction_screen"]["status"], "unverified")
            self.assertEqual(evaluate({**raw,"isAuction":True}, price=94500)[1]["auction_screen"]["status"], "auction")
            clock.now.return_value = datetime(2027, 1, 4, tzinfo=timezone.utc)
            self.assertEqual(evaluate(raw, price=94500)[1]["auction_screen"]["status"], "unverified")

class AvailabilityScreenTest(unittest.TestCase):
    def test_reviewed_removal_overrules_active_named_contact_and_nonauction(self):
        review = {"42 fixture ave example oh 43611": {
            "status": "unavailable", "source": "https://broker.example/property",
            "observation": "Source recorded listing removed.", "checked_on": "2026-12-27"}}
        raw = {"formattedAddress": "42 Fixture Avenue, Example, OH 43611", "status":"Active",
               "listingAgent":{"name":"Fixture Realty"}, "isAuction":False}
        with patch.dict("os.environ", {"WHOLESALE_LISTING_AVAILABILITY_REVIEWS": json.dumps(review)}):
            self.assertEqual(evaluate(raw)[1]["auction_screen"]["status"], "unavailable")
            self.assertEqual(evaluate({**raw,"formattedAddress":"43 Fixture Avenue, Example, OH 43611"})[1]["auction_screen"]["status"], "non_auction_reported")
            self.assertEqual(evaluate({**raw,"isAuction":True})[1]["auction_screen"]["status"], "auction")

    def test_inactive_structured_status_and_latest_listing_history(self):
        raw = {"status":"Active","isAuction":False}
        for status in ("Off Market", "Pending", "Sold", "Withdrawn", "Expired", "Canceled"):
            self.assertEqual(evaluate({**raw,"listingStatus":status})[1]["auction_screen"]["status"], "unavailable")
        history = {"2026-01-01":{"event":"Sale Listing"},"2026-01-10":{"event":"Listing removed"}}
        self.assertEqual(evaluate({**raw,"history":history})[1]["auction_screen"]["status"], "unavailable")
        history["2026-01-20"]={"event":"Listed for sale"}
        self.assertEqual(evaluate({**raw,"history":history})[1]["auction_screen"]["status"], "non_auction_reported")
        self.assertEqual(evaluate({**raw,"history":{"2026-01-01":{"event":"Sold"},"2026-01-02":{"event":"Sale Listing"}}})[1]["auction_screen"]["status"], "non_auction_reported")

    def test_invalid_review_config_fails_closed(self):
        with patch.dict("os.environ", {"WHOLESALE_LISTING_AVAILABILITY_REVIEWS": "not-json"}):
            self.assertEqual(evaluate({"isAuction":False})[1]["auction_screen"]["status"], "unverified")
