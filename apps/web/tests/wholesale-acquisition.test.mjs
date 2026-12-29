import assert from "node:assert/strict";
import test from "node:test";
import { acquisitionCounts, acquisitionResults, assessAcquisition, defaultExclusions, researchNote,
  researchReadiness, researchTopics } from "../src/pages/wholesaleAcquisitionModel.ts";
import { defaultFilters, resultPage, selectOpportunities, summarizeListedStrategy } from "../src/pages/wholesaleMarketModel.ts";
import { filterSaved, savedStrategy } from "../src/pages/savedOpportunitiesModel.ts";

test("saved opportunity filters compose and legacy snapshots keep their strategy", () => {
  const older = { property_id: "legacy", updated_at: "2026-12-10T09:00:00Z", strategy: null,
    property: { address: "10 Oak", city: "Toledo", state: "OH" } };
  const recent = { ...older, property_id: "listed", updated_at: "2026-12-11T09:00:00Z", strategy: "listed_assignment" };
  const other = { ...recent, property_id: "other", property: { address: "22 Oak", city: "Cleveland", state: "OH" } };
  assert.equal(savedStrategy(older), "Legacy investor-value assignment");
  assert.deepEqual(filterSaved([older, recent, other], "oak", "Toledo, OH", "", true), [recent, older]);
  assert.deepEqual(filterSaved([recent, older, other], " OAK ", "", "", false), [older, recent, other]);
  assert.deepEqual(filterSaved([older, recent, other], "10", "Toledo, OH", savedStrategy(recent), true), [recent]);
  assert.deepEqual(filterSaved([older], "missing", "", "", true), []);
});

const clean = {
  address: "10 Main St", listing_last_seen_at:new Date().toISOString(), property_type: "Single Family", asking_price: 98_000, market_value_proxy: 180_000,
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
    assert.equal(assessAcquisition(row, defaultExclusions.filter(item => item !== kind)).view, ["auction", "sheriff", "tax"].includes(kind) ? "excluded" : "verification");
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
    assert.equal(assessAcquisition(withSignals(...entries)).view, entries.some(entry => entry.kind === "auction" && entry.certainty !== "negated") ? "excluded" : "verification");
  }
  assert.equal(assessAcquisition({ ...clean, acquisition_evidence: undefined }).eligibility, "Insufficient information");
});

