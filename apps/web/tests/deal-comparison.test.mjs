import test from "node:test";
import assert from "node:assert/strict";
import {buildBuyerPacket,buyerPacketHtml,buyerPacketSections,comparisonRow,compareMoney,packetCanExport,toggleCompare,publicPacketSource} from "../src/pages/dealComparisonModel.ts";
const central={resale_value:250000,negotiated_purchase_price:90000,buyer_acquisition_price:110000,assignment_fee:20000,net_wholesale_income:18000,investor_net_profit:45000,investor_roi_pct:28,rehab_cost:35000,buyer_project_cost:205000,holding_months:6,holding:{taxes:500},financing:{interest:2000}};
const record={property_id:"fixture",version:7,updated_at:"2026-12-18T00:00:00Z",imported_at:"2026-12-01T00:00:00Z",
 checklist:["private due diligence"],original_listing:{source:"Fixture cache",provider_property_id:"secret-provider-key",listing_last_seen_at:"2026-12-17T00:00:00Z"},
 market_snapshot:{screened_at:"2026-12-17T00:00:00Z",row:{address:"10 Example St, Akron, OH 44312",city:"Akron",state:"OH",property_type:"Single Family",asking_price:120000,listing_source_url:"https://example.com/home?token=secret#fragment",listing_contacts:[{name:"secret contact"}],listing_anomalies:[],comp_quality:"limited",acquisition_evidence:{auction_screen:{status:"non_auction_reported"},transactions:[],price_warnings:[],listing_status:"Active"}}},
 current_underwriting:{assumptions:{terms:{mode:"detailed"},scenarios:{central:{valuation_basis:"market_value_proxy"}}},results:{scenarios:{central,conservative:{...central,net_wholesale_income:5000,investor_net_profit:-3000},optimistic:{...central,investor_net_profit:56000}}}}};
test("compare cap and separate user/buyer profit including negative results",()=>{
 assert.deepEqual(toggleCompare(["a","b","c","d"],"e"),["a","b","c","d"]);
 assert.deepEqual(toggleCompare(["a","b"],"a"),["b"]);
 const row=comparisonRow(record,"2026-12-19");
 assert.equal(row.yourProfit,18000);assert.equal(row.buyerProfit,45000);
 assert.equal(row.cautiousYourProfit,5000);assert.equal(row.cautiousBuyerProfit,-3000);
 assert.equal(row.sellerPrice,90000);assert.equal(row.buyerPrice,110000);
 assert.equal(row.listingSeen,"2026-12-17");assert.equal(compareMoney(null),"Unknown");
 assert.notEqual(compareMoney(-3000),compareMoney(0));
});
test("buyer packet only whitelist facts, no private details/fees/photos, escaped HTML",()=>{
 const packet=buildBuyerPacket({...record,market_snapshot:{...record.market_snapshot,row:{...record.market_snapshot.row,address:"<script>alert(1)</script>"}}},"2026-12-19");
 const serialized=JSON.stringify(packet),html=buyerPacketHtml(packet);
 for(const forbidden of ["private due diligence","secret-provider-key","secret contact","net_wholesale_income","assignment_fee","negotiated_purchase_price","18000","90000","token=secret"]) {
  assert.ok(!serialized.includes(forbidden),forbidden);assert.ok(!html.includes(forbidden),forbidden);
 }
 assert.ok(html.includes("&lt;script&gt;alert(1)&lt;/script&gt;"));
 assert.ok(!html.includes("<script>"));
 assert.ok(html.includes("Estimated buyer profit"));
 assert.ok(html.includes("2026-12-17"));
 assert.ok(html.includes("not a verified after-repair valuation"));
 assert.equal(publicPacketSource("javascript:alert(1)"),null);
 assert.equal(publicPacketSource("https://example.com/home?token=secret#fragment"),null);
 assert.equal(publicPacketSource("https://private-token.www.zillow.com/home/account-token?token=secret#fragment"),"zillow.com");
 assert.equal(publicPacketSource("https://zillow.com.evil.test/home"),null);
 assert.ok(packetCanExport(packet));
});
test("no buyer packet export on excluded, unverified, expired, incomplete or inconsistent sales",()=>{
 for(const evidence of [
  {auction_screen:{status:"auction"},transactions:[],price_warnings:[]},
  {auction_screen:{status:"unverified"},transactions:[],price_warnings:[]},
  {auction_screen:{status:"unavailable"},transactions:[],price_warnings:[]},
  {auction_screen:{status:"non_auction_reported"},listing_status:"Pending",transactions:[],price_warnings:[]},
  {auction_screen:{status:"non_auction_reported",expires_on:"2026-12-01"},transactions:[],price_warnings:[]},
  {auction_screen:{status:"non_auction_reported"},transactions:[{kind:"non_assignable",certainty:"reported"}],price_warnings:[]},
 ])assert.equal(packetCanExport(buildBuyerPacket({...record,market_snapshot:{...record.market_snapshot,row:{...record.market_snapshot.row,acquisition_evidence:evidence}}},"2026-12-19")),false);
 assert.equal(packetCanExport(buildBuyerPacket({...record,current_underwriting:{...record.current_underwriting,results:{scenarios:{central:{...central,buyer_acquisition_price:null},conservative:central,optimistic:central}}}},"2026-12-19")),false);
});

