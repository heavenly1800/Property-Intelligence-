import test from "node:test";
import assert from "node:assert/strict";
import {calculateSellerProceeds,hypotheticalRemainingPrincipal,recorderResearchLink} from "../src/pages/sellerNegotiationModel.ts";
const terms={sellerPrice:200000,commissionPercent:"6",sellerClosingCosts:"3000",mortgagePayoff:"120000",otherLienPayoff:"5000"};
test("seller net uses modeled contract price minus explicit expenses and authorized payoff",()=>{
 assert.deepEqual(calculateSellerProceeds(terms),{sellerPrice:200000,commissionDollars:12000,beforePayoffs:185000,net:60000});
 assert.equal(calculateSellerProceeds({...terms,sellerPrice:180000}).net,41200);
 assert.equal(calculateSellerProceeds({...terms,mortgagePayoff:"200000"}).net,-20000);
});
test("unknown or invalid debt cannot be silently treated as zero",()=>{
 for(const invalid of ["","  ","NaN","-1","Infinity","1000000001"])assert.equal(calculateSellerProceeds({...terms,mortgagePayoff:invalid}).net,null);
 assert.equal(calculateSellerProceeds({...terms,otherLienPayoff:""}).net,null);
 assert.equal(calculateSellerProceeds({...terms,commissionPercent:""}).beforePayoffs,null);
 assert.equal(calculateSellerProceeds({...terms,commissionPercent:"101"}).net,null);
 assert.equal(calculateSellerProceeds({...terms,mortgagePayoff:"0",otherLienPayoff:"0"}).net,185000);
});
test("public recorder search only contains county and state",()=>{
 assert.equal(recorderResearchLink("Lucas","OH"),"https://www.lucascountyohioauditor.gov/areis");
 const result=recorderResearchLink("San Bernardino","CA");
 assert.ok(new URL(result).searchParams.get("q").includes("San Bernardino County CA"));
 assert.equal(recorderResearchLink("1 Fixture Street","OH"),null);
 assert.equal(recorderResearchLink("Lucas",""),null);
});

test("hypothetical amortization requires explicit terms and never becomes a payoff",()=>{
 const estimate=hypotheticalRemainingPrincipal("200000","6","360","60");
 assert.ok(Math.abs(estimate.monthlyPrincipalAndInterest-1199.101)<.01);
 assert.ok(Math.abs(estimate.remainingPrincipal-186108.71)<.05);
 assert.equal(hypotheticalRemainingPrincipal("200000","0","360","180").remainingPrincipal,100000);
 assert.equal(hypotheticalRemainingPrincipal("200000","6","360","360").remainingPrincipal,0);
 assert.equal(hypotheticalRemainingPrincipal("200000","","360","60"),null);
 assert.equal(hypotheticalRemainingPrincipal("200000","6","360","361"),null);
});
