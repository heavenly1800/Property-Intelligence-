import assert from "node:assert/strict";
import test from "node:test";
import { pipelineColumns,pipelineGroups,eligibleTaskMembers,canManagePipeline,localDateTimeToIso } from "../src/pages/acquisitionPipelineModel.ts";
test("all CRM stages appear exactly once, with inactive stages separate and missing stage as promising",()=>{
 const stages=pipelineColumns.flatMap(x=>x.stages);
 assert.equal(stages.length,13);assert.equal(new Set(stages).size,13);
 const groups=pipelineGroups([...stages.map(workflow_stage=>({property_id:workflow_stage,workflow_stage})),{property_id:"default"}]);
 assert.deepEqual(groups.map(x=>x.properties.length),[4,3,2,1,1,1,2]);
});
test("only active eligible CRM team members can be selected for assignment",()=>{
 const members=["owner","admin","acquisitions_manager","viewer","analyst"].map(role=>({role,status:"active",user_id:role}));
 members.push({role:"owner",status:"invited",user_id:"invited"},{role:"admin",status:"active"});
 assert.deepEqual(eligibleTaskMembers(members).map(x=>x.role),["owner","admin","acquisitions_manager"]);
 assert.equal(canManagePipeline("viewer"),false);assert.equal(canManagePipeline("analyst"),false);
});
test("date conversion is explicit and invalid values rejected",()=>{
 assert.equal(localDateTimeToIso(""),undefined);assert.equal(localDateTimeToIso("not a date"),undefined);
 assert.equal(localDateTimeToIso("2027-01-01T12:00:00Z"),"2027-01-01T12:00:00.000Z");
});
