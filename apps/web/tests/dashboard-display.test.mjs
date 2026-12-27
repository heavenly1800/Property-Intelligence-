import fs from "node:fs";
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

test("the dashboard property card uses its own matching Midnight surface and foreground", () => {
  const component = fs.readFileSync(new URL("../src/components/property/PropertyCard.tsx", import.meta.url), "utf8");
  const cardCss = fs.readFileSync(new URL("../src/components/property/PropertyCard.css", import.meta.url), "utf8");
  const theme = fs.readFileSync(new URL("../src/professional-midnight.css", import.meta.url), "utf8");
  assert.match(component, /import "\.\/PropertyCard.css"/);
  assert.match(component, /<Link\s+to=\{\x60\/properties\/\$\{property\.property_id\}\x60\}\s+className="property-summary-link"/);
  assert.match(component, /<article className="property-summary-card">/);
  assert.doesNotMatch(component, /background:\s*"#fff"/);
  assert.match(cardCss, /\.pi-content:has\(\.dashboard-hero\) \.property-summary-card\s*\{[^}]*background:\s*var\(--pi-panel\)[^}]*color:\s*var\(--pi-text\)/);
  assert.match(cardCss, /\.pi-content:has\(\.dashboard-hero\) \.property-summary-score\s*\{[^}]*color:\s*var\(--pi-brass\)/);
  assert.match(cardCss, /\.pi-content:has\(\.dashboard-hero\) \.property-summary-overdue\s*\{[^}]*color:\s*var\(--pi-danger\)/);
  const luminance = hex => [1,3,5].map(i => parseInt(hex.slice(i,i+2),16)/255)
    .map(v => v <= 0.04045 ? v/12.92 : ((v+0.055)/1.055)**2.4)
    .reduce((sum,v,i) => sum + v*[0.2126,0.7152,0.0722][i],0);
  const token = name => theme.match(new RegExp("--pi-"+name+":\\s*(#[a-f0-9]{6});","i"))?.[1];
  const bg = token("panel");
  for (const name of ["text","brass","danger"]) {
    const color = token(name);
    assert.ok(color && bg);
    const [a,b] = [luminance(color),luminance(bg)].sort((x,y) => y-x);
    assert.ok((a+0.05)/(b+0.05) >= 4.5, name+" text must have AA contrast against the card");
  }
});