test("saved central estimates have complete min/max scenario ranges with negative and zero results preserved",()=>{
 const row=comparisonRow(record,"2026-12-19");
 assert.deepEqual(row.yourProfitRange,{low:5000,high:18000});
 assert.deepEqual(row.buyerProfitRange,{low:-3000,high:56000});
 assert.deepEqual(row.repairRange,{low:35000,high:35000});
 assert.deepEqual(row.resaleRange,{low:250000,high:250000});
 const incomplete=structuredClone(record); incomplete.current_underwriting.results.scenarios.optimistic.investor_net_profit=null;
 const result=comparisonRow(incomplete,"2026-12-19"); assert.equal(result.buyerProfitRange,null); assert.equal(result.buyerProfit,45000);
 const zero=structuredClone(record);zero.current_underwriting.results.scenarios.central.net_wholesale_income=0;
 assert.equal(comparisonRow(zero,"2026-12-19").yourProfit,0);
});

test("recommended seller offer is not the tested price and is suppressed for incompatible sale terms",()=>{
 const r=structuredClone(record);r.current_underwriting.results.scenarios.central.negotiation_range={low:80000,recommended:85000,high:90000};
 assert.equal(comparisonRow(r,"2026-12-19").recommended.recommended,85000);
 assert.equal(comparisonRow(r,"2026-12-19").sellerPrice,90000);
 r.market_snapshot.row.acquisition_evidence.transactions=[{kind:"non_assignable",certainty:"explicit"}];
 let row=comparisonRow(r,"2026-12-19");assert.ok(row.excluded);assert.equal(row.recommended,null);assert.equal(row.sellerPrice,90000);
 r.market_snapshot.row.acquisition_evidence.transactions=[{kind:"non_assignable",certainty:"explicit"},{kind:"assignable",certainty:"reported"}];
 row=comparisonRow(r,"2026-12-19");assert.match(row.saleStatus,/Conflicting/);assert.equal(row.recommended,null);
 r.market_snapshot.row.acquisition_evidence.transactions=[];r.market_snapshot.row.listing_anomalies=["listing text: minimum bid"];
 row=comparisonRow(r,"2026-12-19");assert.equal(row.excluded,true);assert.equal(row.recommended,null);
});

test("listed assignment starting price uses the shared solver window but profit ranges describe saved scenarios",()=>{
 const r=structuredClone(record); const a=r.current_underwriting.assumptions;const result=r.current_underwriting.results.scenarios;
 a.strategy={mode:"listed_assignment",max_seller_discount_rate:.25};a.asking_price=120000;
 a.terms={assignment_fee:null,target_fee:10000,own_cost:1000}; result.conservative.buyer_ceiling=110000; result.central.buyer_ceiling=115000;
 const row=comparisonRow(r,"2026-12-19");assert.deepEqual(row.recommended,{low:90000,high:104000,recommended:97000});
 assert.equal(row.sellerPrice,90000);assert.equal(row.yourProfit,18000);assert.deepEqual(row.yourProfitRange,{low:5000,high:18000});
});

