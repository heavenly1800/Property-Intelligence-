import assert from "node:assert/strict";
import test from "node:test";
import { acquisitionCounts, acquisitionResults, assessAcquisition, defaultExclusions, researchNote,
  researchReadiness, researchTopics } from "../src/pages/wholesaleAcquisitionModel.ts";
import { defaultFilters, resultPage, selectOpportunities } from "../src/pages/wholesaleMarketModel.ts";

const clean = {
  address: "10 Main St", property_type: "Single Family", asking_price: 98_000, market_value_proxy: 180_000,
  comparable_evidence_quality: "strong", downside_target_met: true, listing_anomalies: [],
  optimization: { classification: "Target achieved provisionally", target: 10_000,
    thresholds: { seller_discount_pct: { value: 0 } } },
  acquisition_evidence: { transactions: [], price_warnings: [], indicators: [], remarks_available: true,
    price_history_available: false },
};
const signal = (kind, certainty = "reported", source = "source field") => ({ kind, certainty, source, observation: kind });
const withSignals = (...transactions) => ({ ...clean, acquisition_evidence: { ...clean.acquisition_evidence, transactions } });

test("strategy exclusions never become assertions about legal eligibility", () => {
  assert.equal(assessAcquisition(withSignals(signal("traditional"))).view, "recommended");
  for (const kind of ["reo", "foreclosure", "auction", "sheriff", "tax", "short_sale", "fractional"]) {
    const row = withSignals(signal(kind));
    assert.equal(assessAcquisition(row).view, "excluded");
    assert.equal(assessAcquisition(row, defaultExclusions.filter(item => item !== kind)).view, "verification");
  }
  assert.equal(assessAcquisition({ ...clean, property_type: "Vacant land" }).view, "excluded");
  assert.equal(assessAcquisition(withSignals(signal("non_assignable", "explicit")), []).eligibility,
    "Confirmed incompatible transaction terms");
});

test("negation, conflicting fields and pre-foreclosure stay separate", () => {
  assert.equal(assessAcquisition(withSignals(signal("auction", "negated", "listing remarks"))).view, "recommended");
  for (const entries of [[signal("auction", "uncertain")], [signal("pre_foreclosure")],
    [signal("reo"), signal("traditional")], [signal("assignable"), signal("non_assignable")],
    [signal("auction"), signal("auction", "negated")]]) {
    assert.equal(assessAcquisition(withSignals(...entries)).view, "verification");
  }
  assert.equal(assessAcquisition({ ...clean, acquisition_evidence: undefined }).eligibility, "Insufficient information");
});

test("price bounds, evidence warnings, and views narrow results without changing rank or input", () => {
  const rows = [clean,
    { ...clean, address: "11 Main St", asking_price: 5_888, listing_anomalies: ["extreme asking price; verify full purchase price"] },
    { ...clean, address: "12 Main St", comparable_evidence_quality: "weak" },
    { ...clean, address: "13 Main St", downside_target_met: false }, { ...withSignals(signal("reo")), address: "14 Main St" }];
  assert.deepEqual(acquisitionCounts(rows, 0, 100_000, defaultExclusions),
    { screened: 5, priceFiltered: 0, recommended: 1, verification: 2, excluded: 1, research: 1 });
  assert.equal(acquisitionResults(rows, 0, 100_000, defaultExclusions, "verification").length, 2);
  assert.equal(acquisitionResults(rows, 10_000, 100_000, defaultExclusions, "verification").length, 1);
  assert.equal(acquisitionResults(rows, 100_000, 50_000, defaultExclusions, "all").length, 0);
  assert.deepEqual(acquisitionResults(rows, 0, 100_000, defaultExclusions, "recommended"), [clean]);
  const market = Array.from({ length: 500 }, (_, index) => ({ ...clean, address: `${index} Main St` }));
  const visible = selectOpportunities(acquisitionResults(market, 90_000, 100_000, defaultExclusions, "recommended"), defaultFilters);
  assert.equal(resultPage(visible, 41).items.length, 8);
  assert.deepEqual(visible, market);
});

test("research notes retain attributed findings and outreach needs verified evidence", () => {
  const assessment = assessAcquisition(clean);
  assert.equal(researchReadiness(assessment, {}), "Potential acquisition lead");
  const draft = { "Full purchase price": { status: "Verified by user", finding: "Confirmed full list price", reference: "Listing sheet" } };
  assert.match(researchNote(draft), /Full purchase price \| Verified by user \| Confirmed full list price \| Listing sheet/);
  assert.equal(researchReadiness(assessment, draft), "Due diligence in progress");
  const verified = Object.fromEntries(researchTopics.map(topic =>
    [topic, { status: "Verified by user", finding: "", reference: "Evidence reference" }]));
  assert.equal(researchReadiness(assessment, verified), "Ready for seller outreach");
  assert.notEqual(researchReadiness(assessAcquisition(withSignals(signal("auction"))), verified), "Ready for seller outreach");
});

test("listed negotiation can qualify below ask without hiding pricing or evidence warnings", () => {
  const status = "Potential negotiation opportunity within configured constraints";
  const strategy = { mode: "listed_assignment", status, reference_status: "recent_cached", required_seller_discount_pct: 16 };
  const row = { ...clean, downside_target_met: false, downside_net: -1500,
    strategy_analysis: { central: strategy, conservative: strategy } };
  const flagged = { ...row, address: "Auction example", listing_anomalies: ["extreme asking price"],
    strategy_analysis: { ...row.strategy_analysis, central: { ...strategy, required_seller_discount_pct: 0 } } };
  const stale = { ...row, strategy_analysis: { ...row.strategy_analysis, central: { ...strategy, reference_status: "stale" } } };
  assert.equal(assessAcquisition(row).view, "recommended");
  assert.equal(assessAcquisition(flagged).view, "verification");
  assert.equal(assessAcquisition(stale).view, "verification");
  assert.deepEqual(selectOpportunities([flagged, row, clean], { ...defaultFilters, strategy: status, sort: "negotiation" }), [row, flagged]);
});
