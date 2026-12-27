import { useState } from "react";
import { api } from "../../lib/api";
import { calculateSellerProceeds, hypotheticalRemainingPrincipal, recorderResearchLink, sellerRepresentationLabels, type SellerEvidence } from "../../pages/sellerNegotiationModel";
import { providerPropertyTypes, type ProviderPropertyType } from "../../pages/wholesaleAnalysisModel";
import "./SellerNegotiationEvidence.css";

export type SellerNegotiationEvidenceProps = {
  propertyId?:string|null;
  city?:string|null;
  state?:string|null;
  county?:string|null;
  propertyType?:string|null;
  sellerPrice?:number|null;
  listingRepresentatives?:boolean;
  listingRepresentation?: SellerEvidence["representation"];
};
const usd=(value:number|null|undefined)=>value==null?"Unknown":new Intl.NumberFormat("en-US",{style:"currency",currency:"USD",maximumFractionDigits:2}).format(value);

function Evidence({propertyId,city,state,county,propertyType,sellerPrice,listingRepresentatives,listingRepresentation}:SellerNegotiationEvidenceProps){
 const [evidence,setEvidence]=useState<SellerEvidence|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState("");
 const [commission,setCommission]=useState(""),[closing,setClosing]=useState(""),[mortgage,setMortgage]=useState(""),[liens,setLiens]=useState("");
 const [originalLoan,setOriginalLoan]=useState(""),[loanSource,setLoanSource]=useState("");
 const [loanRate,setLoanRate]=useState(""),[loanTerm,setLoanTerm]=useState(""),[loanPayments,setLoanPayments]=useState("");
 const illustratedLoan=hypotheticalRemainingPrincipal(originalLoan,loanRate,loanTerm,loanPayments);
 const [acquisitionPrice,setAcquisitionPrice]=useState(""),[acquisitionSource,setAcquisitionSource]=useState("");
 const result=calculateSellerProceeds({sellerPrice,commissionPercent:commission,sellerClosingCosts:closing,mortgagePayoff:mortgage,otherLienPayoff:liens});
 const supported=providerPropertyTypes.includes(propertyType as ProviderPropertyType);
 const canLoad=!!(propertyId&&city&&state&&supported);
 const countyLink=recorderResearchLink(evidence?.county??county,state);
 const currentRepresentation=evidence?.representation??listingRepresentation;
 async function load(){
  if(!canLoad)return;
  setBusy(true);setError("");setEvidence(null);
  try{setEvidence(await api.post<SellerEvidence>("/wholesale-scanner/seller-evidence",{property_id:propertyId,city,state,property_type:propertyType}));}
  catch(failure){setError(failure instanceof Error?failure.message:"Cached seller evidence unavailable.");}
  finally{setBusy(false);}
 }
 return <section className="seller-evidence" aria-labelledby="seller-evidence-heading">
  <p className="scanner-kicker">Seller-side negotiation context</p><h2 id="seller-evidence-heading">Representation, recorded history &amp; estimated proceeds</h2>
  <div className="deal-metrics">
   <div className="metric"><span>Listing representation</span><strong>{currentRepresentation?sellerRepresentationLabels[currentRepresentation.status]:listingRepresentatives?"Representative metadata supplied":"Unknown"}</strong><p>{currentRepresentation?.basis??"Check cached listing metadata; lack of an agent name does not mean owner-listed."}</p></div>
   <div className="metric"><span>Latest reported sale</span><strong>{usd(evidence?.latest_reported_sale?.price)}</strong>{evidence?.latest_reported_sale&&<p>{evidence.latest_reported_sale.date} · {evidence.latest_reported_sale.basis}</p>}</div>
   <div className="metric"><span>Current owner's original acquisition</span><strong>Not established by cache</strong></div>
   <div className="metric"><span>Mortgage and recorded liens</span><strong>Unknown</strong><p>Property data does not contain verified loan, lien or current payoff records.</p></div>
  </div>
  <button className="wholesale-button" disabled={!canLoad||busy} onClick={()=>void load()}>{busy?"Checking cached evidence…":"Check cached property evidence"}</button>
  {!canLoad&&<p>Selected listing ID, market and supported property type are needed for an exact cached match.</p>}
  {error&&<p role="alert">{error}</p>}
  {evidence&&<p className="scanner-muted">{evidence.source} {evidence.listing_cache_fetched_at&&"Listing cache: "+evidence.listing_cache_fetched_at+". "} {evidence.property_cache_fetched_at&&"Property cache: "+evidence.property_cache_fetched_at+". "} No live requests used. A missing result means unavailable, not no prior sale or debt.</p>}
  <div className="seller-evidence-actions">
   {countyLink&&<a className="wholesale-button" href={countyLink} target="_blank" rel="noopener noreferrer">Find official county recorder ↗</a>}
   <a className="wholesale-button" href="https://www.usa.gov/local-governments" target="_blank" rel="noopener noreferrer">USAGov local government directory ↗</a>
   <a className="wholesale-button" href="https://developers.rentcast.io/reference/property-data-schema" target="_blank" rel="noopener noreferrer">Property data source fields ↗</a>
  </div>
  <p className="scanner-muted">Confirm the county recorder's own website, deed and title documents; recorded original principal is not a current payoff. Obtain a current authorized lender payoff statement and title report. No automatic public record query or private lookup is performed.</p>
  <h3>Seller proceeds scenario</h3><p>Model how a proposed seller contract price may translate to estimated proceeds. Costs and payoffs must be independently documented or explicitly entered as assumptions. Seller proceeds do not establish motivation or a minimum acceptable offer.</p>
  <div className="seller-evidence-fields">
   <label className="wholesale-field">Commission (%)<input type="number" min={0} max={100} step="0.1" value={commission} onChange={e=>setCommission(e.target.value)} placeholder="Unknown"/></label>
   <label className="wholesale-field">Additional seller closing costs ($)<input type="number" min={0} max={1e9} step="0.01" value={closing} onChange={e=>setClosing(e.target.value)} placeholder="Unknown"/></label>
   <label className="wholesale-field">Authorized mortgage payoff ($)<input type="number" min={0} max={1e9} step="0.01" value={mortgage} onChange={e=>setMortgage(e.target.value)} placeholder="Unknown"/></label>
   <label className="wholesale-field">Other authorized lien payoff ($)<input type="number" min={0} max={1e9} step="0.01" value={liens} onChange={e=>setLiens(e.target.value)} placeholder="Unknown"/></label>
  </div>
  <p className="scanner-muted">Unknown stays unknown. Enter $0 only as an explicit scenario assumption or with documentation. These entries are temporary, never transmitted or saved.</p>
  <div className="deal-metrics" aria-live="polite">
   <div className="metric"><span>Modeled seller contract price</span><strong>{usd(result.sellerPrice)}</strong></div>
   <div className="metric"><span>Estimated commission</span><strong>{usd(result.commissionDollars)}</strong></div>
   <div className="metric"><span>Estimated proceeds before payoffs</span><strong>{usd(result.beforePayoffs)}</strong></div>
   <div className="metric"><span>Estimated net after entered payoffs</span><strong>{usd(result.net)}</strong></div>
  </div>
  {result.net!==null&&result.net<0&&<p className="wholesale-warning">Entered costs and payoffs exceed modeled seller price. Confirm actual title and payoff amounts before relying on this scenario.</p>}
  <details><summary>Enter independently documented history (optional)</summary>
   <p>Use a verified deed/transfer or recorded loan document. Do not infer loans from the purchase price. These fields are temporary and are not included in the payoff calculation.</p>
   <div className="seller-evidence-fields">
   <label className="wholesale-field">Documented current-owner acquisition price ($)<input type="number" min={0} max={1e9} step="0.01" value={acquisitionPrice} onChange={e=>setAcquisitionPrice(e.target.value)} placeholder="Unknown"/></label>
   <label className="wholesale-field">Acquisition source / date<input maxLength={180} value={acquisitionSource} onChange={e=>setAcquisitionSource(e.target.value)} placeholder="Recorded deed / date; no personal details"/></label>
   <label className="wholesale-field">Recorded original loan principal ($)<input type="number" min={0} max={1e9} step="0.01" value={originalLoan} onChange={e=>setOriginalLoan(e.target.value)} placeholder="Unknown"/></label>
   <label className="wholesale-field">Loan source / date<input maxLength={180} value={loanSource} onChange={e=>setLoanSource(e.target.value)} placeholder="Recorded instrument / date; no personal details"/></label>
   </div>
   <h4>Illustrative remaining principal (optional)</h4>
   <p>Only use known or explicitly hypothetical terms for a fixed-rate, fully amortizing loan. This estimate assumes all scheduled payments were made, no refinance, modifications, extra payments, arrears or fees. It is never a verified payoff and is not copied into seller proceeds.</p>
   <div className="seller-evidence-fields">
     <label className="wholesale-field">Annual loan interest rate (%)<input type="number" min={0} max={50} step="0.01" value={loanRate} onChange={e=>setLoanRate(e.target.value)} placeholder="Unknown"/></label>
     <label className="wholesale-field">Original term in months<input type="number" min={1} max={600} step="1" value={loanTerm} onChange={e=>setLoanTerm(e.target.value)} placeholder="e.g. 360"/></label>
     <label className="wholesale-field">Scheduled payments assumed made<input type="number" min={0} max={600} step="1" value={loanPayments} onChange={e=>setLoanPayments(e.target.value)} placeholder="Unknown"/></label>
   </div>
   <div className="deal-metrics"><div className="metric"><span>Illustrative monthly principal &amp; interest</span><strong>{usd(illustratedLoan?.monthlyPrincipalAndInterest)}</strong></div><div className="metric"><span>Illustrative unpaid principal</span><strong>{usd(illustratedLoan?.remainingPrincipal)}</strong></div></div>
  </details>
 </section>;
}
export default function SellerNegotiationEvidence(props:SellerNegotiationEvidenceProps){
  // Never carry private scenario assumptions or loaded evidence across listings.
  return <Evidence key={[props.propertyId,props.city,props.state,props.propertyType].join("|")} {...props}/>;
}
