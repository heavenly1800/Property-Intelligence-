import assert from "node:assert/strict";
import test from "node:test";
import { plainDealLabel } from "../src/pages/plainDealLanguage.ts";
import { eligibilityOptions, strategyStatuses } from "../src/pages/wholesaleAcquisitionModel.ts";
import { categories } from "../src/pages/wholesaleMarketModel.ts";

test("beginner labels preserve the actual eligibility, strategy and category codes", () => {
  for (const status of [...eligibilityOptions, ...strategyStatuses, ...categories]) {
    assert.ok(plainDealLabel(status).length > 0);
    assert.notEqual(plainDealLabel(status), status);
  }
  assert.equal(plainDealLabel("Verification required"), "Needs checking");
  assert.match(plainDealLabel("Meets target provisionally"), /May/);
  assert.equal(plainDealLabel("Unknown status"), "Unknown status");
  assert.equal(plainDealLabel("constructor"), "constructor");
});
