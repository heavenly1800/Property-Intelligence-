import assert from "node:assert/strict";
import test from "node:test";
import { matchPath } from "react-router-dom";
import {
  analysisPath, analysisPattern, initialDraft, initialMatchedDraft, matchingNegotiationPrice, negotiatedProfitEstimate, negotiationProfitWindow, screeningBuyerProfitRange, withScenarioSellerPrice, preferredSellerPrice, restoreMarketValues, scanAssumptions, scannerDefaults,
  selectedComparables, selectedDeal, hypotheticalDraft, scenarioNames, optimizationShortfall, optimizationThreshold,
} from "../src/pages/wholesaleAnalysisModel.ts";

const first = {
  property_id: "listing-a", address: "10 Shared St", asking_price: 120_000,
  market_value_proxy: 200_000, market_value_low: 180_000, market_value_high: 220_000,
};
const second = { ...first, property_id: "listing-b" };
const result = {
  rows: [first, second], comparables: [
    { subject: first.address, subject_property_id: "listing-a", comp_address: "First comp" },
    { subject: second.address, subject_property_id: "listing-b", comp_address: "Second comp" },
    { subject: first.address, comp_address: "Legacy ambiguous comp" },
  ],
};

test("property route resolves a stable identity and keeps snapshots separate from address labels", () => {
  const match = matchPath(analysisPattern, analysisPath(second.property_id));
  assert.equal(match.params.propertyId, second.property_id);
  const listing = selectedDeal(result, match.params.propertyId);
  assert.equal(listing, second);
  assert.deepEqual(selectedComparables(result, listing).map(comp => comp.comp_address), ["Second comp"]);
  assert.equal(selectedDeal(null, second.property_id), undefined);
  assert.equal(selectedDeal(result, "another-market"), undefined);
  assert.ok(analysisPath("private label").endsWith("/private%20label"));
  assert.ok(!analysisPath(second.property_id).includes("Shared"));
});

test("optimization displays round down ceilings and round up requirements", () => {
  assert.equal(optimizationThreshold("max_seller_price", 123456.789), "$123,456.78");
  assert.equal(optimizationThreshold("min_resale", 123456.781), "$123,456.79");
  assert.equal(optimizationThreshold("seller_discount_pct", 15.001), "15.01%");
  assert.equal(optimizationThreshold("seller_discount_pct", 0), "0%");
  assert.equal(optimizationThreshold("seller_reduction", 0), "$0.00");
  assert.equal(optimizationShortfall(.001), "< $0.01");
});

test("hypothetical adjustments preserve the baseline and compose once when explicitly applied", () => {
  const draft = initialDraft(first, scanAssumptions(scannerDefaults));
  const baseline = structuredClone(draft);
  const output = { scenarios: Object.fromEntries(scenarioNames.map(name => [name, {
    negotiated_purchase_price: 120_000, rehab_cost: 25_000, holding: { operating: 9_000 }, holding_savings_applied: 0,
  }])) };
  const preview = hypotheticalDraft(draft, output, { discount: 10, rehab: 3_000, holding: 2_000 });
  assert.deepEqual(draft, baseline);
  for (const item of Object.values(preview.scenarios)) {
    assert.equal(item.seller_price, 108_000);
    assert.equal(item.repair_override, 22_000);
    assert.equal(item.holding_savings, 2_000);
  }
  assert.deepEqual(hypotheticalDraft(draft, output, { discount: 0, rehab: 0, holding: 0 }), baseline);
  assert.throws(() => hypotheticalDraft(draft, output, { discount: 100, rehab: 0, holding: 0 }));
  assert.throws(() => hypotheticalDraft(draft, output, { discount: 0, rehab: 0, holding: 10_000 }));
});

test("legacy comparables can match a unique address and ambiguous addresses are never reused", () => {
  const legacyComp = result.comparables[2];
  assert.deepEqual(selectedComparables({ rows: [first], comparables: [legacyComp] }, first), [legacyComp]);
  assert.deepEqual(selectedComparables({ rows: result.rows, comparables: [legacyComp] }, first), []);
});

test("analysis initializes from the scan's captured assumptions and restoring valuation preserves seller edits", () => {
  const scanned = scanAssumptions({ ...scannerDefaults, repair: 22_000, buy_rate: 3.5, own_cost: 2_000 });
  const draft = initialDraft(first, scanned);
  assert.equal(draft.rehab_allowance, 22_000);
  assert.equal(draft.terms.buy_rate, .035);
  assert.equal(draft.terms.own_cost, 2_000);
  assert.equal(draft.scenarios.conservative.resale_value, 180_000);
  draft.scenarios.central = { resale_value: 230_000, valuation_basis: "manual_assumption", seller_price: 108_000,
    repair_override: 0, holding_months: 4 };
  const restored = restoreMarketValues(draft, first);
  assert.deepEqual(restored.scenarios.central, { resale_value: 200_000, valuation_basis: "market_value_proxy", seller_price: 108_000,
    repair_override: 0, holding_months: 4 });
  assert.equal(draft.scenarios.central.resale_value, 230_000);
  assert.equal(initialDraft({ ...first, market_value_proxy: null }, scanned).scenarios.central.resale_value, null);
});

