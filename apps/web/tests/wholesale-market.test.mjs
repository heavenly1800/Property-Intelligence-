import assert from "node:assert/strict";
import test from "node:test";
import { matchPath } from "react-router-dom";
import { canManageAcquisition, crmPropertyPath, safeListingLink, savedAnalysisPath, savedAnalysisPattern } from "../src/pages/wholesaleAnalysisModel.ts";
import { defaultFilters, preferredNegotiationNet, prioritizeSaleVerification, planExaPriorityResearch, rankByMatch, screenFinancialMatches, resultPage, resultState, selectOpportunities, sellerMotivation, summarizeMarket, summarizeSaleCoverage } from "../src/pages/wholesaleMarketModel.ts";

const deals = [
  { property_id: "a", listing_last_seen_at:new Date().toISOString(), acquisition_evidence: { auction_screen: {status:"non_auction_reported",source:"fixture",observation:"Explicit non-auction"}, transactions: [], price_warnings: [], indicators: [] }, address: "22 Main St", category: "Meets target provisionally", asking_price: 108000,
    market_value_proxy: 210000, downside_net: 14000, net_assignment_at_asking_proxy: 22000,
    comparable_evidence_score: 90, comparable_evidence_quality: "strong", required_seller_discount_pct: 0,
    days_on_market: 30, flags: "" },
  { property_id: "b", listing_last_seen_at:new Date().toISOString(), address: "3 Oak Ave", category: "Verification required", asking_price: 90000,
    market_value_proxy: 180000, downside_net: 5000, net_assignment_at_asking_proxy: 30000,
    comparable_evidence_score: 30, comparable_evidence_quality: "weak", required_seller_discount_pct: 6,
    days_on_market: 120, flags: "listing text: auction" },
  { property_id: "c", listing_last_seen_at:new Date().toISOString(), address: "7 Elm St", category: "Insufficient evidence", asking_price: 60000,
    market_value_proxy: null, downside_net: null, net_assignment_at_asking_proxy: null,
    comparable_evidence_score: 0, comparable_evidence_quality: "insufficient", required_seller_discount_pct: null,
    days_on_market: null, flags: "listing remarks unavailable" },
  { property_id: "d", listing_last_seen_at:new Date().toISOString(), address: "10 Main St", category: "Negotiation candidate", asking_price: 125000,
    market_value_proxy: 199000, downside_net: -4000, net_assignment_at_asking_proxy: 7000,
    comparable_evidence_score: 67, comparable_evidence_quality: "moderate", required_seller_discount_pct: 16, days_on_market: 42,
    flags: "" },
  { property_id: "e", listing_last_seen_at:new Date().toISOString(), address: "19 Main St", category: "Not viable under assumptions", asking_price: 150000,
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

test("market input formatting preserves empty editing drafts, decimals, signs, and caret", async () => {
  const { formatNumberDraft, displayNumber, parseNumberDraft, formattedCaret } = await import("../src/components/ui/numberInputModel.ts");
  assert.equal(formatNumberDraft(""), "");
  assert.equal(displayNumber(0), "0");
  assert.equal(displayNumber(0, true), "");
  assert.equal(displayNumber(null), "");
  assert.equal(formatNumberDraft("1234567.00"), "1,234,567.00");
  assert.equal(formatNumberDraft("12,345."), "12,345.");
  assert.equal(formatNumberDraft("-1234.5"), "-1,234.5");
  assert.equal(formatNumberDraft("0."), "0.");
  assert.equal(formatNumberDraft("."), ".");
  assert.equal(formatNumberDraft("-"), "-");
  assert.equal(parseNumberDraft("1,234.50"), 1234.5);
  assert.equal(parseNumberDraft(".5"), 0.5);
  assert.equal(parseNumberDraft("12."), 12);
  assert.equal(parseNumberDraft(""), null);
  assert.equal(parseNumberDraft("-"), null);
  assert.equal(parseNumberDraft("abc"), null);
  assert.equal(displayNumber(0.00000125), "0.00000125");
  assert.equal(formattedCaret("1234", 4, "1,234"), 5);
  assert.equal(formattedCaret("1234", 1, "1,234"), 1);
  assert.equal(formattedCaret("100234", 3, "100,234"), 3);
});

test("formatted market input validates required, numeric, negative, and out-of-range text", async () => {
  const { numberInputError } = await import("../src/components/ui/numberInputModel.ts");
  const price = { required: true, min: 1, max: 100_000_000 };
  assert.ok(numberInputError("", price));
  assert.ok(numberInputError("0", price));
  assert.ok(numberInputError("-2", price));
  assert.ok(numberInputError("100,000,001", price));
  assert.ok(numberInputError("10abc", price));
  assert.equal(numberInputError("100,000,000", price), "");
  assert.equal(numberInputError("20,500.25", price), "");
  assert.equal(numberInputError("", { min: 0 }), "");
  assert.equal(numberInputError("0", { required: true, min: 0 }), "");
  assert.equal(numberInputError("99.99", { max: 99.99 }), "");
  assert.ok(numberInputError("100", { max: 99.99 }));
});


test("potential profit sorting uses hypothetical preferred negotiation terms and not a zero target", () => {
  const row = { ...deals[0], strategy_analysis: { conservative: { mode: "listed_assignment",
    max_buyer_acquisition_price: 94_000, reference_asking_price: 108_000,
    max_seller_discount_pct: 25, wholesaler_expenses: 1500 } } };
  assert.equal(preferredNegotiationNet(row, "conservative"), 11_500);
  assert.equal(preferredNegotiationNet({ ...row, market_value_proxy: null }, "conservative"), null);
  assert.equal(preferredNegotiationNet(deals[1], "conservative"), 5000);
  assert.deepEqual(ids(selectOpportunities([deals[1], deals[2], row], { ...defaultFilters, sort: "potential" })), ["a", "b", "c"]);
});

test("strict match screening shows only positive conservative and central net, at least 50% of target", () => {
  const good = { ...deals[0], property_id: "good", property_type: "Single Family", downside_net: 10_000 };
  const close = { ...good, property_id: "close", downside_net: 5000 };
  const below = { ...good, property_id: "below", downside_net: 4999.99 };
  const loss = { ...good, property_id: "loss", downside_net: -1 };
  const zero = { ...good, property_id: "zero", downside_net: 0 };
  const centerLoss = { ...good, property_id: "central-loss", net_assignment_at_asking_proxy: -100 };
  const unknown = { ...good, property_id: "unknown", market_value_proxy: null };
  const outOfBudget = { ...good, property_id: "outside", asking_price: 250001 };
  const prohibited = { ...good, property_id: "prohibited", acquisition_evidence: {
    auction_screen: {status:"non_auction_reported",source:"fixture",observation:"Explicit non-auction"}, transactions: [{ kind: "non_assignable", certainty: "explicit", source: "remarks", observation: "No assignments" }],
    indicators: [], price_warnings: [], remarks_available: true, price_history_available: false, listing_status: "Active", listing_source: null
  }};
  const screened = screenFinancialMatches([close, good, below, loss, zero, centerLoss, unknown, outOfBudget, prohibited], 0, 250000, 10000);
  assert.deepEqual(ids(screened.rows), ["close", "good"]);
  assert.deepEqual(ids(rankByMatch(screened.rows, screened.matches)), ["good", "close"]);
  assert.equal(screened.matches.get(close).percent, 50);
  assert.equal(screened.matches.get(good).percent, 100);
  assert.deepEqual(screened.rejected, { price: 1, auction: 0, unavailable: 0, unverifiedSale: 0, terms: 1, evidence: 1, nonPositive: 3, belowTarget: 1 });
  const noTarget = screenFinancialMatches([good, close, below, loss, zero], 0, 250000, 0);
  assert.deepEqual(ids(noTarget.rows), ["good", "close", "below"]);
  assert.equal(noTarget.matches.get(below).percent, 100);
  assert.deepEqual(rankByMatch([], noTarget.matches), []);
});

test("listed assignment match uses conservative and central negotiated net, not the negative at-asking number", () => {
  const base = { mode: "listed_assignment", max_buyer_acquisition_price: 91_500, reference_asking_price: 108_000,
    max_seller_discount_pct: 25, wholesaler_expenses: 1500, status: "Requires listing or valuation verification" };
  const candidate = { ...deals[0], property_id: "negotiated", property_type: "Single Family", market_value_low: 180000, downside_net: -18000,
    net_assignment_at_asking_proxy: -10000, strategy_analysis: { conservative: base, central: { ...base, max_buyer_acquisition_price: 100_000 } } };
  const unavailable = { ...candidate, property_id: "unknown-conservative", strategy_analysis: { central: base } };
  const impossible = { ...candidate, property_id: "impossible", strategy_analysis: {
    conservative: { ...base, status: "Mathematically impossible under selected strategy" }, central: base } };
  const s = screenFinancialMatches([candidate, unavailable, impossible], 0, 200000, 10000, [], "listed_assignment");
  assert.deepEqual(ids(s.rows), ["negotiated"]);
  assert.deepEqual(s.matches.get(candidate), { conservative: 9000, central: 17500, percent: 90 });
  assert.equal(s.rejected.evidence, 1);
  assert.equal(s.rejected.terms, 1);
});

test("empty market remains empty, invalid numeric values fail closed, and tie-break ordering remains stable", () => {
  const a = { ...deals[0], property_id: "a", downside_net: 20_000 };
  const b = { ...deals[0], property_id: "b", downside_net: 10_000 };
  const bad = { ...a, property_id: "bad", downside_net: NaN };
  const s = screenFinancialMatches([a,b,bad], 0, 200000, 0);
  assert.deepEqual(ids(rankByMatch([b,a], s.matches)), ["b","a"]);
  assert.equal(s.rejected.evidence, 1);
  assert.deepEqual(screenFinancialMatches([a,b], 0, 200000, 1000000).rows, []);
  assert.deepEqual(screenFinancialMatches([a], 200000, 1, 0).rows, []);
});

test("motivation uses only attributed listing signals and does not double count duplicate cut or language claims", () => {
  const signal = (kind, source, observation) => ({kind, source, observation});
  const base = { ...deals[0], property_id: "signals", acquisition_evidence: { indicators: [
    signal("price_reduction", "listing price history", "Documented reduction"),
    signal("price_reduction", "listing price history", "Duplicate"),
    signal("price_reduction_claim", "listing remarks", "Price reduced"),
    signal("motivated_seller", "listing remarks", "Motivated seller"),
    signal("offers_requested", "listing remarks", "Bring offers"),
    signal("market_exposure", "days on market", "100 days on market"),
    signal("condition", "listing remarks", "Needs repairs"),
    signal("estate_sale", "listing remarks", "Estate sale"),
    signal("back_on_market", "unattributed", "Unknown provenance"),
  ] } };
  const motivation = sellerMotivation(base);
  assert.equal(motivation.score, 85);
  assert.equal(motivation.signals.length, 3);
  assert.equal(motivation.signals.filter(item => item.source === "listing price history").length, 1);
  assert.equal(sellerMotivation(deals[0]).score, 0);
  assert.deepEqual(ids(selectOpportunities([deals[1], base], { ...defaultFilters, sort: "motivation" })), ["signals", "b"]);
});

test("rounded investor-value display cannot promote a below-50% or zero net deal",()=>{
 const rounded={...deals[0],property_id:"rounded",property_type:"Single Family",downside_net:5000,screened_net_exact:{conservative:4999.60,central:10000,optimistic:12000}};
 const positive={...rounded,property_id:"positive",downside_net:0,screened_net_exact:{conservative:0.49,central:200,optimistic:500}};
 assert.equal(screenFinancialMatches([rounded],0,250000,10000).rows.length,0);
 assert.equal(screenFinancialMatches([positive],0,250000,0).rows.length,1);
});

test("auction screening is mandatory even with exclusions disabled and legacy snapshots fail closed", () => {
 const good={...deals[0], property_type:"Single Family"};
 const unknown={...good, property_id:"unknown", acquisition_evidence:{...good.acquisition_evidence,auction_screen:undefined,provider_listing_type:"Standard"}};
 const auction={...good, property_id:"auction", acquisition_evidence:{...good.acquisition_evidence, auction_screen:{status:"auction",source:"auctioneer",observation:"Minimum bid"}}};
 const ambiguous={...good,property_id:"ambiguous",acquisition_evidence:{...good.acquisition_evidence,transactions:[{kind:"auction",certainty:"uncertain"}]}};
 const old={...good,property_id:"old",acquisition_evidence:undefined};
 const screen=screenFinancialMatches([good,unknown,auction,ambiguous,old],0,200000,10000,[]);
 assert.deepEqual(ids(screen.rows),["a"]);
 assert.equal(screen.rejected.auction,2);
 assert.equal(screen.rejected.unverifiedSale,2);
});

test("unverified Akron-style backlog prioritizes only conditional matches without admitting any into real deal results", () => {
 const base={...deals[0],property_type:"Single Family",acquisition_evidence:{...deals[0].acquisition_evidence,
  auction_screen:{status:"unverified",source:null,observation:"Sale terms unavailable"},provider_listing_type:"Standard"}};
 const high={...base,property_id:"high",address:"High",downside_net:15000};
 const near={...base,property_id:"near",address:"Near",downside_net:5000};
 const below={...base,property_id:"below",downside_net:4999.99};
 const outside={...base,property_id:"outside",asking_price:250001};
 const noVal={...base,property_id:"noVal",market_value_proxy:null};
 const auction={...high,property_id:"auction",asking_price:5000,acquisition_evidence:{...base.acquisition_evidence,
  auction_screen:{status:"auction",source:"source",observation:"Opening bid"}}};
 const ambiguous={...high,property_id:"ambiguous",acquisition_evidence:{...base.acquisition_evidence,transactions:[{kind:"auction",certainty:"uncertain"}]}};
 const prohibited={...high,property_id:"prohibited",acquisition_evidence:{...base.acquisition_evidence,transactions:[{kind:"non_assignable",certainty:"explicit"}]}};
 const verified={...deals[0],property_type:"Single Family",property_id:"verified"};
 const rows=[below,near,auction,high,ambiguous,prohibited,outside,noVal,verified];
 const result=prioritizeSaleVerification(rows,0,200000,10000);
 assert.deepEqual(result.priority.map(x=>x.row.property_id),["high","near"]);
 assert.deepEqual(result.priority.map(x=>x.screening.percent),[100,50]);
 assert.ok(result.priority.every(x=>x.status==="unverified"&&x.row.acquisition_evidence.auction_screen.status==="unverified"));
 assert.deepEqual(ids(result.remaining),["below","prohibited","outside","noVal"]);
 assert.deepEqual(ids(screenFinancialMatches(rows,0,200000,10000).rows),["verified"]);
 assert.deepEqual(prioritizeSaleVerification(rows,0,200000,1000000).priority,[]);
 assert.deepEqual(ids(rows),["below","near","auction","high","ambiguous","prohibited","outside","noVal","verified"]);
});
test("a whole unverified market can have a short review queue, not zero analytical leads",()=>{
 const pending=Array.from({length:339},(_,i)=>({...deals[0],property_id:String(i),property_type:"Single Family",
  address:"Address "+i,downside_net:i<3?10000-i*2000:100,acquisition_evidence:{...deals[0].acquisition_evidence,auction_screen:undefined}}));
 const queue=prioritizeSaleVerification(pending,0,200000,10000);
 assert.equal(queue.priority.length,3);assert.equal(queue.remaining.length,336);
 assert.equal(screenFinancialMatches(pending,0,200000,10000).rows.length,0);
});

test("an Akron-style cache reports actual screened properties even when no sale methods are verified",()=>{
 const rows=Array.from({length:339},(_,i)=>({...deals[0],property_id:String(i),property_type:"Single Family",
  acquisition_evidence:{...deals[0].acquisition_evidence,auction_screen:undefined},market_value_proxy:i===338?null:180000}));
 const result={...snapshot,listing_count:500,screened:339,rows};
 assert.deepEqual(summarizeSaleCoverage(result),{analyzed:339,nonAuctionReported:0,likelyNonAuction:0,unverified:339,auction:0,unavailable:0,valuationProxy:338});
 assert.equal(screenFinancialMatches(rows,0,200000,10000).rows.length,0);
 assert.equal(summarizeSaleCoverage({...result,rows:[...rows,deals[0],deals[1]]}).nonAuctionReported,1);
 assert.equal(summarizeSaleCoverage({...result,rows:[...rows,deals[0],deals[1]]}).auction,1);
});
test("one explicit source batch can cover the priority page and cannot include auctions, verified rows or duplicates",()=>{
 const rows=Array.from({length:20},(_,i)=>({...deals[0],property_id:String(i),property_type:"Single Family",
  address:"Address "+i,acquisition_evidence:{...deals[0].acquisition_evidence,auction_screen:undefined}}));
 const queue=prioritizeSaleVerification(rows,0,200000,10000).priority;
 const withUnsafe=[{...queue[0],row:deals[1]}, {...queue[0],row:deals[0]},...queue,queue[0]];
 assert.equal(planExaPriorityResearch(withUnsafe,500).length,12);
 assert.equal(planExaPriorityResearch(withUnsafe,3).length,3);
 assert.equal(planExaPriorityResearch(withUnsafe,null).length,0);
 assert.equal(planExaPriorityResearch(withUnsafe,0).length,0);
 assert.ok(planExaPriorityResearch(withUnsafe,500,new Set([queue[0].row.property_id])).every(row=>row.property_id!==queue[0].row.property_id));
 const firstPage=queue.slice(0,3);
 assert.deepEqual(ids(planExaPriorityResearch(firstPage,500)),ids(firstPage.map(item=>item.row)));
});

test("named conventional-sale candidates pass financial screening separately from confirmed terms", async () => {
  const { auctionStatus, isScreenableSale, assessAcquisition } = await import("../src/pages/wholesaleAcquisitionModel.ts");
  const base = {...deals[0],property_type:"Single Family",acquisition_evidence:{...deals[0].acquisition_evidence,
    auction_screen:{status:"unverified",source:null,observation:"No explicit non-auction sale terms in the available listing data."},
    provider_listing_type:"Standard"}};
  const likely = {...base,acquisition_evidence:{...base.acquisition_evidence,auction_screen:{status:"likely_non_auction",source:"named listing contact",observation:"Assumed"}}};
  const named = {...likely, property_id:"named", listing_contacts:[{role:"Listing agent",name:"Alex Fixture",phone:null,email:null}]};
  const office = {...likely, property_id:"office", listing_contacts:[{role:"Listing brokerage",name:"Fixture Realty"}]};
  const owner = {...likely, property_id:"owner", listing_contacts:[{role:"Owner",name:"Morgan Fixture"}]};
  const providerLikely = {...base, property_id:"provider",acquisition_evidence:{...base.acquisition_evidence,
    auction_screen:{status:"likely_non_auction",source:"named listing contact",observation:"Assumed"}}};
  const anonymous = {...base,property_id:"anonymous",listing_contacts:[{role:"Listing agent",name:"Unknown"}]};
  const foreclosure = {...named,property_id:"foreclosure",acquisition_evidence:{...base.acquisition_evidence,
    transactions:[{kind:"foreclosure_unspecified",certainty:"uncertain"}]}};
  const auction = {...named,property_id:"auction",flags:"listing text: starting bid"};
  const reviewed = {...named,property_id:"reviewed",acquisition_evidence:{...base.acquisition_evidence,
    auction_screen:{status:"unverified",source:"https://example.test/review",observation:"Sale review expired"}}};
  const suspicious = {...base,property_id:"suspicious",listing_contacts:[{role:"Listing brokerage",name:"Example Auction Company"}]};
  const price = {...named,property_id:"price",acquisition_evidence:{...base.acquisition_evidence,price_warnings:["down payment advertised"]}};
  for (const row of [named,office,owner,providerLikely]) {
    assert.equal(auctionStatus(row),"likely_non_auction"); assert.ok(isScreenableSale(row));
    assert.equal(assessAcquisition(row).eligibility,"Verification required");
  }
  for (const row of [anonymous,foreclosure,auction,reviewed,suspicious,price,{...base,listing_contacts:named.listing_contacts}]) assert.ok(!isScreenableSale(row));
  const screen = screenFinancialMatches([named,office,owner,providerLikely,anonymous,foreclosure,auction,reviewed,suspicious,price],0,200000,10000,[]);
  assert.deepEqual(ids(screen.rows),["named","office","owner","provider"]);
  const coverage = summarizeSaleCoverage({rows:[named,office,owner,providerLikely,deals[0],anonymous,auction]});
  assert.equal(coverage.likelyNonAuction,4);
  assert.equal(coverage.nonAuctionReported,1);
  assert.equal(coverage.unverified,1);
  assert.equal(coverage.auction,1);
  assert.deepEqual(prioritizeSaleVerification([named,anonymous],0,200000,10000).priority.map(item=>item.row.property_id),["anonymous"]);
});

test("confirmed unavailable listing cannot pass financial or source-priority screen",()=>{
  const good=deals[0];
  const gone={...good,property_id:"gone",acquisition_evidence:{...good.acquisition_evidence,auction_screen:{status:"unavailable",source:"https://example.test",observation:"Listing removed"}}};
  const out=screenFinancialMatches([good,gone],0,200000,10000,[]);
  assert.equal(out.rejected.unavailable,1);
  assert.deepEqual(ids(out.rows),["a"]);
  assert.equal(prioritizeSaleVerification([good,gone],0,200000,10000,[]).priority.length,0);
  assert.equal(summarizeSaleCoverage({...snapshot,rows:[good,gone]}).unavailable,1);
});
