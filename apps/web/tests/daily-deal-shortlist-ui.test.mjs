import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { createElement } from "react";
import * as React from "react";
import * as runtime from "react/jsx-runtime";
import { renderToStaticMarkup } from "react-dom/server";
import * as Router from "react-router-dom";
import ts from "typescript";
import * as shortlistModel from "../src/pages/dailyDealShortlistModel.ts";
import * as analysis from "../src/pages/wholesaleAnalysisModel.ts";
import * as market from "../src/pages/wholesaleMarketModel.ts";
import * as rescue from "../src/pages/dealRescueEvidenceModel.ts";
import { defaultExclusions } from "../src/pages/wholesaleAcquisitionModel.ts";
function load(file,imports){
 const source=readFileSync(new URL("../src/pages/"+file+".tsx",import.meta.url),"utf8");
 const js=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX}}).outputText;
 const exports={};runInNewContext(js,{exports,require:n=>n==="react/jsx-runtime"?runtime:n==="react"?React:n==="react-router-dom"?Router:n.endsWith(".css")?{}:imports[n]});
 return exports;
}
const props={assumptions:{target_fee:10000,max_price:150000,strategy:{mode:"investor_value"}},minimum:0,maximum:150000,exclusions:defaultExclusions};
const base={property_id:"one",address:"1 Fixture Street",property_type:"Single Family",listing_last_seen_at:new Date().toISOString(),
 acquisition_evidence:{auction_screen:{status:"non_auction_reported",source:"fixture",observation:"regular sale"},transactions:[{kind:"traditional",certainty:"reported",source:"fixture",observation:"reported"}],price_warnings:[],indicators:[],remarks_available:true},
 category:"Meets target provisionally",asking_price:100000,market_value_proxy:200000,downside_net:12000,net_assignment_at_asking_proxy:17000,
 comparable_evidence_score:80,comparable_evidence_quality:"strong",downside_target_met:true,optimization:{classification:"Target achieved provisionally"},flags:""};
const makeResult=rows=>({city:"Fixture City",state:"CA",rows,comparables:[],screened_at:new Date().toISOString()});
test("render actual shortlist component and prevent any intentional API invocation",()=>{
 const C=load("DailyDealShortlist",{"./dailyDealShortlistModel":shortlistModel,"./wholesaleAnalysisModel":analysis}).default;
 const render=result=>renderToStaticMarkup(createElement(Router.MemoryRouter,null,createElement(C,{...props,result,dashboard:true})));
 assert.match(render(null),/Run a search using saved listings/);
 const stale={...base,property_id:"two",address:"2 Fixture Street",listing_last_seen_at:"2026-01-01T00:00:00Z"};
 const html=render(makeResult([base,stale]));
 assert.match(html,/Review these first/);assert.match(html,/verify the evidence first/);assert.match(html,/1 Fixture Street/);assert.match(html,/2 Fixture Street/);assert.match(html,/No new search credits/);
 assert.ok(!html.includes("Send offer"));
});
test("rejected review renders rejection reasons and explicit evidence checks",()=>{
 const Evidence=load("DealRescueEvidence",{"./dealRescueEvidenceModel":rescue});
 const C=load("RejectedDealReview",{"./wholesaleMarketModel":market,"./dealRescueEvidenceModel":rescue,"./DealRescueEvidence":Evidence}).default;
 const rows=[{...base,property_id:"low",address:"Low Fixture Street",downside_net:100},{...base,property_id:"bid",address:"Bid Fixture Street",acquisition_evidence:{...base.acquisition_evidence,auction_screen:{status:"auction"}}}];
 const html=renderToStaticMarkup(createElement(C,{...props,rows,result:makeResult(rows)}));
 assert.match(html,/Why other deals did not qualify/);assert.match(html,/Below your profit target/);assert.match(html,/Auction or bid/);assert.match(html,/Evidence checklist/);
 assert.ok(!html.includes("Send offer"));
});
