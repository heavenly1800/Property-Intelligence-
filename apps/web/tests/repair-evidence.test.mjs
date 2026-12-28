import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {activeRepairBudget, repairBreakdown, repairClaimPresentation, repairEvidenceSummary} from "../src/pages/repairEvidenceModel.ts";

const claim=(category,extra={})=>({category,source:"listing remarks",observation:"Synthetic "+category,...extra});
const evidence={version:"fixture",profile:"Akron synthetic catalog",effective_date:"2026-07-01",basis:"Fixture only",bathroom_count_assumed:false,description_available:true,description_fields:["remarks","description","remarks"],rate_profile_match:"city and ZIP",rate_source:"saved organization labor-and-material allowances; stored source note (unverified): Synthetic",
 listing_repair_claims:[
  claim("windows",{quantity:3,quantity_unit:"per item",estimated_allowance:4500,additional_allowance:4500,unit_rate_low:1000,unit_rate_high:2000}),
  claim("interior paint",{quantity:null,estimated_allowance:750,additional_allowance:0}),
  claim("roofing",{quantity:null,estimated_allowance:null,additional_allowance:0}),
 ],
 unpriced_or_unquantified_claims:[
  {...claim("interior paint"),reason:"Extent not supplied"},
  {...claim("roofing"),reason:"No matching rate; quote required"},
  {...claim("major/hidden scope"),reason:"Inspector required"},
  {...claim("major/hidden scope"),reason:"Inspector required"},
 ],
 planning_allowance:20000,additional_allowance:4500,description_priced_allowance:5250,repair_contingency_rate:.15,repair_contingency_cost:3675,scope_verification_required:true};
test("coverage distinguishes priced claims, partially priced checks, source fields and local profile",()=>{
 const info=repairEvidenceSummary(evidence,28500);
 assert.match(info.coverage,/2 priced claims, 3 scope\/rate checks/);
 assert.match(info.source,/City and ZIP matched.*Saved organization rates/);
 assert.deepEqual(info.descriptionFields,["Remarks","Description"]);
 assert.equal(info.date,"2026-07-01");assert.equal(info.requiresReview,true);
 const missing=repairEvidenceSummary({...evidence,description_available:false,description_fields:[],listing_repair_claims:[],unpriced_or_unquantified_claims:[],rate_profile_match:"national fallback; local rates unavailable",rate_source:"versioned built-in labor-and-material seed allowances; saved local catalog unavailable or incomplete"},25000);
 assert.match(missing.coverage,/No listing description supplied/);assert.match(missing.source,/National fallback; local rates unavailable.*Built-in planning rates/);assert.ok(missing.requiresReview);
 const generic=repairEvidenceSummary({...evidence,listing_repair_claims:[],unpriced_or_unquantified_claims:[],scope_verification_required:false},25000);
 assert.match(generic.coverage,/no identified repair claims/);assert.ok(generic.requiresReview);
 const legacy=repairEvidenceSummary({version:"old",profile:"Old",effective_date:"invalid"},25000);
 assert.match(legacy.coverage,/unknown/);assert.match(legacy.source,/Location match not recorded/);assert.equal(legacy.date,"Unknown");assert.equal(legacy.pricedCount,null);
 assert.equal(repairEvidenceSummary(undefined,0).total,0);
});
test("claim rendering keeps incremental and overlapping work separate, and never treats no price as zero",()=>{
 const [windows,paint,roof]=evidence.listing_repair_claims.map(repairClaimPresentation);
 assert.match(windows.quantity,/3 items/);assert.equal(windows.estimate,"$4,500");assert.match(windows.added,/\$4,500 added/);
 assert.match(windows.unitRate,/\$1,000–\$2,000 combined labor\/material/);
 assert.match(paint.quantity,/Minimum-job allowance only/);assert.match(paint.added,/Already included/);
 assert.match(roof.estimate,/Quote needed/);assert.match(roof.added,/Not priced; do not treat as zero cost/);assert.equal(roof.unitRate,null);
 assert.equal(repairClaimPresentation(claim("fixture",{estimated_allowance:0,additional_allowance:0})).estimate,"$0");
});
test("cost explanation preserves backend rounded amount and does not double count priced description claims",()=>{
 const model=repairBreakdown(evidence,28500);
 assert.deepEqual({base:model.base,extra:model.extra,reserve:model.reserve,total:model.total,rounding:model.rounding},{base:20000,extra:4500,reserve:3675,total:28500,rounding:325});
 assert.equal(model.listedClaimTotal,5250);assert.equal(model.reserveRate,.15);assert.equal(model.inconsistent,false);
 assert.equal(repairBreakdown(evidence,25000).inconsistent,true);
 assert.equal(repairBreakdown({...evidence,additional_allowance:undefined},28500).rounding,null);
 assert.equal(repairBreakdown({...evidence,repair_contingency_cost:0},24500).reserve,0);
});
test("active budget explanation separates matching automatic, changed, itemized and manual/photo override provenance",()=>{
 const row={rehab_assumption:28500,rehab_estimate_evidence:evidence};
 const make=(rehab_basis,rehab_cost,otherBasis=rehab_basis)=>({scenarios:{central:{rehab_basis,rehab_cost},conservative:{rehab_basis:otherBasis},optimistic:{rehab_basis}}});
 const draft={rehab_allowance:28500};
 const original=activeRepairBudget(row,draft,make("bundled_assumption",28500));
 assert.equal(original.originalMatch,true);assert.match(original.label,/Matches original/);
 const manual=activeRepairBudget(row,draft,make("manual_override",28500));
 assert.equal(manual.originalMatch,false);assert.equal(manual.original,28500);assert.match(manual.detail,/does not establish whether it came from photos/);
 const itemized=activeRepairBudget(row,draft,make("itemized_scope",18000,"manual_override"));
 assert.equal(itemized.originalMatch,false);assert.equal(itemized.amount,18000);assert.equal(itemized.otherScenarioBasis,true);
 const changed=activeRepairBudget(row,{rehab_allowance:18000},make("bundled_assumption",18000));
 assert.equal(changed.originalMatch,false);assert.match(changed.label,/General repair budget/);
 assert.equal(activeRepairBudget(row,draft,null).amount,null);
});
test("actual scanner and analysis display the shared coverage, current-vs-original explanation without new requests",()=>{
 const read=(file)=>readFileSync(new URL("../src/pages/"+file,import.meta.url),"utf8");
 const scan=read("WholesaleScanner.tsx"),analysis=read("WholesalePropertyAnalysis.tsx"),shared=read("WholesaleOptimization.tsx"),photo=read("WholesalePhotoEvidence.tsx");
 assert.match(scan,/<RepairEvidenceOverview evidence=\{row\.rehab_estimate_evidence\}/);
 assert.match(analysis,/activeRepairBudget\(row,draft,result\)/);
 assert.match(analysis,/Original screening evidence \(separate from the current budget\)/);
 assert.match(shared,/Combined material and labor allowances, not live quotes/);
 const section=shared.slice(shared.indexOf("export function RepairEvidenceOverview"),shared.indexOf("const criteriaLabels"));
 assert.doesNotMatch(section,/api\.|fetch\(/);
 assert.match(photo,/Cost profile not recorded/);assert.match(photo,/Repair contingency amount not recorded/);
});