test("date and verification must be separately observed, never inferred from model or partial note",()=>{
 const r=structuredClone(record);
 r.market_snapshot.row.acquisition_evidence.auction_screen={status:"non_auction_reported",checked_on:"2026-12-15",expires_on:"2026-12-22"};
 r.current_underwriting.research={
  "Listing identity and status":{status:"Verified by user",finding:"private finding",reference:"private source"},
  "Full purchase price":{status:"Verified by user",finding:"stale guess",reference:""},
  "Transaction type":{status:"Conflicting evidence",finding:"private disagreement",reference:"private source"},
  "Contract assignability":{status:"Provisionally supported",finding:"",reference:""},
 };
 let row=comparisonRow(r,"2026-12-19");
 assert.match(row.listingFreshness,/2 days ago.*not a live check/);
 assert.match(row.saleCheck,/Source checked 2026-12-15.*Expires 2026-12-22/);
 assert.match(row.listingResearch,/Previously marked verified.*date not recorded/);assert.equal(row.priceResearch,"Not verified");
 assert.match(row.termsResearch,/Conflicting/);assert.match(row.assignmentResearch,/not verified/);
 assert.ok(!JSON.stringify(row).includes("private finding"));assert.ok(!JSON.stringify(row).includes("private source"));
 row=comparisonRow(r,"2027-01-19");assert.match(row.listingFreshness,/Stale cached/);assert.match(row.saleStatus,/expired/);assert.equal(row.recommended,null);
 r.market_snapshot.row.listing_last_seen_at="2026-12-31";row=comparisonRow(r,"2026-12-19");assert.equal(row.listingSeen,"Unknown");assert.match(row.listingFreshness,/invalid/);
 r.market_snapshot.row.listing_last_seen_at="2026-02-30";assert.match(comparisonRow(r,"2026-12-19").listingFreshness,/unknown/i);
});

