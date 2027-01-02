import test from "node:test";
import assert from "node:assert/strict";
import {shortlistWarnings,validStageReview} from "../src/pages/dealInvestorShortlistModel.ts";
const row={source_kind:"private_directory",source_at:"2026-12-01T00:00:00Z",directory_updated_at:"2026-12-01T00:00:00+00:00",directory_current:true,modeled_buyer_price:100000,stage:"research"};
test("private source timestamps are normalized and price changes flag a historical match",()=>{
 const now=Date.parse("2026-12-02");
 assert.deepEqual(shortlistWarnings(row,100000,now),[]);
 assert.ok(shortlistWarnings(row,110000,now).some(s=>s.includes("Buyer price")));
 assert.ok(shortlistWarnings({...row,directory_current:false},100000,now).some(s=>s.includes("inactive")));
 assert.ok(shortlistWarnings(row,100000,Date.parse("2027-02-01")).some(s=>s.includes("more than 30")));
});
test("review stage requires source and finding, never verified interest",()=>{
 assert.ok(validStageReview("research","",""));
 assert.equal(validStageReview("record_verified","","Finding"),false);
 assert.ok(validStageReview("criteria_confirmed","Authorized criteria","Budget checked"));
 assert.ok(shortlistWarnings({...row,stage:"criteria_confirmed"},100000,Date.parse("2026-12-02")).some(s=>s.includes("not verification of current interest")));
});

import {preferenceReview,nextShortlistReview,sortShortlistForReview} from "../src/pages/dealInvestorShortlistModel.ts";
test("prioritizes rechecks ahead of already reviewed records without inferring interest",()=>{
 const now=Date.parse("2026-12-02T00:00:00Z");
 assert.equal(preferenceReview("2026-12-03",now).needsReview,true);
 assert.equal(preferenceReview("2026-10-01",now).needsReview,true);
 assert.equal(preferenceReview(null,now).needsReview,true);
 assert.equal(preferenceReview(row.source_at,now).needsReview,false);
 const done={...row,stage:"criteria_confirmed"};
 const changed={...row,directory_current:false};
 assert.equal(nextShortlistReview(done,100000,now).priority,3);
 assert.equal(nextShortlistReview(done,120000,now).priority,0);
 assert.deepEqual(sortShortlistForReview([done,row,changed],100000,now),[changed,row,done]);
 assert.match(nextShortlistReview(done,100000,now).label,/funds/);
});