test("price bounds, evidence warnings, and views narrow results without changing rank or input", () => {
  const rows = [clean,
    { ...clean, address: "11 Main St", asking_price: 5_888, listing_anomalies: ["extreme asking price; verify full purchase price"] },
    { ...clean, address: "12 Main St", comparable_evidence_quality: "weak" },
    { ...clean, address: "13 Main St", downside_target_met: false }, { ...withSignals(signal("reo")), address: "14 Main St" }];
  assert.deepEqual(acquisitionCounts(rows, 0, 100_000, defaultExclusions),
    { screened: 5, priceFiltered: 0, recommended: 1, verification: 2, excluded: 1, research: 1, candidates: 3 });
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
  const draft = { "Full purchase price": { status: "Verified by user", reviewed_on:new Date().toISOString().slice(0,10), finding: "Confirmed full list price", reference: "Listing sheet" } };
  assert.match(researchNote(draft), /Full purchase price \| Verified by user \| Confirmed full list price \| Listing sheet/);
  assert.equal(researchReadiness(assessment, draft), "Due diligence in progress");
  const incomplete = Object.fromEntries(researchTopics.map(topic =>
    [topic, { status: "Verified by user", reviewed_on:new Date().toISOString().slice(0,10), finding: "", reference: "Evidence reference" }]));
  assert.equal(researchReadiness(assessment, incomplete), "Due diligence in progress");
  const verified = Object.fromEntries(researchTopics.map(topic =>
    [topic, { status: "Verified by user", reviewed_on:new Date().toISOString().slice(0,10), finding: "Reviewed finding", reference: "Evidence reference" }]));
  assert.equal(researchReadiness(assessment, verified), "Research recorded; review before seller outreach");
  assert.notEqual(researchReadiness(assessAcquisition(withSignals(signal("auction"))), verified), "Research recorded; review before seller outreach");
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

test("provider listing classification can support eligibility without remarks", () => {
  const fromProvider = (raw, ...transactions) => ({
    ...clean, acquisition_evidence: { ...clean.acquisition_evidence, remarks_available: false,
      provider_listing_type: raw, transactions },
  });
  const regular = fromProvider("Standard", signal("traditional", "reported", "RentCast listingType"));
  assert.equal(assessAcquisition(regular).view, "recommended");
  const foreclosure = fromProvider("Foreclosure", signal("foreclosure_unspecified", "reported", "RentCast listingType"));
  assert.equal(assessAcquisition(foreclosure).view, "excluded");
  assert.equal(assessAcquisition(foreclosure, []).view, "verification");
  assert.equal(assessAcquisition({ ...foreclosure, acquisition_evidence: { ...foreclosure.acquisition_evidence,
    transactions: [...foreclosure.acquisition_evidence.transactions, signal("foreclosure_unspecified", "negated")] } }).view, "verification");
  assert.equal(assessAcquisition(fromProvider("New Construction", signal("new_construction"))).eligibility, "Insufficient information");
  assert.equal(assessAcquisition(fromProvider("Short Sale", signal("short_sale"))).view, "excluded");
  assert.equal(assessAcquisition(fromProvider("Other")).view, "verification");
});

test("research and independent filters expose financial paths without allowing weak or impossible recommendations", () => {
  const feasible = "Potential negotiation opportunity within configured constraints";
  const impossible = "Mathematically impossible under selected strategy";
  const common = {mode: "listed_assignment", reference_status: "recent_cached", status: feasible};
  const row = (address, central, conservative, extra = {}) => ({
    ...clean, address, ...extra, strategy_analysis: { central: {...common, ...central}, conservative: {...common, ...conservative} },
  });
  const good = row("1 st", {}, {});
  const weak = row("2 st", {}, {}, { comparable_evidence_quality: "weak", listing_anomalies: ["listing text: fire damage"] });
  const centralOnly = row("3 st", {}, { status: "Negotiation exceeding preferred discount limits" });
  const stale = row("4 st", { reference_status: "stale", status: "Requires listing or valuation verification",
    within_seller_preference: true }, {});
  const blocked = row("5 st", { status: impossible }, { status: impossible }, { market_value_proxy: null });
  const noValue = { ...clean, address: "6 st", market_value_proxy: null,
    strategy_analysis: { central: {...common, status: "Requires listing or valuation verification"} } };
  const rows = [good, weak, centralOnly, stale, blocked, noValue];
  assert.deepEqual(acquisitionResults(rows, 0, 200_000, defaultExclusions, "recommended"), [good]);
  assert.deepEqual(acquisitionResults(rows, 0, 200_000, defaultExclusions, "candidates"), [weak, centralOnly, stale]);
  assert.deepEqual(selectOpportunities(rows, { ...defaultFilters, strategy: feasible, strategyBand: "both",
    eligibility: "Provisionally eligible", verification: "required", anomaly: "flagged", evidence: "weak" }), [weak]);
  const summary = summarizeListedStrategy(rows);
  assert.equal(summary.central[feasible], 4);
  assert.equal(summary.central[impossible], 1);
  assert.equal(summarizeListedStrategy([{ ...blocked, strategy_analysis: {
    central: blocked.strategy_analysis.central } }]).conservative[impossible], 1);
  assert.equal(summary.central["Insufficient valuation evidence"], 1);
  assert.equal(summary.both, 3);
  for (const band of ["central", "conservative"]) {
    assert.equal(Object.values(summary[band]).reduce((a, b) => a + b, 0), rows.length);
  }
});

test("diligence auto-checks require explicit verification, a finding and evidence source", async () => {
  const { autoDiligenceChecks, syncDiligenceChecks, diligenceItems, diligenceChecklist } =
    await import("../src/pages/wholesaleAcquisitionModel.ts");
  const verified = {status:"Verified by user",reviewed_on:new Date().toISOString().slice(0,10),finding:"Confirmed from actual source",reference:"Source reference"};
  const availability = "Verify listing availability";
  const ownership = "Verify ownership and title";
  const oldManual = "Confirm transaction expenses";
  const partial = {"Listing identity and status": {...verified, status:"Unverified"}};
  assert.deepEqual(autoDiligenceChecks(partial), []);
  assert.deepEqual(autoDiligenceChecks({"Listing identity and status": {...verified, reference:" "}}), []);
  assert.deepEqual(autoDiligenceChecks({"Listing identity and status": {...verified, finding:" "}}), []);
  const complete = {"Listing identity and status": verified};
  assert.deepEqual(autoDiligenceChecks(complete), [availability]);
  assert.deepEqual(syncDiligenceChecks(partial, complete, [oldManual]), [availability, oldManual]);
  assert.deepEqual(syncDiligenceChecks(complete, partial, [availability, oldManual]), [oldManual]);
  const one = {...complete, "Ownership and seller authority": verified};
  assert.ok(!autoDiligenceChecks(one).includes(ownership));
  const both = {...one, "Title and liens": verified};
  assert.ok(autoDiligenceChecks(both).includes(ownership));
  assert.deepEqual(autoDiligenceChecks(Object.fromEntries(
    Object.values(diligenceChecklist).flat().map(topic => [topic, verified])
  )), diligenceItems);
  assert.equal(diligenceItems.length, 9);
});

test("conflicting research removes a prior check and never completes a grouped item", async () => {
  const { syncDiligenceChecks, diligenceHasConflict } = await import("../src/pages/wholesaleAcquisitionModel.ts");
  const item = "Verify ownership and title";
  const conflict = {"Title and liens": {status:"Conflicting evidence",finding:"Title report differs",reference:"Title report"} };
  assert.equal(diligenceHasConflict(conflict,item),true);
  assert.deepEqual(syncDiligenceChecks({}, conflict, [item,"Review comparable sales"]),["Review comparable sales"]);
});

test("old undated checks remain historical; edited verified fields require new date and review",async()=>{
 const {researchEntryComplete,currentResearchComplete,effectiveDiligenceChecks,editResearchEntry,syncDiligenceChecks,researchReviewDetail}=await import("../src/pages/wholesaleAcquisitionModel.ts");
 const topic="Listing identity and status",item="Verify listing availability";
 const today="2026-12-28",dated={status:"Verified by user",finding:"Reviewed source",reference:"Fixture",reviewed_on:"2026-12-27"};
 const old={...dated,reviewed_on:undefined};
 assert.equal(researchEntryComplete(old,today),false);
 assert.deepEqual(effectiveDiligenceChecks({[topic]:old},[item],today),[]);
 assert.match(researchReviewDetail(topic,old,today),/check date missing/);
 const stale={...dated,reviewed_on:"2026-12-21"};
 assert.equal(currentResearchComplete(topic,stale,today),false);
 assert.equal(currentResearchComplete("Property characteristics",stale,today),true);
 assert.equal(researchEntryComplete({...dated,reviewed_on:"2027-01-01"},today),false);
 assert.equal(researchEntryComplete({...dated,reviewed_on:"2026-02-30"},today),false);
 const changedFinding=editResearchEntry(dated,{finding:"New observation"});
 assert.equal(changedFinding.status,"Unverified");assert.equal(changedFinding.reviewed_on,null);
 assert.equal(changedFinding.reference,"Fixture");
 const changedSource=editResearchEntry(dated,{reference:"New source"});assert.equal(changedSource.status,"Unverified");assert.equal(changedSource.reviewed_on,null);
 const changedDate=editResearchEntry(dated,{reviewed_on:"2026-12-28"});assert.equal(changedDate.status,"Unverified");
 assert.deepEqual(editResearchEntry(dated,{reference:"Fixture"}),dated);
 const withNow={...dated,reviewed_on:new Date().toISOString().slice(0,10)};
 assert.deepEqual(syncDiligenceChecks({[topic]:withNow},{[topic]:editResearchEntry(withNow,{finding:"Changed"})},[item,"Review comparable sales"]),["Review comparable sales"]);
 assert.deepEqual(effectiveDiligenceChecks({},[item],today),[item]); // independent manual check retained
});
