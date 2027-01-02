export type ShortlistStage="research"|"record_verified"|"criteria_confirmed";
export type ShortlistCandidate={
 candidate_id:string;buyer_id:string|null;business_name:string|null;display_name:string;
 source_kind:"private_directory"|"cached_sale_records";source_at:string|null;reason:string;modeled_buyer_price:number;
 strategy:string|null;stage:ShortlistStage;verification_reference:string;verification_note:string;version:number;
 directory_current:boolean|null;directory_updated_at:string|null
};
export type CandidateSelection={source_kind:"private_directory";buyer_id:string;buyer_price:number;strategy:string}|
 {source_kind:"cached_sale_records";business_name:string;buyer_price:number};
export const shortlistStages:Record<ShortlistStage,string>={research:"Research candidate",record_verified:"Source or record checked by you",criteria_confirmed:"Buyer criteria confirmed by you"};
export function shortlistWarnings(row:ShortlistCandidate,currentPrice:number|null|undefined,now=Date.now()){
 const messages:string[]=[];
 if(typeof currentPrice!=="number"||!Number.isFinite(currentPrice)||Math.abs(currentPrice-row.modeled_buyer_price)>.01)messages.push("Buyer price has changed or is unavailable. Recheck the match.");
 const source=row.source_at?Date.parse(row.source_at):NaN;
 if(!Number.isFinite(source)||now-source>30*24*60*60*1000)messages.push("Source date is unknown or more than 30 days old. Refresh or verify before relying on it.");
 if(row.source_kind==="private_directory"&&(!row.directory_current||!row.directory_updated_at||!row.source_at||Date.parse(row.directory_updated_at)!==Date.parse(row.source_at)))messages.push("Directory record changed or is inactive. Recheck buyer preferences.");
 if(row.stage!=="research")messages.push("This is your recorded review, not verification of current interest, funds or agreement.");
 return messages;
}
export function validStageReview(stage:ShortlistStage,reference:string,note:string) {
 return reference.length<=250&&note.length<=300&&(stage==="research"||Boolean(reference.trim()&&note.trim()));
}

const reviewDayMs=24*60*60*1000;
/** Prioritize records needing a recheck without estimating buyer interest. */
export function preferenceReview(updatedAt:string|null|undefined,now=Date.now()) {
 const stamp=updatedAt?Date.parse(updatedAt):NaN;
 if(!Number.isFinite(stamp)||stamp>now)return {needsReview:true,label:"Preference date unknown or invalid. Verify the record before relying on it."};
 if(now-stamp>30*reviewDayMs)return {needsReview:true,label:"Preferences are more than 30 days old. Check location, property type, strategy and price again."};
 return {needsReview:false,label:"Preferences are recently recorded. Confirm availability, funds and current criteria independently."};
}
export function nextShortlistReview(row:ShortlistCandidate,currentPrice:number|null|undefined,now=Date.now()) {
 const priceChanged=typeof currentPrice!=="number"||!Number.isFinite(currentPrice)||Math.abs(currentPrice-row.modeled_buyer_price)>.01;
 if(priceChanged)return {priority:0,label:"Recalculate the buyer price and check the match again."};
 const stale=preferenceReview(row.source_at,now).needsReview;
 const directoryChanged=row.source_kind==="private_directory"&&(!row.directory_current||!row.directory_updated_at||!row.source_at||Date.parse(row.directory_updated_at)!==Date.parse(row.source_at));
 if(stale||directoryChanged)return {priority:0,label:row.source_kind==="private_directory"?"Review the current private buyer record and rerun matching.":"Verify the original sale record and date before continuing."};
 if(row.stage==="research")return {priority:1,label:row.source_kind==="private_directory"?"Check the buyer's recorded preferences; save your source and findings.":"Check the sale record and business identity; save your source and findings."};
 if(row.stage==="record_verified")return {priority:2,label:"Confirm whether this buyer's criteria still fit the deal; record what you learned."};
 return {priority:3,label:"Confirm current interest, funds and applicable terms independently. This record is not an agreement."};
}
export function sortShortlistForReview(rows:ShortlistCandidate[],currentPrice:number|null|undefined,now=Date.now()) {
 return [...rows].sort((a,b)=>nextShortlistReview(a,currentPrice,now).priority-nextShortlistReview(b,currentPrice,now).priority);
}
