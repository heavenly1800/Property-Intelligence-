import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {privateDraftData,restorePrivateDraft,privateDraftSaveAllowed,samePrivateDraft,priceChanged} from "../src/pages/privateSellerDraftModel.ts";
const draft={property:"Fixture address",sender:"Fixture author",recipientName:"Fixture contact",price:90000,timing:"To be agreed",inspection:"",assignment:"",other:"",message:"Draft only",verified:true,confirm_send:true};
const data=privateDraftData(draft,"seller@example.test");
const record={draft_data:data,modeled_price_at_save:100000,version:2,updated_at:"2026-12-01"};
test("private draft whitelist, canonical address on reopen, no verification or consent flags",()=>{
 assert.equal(data.price,90000);assert.equal(data.recipient_email,"seller@example.test");
 for(const key of ["verified","confirm_send","property","authorized_to_store_contact"])assert.ok(!(key in data));
 const reopened=restorePrivateDraft(record,"Current saved address");
 assert.equal(reopened.draft.property,"Current saved address");assert.equal(reopened.draft.price,90000);assert.ok(!("verified" in reopened.draft));
 assert.ok(samePrivateDraft(data,Object.fromEntries(Object.entries(data).reverse())));
});
test("only valid single recipient with storage acknowledgment; stale model price noticed",()=>{
 assert.equal(privateDraftSaveAllowed(data,false),false);assert.equal(privateDraftSaveAllowed(data,true),true);
 assert.equal(privateDraftSaveAllowed({...data,recipient_email:"a@example.test,b@example.test"},true),false);
 assert.equal(priceChanged(record,100000),false);assert.equal(priceChanged(record,110000),true);assert.equal(priceChanged(record,NaN),true);
});
test("opening draft clears verification; no draft save or discard sends email",()=>{
 const source=readFileSync(new URL("../src/pages/SellerProposalWorkspace.tsx",import.meta.url),"utf8");
 assert.match(source,/setVerified\(false\);setRetainContact\(false\);setAiConsent\(false\)/);
 assert.match(source,/expected_version:privateRecord\?\.version\?\?0/);
 assert.match(source,/api\.put<PrivateDraftRecord>\(privateEndpoint/);
 assert.match(source,/api\.delete\(privateEndpoint\+"\?expected_version="/);
 assert.match(source,/verified=\{verified && !crmLoading && !crm\?\.failed\}/);
});
