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

export function pipelineGroups(properties: Property[]) {
 return pipelineColumns.map(column=>({...column,properties:properties.filter(row=>(column.stages as readonly string[]).includes(row.workflow_stage??"NEW_LEAD"))}));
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
export function dueLabel(value?:string) {
 if(!value)return "No follow-up date";
 const date=new Date(value);
 return Number.isNaN(date.valueOf())?"Date unavailable":date.toLocaleString(undefined,{dateStyle:"medium",timeStyle:"short"});
}
