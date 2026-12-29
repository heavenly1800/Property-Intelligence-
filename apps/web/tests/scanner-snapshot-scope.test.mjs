import test from "node:test";
import assert from "node:assert/strict";
import {scannerSnapshotScope} from "../src/pages/scannerSnapshotScope.ts";
import {scanAssumptions,scannerDefaults} from "../src/pages/wholesaleAnalysisModel.ts";
import {listingFreshness,validIsoDay} from "../src/pages/wholesaleCacheInventory.ts";
import {auctionStatus,assessAcquisition,isScreenableSale} from "../src/pages/wholesaleAcquisitionModel.ts";
import {screenFinancialMatches,reviewFlag} from "../src/pages/wholesaleMarketModel.ts";
import {savedListingFreshness} from "../src/pages/savedOpportunitiesModel.ts";
import {dealWorkflow} from "../src/pages/dealWorkflowModel.ts";

const draft={...scannerDefaults,max_price:200000,target_fee:10000};
const applied={...scanAssumptions(draft),repair_catalog_revision:"fixture-revision"};
const result={city:"Akron",state:"OH",property_type:"Single Family"};
const scope=(change={},city="Akron",state="OH",min=20000)=>scannerSnapshotScope(result,applied,{...draft,...change},city,state,min,5000);
test("cached snapshot narrows price locally, never claims new properties or silently uses changed goals",()=>{
 let view=scope({max_price:150000}," akron ","oh",25000);
 assert.equal(view.sameScope,true);assert.equal(view.minimum,25000);assert.equal(view.maximum,150000);
 assert.equal(view.costsChanged,false);assert.equal(view.expandedBudget,false);
 view=scope({max_price:300000,target_fee:25000},"Akron","OH",20000);
 assert.equal(view.expandedBudget,true);assert.equal(view.maximum,200000);
 assert.equal(view.costsChanged,true);assert.equal(view.target,10000);
 assert.equal(scope({buy_rate:3}).costsChanged,true);
 assert.equal(scope({repair:99999}).costsChanged,false); // automatic repair still selected
 assert.equal(scope({auto_repair:false,repair:99999}).costsChanged,true);
 assert.equal(scope({strategy:{...draft.strategy,buyer_discount:10}}).costsChanged,true);
 assert.equal(scope({max_price:0}).maximum,200000);
 assert.equal(scope({max_price:0}).minimum,5000);
});
test("preparing another city or property type never applies its draft price bounds to old results",()=>{
 for(const view of [scope({max_price:30000},"Toledo","OH",10000),scope({property_type:"Land",max_price:30000},"Akron","OH",10000),scope({max_price:0},"","",0)]){
  assert.equal(view.sameScope,false);assert.equal(view.city,"Akron");assert.equal(view.propertyType,"Single Family");
  assert.equal(view.minimum,5000);assert.equal(view.maximum,200000);
  assert.equal(view.expandedBudget,false);
 }
});
test("strict listing observation dates and saved summaries never infer freshness from revision time",()=>{
 const now=Date.parse("2026-12-28T12:00:00Z");
 assert.equal(validIsoDay("2026-02-30"),null);
 assert.equal(validIsoDay("2026-12-22bad"),null);
 assert.equal(listingFreshness("2026-12-21T23:00:00Z",now).stale,true);
 assert.equal(listingFreshness("2026-12-22T00:00:00Z",now).stale,false);
 assert.equal(listingFreshness("2026-12-28T15:00:00Z",now).stale,true);
 assert.equal(savedListingFreshness({updated_at:"2026-12-28"},now).stale,true);
 assert.equal(savedListingFreshness({listing_last_seen_at:null,original_listing_last_seen_at:"2026-12-22"},now).stale,false);
 assert.equal(savedListingFreshness({listing_last_seen_at:"2026-02-30",original_listing_last_seen_at:"2026-12-22"},now).stale,true);
});
const evidence=(screen,listing_status="Active")=>({auction_screen:screen,transactions:[{kind:"traditional",certainty:"reported",source:"source field",observation:"Regular sale"}],price_warnings:[],indicators:[],listing_status,remarks_available:true});
const regular={status:"non_auction_reported",source:"listing terms",observation:"Reported conventional"};
test("invalid or expired positive review is held; negative auction/off-market evidence remains excluded",()=>{
 const today="2026-12-28";
 for(const [checked_on,expires_on] of [[undefined,"2026-12-29"],["2026-12-29","2026-12-31"],["2026-12-21","2026-12-29"],["2026-12-20","2026-12-27"],["2026-12-25","not-a-date"],["2026-02-30","2026-12-29"]]) {
  const e=evidence({...regular,checked_on,expires_on});
  assert.equal(auctionStatus({acquisition_evidence:e},today),"unverified");
 }
 assert.equal(auctionStatus({acquisition_evidence:evidence({...regular,checked_on:"2026-12-21",expires_on:"2026-12-28"})},today),"non_auction_reported");
 for(const [status,listing_status,expected] of [["auction","Active","auction"],["non_auction_reported","Off Market","unavailable"],["unavailable","Active","unavailable"]]){
  const e=evidence({...regular,status,checked_on:"invalid",expires_on:"invalid"},listing_status);
  assert.equal(auctionStatus({acquisition_evidence:e},today),expected);assert.equal(isScreenableSale({acquisition_evidence:e}),false);
 }
});
test("stale listing retains conditional finance but never appears ready or unflagged",()=>{
 const base={address:"Synthetic fixture",property_type:"Single Family",asking_price:100000,market_value_proxy:180000,comparable_evidence_quality:"strong",downside_target_met:true,downside_net:10000,net_assignment_at_asking_proxy:15000,optimization:{classification:"Target achieved provisionally"},acquisition_evidence:evidence(regular)};
 const fresh={...base,listing_last_seen_at:new Date().toISOString()};
 const stale={...base,listing_last_seen_at:"2020-01-01"};
 assert.equal(assessAcquisition(fresh).view,"recommended");
 assert.equal(assessAcquisition(stale).view,"verification");
 assert.equal(assessAcquisition(base).view,"verification");
 assert.equal(reviewFlag(stale),true);
 assert.equal(screenFinancialMatches([stale],0,200000,10000).rows.length,1);
 const research=Object.fromEntries(["Listing identity and status","Full purchase price","Transaction type"].map(topic=>[topic,{status:"Verified by user",reviewed_on:new Date().toISOString().slice(0,10),finding:"fixture",reference:"fixture"}]));
 const progress={proposalPrepared:false,deliveryStatus:null};
 assert.equal(dealWorkflow(fresh,{research},true,progress,true).steps[0].status,"checked");
 const flow=dealWorkflow(stale,{research},true,progress,true);
 assert.equal(flow.steps[0].status,"needs-check");assert.equal(flow.next.id,"sale");
});
