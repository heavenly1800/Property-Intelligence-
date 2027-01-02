import assert from "node:assert/strict";
import test from "node:test";
import { buildDailyDealShortlist } from "../src/pages/dailyDealShortlistModel.ts";
import { defaultExclusions } from "../src/pages/wholesaleAcquisitionModel.ts";
const now=new Date().toISOString(), old=new Date(Date.now()-10*86400000).toISOString();
const assumptions={ target_fee:10000, max_price:150000, strategy:{mode:"investor_value"} };
const base={property_id:"a", address:"100 Fixture Road", property_type:"Single Family", listing_last_seen_at:now,
  acquisition_evidence:{auction_screen:{status:"non_auction_reported",source:"fixture",observation:"reported traditional sale"},transactions:[{kind:"traditional",certainty:"reported",source:"fixture",observation:"conventional"}],price_warnings:[],indicators:[],remarks_available:true},
  category:"Meets target provisionally", asking_price:100000, market_value_proxy:200000, downside_net:12000, net_assignment_at_asking_proxy:17000,
  comparable_evidence_quality:"strong",comparable_evidence_score:80,flags:"",downside_target_met:true, optimization:{classification:"Target achieved provisionally"}};
const row=(id,patch={})=>({...base,property_id:id,address:id+" Fixture Road",...patch});
const build=(rows,limit=5)=>buildDailyDealShortlist({rows,property_type:"Single Family"},assumptions,0,150000,defaultExclusions,limit);
const ids=rows=>rows.map(e=>e.row.property_id);
test("strict screening, not high profit on auction, unavailable or disallowed terms",()=>{
 const auction={...base.acquisition_evidence,auction_screen:{status:"auction"}};
 const unavailable={...base.acquisition_evidence,auction_screen:{status:"unavailable"}};
 const nonassign={...base.acquisition_evidence,transactions:[{kind:"non_assignable",certainty:"explicit",source:"fixture",observation:"assignment prohibited"}]};
 const r=build([row("ok"),row("auction",{acquisition_evidence:auction,downside_net:99999}),row("unavailable",{acquisition_evidence:unavailable}),row("nonassign",{acquisition_evidence:nonassign}),row("tooexpensive",{asking_price:160000}),row("low",{downside_net:4999}),row("zero",{downside_net:0}),row("unknown",{acquisition_evidence:undefined})]);
 assert.equal(r.matching,1);assert.deepEqual(ids(r.review),["ok"]);assert.equal(r.verify.length,0);
});
test("conditional match ranking respects target, evidence, conservative net, and signals; original snapshot unchanged",()=>{
 const signal=(kind,source)=>({kind,source,observation:"fixture signal"});
 const list=[row("sparse",{comparable_evidence_score:60}),row("higherEvidence",{comparable_evidence_score:95}),row("highestNet",{downside_net:22000}),row("lessFit",{downside_net:7000,comparable_evidence_score:99}),row("signal",{acquisition_evidence:{...base.acquisition_evidence,indicators:[signal("price_reduction","listing price history")]}}),row("normal")];
 const before=list.map(x=>x.property_id);
 assert.deepEqual(ids(build(list).review),["higherEvidence","highestNet","signal","normal","sparse"]);
 assert.deepEqual(list.map(x=>x.property_id),before);
});
test("stale and weak or uncertain evidence never jump into the review-first group",()=>{
 const likely={...base.acquisition_evidence,auction_screen:{status:"likely_non_auction"}};
 const r=build([row("fresh"),row("stale",{listing_last_seen_at:old,downside_net:99999}),row("weak",{comparable_evidence_quality:"weak",comparable_evidence_score:10}),row("missing",{comparable_evidence_score:undefined}),row("likely",{acquisition_evidence:likely}),row("repair",{rehab_estimate_evidence:{scope_verification_required:true}})]);
 assert.deepEqual(ids(r.review),["fresh"]);assert.equal(r.verify.length,5);
 assert.ok(r.verify.every(entry=>entry.reasons.length>0));
});
test("duplicate identities, missing IDs, research-only and invalid limit fail safely",()=>{
 assert.equal(build([row("same"),row("same"),row(undefined)]).matching,0);
 assert.deepEqual(buildDailyDealShortlist({rows:[row("land")],property_type:"Land"},assumptions,0,150000,defaultExclusions).review,[]);
 assert.equal(build([row("one")],0).matching,0);
 assert.equal(build(Array.from({length:25},(_,i)=>row(String(i))),100).review.length,10);
});
