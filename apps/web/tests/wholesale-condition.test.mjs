import assert from "node:assert/strict";
import test from "node:test";
import { listingCondition, matchesCondition, conditionPriority, listingRepresentationLabel } from "../src/pages/wholesaleConditionModel.ts";
import { selectOpportunities, defaultFilters, newWholesaleScanFilters, screenFinancialMatches } from "../src/pages/wholesaleMarketModel.ts";
const row=(status,id)=>({acquisition_evidence: { auction_screen: {status:"non_auction_reported",source:"fixture",observation:"Explicit non-auction"}, transactions: [], price_warnings: [], indicators: [] },address:id,category:"Meets target provisionally", property_type:"Single Family", asking_price:100000, market_value_proxy:200000, downside_net:10000, net_assignment_at_asking_proxy:12000, comp_quality:"stronger", listing_condition_evidence:status?{status,claims:[],basis:"listing_claims_only"}:undefined});
test("legacy, stylistic or otherwise unknown condition is never inferred to be repaired or renovated",()=>{
 const unknown=row(undefined,"Unknown");
 assert.equal(listingCondition(unknown),"unknown");
 assert.equal(matchesCondition(unknown,"repair"),false);
 assert.equal(matchesCondition(unknown,"exclude_renovated"),true);
});
test("condition filters narrow cached matches without changing financial qualification",()=>{
 const rows=[row("renovated","Renovated"),row("mixed","Mixed"),row("repair","Repair"),row(undefined,"Unknown")];
 const financiallyQualified=screenFinancialMatches(rows,0,200000,10000).rows;
 assert.equal(financiallyQualified.length,4);
 assert.deepEqual(selectOpportunities(financiallyQualified,{...defaultFilters,condition:"exclude_renovated",sort:"condition"}).map(r=>r.address),["Repair","Mixed","Unknown"]);
 assert.deepEqual(selectOpportunities(financiallyQualified,{...defaultFilters,condition:"repair",sort:"condition"}).map(r=>r.address),["Repair"]);
 assert.deepEqual(selectOpportunities(financiallyQualified,{...defaultFilters,sort:"condition"}).map(r=>r.address),["Repair","Mixed","Unknown","Renovated"]);
 assert.ok(conditionPriority(rows[0])<conditionPriority(rows[3]));
});
test("a sourced pre-foreclosure report alone does not remove a financially viable candidate or establish condition",()=>{
 const candidate=row(undefined,"Claimed status");
 candidate.acquisition_evidence={...candidate.acquisition_evidence,transactions:[{kind:"pre_foreclosure",source:"source field",observation:"isPreForeclosure: true",certainty:"reported"}],price_warnings:[],indicators:[],remarks_available:false,price_history_available:false,listing_status:"Active",listing_source:null};
 assert.equal(screenFinancialMatches([candidate],0,200000,10000).rows.length,1);
 assert.equal(listingCondition(candidate),"unknown");
});
test("manual condition reviews override filtering locally without mutating attributed data or financial identity",()=>{
 const rows=[row("renovated","Renovated claim"), row(undefined,"Unknown claim"), row("repair","Repair claim")];
 const reviews=new Map([[rows[0],"repair"],[rows[1],"renovated"],[rows[2],"unknown"]]);
 const lookup=r=>reviews.get(r);
 const matches=screenFinancialMatches(rows,0,200000,10000).rows;
 assert.deepEqual(selectOpportunities(matches,{...defaultFilters,condition:"repair",sort:"condition"},undefined,lookup),[rows[0]]);
 assert.deepEqual(selectOpportunities(matches,{...defaultFilters,condition:"exclude_renovated",sort:"condition"},undefined,lookup),[rows[0],rows[2]]);
 assert.deepEqual(selectOpportunities(matches,{...defaultFilters,sort:"condition"},undefined,lookup),[rows[0],rows[2],rows[1]]);
 assert.equal(listingCondition(rows[0]),"renovated");
 reviews.delete(rows[0]);
 assert.deepEqual(selectOpportunities(matches,{...defaultFilters,condition:"repair",sort:"condition"},undefined,lookup),[]);
});

test("a financially qualifying renovated property with sourced pre-foreclosure remains researchable under hide renovated",()=>{
 const candidate=row("renovated","Reported renovated and pre-foreclosure");
 candidate.acquisition_evidence={...candidate.acquisition_evidence,transactions:[{kind:"pre_foreclosure",source:"source field",observation:"isPreForeclosure: true",certainty:"reported"}],price_warnings:[],indicators:[],remarks_available:false,price_history_available:false,listing_status:"Active",listing_source:null};
 assert.equal(matchesCondition(candidate,"exclude_renovated"),true);
 assert.equal(matchesCondition(candidate,"exclude_renovated","renovated"),true);
 assert.equal(matchesCondition(candidate,"repair"),false);
 candidate.acquisition_evidence.transactions.push({kind:"pre_foreclosure",source:"listing remarks",observation:"not pre-foreclosure",certainty:"negated"});
 assert.equal(matchesCondition(candidate,"exclude_renovated"),false);
});

test("representation uses explicit sourced status or supplied contacts, never infers owner listed from missing metadata",()=>{
 const unknown=row(undefined,"Unknown");
 assert.equal(listingRepresentationLabel(unknown),"Unknown");
 assert.equal(listingRepresentationLabel({...unknown,listing_contacts:[{role:"Listing agent"}]}),"Agent/broker metadata supplied");
 assert.equal(listingRepresentationLabel({...unknown,listing_representation:{status:"owner_listed",basis:"source field"}}),"Owner-listed (source-reported)");
 assert.equal(listingRepresentationLabel({...unknown,listing_contacts:[{role:"Listing agent"}],listing_representation:{status:"unknown",basis:"conflict"}}),"Unknown");
});


test("new wholesale scan filters suppress reported renovations without hiding unknown condition or pre-foreclosure research",()=>{
 const repaired=row("repair","Repair"), unknown=row(undefined,"Unknown"), renovated=row("renovated","Renovated"), pre=row("renovated","Pre-foreclosure");
 pre.acquisition_evidence.transactions=[{kind:"pre_foreclosure",certainty:"reported",source:"fixture",observation:"Reported pre-foreclosure"}];
 assert.deepEqual(selectOpportunities([renovated,unknown,repaired,pre],newWholesaleScanFilters).map(r=>r.address),["Repair","Unknown","Pre-foreclosure"]);
 assert.equal(selectOpportunities([renovated,unknown,repaired,pre],defaultFilters).length,4);
});
