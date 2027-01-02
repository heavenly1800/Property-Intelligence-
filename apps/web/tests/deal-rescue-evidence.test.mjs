import assert from "node:assert/strict";
import test from "node:test";
import {dealRescueEvidence} from "../src/pages/dealRescueEvidenceModel.ts";
import {screenFinancialMatches} from "../src/pages/wholesaleMarketModel.ts";
const base={property_id:"a",address:"Fixture Lane",property_type:"Single Family",asking_price:100000,market_value_proxy:180000,market_value_low:160000,downside_net:4000,net_assignment_at_asking_proxy:6000,listing_last_seen_at:new Date().toISOString(),acquisition_evidence:{auction_screen:{status:"non_auction_reported",source:"fixture",observation:"reported sale"},transactions:[],price_warnings:[],indicators:[],remarks_available:true},flags:""};
const scope={minimum:0,maximum:200000,assumptions:{target_fee:10000}};
const result=row=>({rows:[row],comparables:[]});
const review=row=>dealRescueEvidence(row,result(row),scope);
test("rejection explanation agrees exactly with existing screen and never implies success",()=>{
 for(const row of [base,{...base,downside_net:5000},{...base,downside_net:0},{...base,market_value_proxy:null},{...base,asking_price:200001},{...base,acquisition_evidence:{...base.acquisition_evidence,auction_screen:{status:"auction"}}}]){
  const actual=screenFinancialMatches([row],0,200000,10000);
  assert.equal(review(row).matches,actual.matches.has(row));
  assert.equal(review(row).rejection,Object.keys(actual.rejected).find(k=>actual.rejected[k])??null);
 }
 assert.match(review(base).rescue.join(" "),/\$1,000/);
 assert.match(review({...base,downside_net:0}).rescue.join(" "),/positive profit/);
 assert.deepEqual(review({...base,acquisition_evidence:{...base.acquisition_evidence,auction_screen:{status:"auction"}}}).rescue,[]);
});
test("listed scenario ceiling uses only two supported dated scenario ceilings and distinguishes full goal from screen",()=>{
 const band={mode:"listed_assignment",reference_status:"recent_cached",reference_asking_price:100000,max_seller_discount_pct:25,wholesaler_expenses:0,target_net_income:10000,max_seller_contract_price:69000,max_buyer_acquisition_price:79000,status:"Requires verified cost improvements"};
 const row={...base,strategy_analysis:{conservative:band,central:{...band,max_seller_contract_price:80000,max_buyer_acquisition_price:90000}}};
 const actual=review(row);
 assert.match(actual.rescue.join(" "),/\$69,000/);
 assert.match(actual.rescue.join(" "),/\$31,000/);
 assert.match(actual.rescue.join(" "),/not a seller agreement/);
 const stale={...row,strategy_analysis:{...row.strategy_analysis,conservative:{...band,reference_status:"stale"}}};
 assert.doesNotMatch(review(stale).rescue.join(" "),/\$69,000/);
});
test("evidence checklist keeps cached sources and unknown repairs clear; comparables are correctly associated",()=>{
 const row={...base,listing_last_seen_at:null,rehab_estimate_evidence:{description_available:true,unpriced_or_unquantified_claims:[{category:"roof"}]}};
 const actual=dealRescueEvidence(row,{rows:[row],comparables:[{subject_property_id:"other",sale_price:1,sqft:1,distance_miles:1,sale_date:"2026-01-01"},{subject_property_id:"a",sale_price:1,sqft:1,distance_miles:1,sale_date:"2026-01-01"}]},scope);
 assert.match(actual.checklist[0].detail,/old or unknown/);
 assert.match(actual.checklist[2].detail,/1 comparable/);
 assert.match(actual.checklist[3].detail,/1 repair claim/);
 assert.equal(actual.checklist.length,5);
});
test("missing diagnostics or malformed thresholds do not assert an unsupported price",()=>{
 const row={...base,optimization:{thresholds:{max_seller_price:{status:"achievable",value:NaN},rehab_savings:{status:"impossible",value:10}}}};
 assert.doesNotMatch(review(row).rescue.join(" "),/ceiling:|savings needed/);
 assert.match(review(row).rescue.join(" "),/No supported adjustment/);
});
