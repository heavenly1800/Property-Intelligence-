import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import {
  addRepairActual, addRepairTemplate, applyItemizedBudget, comparableActuals, hasRepairOverrides,
  loadRepairTemplate, normalizeActual, normalizeRepairScope, previewRepairBudget, readRepairLibrary,
  repairLibraryKey, splitRepairRates, useActualRateReference, writeRepairLibrary,
} from "../src/pages/repairBudgetModel.ts";

const line = {
  category: "Flooring", unit: "square foot", quantity: 100,
  unit_cost_low: 5, unit_cost_high: 9, minimum_low: 700, minimum_high: 750, override: null,
  source_kind: "regional_allowance", source_detail: "Fixture regional allowance, 2026-01-01",
};
const scope = {profile_name: "Fixture regional", contingency_rate: .1, items: [
  line, {...line, quantity: 0}, {...line, override: 250}, {...line, override: 0},
]};
const emptyLibrary = {templates: [], actuals: []};

test("working budget prices each line once: quantity, minimum floor, overrides and separate optional buffer", () => {
  const result = previewRepairBudget(scope);
  assert.deepEqual(result.items, [
    {low: 700, central: 800, high: 900},
    {low: 0, central: 0, high: 0},
    {low: 250, central: 250, high: 250},
    {low: 0, central: 0, high: 0},
  ]);
  assert.deepEqual(result.subtotal, {low:950, central:1050, high:1150});
  assert.deepEqual(result.buffer, {low:95, central:105, high:115});
  assert.deepEqual(result.total, {low:1045, central:1155, high:1265});
  assert.deepEqual(previewRepairBudget({...scope, contingency_rate:0}).total, result.subtotal);
});

test("combined rates equal explicit material/labor split and never assume a split for regional rates", () => {
  const split = splitRepairRates(line, {material_low:3, material_high:4, labor_low:2, labor_high:5});
  assert.equal(split.source_kind,"manual_estimate");
  assert.equal(split.source_detail,null);
  assert.equal(split.unit_cost_low,5); assert.equal(split.unit_cost_high,9);
  assert.deepEqual(previewRepairBudget({...scope,items:[split]}).subtotal, {low:700,central:800,high:900});
  assert.ok(!Object.hasOwn(line,"material_labor"));
  assert.equal(normalizeRepairScope({...scope,items:[{...split,unit_cost_low:7}]}),null);
  assert.equal(normalizeRepairScope({...scope,items:[{...split,material_labor:{...split.material_labor,material_low:6}}]}),null);
});

test("invalid, inverted, overflow, malformed and untrusted values cannot enter an applicable budget", () => {
  for (const bad of [{quantity:Infinity},{quantity:-1},{unit_cost_low:10},{minimum_high:500},
    {override:-1},{unit:""},{category:"  "},{source_kind:"verified_actual"},{source_detail:"x".repeat(241)}]) {
    assert.equal(previewRepairBudget({...scope,items:[{...line,...bad}]}),null);
  }
  assert.equal(previewRepairBudget({...scope,items:[{...line,quantity:100000,unit_cost_high:100000000}]}),null);
  assert.equal(previewRepairBudget({...scope,items:[]}),null);
  assert.equal(previewRepairBudget({...scope,contingency_rate:2}),null);
  assert.equal(previewRepairBudget({...scope,items:Array(31).fill(line)}),null);
  assert.equal(previewRepairBudget(null),null);
});

test("apply requires explicit override replacement and preserves sale/valuation/other costs", () => {
  const input = {asking_price:85000, rehab_allowance:35000, terms:{buyer_contingency_rate:.1},
    repair_scope:null, listing_reference:{source_name:"fixture"},
    scenarios:Object.fromEntries(["conservative","central","optimistic"].map((name,i)=>[name,
      {resale_value:180000+i*10000,seller_price:65000+i*1000,repair_override:30000,holding_months:6}]))};
  const baseline = structuredClone(input);
  assert.equal(hasRepairOverrides(input),true);
  assert.strictEqual(applyItemizedBudget(input,scope,false),input);
  const output = applyItemizedBudget(input,scope,true);
  assert.deepEqual(output.repair_scope,normalizeRepairScope(scope));
  assert.deepEqual(output.terms,input.terms);
  assert.equal(output.asking_price,input.asking_price);
  assert.equal(output.rehab_allowance,input.rehab_allowance);
  assert.equal(output.listing_reference,input.listing_reference);
  for (const name of Object.keys(output.scenarios)) {
    assert.deepEqual(output.scenarios[name],{...input.scenarios[name],repair_override:null});
  }
  assert.deepEqual(input,baseline);
  assert.strictEqual(applyItemizedBudget(input,{items:[]},true),input);
});

