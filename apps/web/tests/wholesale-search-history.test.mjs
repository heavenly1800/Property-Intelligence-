import test from "node:test";
import assert from "node:assert/strict";
import { historyKey, prepareSearch, readHistory, rememberSearch, writeHistory, validSearchBounds, validSearchLocation } from "../src/pages/wholesaleSearchHistory.ts";
import { readFileSync } from "node:fs";

const example = {city:"Akron",state:"OH",minimum:10000,maximum:135000,propertyType:"Single Family"};
const storage = () => {
  const values = new Map();
  return {getItem:key=>values.get(key)??null,setItem:(key,value)=>values.set(key,value),removeItem:key=>values.delete(key)};
};
test("blank, negative, nonfinite, over-limit, inverted bounds and whitespace-only cities fail before search", () => {
  assert.equal(validSearchBounds(0,0),false);
  for(const value of [-1,NaN,Infinity,100000001]) assert.equal(validSearchBounds(0,value),false);
  assert.equal(validSearchBounds(200,100),false);
  assert.equal(validSearchBounds(-1,100),false);
  assert.equal(validSearchBounds(0,100000000),true);
  assert.equal(validSearchLocation(" ","OH"),false);
  assert.equal(validSearchLocation("Akron",""),false);
  assert.equal(validSearchLocation("Akron","OH"),true);
});
test("recent searches are normalized, deduplicated, bounded and limited to location, range and property type",()=>{
  let items = rememberSearch([], {...example,city:" Akron ",state:"oh", allow_live:true,secret:"no"});
  assert.deepEqual(items,[example]);
  items = rememberSearch(items,{...example,city:"akron"});
  assert.equal(items.length,1);
  for(let i=1;i<=15;i++) items=rememberSearch(items,{...example,maximum:150000+i});
  assert.equal(items.length,10);
  assert.equal(items[0].maximum,150015);
  assert.equal(rememberSearch(items,{...example,maximum:0}),items);
});
test("browser history is account + organization isolated and does not load unsigned scopes",()=>{
  const db=storage();
  const key=historyKey("user-a","org-1");
  writeHistory(db,key,[example]);
  assert.deepEqual(readHistory(db,key),[example]);
  assert.deepEqual(readHistory(db,historyKey("user-b","org-1")),[]);
  assert.deepEqual(readHistory(db,historyKey("user-a","org-2")),[]);
  assert.deepEqual(readHistory(db,historyKey(null,"org-1")),[]);
  writeHistory(db,key,[]);
  assert.deepEqual(readHistory(db,key),[]);
});
test("corrupt and unavailable browser storage fails safely",()=>{
  const db=storage(), key=historyKey("a","b");
  db.setItem(key,"not json"); assert.deepEqual(readHistory(db,key),[]);
  db.setItem(key,JSON.stringify([{...example,maximum:0},example,{...example,propertyType:"Unknown"},example]));
  assert.deepEqual(readHistory(db,key),[example]);
  const blocked={getItem(){throw new Error("blocked")},setItem(){throw new Error("quota")},removeItem(){throw new Error("blocked")}};
  assert.deepEqual(readHistory(blocked,key),[]);
  assert.doesNotThrow(()=>writeHistory(blocked,key,[example]));
});
test("new or recalled search preserves active results, save state, budget, financial assumptions; does not run a search",()=>{
  const current={city:"Toledo",state:"OH",minimumPrice:100,inputs:{max_price:200000,property_type:"Condo",target_fee:5000},page:2,resultsScroll:50,result:{rows:[1]},budget:{remaining:1},saved:{a:1},workspaces:{a:1}};
  const blank=prepareSearch(current);
  assert.deepEqual([blank.city,blank.state,blank.inputs.max_price,blank.minimumPrice],["","",0,0]);
  const recalled=prepareSearch(current,example);
  assert.deepEqual([recalled.city,recalled.state,recalled.inputs.max_price,recalled.minimumPrice,recalled.inputs.property_type],["Akron","OH",135000,10000,"Single Family"]);
  for(const next of [blank,recalled]) {
    assert.equal(next.result,current.result);
    assert.equal(next.budget,current.budget);
    assert.equal(next.saved,current.saved);
    assert.equal(next.workspaces,current.workspaces);
    assert.equal(next.inputs.target_fee,5000);
  }
  assert.equal(current.city,"Toledo");
  assert.equal(prepareSearch(current,{...example,target:10000}).inputs.target_fee,10000);
  assert.equal(prepareSearch(current,{...example,target:0}).inputs.target_fee,0);
  assert.deepEqual(rememberSearch([],{...example,target:NaN}),[example]);
});
test("entrypoint explicitly disables invalid searches and records only successful ones", ()=>{
  const scanner=readFileSync(new URL("../src/pages/WholesaleScanner.tsx",import.meta.url),"utf8");
  const context=readFileSync(new URL("../src/context/WholesaleMarketSession.tsx",import.meta.url),"utf8");
  assert.match(context,/city: "", state: "", inputs: \{ \.\.\.scannerDefaults, max_price: 0 \}/);
  assert.match(scanner,/if \(busy \|\| !validLocation \|\| !validPriceBounds \|\| !searchAllowed \|\| partialCache\) return/);
  assert.match(scanner,/const response = await api.post<ScanResult>[\s\S]*recentSearches: rememberSearch/);
  assert.match(scanner,/setAllowLive\(false\);\s*setError\(""\);\s*setFormRevision/);
  assert.match(scanner,/emptyWhenZero=\{key === "target_fee" \|\| key === "max_price"\}/);
});
