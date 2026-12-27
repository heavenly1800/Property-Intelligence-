import test from "node:test";
import assert from "node:assert/strict";
import { businessResearchLinks, buyerResearchDraft, privateMatchDraft, publicBusinessSource } from "../src/pages/buyerResearchModel.ts";
test("research links contain market and property type, not deal address, fee or contacts",()=>{
 const links=businessResearchLinks({city:"Toledo",state:"oh",propertyType:"Single Family",buyerPrice:123456,address:"Private address"});
 assert.equal(links.length,3);
 for(const {url,query} of links){assert.equal(new URL(url).hostname,"www.google.com");assert.ok(query.includes("Toledo, OH"));assert.ok(!query.includes("123456"));assert.ok(!query.includes("Private address"));}
 assert.ok(links[0].query.includes("single-family residential"));
 assert.deepEqual(businessResearchLinks({city:"123 Main Street",state:"OH"}),[]);
 assert.deepEqual(businessResearchLinks({city:"Toledo",state:""}),[]);
});
test("source is HTTPS, public-shaped domain, strips tracking parameters and credentialed URLs",()=>{
 assert.equal(publicBusinessSource("https://firm.com/acquisitions?tracking=1#foo"),"https://firm.com/acquisitions");
 for(const bad of ["http://firm.com","https://user:pass@firm.com","https://localhost","https://a.internal","https://127.0.0.1","javascript:alert(1)"])assert.equal(publicBusinessSource(bad),null);
 assert.deepEqual(buyerResearchDraft(" Example firm ","https://firm.com"),{name:"Example firm",source:"https://firm.com/"});
 assert.equal(buyerResearchDraft("","https://firm.com"),null);
});
test("private matching draft only enters deal facts, never assumes strategy or buyer criteria",()=>{
 assert.deepEqual(privateMatchDraft({city:"Toledo",state:"OH",propertyType:"single_family",buyerPrice:200000}),{city:"Toledo",state:"OH",property_type:"single_family",buyer_price:"200000",strategy:""});
 assert.equal(privateMatchDraft({city:"Toledo",state:"OH",buyerPrice:-1}).buyer_price,"");
});
