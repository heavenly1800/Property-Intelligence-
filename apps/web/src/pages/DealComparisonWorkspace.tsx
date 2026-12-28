import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import { useWholesaleMarket, WholesaleViewToggle } from "../context/WholesaleMarketSession";
import { api } from "../lib/api";
import { canManageAcquisition, savedAnalysisPath, type SavedOpportunity } from "./wholesaleAnalysisModel";
import type { SavedOpportunitySummary } from "./savedOpportunitiesModel";
import { buildBuyerPacket,buyerPacketHtml,comparisonRow,compareMoney,compareRange,comparePercent,packetCanExport,minCompare,maxCompare,toggleCompare, type BuyerPacket, type ComparisonRow } from "./dealComparisonModel";
import "./DealComparisonWorkspace.css";

type Load={status:"loading"}|{status:"error";error:string}|{status:"ready";record:SavedOpportunity};
function Estimate({amount,range,basis}:{amount:number|null;range?:{low:number;high:number}|null;basis?:string}) {
 return <><strong>{compareMoney(amount)}</strong>{range!==undefined&&<small>{compareRange(range)}</small>}{basis&&<small>{basis}</small>}</>;
}
export function ComparisonTable({rows,technicalView=false}:{rows:ComparisonRow[];technicalView?:boolean}) {
 if(rows.length<minCompare)return null;
 const cells=(label:string,render:(row:ComparisonRow)=>React.ReactNode)=>
   <tr key={label}><th scope="row">{label}</th>{rows.map(row=><td key={row.id}>{render(row)}</td>)}</tr>;
 return <>
  <p className="scanner-muted">The middle estimate is the saved central scenario. Ranges include all three saved scenarios when available, not a promise of profit. The offer being tested can differ from the suggested starting offer. No searches or current-price checks are run.</p>
  <p className="deal-compare-scroll-hint">Swipe or scroll sideways to see every deal.</p>
  <div className="deal-compare-table-wrap deal-comparison-results" role="region" aria-label="Side-by-side comparison of saved deals" tabIndex={0}>
   <table><caption className="deal-compare-caption">Saved deal comparison · {rows.length} properties</caption><thead><tr><th scope="col">Compare deals</th>{rows.map(row=><th scope="col" key={row.id}><Link to={savedAnalysisPath(row.id)}>{row.address}</Link><small>{row.market}</small>{row.excluded&&<small className="deal-compare-excluded">Excluded from acquisition</small>}</th>)}</tr></thead><tbody>
    {cells("Saved asking price",row=><Estimate amount={row.asking}/>)}
    {cells("Suggested starting offer",row=><Estimate amount={row.recommended?.recommended??null} range={row.recommended??null} basis={row.excluded?"Not eligible for an offer":row.recommended?"Not accepted by seller":"Verify sale or update the saved assumptions"}/>)}
    {cells("Offer price being tested",row=><Estimate amount={row.sellerPrice}/>)}
    {cells("Estimated resale value (ARV assumption)",row=><Estimate amount={row.resale} range={row.resaleRange} basis={row.resaleBasis}/>)}
    {cells("Repair allowance",row=><Estimate amount={row.repair} range={row.repairRange} basis="Estimate, not a quote"/>)}
    {cells("Your estimated wholesale profit after expenses",row=><Estimate amount={row.yourProfit} range={row.yourProfitRange}/>)}
    {cells("End buyer's estimated profit after costs",row=><Estimate amount={row.buyerProfit} range={row.buyerProfitRange}/>)}
    {cells("Sale type / conditions",row=><><strong>{row.saleStatus}</strong><small>{row.saleCheck}</small></>)}
    {cells("Listing freshness",row=>row.listingFreshness)}
    {cells("Listing identity and status",row=>row.listingResearch)}
    {cells("Full purchase price",row=>row.priceResearch)}
    {cells("Sale type research",row=>row.termsResearch)}
    {cells("Can the contract be assigned?",row=>row.assignmentResearch)}
    {cells("Similar-sale evidence",row=>row.evidence)}
    {cells("Saved revision and date",row=>`${row.revision} · ${row.savedAt}`)}
    {technicalView&&<>
      {cells("Modeled buyer purchase price",row=><Estimate amount={row.buyerPrice}/>)}
      {cells("Conservative wholesale net",row=><Estimate amount={row.cautiousYourProfit}/>)}
      {cells("Conservative buyer net",row=><Estimate amount={row.cautiousBuyerProfit}/>)}
      {cells("End buyer ROI · middle",row=>comparePercent(row.buyerRoi))}
    </>}
   </tbody></table>
  </div>
  <p className="scanner-muted">Verify the current listing, repair condition, sale price and assignment rights before making an offer. Excluded deals are shown for historical comparison only; their saved estimates do not qualify them.</p>
 </>;
}
function PacketPreview({packet}:{packet:BuyerPacket}) {
 return <div className="buyer-packet-preview">
   <h3>{packet.title}</h3><p><strong>{packet.address}</strong> · {packet.market}</p>
   <p>{packet.propertyType} · Saved revision {packet.revision} · Analysis saved {packet.savedAt} · Last listing seen {packet.listingSeen}</p>
   <p>{packet.source} · {packet.listingStatus} · {packet.saleStatus} · Similar sale evidence: {packet.comparableEvidence}</p>
   <p>{packet.assumptions.financingMode} · {packet.assumptions.valuation} · {packet.assumptions.repairBasis}</p>
   <div className="deal-compare-table-wrap"><table><thead><tr><th scope="col">Buyer estimates</th>{packet.scenarios.map(s=><th scope="col" key={s.label}>{s.label}</th>)}</tr></thead><tbody>
    {([
      ["Buyer purchase price","buyerPrice",compareMoney],["Repair allowance","repair",compareMoney],["Resale estimate","resale",compareMoney],["Total buyer project costs","projectCost",compareMoney],
      ["Holding months","holdingMonths",(v:unknown)=>typeof v==="number"?v:"Unknown"],["Contingency","contingency",compareMoney],["Estimated buyer profit","buyerProfit",compareMoney],["Estimated buyer ROI","buyerRoi",comparePercent],
    ] as const).map(([label,key,format])=><tr key={key}><th scope="row">{label}</th>{packet.scenarios.map(s=><td key={s.label}>{format(s[key])}</td>)}</tr>)}
   </tbody></table></div>
   <ul>{packet.caveats.map(value=><li key={value}>{value}</li>)}</ul>
 </div>;
}
function Workspace({rows}:{rows:SavedOpportunitySummary[]}) {
 const {role}=useAuth();
 const [{technicalView}]=useWholesaleMarket();
 const [open,setOpen]=useState(false),[selected,setSelected]=useState<string[]>([]),[loaded,setLoaded]=useState<Record<string,Load>>({}),[attempt,setAttempt]=useState(0),[query,setQuery]=useState("");
 const [packetId,setPacketId]=useState(""),[approvedKey,setApprovedKey]=useState(""),[status,setStatus]=useState("");
 // Scope selected IDs to the current authenticated org's existing saved summaries.
 const currentSelected=selected.filter(id=>rows.some(row=>row.property_id===id));
 const selectedKey=currentSelected.join("|");
 useEffect(()=>{
   if(!currentSelected.length){setLoaded({});return;}
   let active=true;
   setLoaded(Object.fromEntries(currentSelected.map(id=>[id,{status:"loading"}])));
   void Promise.all(currentSelected.map(async id=>{
     try{const record=await api.get<SavedOpportunity>("/wholesale-scanner/opportunities/"+encodeURIComponent(id));
       if(record.property_id!==id||!record.current_underwriting?.results?.scenarios?.central||!record.market_snapshot?.row)throw new Error("Saved analysis unavailable.");
       if(active)setLoaded(previous=>({...previous,[id]:{status:"ready",record}}));
     }catch(error){if(active)setLoaded(previous=>({...previous,[id]:{status:"error",error:error instanceof Error?error.message:"Saved analysis unavailable."}}));}
   }));
   return()=>{active=false;};
 },[selectedKey,attempt]);
 const ready=currentSelected.flatMap(id=>loaded[id]?.status==="ready"?[loaded[id].record]:[]);
 const compared=ready.map(record=>comparisonRow(record));
 const packetRecord=ready.find(record=>record.property_id===packetId);
 const packet=packetRecord?buildBuyerPacket(packetRecord):null;
 const reviewKey=packetRecord?packetRecord.property_id+":"+packetRecord.version+":"+attempt:"";
 const packetAllowed=packet!==null&&packetCanExport(packet);
 const exportAllowed=canManageAcquisition(role)&&packetAllowed&&Boolean(reviewKey)&&approvedKey===reviewKey;
 useEffect(()=>{setApprovedKey("");setStatus("");},[packetId,packetRecord?.version,selectedKey,attempt]);
 function download(){
  if(!exportAllowed||!packet)return;
  const url=URL.createObjectURL(new Blob([buyerPacketHtml(packet)],{type:"text/html;charset=utf-8"}));
  const link=document.createElement("a");link.href=url;link.download="buyer-review-property-analysis.html";document.body.appendChild(link);link.click();link.remove();
  setTimeout(()=>URL.revokeObjectURL(url),1000);setStatus("Printable file downloaded. Open it, review it, then print or save as PDF. Nothing was sent.");
 }
 return <section className="command-card deal-comparison" aria-labelledby="compare-heading">
  <div className="deal-compare-heading"><div><h2 id="compare-heading">Compare saved deals</h2><p>Choose 2–4 saved analyses. Compare what matters before deciding which deal to research further. Save an unsaved deal first.</p></div><button className="scanner-primary" aria-expanded={open} onClick={()=>setOpen(!open)}>{open?"Hide comparison":"Choose deals to compare"}</button></div>
  {open&&<>
   <WholesaleViewToggle />
   <label className="wholesale-field">Find a saved property<input value={query} onChange={event=>setQuery(event.target.value)} placeholder="Search address"/></label>
   <div className="deal-compare-select">{rows.filter(row=>(row.property.address??"").toLowerCase().includes(query.trim().toLowerCase())).map(row=><label key={row.property_id}>
    <input type="checkbox" checked={currentSelected.includes(row.property_id)} disabled={currentSelected.length===maxCompare&&!currentSelected.includes(row.property_id)} onChange={()=>setSelected(toggleCompare(currentSelected,row.property_id))}/>{row.property.address??"Address unavailable"} <small>{row.property.city}, {row.property.state}</small>
   </label>)}</div>
   <p role="status">{currentSelected.length} of {maxCompare} selected{currentSelected.length<minCompare?" · Select at least two to compare.":currentSelected.length===maxCompare?" · Remove a selection to add another.":""}</p>
   {currentSelected.some(id=>loaded[id]?.status==="loading")&&<p role="status">Loading saved analyses…</p>}
   {currentSelected.map(id=>loaded[id]?.status==="error"&&<p key={id} role="alert">{rows.find(r=>r.property_id===id)?.property.address}: {(loaded[id] as {error:string}).error} <button type="button" onClick={()=>setAttempt(value=>value+1)}>Retry</button></p>)}
   {currentSelected.length>=minCompare&&compared.length>=minCompare&&<>
    {compared.length<currentSelected.length&&<p role="status">Showing {compared.length} of {currentSelected.length} selected deals. Other records are loading or unavailable.</p>}
    <ComparisonTable rows={compared} technicalView={technicalView}/>
   </>}
   {canManageAcquisition(role)&&ready.length>0&&<section className="deal-packet-controls"><h3>Prepare buyer-ready report</h3><p>Preview a private printable buyer report. It excludes your wholesale profit, private seller contract assumptions, notes, contacts and photos. No one receives anything automatically.</p>
    <label className="wholesale-field">Property for buyer report<select value={packetId} onChange={event=>setPacketId(event.target.value)}><option value="">Choose saved deal</option>{ready.map(record=><option key={record.property_id} value={record.property_id}>{record.market_snapshot.row.address}</option>)}</select></label>
    {packet&&<><PacketPreview packet={packet}/><label className="deal-packet-approval"><input type="checkbox" disabled={!packetAllowed} checked={approvedKey===reviewKey} onChange={event=>setApprovedKey(event.target.checked?reviewKey:"")}/>I reviewed the report, confirmed current sale and assignment terms as applicable, and am authorized to use the listing facts and share this material with my intended recipient. Estimates remain unverified.</label>
     {!packetAllowed&&<p role="alert">This deal has unresolved or incompatible sale terms, or an incomplete buyer price. Verify and update the saved analysis before exporting a buyer report.</p>}
     <button className="scanner-primary" disabled={!exportAllowed} onClick={download}>Download printable buyer report</button>
     <p role="status">{status}</p></>}
   </section>}
  </>}
 </section>;
}
export default function DealComparisonWorkspace({rows}:{rows:SavedOpportunitySummary[]}) {
 const {organizationId}=useAuth();
 return <Workspace key={organizationId} rows={rows}/>;
}
