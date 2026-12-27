import test from "node:test";
import assert from "node:assert/strict";
import { canManageBuyers, parseMarkets } from "../src/pages/buyerDirectoryModel.ts";
test("only CRM managing roles have directory access",()=>{for(const role of ["owner","admin","acquisitions_manager"])assert.equal(canManageBuyers(role),true);for(const role of [null,"viewer","analyst","unknown"])assert.equal(canManageBuyers(role),false);});
test("markets preserve city and statewide preferences",()=>{assert.deepEqual(parseMarkets("Toledo, oh; CA;\nJoshua Tree, ca"),[{city:"Toledo",state:"OH"},{city:null,state:"CA"},{city:"Joshua Tree",state:"CA"}]);for(const value of ["Toledo","Toledo, Ohio",", CA","Toledo, OH, US"])assert.throws(()=>parseMarkets(value),/Use City/);});
