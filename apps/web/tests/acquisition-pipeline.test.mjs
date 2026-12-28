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

import {followUpStatus,followUpView,filterPipelineFollowUps,sortPipeline,matchesDealAssignment} from '../src/pages/acquisitionPipelineModel.ts';
const now=new Date(2027,0,2,12,0,0);
const local=(day,hour)=>new Date(2027,0,day,hour).toISOString();
const task=(property_id,next_follow_up,rest={})=>({property_id,address:property_id,workflow_stage:'RESEARCH',next_follow_up,open_task_count:1,...rest});
test('explicit local follow-up state, invalid and unknown dates, and overdue ordering',()=>{
 const rows=[task('later',local(13,12)),task('none',null,{open_task_count:0}),task('undated',null,{undated_task_count:1}),task('soon',local(8,12)),task('today',local(2,17)),task('late',local(2,11)),{property_id:'old',address:'old'}];
 assert.deepEqual(rows.map(r=>followUpStatus(r,now)),['later','none','undated','soon','today','overdue','unknown']);
 assert.deepEqual(sortPipeline(rows,now).map(r=>r.property_id),['late','today','undated','soon','none','later','old']);
 assert.deepEqual(filterPipelineFollowUps(rows,'today',now).map(r=>r.property_id),['today']);
 assert.equal(followUpStatus(task('bad','2027-01-02T15:00:00'),now),'undated');
 assert.equal(followUpStatus(task('boundary',local(9,23)),now),'soon');
 assert.equal(followUpStatus(task('boundary',local(10,0)),now),'later');
});
test('manager can see saved task title without expanding viewer summary, and suggestions are not scheduled',()=>{
 const recorded=task('today',local(2,17),{next_task_title:'private task title'});
 assert.equal(followUpView(recorded,'owner',now).action,'private task title');
 assert.equal(followUpView(recorded,'viewer',now).action,'Review the next saved follow-up task.');
 assert.equal(followUpView(recorded,'analyst',now).kind,'Saved task');
 const unscheduled=task('none',null,{open_task_count:0,workflow_stage:'READY_TO_OFFER'});
 const suggested=followUpView(unscheduled,'owner',now);assert.equal(suggested.kind,'Suggested next step');assert.match(suggested.action,/Review the nonbinding draft/);assert.equal(suggested.due,null);
 const archived=task('archived',null,{open_task_count:0,workflow_stage:'ARCHIVED'});assert.match(followUpView(archived,'owner',now).action,/Archived deal/);
 assert.equal(followUpView({property_id:'old'},'owner',now).kind,'Review required');
});
test('assignment filtering uses exact deal responsibility and not partial UUID or title',()=>{
 const a={crm_assigned_to:'user-123'},b={crm_assigned_to:'user-1234'},c={};
 assert.equal(matchesDealAssignment(a,'me','user-123'),true);assert.equal(matchesDealAssignment(b,'me','user-123'),false);
 assert.equal(matchesDealAssignment(b,'other','user-123'),true);assert.equal(matchesDealAssignment(c,'unassigned','user-123'),true);
 assert.equal(matchesDealAssignment(b,'user-123'),false);assert.equal(matchesDealAssignment(a,'user-123'),true);
});
