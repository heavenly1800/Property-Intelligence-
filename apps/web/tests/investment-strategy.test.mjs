import test from "node:test";
import assert from "node:assert/strict";
import { assessInvestment, rankInvestments } from "../src/pages/investmentStrategyModel.ts";
const row = { address: "A", asking_price: 100000, market_value_low: 160000, rehab_scenarios: { conservative: 20000 } };
const costs = { buy_rate: .02, resale_rate: .07, holding: 10000 };
test("flip uses conservative resale and repair evidence with all configured costs", () => {
  const result = assessInvestment(row, "flip", {}, costs, 15);
  assert.equal(result.basis, 132000);
  assert.equal(Math.round(result.profit), 16800);
  assert.equal(result.score, 85);
  assert.match(result.notes[0], /not validated after-repair value/);
});
test("missing essential data is unscored, not assumed to be zero", () => {
  assert.equal(assessInvestment({ ...row, market_value_low: null }, "flip", {}, costs, 15).score, null);
  assert.equal(assessInvestment(row, "hold", {}, costs, 8).score, null);
  assert.equal(assessInvestment(row, "rent", { rent: 1200, expenses: 400 }, costs, 8).score, null);
});
test("explicit as-is vs renovation budgets use distinct scenario costs", () => {
  const hold = assessInvestment(row, "hold", { rent: 1200, expenses: 400, rehab: 0 }, costs, 8);
  const rent = assessInvestment(row, "rent", { rent: 1200, expenses: 400, renovation: 20000 }, costs, 8);
  assert.equal(hold.basis, 102000);
  assert.equal(rent.basis, 122000);
  assert.equal(hold.monthly, 800);
  assert.equal(hold.profit, 9600);
  assert.ok(hold.score > rent.score);
});
test("scores are bounded, negatives are zero and unknowns sort last", () => {
  const strong = assessInvestment(row, "flip", { resale: 250000 }, costs, 15);
  const negative = assessInvestment(row, "flip", { resale: 100000 }, costs, 15);
  const weak = assessInvestment(row, "flip", {}, costs, 15);
  const unknown = assessInvestment(row, "rent", {}, costs, 8);
  assert.equal(strong.score, 100); assert.equal(negative.score, 0);
  assert.deepEqual(rankInvestments([unknown, negative, weak, strong].map(analysis => ({ row, analysis }))).map(item => item.analysis.score), [100, 85, 0, null]);
});
test("fractional and unreliable full purchase prices cannot be ranked", () => {
  assert.equal(assessInvestment({ ...row, acquisition_evidence: { price_warnings: ["pricing uncertain"], transactions: [] } }, "flip", {}, costs, 15).score, null);
  assert.equal(assessInvestment({ ...row, acquisition_evidence: { price_warnings: [], transactions: [{ kind: "fractional", certainty: "explicit" }] } }, "flip", {}, costs, 15).score, null);
});
test("alternate investment strategy respects reserve input without charging purchase price", () => {
  const result = assessInvestment(row, "flip", {}, {...costs, buyer_contingency_rate: .1}, 15);
  assert.equal(Math.round(result.basis), 135200);
  assert.equal(Math.round(result.profit), 12480);
  const rental = assessInvestment(row, "rent", { rent: 1200, expenses: 400, renovation: 20000 }, {...costs, buyer_contingency_rate: .1}, 8);
  assert.equal(Math.round(rental.basis), 124200);
});
