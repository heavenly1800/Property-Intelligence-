import test from "node:test";
import assert from "node:assert/strict";
import {validRefreshStatus,refreshRequest} from "../src/pages/listingRefreshModel.ts";
import {readFileSync} from "node:fs";
const criteria={city:"fixture",state:"OH",propertyType:"Single Family",minimum:0,maximum:150000};
const status={eligible:true,reason:null,city:"Fixture",state:"OH",property_type:"Single Family",previous_fetched:"2026-12-01T00:00:00Z",next_eligible_at:"2026-12-08T00:00:00Z",remaining:35,request_cost:1,sales_cached:false};
test("refresh status accepts exact market, one request, known allowance",()=>{
  assert.equal(validRefreshStatus(status,criteria),true);
  for(const v of [null,{...status,city:"Other"},{...status,state:"CA"},{...status,property_type:"Condo"},{...status,remaining:0},{...status,request_cost:2},{...status,previous_fetched:"bad"},{...status,eligible:"true"}]) assert.equal(validRefreshStatus(v,criteria),false);
});
test("request bound to exact version and deliberate confirmation",()=>{
  assert.equal(refreshRequest(status,false),null);
  assert.equal(refreshRequest({...status,eligible:false},true),null);
  assert.equal(refreshRequest({...status,remaining:0},true),null);
  assert.deepEqual(refreshRequest(status,true),{city:"Fixture",state:"OH",property_type:"Single Family",previous_fetched:status.previous_fetched,confirm_one_request:true});
});
test("separate paid action never automatic, ordinary cached guard unchanged",()=>{
  const component=readFileSync(new URL("../src/pages/ListingRefresh.tsx",import.meta.url),"utf8");
  const scanner=readFileSync(new URL("../src/pages/WholesaleScanner.tsx",import.meta.url),"utf8");
  assert.match(component,/role!=="owner"/);assert.match(component,/window.confirm\("Spend exactly ONE RentCast/);
  assert.match(component,/if\(!body\)return;/);assert.match(component,/api.post<[^>]+>\("\/wholesale-scanner\/listing-refresh",body\)/);
  assert.match(component,/!baselineMatches/);assert.doesNotMatch(component,/useEffect|setInterval/);assert.match(scanner,/personalRemaining !== 0 && cacheAllowsLive/);
});