test("automatic scanner rehab is carried into the detail model, not replaced by a global allowance", () => {
  const assumptions = scanAssumptions({ ...scannerDefaults, repair: 35_000, auto_repair: true, target_fee: 0 });
  const draft = initialDraft({ ...first, rehab_assumption: 42_500 }, assumptions);
  assert.equal(draft.rehab_allowance, 42_500);
  assert.equal(draft.terms.target_fee, 0);
  assert.equal(assumptions.auto_repair, true);
});

test("matched detail opens at the midpoint of the supported negotiating window and preserves original asking-price comparison", () => {
  const inputs = scanAssumptions({ ...scannerDefaults, target_fee: 10_000, own_cost: 1500, buyer_contingency_rate: 0 });
  const engine = { mode: "listed_assignment", reference_asking_price: 120_000,
    max_buyer_acquisition_price: 97_000, max_seller_discount_pct: 25, wholesaler_expenses: 1_500,
    status: "Negotiation exceeding preferred discount limits" };
  const row = { ...first, rehab_assumption: 42_500, strategy_analysis: {
    conservative: engine, central: { ...engine, max_buyer_acquisition_price: 108_000 }
  } };
  assert.equal(preferredSellerPrice(120_000, 25), 90_000);
  assert.equal(preferredSellerPrice(123_456.78, 25), 92_592.59);
  assert.equal(matchingNegotiationPrice(row, inputs), 90_000);
  const draft = initialMatchedDraft(row, inputs);
  assert.equal(draft.asking_price, 120_000);
  assert.equal(draft.rehab_allowance, 42_500);
  assert.ok(Object.values(draft.scenarios).every(scenario => scenario.seller_price === 90_250));
  assert.deepEqual(negotiatedProfitEstimate(row, inputs), {sellerLow:90000, sellerHigh:90500, sellerRecommended:90250, profitLow:16000, profitHigh:16500, profitEstimate:16250, buyerPrice:108000});
  const edited = { ...draft, scenarios: { ...draft.scenarios, central: { ...draft.scenarios.central, repair_override: 12345 } } };
  const atAsk = withScenarioSellerPrice(edited, null);
  assert.ok(Object.values(atAsk.scenarios).every(scenario => scenario.seller_price === null));
  assert.equal(atAsk.scenarios.central.repair_override, 12345);
  assert.equal(draft.scenarios.central.seller_price, 90_250);
  assert.equal(negotiatedProfitEstimate({ ...row, market_value_low: null }, inputs), null);
  assert.equal(negotiatedProfitEstimate(row, { ...inputs, target_fee:12_000 }), null);
  assert.equal(negotiatedProfitEstimate(row, { ...inputs, own_cost:2_000 }), null);
  assert.equal(matchingNegotiationPrice({ ...row, market_value_low: null }, inputs), null);
  assert.equal(matchingNegotiationPrice(row, { ...inputs, target_fee: 12_000 }), null);
  assert.equal(matchingNegotiationPrice(row, { ...inputs, own_cost: 2_000 }), null);
  assert.equal(matchingNegotiationPrice(row, { ...inputs, strategy: { ...inputs.strategy, max_seller_discount_rate: .15 } }), null);
});

test("profit window for $104,900 asking uses negotiated seller prices, not two valuation bands", () => {
  const window = negotiationProfitWindow(104900, 25, 0, 0, 87218, 99655);
  assert.equal(window.sellerLow, 78675);
  assert.equal(window.sellerHigh, 87217.99);
  assert.equal(window.sellerRecommended, 82946.5);
  assert.equal(window.profitHigh, 20980);
  assert.equal(window.profitLow, 12437.01);
  assert.equal(window.profitEstimate, 16708.5);
  assert.ok(window.sellerLow <= window.sellerRecommended && window.sellerRecommended <= window.sellerHigh);
  assert.equal(negotiationProfitWindow(104900, 25, 20000, 0, 87218, 99655), null);
  assert.equal(negotiationProfitWindow(104900, 25, 0, 0, null, 99655), null);
  assert.equal(negotiationProfitWindow(104900, 25, 0, NaN, 87218, 99655), null);
});

test("buyer profit range is missing without matched evidence; downside remains visible", () => {
  const range = {buyer_price:99655,low:-4300,central:25000,high:38000};
  const row = {...first,buyer_profit_range:range};
  assert.deepEqual(screeningBuyerProfitRange(row,99655),range);
  assert.equal(screeningBuyerProfitRange(row,99000),null);
  assert.equal(screeningBuyerProfitRange(first),null);
  assert.equal(screeningBuyerProfitRange({...row,buyer_profit_range:{...range,low:NaN}}),null);
  assert.equal(screeningBuyerProfitRange({...row,buyer_profit_range:{...range,high:1000}}),null);
});

test("new screen defaults to a 10% reserve and zero optional wholesaler cost, historical missing reserve remains zero", () => {
  const fresh = scanAssumptions(scannerDefaults);
  assert.equal(fresh.buyer_contingency_rate, .1);
  assert.equal(fresh.own_cost, 0);
  const draft = initialDraft(first, fresh);
  assert.equal(draft.terms.buyer_contingency_rate,.1);
  assert.equal(draft.terms.own_cost,0);
  const legacy = {...fresh, own_cost:1500};
  delete legacy.buyer_contingency_rate;
  const saved = initialDraft(first, legacy);
  assert.equal(saved.terms.own_cost,1500);
  assert.equal(saved.terms.buyer_contingency_rate,0);
});
