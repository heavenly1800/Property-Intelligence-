import test from "node:test";
import assert from "node:assert/strict";
import { newWatchlist, saveWatchlist, readWatchlists, writeWatchlists, watchlistKey, compareWatchlist, staleDate, validSnapshot } from "../src/pages/marketWatchlistModel.ts";
import { readFileSync } from "node:fs";
const criteria={city:"Akron",state:"OH",propertyType:"Single Family",minimum:10000,maximum:150000,target:10000};
const row=(n,price,extra={})=>({id:"12345678-1234-1234-1234-"+String(n).padStart(12,"0"),address:n+" Synthetic Ave",price,listed_on:"2026-12-01",last_seen_on:"2026-12-20",source_status:"active",...extra});
const snapshot=(day,rows,extra={})=>({city:"Akron",state:"OH",property_type:"Single Family",fetched_at:`2026-12-${day}T10:00:00Z`,rows,source_row_count:rows.length,skipped_rows:0,page_limit_reached:false,sales_cached:true,...extra});
const now=Date.parse("2026-12-27T12:00:00Z");
test("saved criteria are distinct from recent searches, deduplicated and account/org scoped",()=>{
  const values=new Map();const storage={getItem:k=>values.get(k),setItem:(k,v)=>values.set(k,v)};
  const key=watchlistKey("user","org");const original=saveWatchlist([],criteria);
  assert.equal(original.length,1);assert.equal(saveWatchlist(original,{...criteria,city:" akron "}),original);
  assert.equal(saveWatchlist(original,{...criteria,maximum:0}),original);
  assert.equal(writeWatchlists(storage,key,original),true);
  assert.deepEqual(readWatchlists(storage,key),original);
  assert.deepEqual(readWatchlists(storage,watchlistKey("other","org")),[]);
  assert.deepEqual(readWatchlists(storage,watchlistKey("user","other")),[]);
  assert.deepEqual(readWatchlists(storage,watchlistKey(undefined,"org")),[]);
  assert.equal(writeWatchlists(null,key,original),false);
  let bounded=original;
  for(let i=1;i<20;i++) bounded=saveWatchlist(bounded,{...criteria,maximum:100000+i});
  assert.equal(bounded.length,10);
});
test("initial baseline and same snapshot do not fabricate changes; older and invalid snapshots rejected",()=>{
  const w=compareWatchlist(newWatchlist(criteria),snapshot(20,[row(1,100000)]),now);
  assert.equal(w.changeCount,0);assert.equal(w.previousFetchedAt,null);
  const same=compareWatchlist(w,snapshot(20,[row(1,90000)]),now);
  assert.equal(same.snapshot.rows[0].price,100000);
  assert.match(same.message,/Same cached page/);
  assert.throws(()=>compareWatchlist(w,snapshot(19,[]),now),/older/);
  assert.throws(()=>compareWatchlist(w,{...snapshot(21,[]),state:"CA"},now),/invalid/);
  assert.throws(()=>compareWatchlist(w,{...snapshot(21,[]),city:"AKRON"},now),/different query/);
  assert.equal(validSnapshot(snapshot(21,[row(1,100000),row(1,110000)]),criteria),false);
});
test("new page compares all IDs before applying budget and labels changes honestly",()=>{
  const a=snapshot(20,[row(1,160000),row(2,110000),row(3,90000),row(4,100000),row(5,200000)]);
  const b=snapshot(21,[row(1,140000),row(2,170000),row(4,100000,{listed_on:"2026-12-21"}),row(5,210000),row(6,90000)]);
  const w=compareWatchlist(compareWatchlist(newWatchlist(criteria),a,now),b,now);
  assert.deepEqual(w.changes.map(c=>[c.kind,c.address]),[
    ["price","1 Synthetic Ave"],["price","2 Synthetic Ave"],["possible_relist","4 Synthetic Ave"],["new","6 Synthetic Ave"],["removed","3 Synthetic Ave"]
  ]);
  assert.equal(w.changeCount,5);
  const same=compareWatchlist(w,b,now);assert.equal(same.changeCount,5);
  const reappear=compareWatchlist(w,snapshot(22,[...b.rows,row(3,95000)]),now);
  assert.deepEqual(reappear.changes.map(c=>c.kind),["reappeared"]);
});
test("unusable source rows withhold absence assertions and stale labels are explicit",()=>{
  const w=compareWatchlist(newWatchlist(criteria),snapshot(20,[row(1,100000)]),now);
  const next=compareWatchlist(w,snapshot(21,[],{source_row_count:1,skipped_rows:1,sales_cached:false}),now);
  assert.equal(next.changeCount,0);assert.match(next.message,/withheld/);
  assert.equal(staleDate("2026-12-01",now),"stale");
  assert.equal(staleDate("2026-12-26",now),"recent");
  assert.equal(staleDate(null,now),"unknown");
  assert.equal(staleDate("2027-01-01",now),"unknown");
});
test("cache-only watchlist entry point uses read-only snapshot, never starts search or paid refresh",()=>{
  const component=readFileSync(new URL("../src/pages/MarketWatchlists.tsx",import.meta.url),"utf8");
  const scanner=readFileSync(new URL("../src/pages/WholesaleScanner.tsx",import.meta.url),"utf8");
  assert.match(component,/api.get<unknown>\("\/wholesale-scanner\/watchlist-snapshot\?"/);
  assert.doesNotMatch(component,/api\.post|api\.put|api\.delete|setInterval/);
  assert.match(component,/Missing from the page does not mean sold/);
  assert.match(scanner,/<MarketWatchlists current=/);
  assert.match(scanner,/disabled=\{busy\} load=\{resetSearch\}/);
});
test("independent availability review can change while cache remains unchanged",()=>{
 const baseline=compareWatchlist(newWatchlist(criteria),snapshot(20,[row(1,100000)]),now);
 const result=compareWatchlist(baseline,snapshot(20,[row(1,90000,{availability_review:"unavailable"})]),now);
 assert.equal(result.snapshot.rows[0].price,100000);
 assert.equal(result.snapshot.rows[0].availability_review,"unavailable");
 assert.equal(result.changeCount,0);
});
