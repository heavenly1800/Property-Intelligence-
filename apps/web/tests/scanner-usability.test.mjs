import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { scannerSearchIssue } from "../src/pages/scannerSearchValidation.ts";

const scanner = readFileSync(new URL("../src/pages/WholesaleScanner.tsx", import.meta.url), "utf8");
const css = readFileSync(new URL("../src/pages/WholesaleScanner.css", import.meta.url), "utf8");

test("missing mandatory search fields identify the first field to fill in order", () => {
  assert.equal(scannerSearchIssue("", "", 0, 0)?.field, "city");
  assert.equal(scannerSearchIssue("   ", "OH", 0, 100000)?.field, "city");
  assert.equal(scannerSearchIssue("Akron", "", 0, 0)?.field, "state");
  assert.equal(scannerSearchIssue("Akron", "O", 0, 100000)?.field, "state");
  assert.equal(scannerSearchIssue("Akron", "OH", 0, 0)?.field, "maximum");
  assert.equal(scannerSearchIssue("Akron", "OH", 0, Infinity)?.field, "maximum");
  assert.equal(scannerSearchIssue("Akron", "OH", 0, 100000001)?.field, "maximum");
  assert.equal(scannerSearchIssue("Akron", "OH", 100001, 100000)?.field, "minimum");
  assert.equal(scannerSearchIssue("Akron", "OH", -1, 100000)?.field, "minimum");
  assert.equal(scannerSearchIssue("Akron", "OH", 0, 100000), null);
  assert.equal(scannerSearchIssue(" Akron ", "oh", 1, 1), null);
});

test("search form can be submitted to reveal validation but still blocks invalid or disallowed calls", () => {
  assert.match(scanner, /<form key=\{formRevision\} noValidate[\s\S]*submitSearch\(event.currentTarget\)/);
  assert.match(scanner, /type="submit" className="scanner-primary" disabled=\{busy \|\| !searchAllowed\}/);
  assert.match(scanner, /if \(issue\) \{[\s\S]*?focusScannerField\(field\);[\s\S]*?return;/);
  assert.match(scanner, /input:invalid,select:invalid,textarea:invalid[\s\S]*?focusScannerField\(invalid\);[\s\S]*?return;/);
  assert.match(scanner, /\{formError && <p role="alert" className="scanner-error">\{formError\}<\/p>\}/);
  assert.match(scanner, /if \(partialCache\) \{[\s\S]*?return;/);
  assert.match(scanner, /if \(busy \|\| !validLocation \|\| !validPriceBounds \|\| !searchAllowed \|\| partialCache\) return/);
  assert.match(scanner, /if \(liveMode && !window\.confirm/);
  assert.match(scanner, /allow_live: liveMode/);
});

test("results auto-scroll only on a successful user-initiated scan, not initial or cached route restore", () => {
  assert.match(scanner, /const \[scrollAfterSearch, setScrollAfterSearch\] = useState\(false\)/);
  assert.match(scanner, /if \(showingAnalysis \|\| busy \|\| !scrollAfterSearch \|\| !result \|\| !resultsRef\.current\) return/);
  assert.match(scanner, /target\.scrollIntoView\(\{ block: "start", behavior: reducedMotion \? "instant" : "smooth" \}\)/);
  assert.match(scanner, /const response = await api\.post<ScanResult>[\s\S]*?setScrollAfterSearch\(true\)/);
  assert.equal((scanner.match(/setScrollAfterSearch\(true\)/g) ?? []).length, 1);
  assert.match(scanner, /ref=\{resultsRef\}[\s\S]*?Listings to research[\s\S]*?Matching deals[\s\S]*?No deals match/);
});

test("Simple mode retains access to sale exclusions, priority checks and result filters in expandable options", () => {
  assert.match(scanner, /<details id="scanner-sale-review"[^>]*open=\{technicalView\}>[\s\S]*?priority [\s\S]*?Excluded auction evidence[\s\S]*?ExaPriorityResearch/);
  assert.match(scanner, /<details className="scanner-collapsible scanner-match-details" open=\{technicalView\}>[\s\S]*?Why listings match or were excluded[\s\S]*?matchScreen\.rejected\.unverifiedSale/);
  assert.match(scanner, /<details className="command-card scanner-collapsible" open=\{technicalView\}>\s*<summary>Filter and sort matching deals<\/summary>[\s\S]*?Listing condition[\s\S]*?Search address[\s\S]*?Sort deals with the same match score/);
  assert.match(scanner, /Open priority checks/);
  assert.doesNotMatch(scanner, />New search<\/button>/);
  assert.match(scanner, /scanner-budget-compact[\s\S]*?<summary><span>Search credits<\/span>[\s\S]*?budget\.remaining/);
  assert.match(css, /\.professional-scanner \.scanner-discovery-grid \{ grid-template-columns: minmax\(0, 1fr\); \}/);
});

test("reviewer keeps private what-if calculations, never gains saved deal photo access", () => {
  const analysis = readFileSync(new URL("../src/pages/WholesalePropertyAnalysis.tsx", import.meta.url), "utf8");
  assert.match(scanner, /function saveAction[\s\S]*?return editable && id \? <SaveWholesaleOpportunity/);
  assert.match(scanner, /<WholesalePropertyAnalysis key=\{id\}[\s\S]*?crmPropertyId=\{editable \? market\.saved\[id\]\?\.property_id : undefined\}/);
  assert.doesNotMatch(scanner, /<WholesalePropertyAnalysis key=\{id\}[^;]+editable=\{editable\}/);
  assert.match(analysis, /stored, editable = true/);
  assert.match(analysis, /actions && row\.property_id && <a href=\{`#save-deal-for-photos-/);
});
