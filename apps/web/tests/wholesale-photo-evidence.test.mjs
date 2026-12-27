import assert from "node:assert/strict";
import test from "node:test";
import { photoRepairRange, applyPhotoRepairRange } from "../src/pages/wholesalePhotoEvidenceModel.ts";

const summary = (low, high, count = 2) => ({ estimated_visible_repair_cost_low: low, estimated_visible_repair_cost_high: high, analyzed_photo_count: count });
const scenario = { seller_price: 120000, repair_override: null, resale_value: 200000 };
const draft = { asking_price: 140000, rehab_allowance: 35000, terms: { target_fee: 10000 }, repair_scope: null, scenarios: { conservative: { ...scenario }, central: { ...scenario }, optimistic: { ...scenario } } };

test("absent, invalid, or unexamined photo evidence does not produce a cost estimate", () => {
  for (const item of [null, summary(10, 20, 0), summary(-10, 20), summary(50, 30), summary(NaN, 10), summary(0, Infinity)]) assert.equal(photoRepairRange(item), null);
});
test("visible repair range preserves low, midpoint and high", () => {
  assert.deepEqual(photoRepairRange(summary(4000, 8000)), { low: 4000, central: 6000, high: 8000 });
});
test("apply range updates editable scenario rehab values and preserves seller/terms", () => {
  const result = applyPhotoRepairRange(draft, { low: 4000, high: 8000, central: 6000 });
  assert.equal(result.rehab_allowance, 6000);
  assert.equal(result.scenarios.conservative.repair_override, 8000);
  assert.equal(result.scenarios.central.repair_override, 6000);
  assert.equal(result.scenarios.optimistic.repair_override, 4000);
  assert.equal(result.scenarios.central.seller_price, 120000);
  assert.equal(result.terms, draft.terms);
  assert.equal(draft.scenarios.central.repair_override, null);
});
test("inconsistent range is rejected without changing the draft", () => {
  assert.equal(applyPhotoRepairRange(draft, { low: 10, high: 20, central: 0 }), draft);
});
