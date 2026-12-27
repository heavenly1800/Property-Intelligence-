import assert from "node:assert/strict";
import test from "node:test";
import { initialDraft, scanAssumptions, scannerDefaults } from "../src/pages/wholesaleAnalysisModel.ts";
import {
  buyerCostBreakdown, comparableAddressLink, comparableEvidenceFit, completeMoneyRange, scenarioMoneyRange,
  sellerPricesLinked, updateNegotiatedSellerPrice, validNegotiationRange,
} from "../src/pages/wholesaleDealPresentationModel.ts";

const row = { asking_price: 100000, market_value_proxy: 200000, market_value_low: 180000, market_value_high: 220000 };
const sample = () => initialDraft(row, scanAssumptions(scannerDefaults));

test("seller slider/exact price edits synchronize initially linked scenarios and preserve all other inputs", () => {
  const base = sample();
  base.scenarios.central.repair_override = 12345;
  base.scenarios.conservative.holding_months = 4;
  const applied = updateNegotiatedSellerPrice(base, 75000.456);
  assert.equal(applied.asking_price, 100000);
  assert.equal(applied.scenarios.central.seller_price, 75000.46);
  assert.equal(applied.scenarios.conservative.seller_price, 75000.46);
  assert.equal(applied.scenarios.optimistic.seller_price, 75000.46);
  assert.equal(applied.scenarios.central.repair_override, 12345);
  assert.equal(applied.scenarios.conservative.holding_months, 4);
  assert.equal(applied.terms, base.terms);
  assert.equal(base.scenarios.central.seller_price, null);
  assert.equal(updateNegotiatedSellerPrice(applied, 75000.46), applied);
  for (const invalid of [0, -2, Infinity, NaN, 100000001]) assert.equal(updateNegotiatedSellerPrice(applied, invalid), applied);
});

test("custom per-scenario seller prices are preserved until the user explicitly chooses to link all", () => {
  const base = sample();
  base.scenarios.conservative.seller_price = 70000;
  base.scenarios.optimistic.seller_price = 85000;
  base.scenarios.optimistic.repair_override = 321;
  assert.equal(sellerPricesLinked(base), false);
  const applied = updateNegotiatedSellerPrice(base, 78000);
  assert.equal(applied.scenarios.conservative.seller_price, 70000);
  assert.equal(applied.scenarios.central.seller_price, 78000);
  assert.equal(applied.scenarios.optimistic.seller_price, 85000);
  const all = updateNegotiatedSellerPrice(applied, 78000, true);
  assert.ok(sellerPricesLinked(all));
  assert.equal(all.scenarios.optimistic.repair_override, 321);
});

test("scenario fee and profit ranges use actual modeled results including negative or equal outcomes, not incomplete evidence", () => {
  const result = {scenarios:{
    conservative: {assignment_fee:0, net_wholesale_income:-500, investor_net_profit:20000},
    central: {assignment_fee:9000, net_wholesale_income:8500, investor_net_profit:20000},
    optimistic: {assignment_fee:19000, net_wholesale_income:18500, investor_net_profit:22000},
  }};
  assert.deepEqual(scenarioMoneyRange(result, "assignment_fee"), {low:0, high:19000});
  assert.deepEqual(scenarioMoneyRange(result, "net_wholesale_income"), {low:-500, high:18500});
  assert.deepEqual(scenarioMoneyRange(result, "investor_net_profit"), {low:20000, high:22000});
  assert.equal(scenarioMoneyRange(null, "net_wholesale_income"), null);
  assert.equal(completeMoneyRange([1, null, 2]), null);
  assert.equal(completeMoneyRange([NaN, 1, 2]), null);
  assert.deepEqual(completeMoneyRange([3,3,3]), {low:3,high:3});
  assert.equal(validNegotiationRange({low:10,recommended:20,high:30}), true);
  assert.equal(validNegotiationRange({low:30,recommended:20,high:10}), false);
});

test("buyer expense disclosure uses solver output; reserve and loan principal never double-counted", () => {
  const outcome = {buyer_acquisition_price:70000, acquisition:{buyer_purchase_closing:1000},
    rehab_cost:20000, holding:{bundled_holding_and_financing:12000}, financing:{interest:null,points:null,origination:null,principal:40000},
    disposition:{bundled_disposition:8000}, buyer_contingency_cost:4100, buyer_contingency_basis:41000, buyer_contingency_rate:.1,
    buyer_project_cost:115100, investor_net_profit:34900};
  const simple=buyerCostBreakdown(outcome, "simple");
  assert.deepEqual(simple, {acquisitionPrice:70000,closing:1000,rehabilitation:20000,holding:12000,financing:0,resale:8000,
    contingency:4100,contingencyBasis:41000,contingencyRate:.1,projectCost:115100,profit:34900});
  const detailed=buyerCostBreakdown({...outcome,holding:{taxes:300,utilities:600},financing:{interest:500,points:200,origination:100,principal:60000}},"detailed");
  assert.equal(detailed.financing, 800);
  assert.equal(detailed.holding, 900);
  assert.equal(detailed.projectCost, 115100); // report backend, do not compute arbitrary cost again in the UI
  assert.equal(buyerCostBreakdown({...outcome,buyer_contingency_cost:undefined},"simple").contingency,null);
});

test("comparable fit is distinct from normalized valuation weight; missing date or size cannot produce a score", () => {
  const comp={comp_address:"123 Fixture Ave",sqft:1200,distance_miles:1.5,sale_date:"2026-10-01",valuation_weight:.05};
  const fit=comparableEvidenceFit(1000,comp,"2026-12-30T10:00:00Z");
  assert.deepEqual(fit,{sizeSimilarity:80,locationFit:50,recencyFit:50,evidenceFit:59,ageDays:90});
  assert.equal(comparableEvidenceFit(1000,{...comp,valuation_weight:.99},"2026-12-30T10:00:00Z").evidenceFit,59);
  assert.equal(comparableEvidenceFit(undefined,comp,"2026-12-30"),null);
  assert.equal(comparableEvidenceFit(1000,comp),null);
  assert.equal(comparableEvidenceFit(1000,{...comp,distance_miles:NaN},"2026-12-30"),null);
  assert.equal(comparableEvidenceFit(1000,{...comp,sale_date:"2026-02-30"},"2026-12-30"),null);
  assert.equal(comparableEvidenceFit(1000,comp,"2026-09-30"),null);
});

test("comparable links distinguish supplied source URL from address search and reject script URLs", () => {
  const comp={comp_address:"1 Main & Elm",listing_source_url:"javascript:alert(1)"};
  const fallback=comparableAddressLink(comp,"Toledo","OH");
  assert.equal(fallback.label,"Search this sold address");
  assert.equal(new URL(fallback.href).searchParams.get("q"),"1 Main & Elm Toledo OH sold property");
  assert.deepEqual(comparableAddressLink({...comp,source_url:"https://example.test/sold"},"Toledo","OH"),
    {href:"https://example.test/sold", label:"Open provided comparable source"});
  assert.equal(comparableAddressLink({comp_address:null}),null);
});