test("buyer report projects exactly one selected scenario and named costs, without internal amounts or loan principal",()=>{
 const r=structuredClone(record);
 r.original_listing.source="RentCast";
 r.market_snapshot.cache_freshness={properties:"2026-12-15T12:00:00Z"};
 r.market_snapshot.row.listing_source_url="https://private-subdomain.redfin.com/private-path-token?private-query=1";
 r.market_snapshot.row.acquisition_evidence.auction_screen.checked_on="2026-12-16";
 r.market_snapshot.row.acquisition_evidence.auction_screen.expires_on="2026-12-23";
 const central=r.current_underwriting.results.scenarios.central;
 Object.assign(central,{acquisition:{buyer_purchase_closing:2400,buyer_closing_percentage_cost:2000,buyer_closing_fixed_cost:400,wholesaler_expenses:4621},holding:{taxes:1100,insurance:500,utilities:500,other:500,secret_note:11481},financing:{interest:4100,points:500,origination:500,principal:88123},disposition:{closing:6000,commission:10000,other:500},buyer_contingency_cost:5000});
 const packet=buildBuyerPacket(r,"2026-12-19","central");
 assert.equal(packet.scenario.buyerPrice,110000);
 assert.equal(packet.scenario.purchaseClosing,2400);
 assert.equal(packet.scenario.holding,2600);
 assert.equal(packet.scenario.financing,5100);
 assert.equal(packet.scenario.resaleCosts,16500);
 assert.equal(packet.sourceHost,"redfin.com");
 assert.match(packet.listingFreshness,/not a live check/);
 assert.match(packet.comparableCache,/2026-12-15/);
 assert.match(packet.saleCheck,/2026-12-16/);
 const html=buyerPacketHtml(packet),json=JSON.stringify(packet);
 for(const secret of ["private-subdomain","private-path-token","private-query","88123","88,123","4621","4,621","11481","11,481","private due diligence","Optimistic","Cautious","secret contact"]) {
  assert.ok(!json.includes(secret),secret);assert.ok(!html.includes(secret),secret);
 }
 for(const {heading,rows} of buyerPacketSections(packet)){
  assert.ok(html.includes(heading));for(const [label] of rows)assert.ok(html.includes(label),label);
 }
 const chosen=buildBuyerPacket(r,"2026-12-19","conservative");
 assert.equal(chosen.scenario.label,"Cautious"); assert.equal(chosen.scenario.buyerProfit,-3000);
 assert.equal(chosen.scenario.purchaseClosing,null);assert.equal(chosen.scenario.financing,null);
 assert.ok(!JSON.stringify(chosen).includes('"buyerProfit":45000'));
 assert.ok(packetCanExport(chosen));
 r.current_underwriting.assumptions.terms.mode="simplified";
 r.current_underwriting.results.scenarios.central.holding={bundled_holding_and_financing:9234};
 const simplified=buildBuyerPacket(r,"2026-12-19");
 assert.equal(simplified.scenario.holding,9234);assert.equal(simplified.scenario.financing,null);
 assert.ok(!buyerPacketHtml(simplified).includes("Financing costs (excludes loan principal)"));
});
test("buyer report blocks stale or unknown listing dates and conflicting research, preserving uncertainty in preview",()=>{
 for(const date of [null,"2026-11-01","2027-01-01","2026-02-30"]){
  const r=structuredClone(record);r.original_listing.listing_last_seen_at=date;
  const packet=buildBuyerPacket(r,"2026-12-19");
  assert.equal(packetCanExport(packet),false);assert.match(packet.blockers.join(" "),/stale, invalid or unavailable/);
 }
 const r=structuredClone(record);r.current_underwriting.research={"Full purchase price":{status:"Conflicting evidence",finding:"secret finding",reference:"secret reference"}};
 const packet=buildBuyerPacket(r,"2026-12-19");
 assert.equal(packetCanExport(packet),false);
 assert.match(packet.blockers.join(" "),/conflicting evidence/);
 assert.ok(!JSON.stringify(packet).includes("secret finding"));assert.ok(!buyerPacketHtml(packet).includes("secret reference"));
});
test("buyer report suppresses unrecognized provider and raw evidence values rather than leaking metadata",()=>{
 const r=structuredClone(record);r.original_listing.source="private-provider-token";r.market_snapshot.row.property_type="PRIVATE_NOTES";
 r.market_snapshot.row.comp_quality="PRIVATE_QUALITY";r.market_snapshot.row.acquisition_evidence.listing_status="PRIVATE_STATUS";
 const output=JSON.stringify(buildBuyerPacket(r,"2026-12-19"));
 for(const secret of ["private-provider-token","PRIVATE_NOTES","PRIVATE_QUALITY","PRIVATE_STATUS"])assert.ok(!output.includes(secret));
});

test("seven-day listing review threshold aligns report gating with saved comparison and keeps historical numbers",()=>{
 const r=structuredClone(record);r.original_listing.listing_last_seen_at="2026-12-12";
 r.current_underwriting.results.scenarios.central.negotiation_range={low:80000,recommended:85000,high:90000};
 const row=comparisonRow(r,"2026-12-19");
 assert.match(row.listingFreshness,/Stale cached/);assert.equal(row.recommended,null);
 assert.equal(row.sellerPrice,90000);assert.equal(row.yourProfit,18000);
 assert.equal(packetCanExport(buildBuyerPacket(r,"2026-12-19")),false);
 r.original_listing.listing_last_seen_at="2026-12-13";
 assert.equal(packetCanExport(buildBuyerPacket(r,"2026-12-19")),true);
});

test("comparison displays dated review status without exposing source/finding text and labels old checks",()=>{
 const r=structuredClone(record);r.current_underwriting.research={"Listing identity and status":{status:"Verified by user",finding:"private finding",reference:"private source",reviewed_on:"2026-12-18"}};
 let summary=comparisonRow(r,"2026-12-19");
 assert.match(summary.listingResearch,/User review recorded 2026-12-18/);
 assert.ok(!JSON.stringify(summary).includes("private finding"));
 summary=comparisonRow(r,"2026-12-25");
 assert.match(summary.listingResearch,/Saved review needs recheck/);
});
