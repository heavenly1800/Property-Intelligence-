import { listingFreshness } from "./wholesaleCacheInventory.ts";
import type { Deal, WorkspaceNotes } from "./wholesaleAnalysisModel.ts";
import { auctionStatus, diligenceHasConflict, diligenceItems, currentResearchComplete, effectiveDiligenceChecks, type ResearchTopic } from "./wholesaleAcquisitionModel.ts";

const saleTopics:ResearchTopic[]=["Listing identity and status","Full purchase price","Transaction type"];
const buyerItem="Identify an appropriate end buyer";
const saleItem="Verify listing availability";
export type DealProgress = {proposalPrepared:boolean; deliveryStatus:string|null;shortlistCount?:number};
export type WorkflowStep={id:string; label:string; target:string; status:"needs-check"|"checked"|"blocked"|"available"|"waiting"; detail:string};
export function dealWorkflow(row:Deal, notes:WorkspaceNotes|undefined, saved:boolean, progress:DealProgress, editable:boolean){
 const sourceStatus=auctionStatus(row), research=notes?.research??{}, checks=new Set<string>(effectiveDiligenceChecks(research,notes?.checked??[]));
 const nonAssignable=row.acquisition_evidence?.transactions?.some(t=>t.kind==="non_assignable"&&(t.certainty==="reported"||t.certainty==="explicit"))??false;
 const blocked=sourceStatus==="auction"||sourceStatus==="unavailable"||nonAssignable;
 const stale=listingFreshness(row.listing_last_seen_at).stale;
 const saleChecked=!blocked&&!stale&&["likely_non_auction","non_auction_reported"].includes(sourceStatus)&&saleTopics.every(topic=>currentResearchComplete(topic,research[topic]));
 const evidenceItems=diligenceItems.filter(item=>item!==buyerItem&&item!==saleItem);
 const assessed=evidenceItems.filter(item=>checks.has(item)&&!diligenceHasConflict(research,item)).length;
 const buyerChecked=checks.has(buyerItem)&&!diligenceHasConflict(research,buyerItem);
 const steps:WorkflowStep[]=[
   {id:"sale",label:"Check sale and price",target:"deal-sale-checks",status:blocked?"blocked":saleChecked?"checked":"needs-check",detail:blocked?"Auction, unavailable listing or reported non-assignable terms. Do not proceed.":saleChecked?"You recorded dated checks of listing, price and sale terms; confirm they remain current.":stale?"The listing date is old or unknown. Recheck current availability, full asking price and sale terms.":"Confirm current listing, full asking price and ordinary sale terms."},
   {id:"evidence",label:"Check resale, repairs and costs",target:"deal-evidence-checks",status:assessed===evidenceItems.length?"checked":"needs-check",detail:`${assessed} of ${evidenceItems.length} related checks marked complete. Check comps, condition, costs, title and assignment rules.`},
   {id:"buyer",label:"Find a suitable buyer",target:"deal-buyer-checks",status:buyerChecked?"checked":"needs-check",detail:buyerChecked?"You checked buyer suitability. Interest and funding still need confirmation.":progress.shortlistCount? `${progress.shortlistCount} candidates saved privately. Confirm buyer suitability before checking this step.`:"Match your private list or check cached business investor records."},
   {id:"proposal",label:"Prepare a seller proposal",target:"listing-contacts",status:progress.proposalPrepared?"available":"waiting",detail:progress.proposalPrepared?"A contact-reviewed draft is available, not sent.":"Review the proposed price, terms and contact. A proposal is nonbinding."},
   {id:"review",label:"Review delivery",target:"seller-offer-delivery",status:progress.deliveryStatus?"available":"waiting",detail:progress.deliveryStatus==="draft"?"A saved draft is ready for exact-message review.":progress.deliveryStatus?"A delivery record is available. Review its status before taking any further action.":saved?"Review the exact message and choose whether to send. Nothing is sent automatically.":"Save the deal before preparing a tracked email."},
 ];
 const next=blocked?steps[0]:!editable?null:steps.find(step=>step.status==="needs-check")??(!saved?{id:"save",label:"Save your deal",target:"",status:"waiting" as const,detail:"Save the analysis and verification fields before preparing a tracked email."}:!progress.proposalPrepared?steps[3]:steps[4]);
 return {steps,next,blocked};
}
