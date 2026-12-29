import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {dealWorkflow} from "../src/pages/dealWorkflowModel.ts";
import {diligenceItems} from "../src/pages/wholesaleAcquisitionModel.ts";
const row={address:"Fixture",listing_last_seen_at:new Date().toISOString(),acquisition_evidence:{auction_screen:{status:"likely_non_auction"},transactions:[],price_warnings:[]}};
const progress={proposalPrepared:false,deliveryStatus:null};
const check={status:"Verified by user",reviewed_on:new Date().toISOString().slice(0,10),finding:"Reviewed current terms",reference:"Fixture source"};
const sale={"Listing identity and status":check,"Full purchase price":check,"Transaction type":check};
test("unknown source or incomplete evidence stays unverified",()=>{
 assert.equal(dealWorkflow(row,{},false,progress,true).next.id,"sale");
 assert.equal(dealWorkflow(row,{research:{...sale,"Full purchase price":{...check,reference:""}}},false,progress,true).next.id,"sale");
 assert.equal(dealWorkflow(row,{research:sale},false,progress,true).next.id,"evidence");
});
test("auction or unavailable stays blocked; reviewer cannot be prompted to write",()=>{
 for(const status of ["auction","unavailable"]){
  const result=dealWorkflow({...row,acquisition_evidence:{...row.acquisition_evidence,auction_screen:{status}}},{research:sale,checked:diligenceItems},true,{proposalPrepared:true,deliveryStatus:"delivered"},true);
  assert.ok(result.blocked);assert.equal(result.next.id,"sale");
 }
 assert.equal(dealWorkflow(row,{},false,progress,false).next,null);
});
test("buyers, save, proposal and review are distinct progression; conflict overrides user check",()=>{
 const all={research:sale,checked:diligenceItems};
 assert.equal(dealWorkflow(row,{...all,checked:diligenceItems.filter(x=>x!=="Identify an appropriate end buyer")},false,progress,true).next.id,"buyer");
 assert.equal(dealWorkflow(row,all,false,progress,true).next.id,"save");
 assert.equal(dealWorkflow(row,all,true,progress,true).next.id,"proposal");
 assert.equal(dealWorkflow(row,all,true,{proposalPrepared:true,deliveryStatus:null},true).next.id,"review");
 assert.equal(dealWorkflow(row,{...all,research:{...sale,"Title and liens":{status:"Conflicting evidence",finding:"Conflict",reference:"Fixture"}}},true,progress,true).next.id,"evidence");
});

test("save/reopen hooks preserve research and do not navigate past newer in-flight edits",()=>{
 const save=readFileSync(new URL("../src/pages/SaveWholesaleOpportunity.tsx",import.meta.url),"utf8");
 const saved=readFileSync(new URL("../src/pages/SavedWholesaleOpportunity.tsx",import.meta.url),"utf8");
 assert.match(save,/research: notes\?\.research \?\? \{\}/);
 assert.match(save,/latestNotes\.current === notes/);
 assert.match(saved,/research: record\.current_underwriting\.research \?\? \{\}/);
 assert.match(saved,/research: submitted\.research \?\? \{\}/);
});
