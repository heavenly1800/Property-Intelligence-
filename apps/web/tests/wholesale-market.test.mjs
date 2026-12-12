import assert from "node:assert/strict";
import test from "node:test";
import { matchPath } from "react-router-dom";
import { canManageAcquisition, crmPropertyPath, safeListingLink, savedAnalysisPath, savedAnalysisPattern } from "../src/pages/wholesaleAnalysisModel.ts";
import { defaultFilters, resultPage, resultState, selectOpportunities, summarizeMarket } from "../src/pages/wholesaleMarketModel.ts";

const deals = [
  { property_id: "a", address: "22 Main St", category: "Meets target provisionally", asking_price: 108000,
    market_value_proxy: 210000, downside_net: 14000, net_assignment_at_asking_proxy: 22000,
    comparable_evidence_score: 90, comparable_evidence_quality: "strong", required_seller_discount_pct: 0,
    days_on_market: 30, flags: "" },
  { property_id: "b", address: "3 Oak Ave", category: "Verification required", asking_price: 90000,
    market_value_proxy: 180000, downside_net: 5000, net_assignment_at_asking_proxy: 30000,
    comparable_evidence_score: 30, comparable_evidence_quality: "weak", required_seller_discount_pct: 6,
    days_on_market: 120, flags: "listing text: auction" },
  { property_id: "c", address: "7 Elm St", category: "Insufficient evidence", asking_price: 60000,
    market_value_proxy: null, downside_net: null, net_assignment_at_asking_proxy: null,
    comparable_evidence_score: 0, comparable_evidence_quality: "insufficient", required_seller_discount_pct: null,
    days_on_market: null, flags: "listing remarks unavailable" },
  { property_id: "d", address: "10 Main St", category: "Negotiation candidate", asking_price: 125000,
    market_value_proxy: 199000, downside_net: -4000, net_assignment_at_asking_proxy: 7000,
    comparable_evidence_score: 67, comparable_evidence_quality: "moderate", required_seller_discount_pct: 16, days_on_market: 42,
    flags: "" },
  { property_id: "e", address: "19 Main St", category: "Not viable under assumptions", asking_price: 150000,
    market_value_proxy: 151000, downside_net: -35000, net_assignment_at_asking_proxy: -16000,
    comparable_evidence_score: 64, comparable_evidence_quality: "moderate", required_seller_discount_pct: 50, days_on_market: 54,
    flags: "limited comparable evidence" },
];

const snapshot = { rows: deals, listing_count: 11, screened: 5, budget: { remaining: 34 } };

function ids(rows) {
  return rows.map(row => row.property_id);
}

test("default ranking and the original market snapshot survive every view sort", () => {
  assert.deepEqual(ids(selectOpportunities(deals, defaultFilters)), ["a", "b", "c", "d", "e"]);
  for (const [sort, expected] of Object.entries({
    central: ["b", "a", "d", "e", "c"], downside: ["a", "b", "d", "e", "c"],
    evidence: ["a", "d", "e", "b", "c"], asking: ["c", "b", "a", "d", "e"],
    discount: ["a", "b", "d", "e", "c"], days: ["b", "e", "d", "a", "c"],
    risk: ["b", "a", "c", "d", "e"], address: ["b", "c", "d", "e", "a"],
  })) assert.deepEqual(ids(selectOpportunities(deals, { ...defaultFilters, sort })), expected, sort);
  assert.deepEqual(ids(snapshot.rows), ["a", "b", "c", "d", "e"]);
});

test("filters combine evidence, address, deal classification, and verification flags", () => {
  assert.deepEqual(ids(selectOpportunities(deals, { ...defaultFilters, address: " main ", evidence: "moderate", risk: "other" })), ["d", "e"]);
  assert.deepEqual(ids(selectOpportunities(deals, { ...defaultFilters, category: "Verification required", risk: "review" })), ["b"]);
  assert.deepEqual(selectOpportunities(deals, { ...defaultFilters, evidence: "strong", risk: "review" }), []);
});

test("optimization filters and sorts preserve risk flags and paginate a large market", () => {
  const rows = Array.from({ length: 410 }, (_, index) => ({
    ...deals[index === 409 ? 1 : 0], property_id: String(index),
    optimization: { classification: "Near target", characteristics: ["Potentially salvageable"],
      flexibility: index, criteria: { net_income: { shortfall: 410 - index } } },
  }));
  const filtered = selectOpportunities(rows, { ...defaultFilters, optimization: "Potentially salvageable", sort: "shortfall" });
  assert.equal(filtered.length, 410);
  assert.equal(filtered[0].property_id, "408");
  assert.equal(filtered.at(-1).property_id, "409");
  assert.equal(resultPage(filtered, 0).items.length, 12);
  assert.equal(rows[0].property_id, "0");
});

test("summary counts come from the entire scan and budget", () => {
  assert.deepEqual(summarizeMarket(snapshot), { retrieved: 11, screened: 5, sufficient: 4, meetsTarget: 1,
    verification: 1, negotiation: 1, notViable: 1, remaining: 34 });
});

test("first search, provider error, loading, and independent empty states", () => {
  assert.equal(resultState(null, false, "", 0), "unsearched");
  assert.equal(resultState(null, false, "Cache unavailable", 0), "error");
  assert.equal(resultState(snapshot, true, "", 5), "loading");
  assert.equal(resultState({ ...snapshot, rows: [] }, false, "", 0), "empty-market");
  assert.equal(resultState(snapshot, false, "", 0), "empty-filter");
  assert.equal(resultState(snapshot, false, "Previous market still available", 5), "results");
  assert.deepEqual(ids(resultPage(deals, 99, 2).items), ["e"]);
  assert.deepEqual(ids(resultPage(deals, -3, 2).items), ["a", "b"]);
});

test("CRM destinations use saved identity and saving affordances require acquisition roles", () => {
  assert.equal(matchPath(savedAnalysisPattern, savedAnalysisPath("PROP-WH-A")).params.crmId, "PROP-WH-A");
  assert.equal(crmPropertyPath("manual property"), "/properties/manual%20property?tab=Acquisition");
  assert.equal(canManageAcquisition("acquisitions_manager"), true);
  assert.equal(canManageAcquisition("analyst"), false);
  assert.equal(canManageAcquisition("viewer"), false);
  assert.equal(canManageAcquisition(null), false);
});

test("imported and saved listing URLs cannot execute scripts or contain inline credentials", () => {
  assert.equal(safeListingLink("javascript:alert(1)"), null);
  assert.equal(safeListingLink("data:text/html,<script>"), null);
  assert.equal(safeListingLink("https://user:password@example.test"), null);
  assert.equal(safeListingLink("https://example.test/listing"), "https://example.test/listing");
});
