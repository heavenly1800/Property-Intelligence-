import test from "node:test";
import assert from "node:assert/strict";
import {buildBuyerPacket,buyerPacketHtml,comparisonRow,compareMoney,packetCanExport,toggleCompare,publicPacketSource} from "../src/pages/dealComparisonModel.ts";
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
 assert.equal(publicPacketSource("https://example.com/home?token=secret#fragment"),"https://example.com/home");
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