test("reusable budgets are sanitized defensive copies; loading never implies current condition or local rates", () => {
  const saved = addRepairTemplate(emptyLibrary,"Cosmetic rehab",scope,"2026-12-27");
  assert.equal(saved.templates[0].scope.items[0].source_detail,undefined);
  assert.equal(emptyLibrary.templates.length,0);
  const recalled = loadRepairTemplate(saved.templates[0]);
  assert.equal(recalled.items[0].source_kind,"template_reference");
  assert.match(recalled.items[0].source_detail,/Copied from Cosmetic rehab/);
  assert.equal(recalled.profile_name,null);
  assert.equal(recalled.items[0].quantity,line.quantity);
  assert.notEqual(recalled.items[0],saved.templates[0].scope.items[0]);
  assert.equal(recalled.contingency_rate,scope.contingency_rate);
  assert.equal(addRepairTemplate(saved,"cosmetic REHAB",scope,"2026-12-27"),null);
  assert.equal(addRepairTemplate(saved,"Invalid",null,"2026-12-27"),null);
});

const actual = {category:"flooring",unit:"square foot",city:"Columbus",state:"OH",completed_on:"2025-07-01",quantity:100,total:950};
test("actual reference ranges only use matching locality, category and unit; no automatic repricing", () => {
  const second = {...actual,total:1150,completed_on:"2026-06-01"};
  const third = {...actual,total:1000,completed_on:"2026-01-01"};
  const stats = comparableActuals([actual,second,third,
    {...actual,city:"Toledo",total:400},{...actual,state:"OR",total:5000},{...actual,unit:"room",total:9000}],
    " Flooring ","square foot","COLUMBUS","oh");
  assert.deepEqual(stats,{count:3,low:9.5,central:10,high:11.5,oldest:"2025-07-01",newest:"2026-06-01"});
  assert.equal(comparableActuals([actual],"Flooring","square foot","Akron","OH"),null);
  const selected = useActualRateReference({...line,override:5000},stats,"Columbus","OH");
  assert.equal(selected.source_kind,"prior_actual_reference");
  assert.equal(selected.unit_cost_low,9.5);
  assert.equal(selected.unit_cost_high,11.5);
  assert.equal(selected.minimum_low,700);
  assert.equal(selected.override,null);
  assert.equal(selected.material_labor,null);
  assert.match(selected.source_detail,/3 user-entered completed repair/);
  assert.equal(line.unit_cost_low,5);
  assert.equal(normalizeActual({...actual,completed_on:"2025-02-30"}),null);
  assert.equal(normalizeActual({...actual,completed_on:"2099-01-01"}),null);
  assert.equal(normalizeActual({...actual,quantity:0}),null);
  assert.equal(normalizeActual({...actual,state:"Ohio"}),null);
  const withActual = addRepairActual(emptyLibrary,actual);
  assert.equal(withActual.actuals.length,1);
  assert.equal(addRepairActual(withActual,actual),null);
});

test("private local library isolates accounts and workspaces, ignores corrupt data and gracefully handles storage errors", () => {
  const store = new Map();
  const storage = {getItem:key=>store.get(key)??null,setItem:(key,value)=>store.set(key,value),removeItem:key=>store.delete(key)};
  const key = repairLibraryKey("user-a","org-a");
  const value = addRepairActual(addRepairTemplate(emptyLibrary,"Test budget",scope,"2026-12-27"),actual);
  assert.equal(writeRepairLibrary(storage,key,value),true);
  assert.deepEqual(readRepairLibrary(storage,key),value);
  assert.deepEqual(readRepairLibrary(storage,repairLibraryKey("user-b","org-a")),emptyLibrary);
  assert.deepEqual(readRepairLibrary(storage,repairLibraryKey("user-a","org-b")),emptyLibrary);
  assert.deepEqual(readRepairLibrary(storage,repairLibraryKey(undefined,"org-a")),emptyLibrary);
  storage.setItem(key,"bad");
  assert.deepEqual(readRepairLibrary(storage,key),emptyLibrary);
  assert.equal(writeRepairLibrary(storage,null,value),false);
  const broken = {getItem(){throw Error("blocked");},setItem(){throw Error("blocked");}};
  assert.deepEqual(readRepairLibrary(broken,key),emptyLibrary);
  assert.equal(writeRepairLibrary(broken,key,value),false);
});

test("technical deal entrypoint keeps repair edits staged and requires an explicit apply",()=>{
  const analysis=fs.readFileSync(new URL("../src/pages/WholesalePropertyAnalysis.tsx",import.meta.url),"utf8");
  const controls=fs.readFileSync(new URL("../src/pages/WholesaleUnderwritingControls.tsx",import.meta.url),"utf8");
  assert.match(analysis,/technicalView && <fieldset className="wholesale-controls-frame" disabled=\{!editable\}>[\s\S]*?<RehabilitationControls/);
  assert.match(controls,/const \[scope, setScope\] = useState<RepairScope \| null>\(draft.repair_scope\)/);
  assert.match(controls,/applyItemizedBudget\(current, scope, replaceOverrides\)/);
  assert.match(controls,/Replace all existing photo-based or manual repair total overrides/);
  assert.match(controls,/The repair-only buffer defaults to 0%/);
  assert.match(controls,/const regional|regional catalog suggests/);
  assert.match(controls,/PreviousRepairCosts/);
});
