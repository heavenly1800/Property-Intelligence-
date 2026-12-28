import type { SellerProposal } from "./sellerProposalModel.ts";
import {proposalEmail,validProposedPrice} from "./sellerProposalModel.ts";
export type PrivateDraftData={sender:string;recipient_name:string;recipient_email:string;price:number|null;timing:string;inspection:string;assignment:string;other:string;message:string};
export type PrivateDraftRecord={draft_id:string;property_id:string;draft_data:PrivateDraftData;modeled_price_at_save:number|null;version:number;updated_at:string};
export function privateDraftData(draft:SellerProposal,recipient:string):PrivateDraftData{
 return {sender:draft.sender,recipient_name:draft.recipientName,recipient_email:recipient.trim(),price:draft.price,timing:draft.timing,inspection:draft.inspection,assignment:draft.assignment,other:draft.other,message:draft.message??""};
}
export function samePrivateDraft(a:PrivateDraftData,b:PrivateDraftData) {
 return (Object.keys(a) as (keyof PrivateDraftData)[]).every(key=>a[key]===b[key]);
}
export function restorePrivateDraft(record:PrivateDraftRecord,address:string){
 const d=record.draft_data;
 return {draft:{property:address,sender:d.sender,recipientName:d.recipient_name,price:d.price,timing:d.timing,inspection:d.inspection,assignment:d.assignment,other:d.other,message:d.message} satisfies SellerProposal,recipient:d.recipient_email};
}
export function privateDraftSaveAllowed(data:PrivateDraftData,authorizedContact:boolean){
 if(data.price!==null&&validProposedPrice(data.price)===null)return false;
 if(data.recipient_email&&!proposalEmail(data.recipient_email))return false;
 if((data.recipient_email||data.recipient_name.trim())&&!authorizedContact)return false;
 return true;
}
export function priceChanged(record:PrivateDraftRecord,latest:number){
 const previous=record.modeled_price_at_save,current=validProposedPrice(latest);
 return previous===null||current===null||Math.abs(previous-current)>.01;
}
