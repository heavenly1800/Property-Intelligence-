import type { Property, WorkflowStage } from "../types/property";
import type { Member } from "../services/organizationService";

export const pipelineColumns = [
 {key:"promising",label:"Promising",stages:["NEW_LEAD","RESEARCH","QUALIFIED"]},
 {key:"seller",label:"Seller contact",stages:["CONTACT_PENDING","CONTACTED","NEGOTIATING"]},
 {key:"offer",label:"Offer",stages:["READY_TO_OFFER","OFFER_SENT"]},
 {key:"contract",label:"Under contract",stages:["UNDER_CONTRACT"]},
 {key:"buyer",label:"Buyer / disposition",stages:["MARKETING"]},
 {key:"closed",label:"Closed",stages:["SOLD"]},
 {key:"inactive",label:"Rejected / archived",stages:["REJECTED","ARCHIVED"]},
] as const satisfies readonly {key:string;label:string;stages:readonly WorkflowStage[]}[];

export function pipelineGroups(properties: Property[], now=new Date()) {
 return pipelineColumns.map(column=>({...column,properties:sortPipeline(properties.filter(row=>(column.stages as readonly string[]).includes(row.workflow_stage??"NEW_LEAD")),now)}));
}

export function canManagePipeline(role: string | null) {
 return ["owner","admin","acquisitions_manager"].includes(role??"");
}
export function eligibleTaskMembers(members: Member[]) {
 return members.filter(m=>m.status==="active" && Boolean(m.user_id) && canManagePipeline(m.role));
}
export function memberLabel(member: Member,currentUserId?:string) {
 return member.user_id===currentUserId?"Me":member.invited_email || `Team member (${member.role.replaceAll("_"," ")}) · ${member.user_id?.slice(-6)??""}`;
}
export function localDateTimeToIso(value:string) {
 if(!value) return undefined;
 const date=new Date(value);
 return Number.isNaN(date.valueOf())?undefined:date.toISOString();
}
export function dueLabel(value?:string|null) {
 if(!value)return "No follow-up date";
 const date=new Date(value);
 return Number.isNaN(date.valueOf())?"Date unavailable":date.toLocaleString(undefined,{dateStyle:"medium",timeStyle:"short"});
}


export const followUpFilterLabels={all:"All follow-ups",overdue:"Overdue",today:"Due today",soon:"Next 7 days",undated:"Needs a date",none:"No open follow-up",later:"Scheduled later",unknown:"Status unavailable"} as const;
export type FollowUpStatus=Exclude<keyof typeof followUpFilterLabels,"all">;
export type FollowUpFilter=keyof typeof followUpFilterLabels;
const urgency:Record<FollowUpStatus,number>={overdue:0,today:1,undated:2,soon:3,none:4,later:5,unknown:6};
const stageNext:Record<WorkflowStage,string>={
 NEW_LEAD:"Check the listing identity, sale type and full asking price.",
 RESEARCH:"Review source evidence, repair condition and estimated costs.",
 QUALIFIED:"Confirm current terms, assignment rights and authorized seller contact.",
 CONTACT_PENDING:"Check contact permission and plan a manual follow-up.",
 CONTACTED:"Review the recorded response and plan a follow-up.",
 NEGOTIATING:"Review the proposed price and terms before continuing.",
 READY_TO_OFFER:"Review the nonbinding draft, terms and consent before any delivery.",
 OFFER_SENT:"Check the recorded response and offer expiration.",
 UNDER_CONTRACT:"Review signed terms, deadlines and due diligence.",
 MARKETING:"Review the verified buyer criteria and contract assignment terms.",
 SOLD:"Closed deal; review any outstanding records.",
 REJECTED:"Rejected deal; review any outstanding records.",
 ARCHIVED:"Archived deal; review any outstanding records.",
};
function dueDate(value?:string|null) {
 if(!value||!/^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:\d{2})$/.test(value))return null;
 const day=value.slice(0,10), dayCheck=new Date(day+"T00:00:00Z");
 if(Number.isNaN(dayCheck.valueOf())||dayCheck.toISOString().slice(0,10)!==day)return null;
 const parsed=new Date(value);return Number.isNaN(parsed.valueOf())?null:parsed;
}
function sameDay(a:Date,b:Date) {return a.getFullYear()===b.getFullYear()&&a.getMonth()===b.getMonth()&&a.getDate()===b.getDate();}
const nonnegativeInteger=(value:unknown):value is number=>typeof value==="number"&&Number.isInteger(value)&&value>=0;
export function followUpStatus(row:Property,now=new Date()):FollowUpStatus {
 const due=dueDate(row.next_follow_up);
 if(row.has_overdue||due&&due.valueOf()<now.valueOf())return "overdue";
 if(due){
  if(sameDay(due,now))return "today";
  const end=new Date(now.getFullYear(),now.getMonth(),now.getDate()+8);
  return due<end?"soon":"later";
 }
 if(nonnegativeInteger(row.open_task_count))return row.open_task_count>0?"undated":"none";
 return "unknown";
}
export function followUpView(row:Property,role:string|null,now=new Date()) {
 const status=followUpStatus(row,now), count=nonnegativeInteger(row.open_task_count)?row.open_task_count:null;
 const undated=nonnegativeInteger(row.undated_task_count)?row.undated_task_count:null;
 const taskRecorded=status!=="none"&&status!=="unknown";
 const title=canManagePipeline(role)&&typeof row.next_task_title==="string"&&row.next_task_title.trim()?row.next_task_title.trim():null;
 const action=taskRecorded?(title??(status==="undated"?"Schedule the existing follow-up task.":"Review the next saved follow-up task."))
  :status==="unknown"?"Open the deal to review the current follow-up status.":stageNext[row.workflow_stage??"NEW_LEAD"]??"Review the saved deal.";
 return {status,label:followUpFilterLabels[status],action,kind:taskRecorded?"Saved task":status==="unknown"?"Review required":"Suggested next step",count,undated,due:dueDate(row.next_follow_up)?dueLabel(row.next_follow_up):null};
}
export function sortPipeline(properties:readonly Property[], now=new Date()) {
 return [...properties].sort((a,b)=>urgency[followUpStatus(a,now)]-urgency[followUpStatus(b,now)] ||
  (dueDate(a.next_follow_up)?.valueOf()??Infinity)-(dueDate(b.next_follow_up)?.valueOf()??Infinity) ||
  (a.address??"").localeCompare(b.address??"") || a.property_id.localeCompare(b.property_id));
}
export function filterPipelineFollowUps(properties:readonly Property[], filter:FollowUpFilter, now=new Date()) {
 return filter==="all"?[...properties]:properties.filter(row=>followUpStatus(row,now)===filter);
}
export function matchesDealAssignment(row:Property,filter:string,userId?:string) {
 if(filter==="all")return true;
 const assigned=row.crm_assigned_to?.trim();
 if(filter==="unassigned")return !assigned;
 if(filter==="me")return Boolean(assigned&&userId&&assigned===userId);
 if(filter==="other")return Boolean(assigned&&assigned!==userId);
 return Boolean(assigned&&assigned===filter);
}
