import test from "node:test";
import assert from "node:assert/strict";
import { visibleDashboardMetrics, visibleStageCounts } from "../src/pages/dashboardDisplayModel.ts";

test("dashboard skips zero-value cards while keeping nonzero and unknown information", () => {
  const cards = [
    { title: "Properties", value: 4 },
    { title: "Average score", value: 0 },
    { title: "Needs research", value: 2, attention: true },
    { title: "Due today", value: 0 },
    { title: "Other", value: -1 },
    { title: "Evidence", value: "Not evaluated" },
  ];
  assert.deepEqual(visibleDashboardMetrics(cards), [cards[0], cards[2], cards[4], cards[5]]);
  assert.equal(cards.length, 6);
  assert.deepEqual(visibleDashboardMetrics([{title:"Unread",value:0}]), []);
});

test("workflow stages with no properties are omitted without changing stage counts", () => {
  const stages = { NEW_LEAD: 3, QUALIFIED: 0, NEGOTIATING: 1, SOLD: 0 };
  assert.deepEqual(visibleStageCounts(stages), [["NEW_LEAD",3],["NEGOTIATING",1]]);
  assert.equal(stages.SOLD, 0);
  assert.deepEqual(visibleStageCounts({ NEW_LEAD:0, SOLD:0 }), []);
});
