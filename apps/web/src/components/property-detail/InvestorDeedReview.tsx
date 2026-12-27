import { useState } from "react";
import { checkedTransferCount, emptyDeedReview, evidenceKey, recordDeedReview, type InvestorCandidate, type DeedReview, type SaleEvidence, type DeedReviewDraft } from "../../pages/investorActivityModel";
const money=(value:number)=>new Intl.NumberFormat("en-US",{style:"currency",currency:"USD",maximumFractionDigits:0}).format(value);
const checks:[keyof Pick<DeedReviewDraft,"parcelMatched"|"dateMatched"|"priceMatched"|"namedBusinessMatched"|"saleTransferMatched">,string][]=[
  ["parcelMatched","The deed or official transfer record identifies this exact parcel."],
  ["dateMatched","The transfer date matches the sale date shown."],
  ["priceMatched","The reported sale amount matches the official transfer amount."],
  ["namedBusinessMatched","The named business is the grantee (the party receiving the property)."],
  ["saleTransferMatched","The record describes a purchase, not a gift, correction or other non-sale transfer."],
];

function ReviewForm({sale,business,review,onRecord,onClear}:{
  sale:SaleEvidence;business:string;review?:DeedReview;onRecord:(review:DeedReview)=>void;onClear:()=>void;
}) {
  const [draft,setDraft]=useState(emptyDeedReview);
  const validated=recordDeedReview(sale,draft);
  if(review)return <p className="investor-reviewed">You recorded a deed check (instrument {review.instrument}). <a href={review.source} target="_blank" rel="noopener noreferrer">Open recorded source ↗</a> <button className="wholesale-button" onClick={onClear} type="button">Clear check</button></p>;
  if(!evidenceKey(sale))return <p className="scanner-muted">County or parcel identifier is missing. Look up the transfer yourself; a deed check cannot be recorded against this row.</p>;
  return <details className="investor-deed-form">
    <summary>Record my county deed check</summary>
    <p>Use the county assessor or recorder's official records. Match parcel {sale.assessor_parcel_id}, {sale.county} County, {sale.sale_date}, {money(sale.sale_price)} and the business {business}. This does not independently verify the deed.</p>
    <label className="wholesale-field">Official county record URL<input type="url" value={draft.source} placeholder="https://county-records…" maxLength={350} onChange={event=>setDraft(old=>({...old,source:event.target.value}))}/></label>
    <label className="wholesale-field">Deed or transfer instrument number<input value={draft.instrument} maxLength={80} onChange={event=>setDraft(old=>({...old,instrument:event.target.value}))}/></label>
    <p className="scanner-muted">Do not enter personal owner names, contact details or login information. Only check a statement after seeing the supporting official record.</p>
    <div className="investor-deed-checks">{checks.map(([key,label])=><label key={key}><input type="checkbox" checked={draft[key]} onChange={event=>setDraft(old=>({...old,[key]:event.target.checked}))}/> {label}</label>)}</div>
    <button className="scanner-primary" type="button" disabled={!validated} onClick={()=>{if(validated){onRecord(validated);setDraft(emptyDeedReview());}}}>Record this check for this session</button>
  </details>;
}

export default function InvestorDeedReview({candidate,canReview}:{
  candidate:InvestorCandidate;canReview:boolean;
}) {
  const [reviews,setReviews]=useState<Record<string,DeedReview>>({});
  const count=checkedTransferCount(candidate.evidence,reviews);
  return <details>
    <summary>View comparable sale evidence and county checks</summary>
    <p className="scanner-muted">These are reported sales, not deed-confirmed purchases. The cached feed does not supply the deed type, instrument number or named purchaser. An owner can change after a sale.</p>
    <ul>{candidate.evidence.map((sale,index)=>{
      const key=evidenceKey(sale);
      return <li key={key??index} className="investor-evidence-row">
        <strong>{sale.sale_date}: {money(sale.sale_price)}</strong>{sale.square_feet?` · ${sale.square_feet.toLocaleString()} sq ft`:""}{sale.zip_code?` · ZIP ${sale.zip_code}`:""}{sale.county?` · ${sale.county.replace(/ County$/i,"")} County`:""}{sale.assessor_parcel_id?` · Parcel ${sale.assessor_parcel_id}`:""}
        <p className="scanner-muted">Transaction: reported sale · deed type and grantee not supplied.</p>
        {canReview&&<ReviewForm key={key??index} sale={sale} business={candidate.business_name} review={key?reviews[key]:undefined} onRecord={review=>setReviews(old=>({...old,[review.evidence_key]:review}))}
          onClear={()=>{if(key)setReviews(old=>{const next={...old};delete next[key];return next;});}}/>}
      </li>;
    })}</ul>
    {canReview&&<div aria-live="polite">
      {count>0&&<p><strong>{count} distinct transfer{count===1?"":"s"} checked by you.</strong> {count>=2?"Possible repeat purchaser based on your own deed checks. ":""}These checks are not independently verified and do not establish buying interest or available funds.</p>}
      <p className="scanner-muted">Checks are only kept in this on-screen research session. They are not shared, automatically saved to the buyer directory, or sent to anyone.</p>
    </div>}
  </details>;
}
