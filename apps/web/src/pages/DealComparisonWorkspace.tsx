import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import { api } from "../lib/api";
import { canManageAcquisition, savedAnalysisPath, type SavedOpportunity } from "./wholesaleAnalysisModel";
import type { SavedOpportunitySummary } from "./savedOpportunitiesModel";
import { buildBuyerPacket,buyerPacketHtml,comparisonRow,compareMoney,comparePercent,packetCanExport,maxCompare,toggleCompare, type BuyerPacket } from "./dealComparisonModel";
import "./DealComparisonWorkspace.css";

type Load={status:"loading"}|{status:"error";error:string}|{status:"ready";record:SavedOpportunity};
const labels=[
 ["Saved asking price","asking"],["Modeled seller contract price","sellerPrice"],["Modeled buyer purchase price","buyerPrice"],
 ["Middle repair allowance","repair"],["Middle resale estimate","resale"],["Your wholesale profit · middle","yourProfit"],
 ["Your wholesale profit · cautious","cautiousYourProfit"],["End buyer profit · middle","buyerProfit"],["End buyer profit · cautious","cautiousBuyerProfit"],
] as const;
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
  <div className="deal-compare-heading"><div><h2 id="compare-heading">Compare saved deals</h2><p>Compare up to four saved analyses. All amounts are saved estimates, not current prices or promises.</p></div><button className="scanner-primary" aria-expanded={open} onClick={()=>setOpen(!open)}>{open?"Hide comparison":"Choose deals to compare"}</button></div>
  {open&&<>
   <label className="wholesale-field">Find a saved property<input value={query} onChange={event=>setQuery(event.target.value)} placeholder="Search address"/></label>
   <div className="deal-compare-select">{rows.filter(row=>(row.property.address??"").toLowerCase().includes(query.trim().toLowerCase())).map(row=><label key={row.property_id}>
    <input type="checkbox" checked={currentSelected.includes(row.property_id)} disabled={currentSelected.length===maxCompare&&!currentSelected.includes(row.property_id)} onChange={()=>setSelected(toggleCompare(currentSelected,row.property_id))}/>{row.property.address??"Address unavailable"} <small>{row.property.city}, {row.property.state}</small>
   </label>)}</div>
   <p role="status">{currentSelected.length} of {maxCompare} selected{currentSelected.length===maxCompare?" · Remove a selection to add another.":""}</p>
   {currentSelected.some(id=>loaded[id]?.status==="loading")&&<p role="status">Loading saved analyses…</p>}
   {currentSelected.map(id=>loaded[id]?.status==="error"&&<p key={id} role="alert">{rows.find(r=>r.property_id===id)?.property.address}: {(loaded[id] as {error:string}).error} <button type="button" onClick={()=>setAttempt(value=>value+1)}>Retry</button></p>)}
   {compared.length>0&&<><p className="scanner-muted">Your wholesale profit and the eventual buyer's estimated profit are different numbers. Check the buyer price, repairs, sale conditions and dates before relying on either.</p>
    <div className="deal-compare-table-wrap"><table><thead><tr><th scope="col">Saved estimates</th>{compared.map(row=><th scope="col" key={row.id}><Link to={savedAnalysisPath(row.id)}>{row.address}</Link><small>{row.market}</small></th>)}</tr></thead><tbody>
     {labels.map(([label,key])=><tr key={key}><th scope="row">{label}</th>{compared.map(row=><td key={row.id}>{compareMoney(row[key])}</td>)}</tr>)}
     <tr><th scope="row">End buyer ROI · middle</th>{compared.map(row=><td key={row.id}>{comparePercent(row.buyerRoi)}</td>)}</tr>
     <tr><th scope="row">Sale conditions</th>{compared.map(row=><td key={row.id}>{row.saleStatus}</td>)}</tr>
     <tr><th scope="row">Similar sale evidence</th>{compared.map(row=><td key={row.id}>{row.evidence}</td>)}</tr>
     <tr><th scope="row">Listing last seen</th>{compared.map(row=><td key={row.id}>{row.listingSeen}</td>)}</tr>
     <tr><th scope="row">Saved analysis revision and date</th>{compared.map(row=><td key={row.id}>{row.revision} · {row.savedAt}</td>)}</tr>
    </tbody></table></div></>}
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
