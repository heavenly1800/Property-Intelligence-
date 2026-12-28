import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import { useWholesaleMarket, WholesaleViewToggle } from "../context/WholesaleMarketSession";
import { api } from "../lib/api";
import { canManageAcquisition, savedAnalysisPath, type SavedOpportunity, type ScenarioName } from "./wholesaleAnalysisModel";
import type { SavedOpportunitySummary } from "./savedOpportunitiesModel";
import { buildBuyerPacket,buyerPacketHtml,buyerPacketSections,comparisonRow,compareMoney,compareRange,comparePercent,packetCanExport,minCompare,maxCompare,toggleCompare, type BuyerPacket, type ComparisonRow } from "./dealComparisonModel";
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
   <p className="scanner-muted">PROPERTY INTELLIGENCE · BUYER REVIEW</p>
   <h3>{packet.title}</h3><p><strong>{packet.address}</strong></p>
   <p>Estimates only · Review source, sale conditions and costs independently.</p>
   {buyerPacketSections(packet).map(section=><section key={section.heading}><h4>{section.heading}</h4>
    <table className="buyer-packet-table"><tbody>{section.rows.map(([label,value])=><tr key={label}><th scope="row">{label}</th><td>{value}</td></tr>)}</tbody></table>
   </section>)}
   <h4>Important limitations</h4><ul>{packet.caveats.map(value=><li key={value}>{value}</li>)}</ul>
 </div>;
}
function Workspace({rows}:{rows:SavedOpportunitySummary[]}) {
 const {role}=useAuth();
 const printFrame=useRef<HTMLIFrameElement|null>(null);
 useEffect(()=>()=>{printFrame.current?.remove();printFrame.current=null;},[]);
 const [{technicalView}]=useWholesaleMarket();
 const [open,setOpen]=useState(false),[selected,setSelected]=useState<string[]>([]),[loaded,setLoaded]=useState<Record<string,Load>>({}),[attempt,setAttempt]=useState(0),[query,setQuery]=useState("");
 const [packetId,setPacketId]=useState(""),[scenario,setScenario]=useState<ScenarioName>("central"),[approvedKey,setApprovedKey]=useState(""),[status,setStatus]=useState("");
 // Scope selected IDs to the current authenticated org's existing saved summaries.
 const currentSelected=selected.filter(id=>rows.some(row=>row.property_id===id));
 const selectedKey=currentSelected.map(id=>id+":"+rows.find(row=>row.property_id===id)?.version).join("|");
 useEffect(()=>{
   if(!currentSelected.length){setLoaded({});return;}
   let active=true;
   setLoaded(Object.fromEntries(currentSelected.map(id=>[id,{status:"loading"}])));
   void Promise.all(currentSelected.map(async id=>{
     try{const record=await api.get<SavedOpportunity>("/wholesale-scanner/opportunities/"+encodeURIComponent(id));
       if(record.property_id!==id||record.version!==rows.find(row=>row.property_id===id)?.version||!record.current_underwriting?.results?.scenarios?.central||!record.market_snapshot?.row)throw new Error("Saved analysis unavailable.");
       if(active)setLoaded(previous=>({...previous,[id]:{status:"ready",record}}));
     }catch(error){if(active)setLoaded(previous=>({...previous,[id]:{status:"error",error:error instanceof Error?error.message:"Saved analysis unavailable."}}));}
   }));
   return()=>{active=false;};
 },[selectedKey,attempt]);
 const ready=currentSelected.flatMap(id=>loaded[id]?.status==="ready"&&loaded[id].record.version===rows.find(row=>row.property_id===id)?.version?[loaded[id].record]:[]);
 const compared=ready.map(record=>comparisonRow(record));
 const packetRecord=ready.find(record=>record.property_id===packetId);
 const packet=packetRecord?buildBuyerPacket(packetRecord,undefined,scenario):null;
 const reviewKey=packetRecord&&packet?packetRecord.property_id+":"+packetRecord.version+":"+attempt+":"+JSON.stringify(packet):"";
 const packetAllowed=packet!==null&&packetCanExport(packet);
 const exportAllowed=canManageAcquisition(role)&&packetAllowed&&Boolean(reviewKey)&&approvedKey===reviewKey;
 useEffect(()=>{setApprovedKey("");setStatus("");},[packetId,scenario,packetRecord?.version,selectedKey,attempt]);
 function printReport(){
  if(!exportAllowed||!packet||!packetRecord)return;
  // Recompute at click: a long-open page cannot print yesterday's approved packet
  // after its freshness window or evidence expiry changes.
  const current=buildBuyerPacket(packetRecord,undefined,scenario);
  if(!packetCanExport(current)||JSON.stringify(current)!==JSON.stringify(packet)){setApprovedKey("");setStatus("Report date or evidence changed. Review again before printing.");return;}
  printFrame.current?.remove();
  const frame=document.createElement("iframe");
  printFrame.current=frame;
  frame.title="Private buyer report print preview";
  frame.setAttribute("aria-hidden","true");frame.tabIndex=-1;
  frame.sandbox.add("allow-same-origin","allow-modals");
  frame.style.cssText="position:fixed;width:1px;height:1px;left:0;bottom:0;border:0;opacity:0;pointer-events:none";
  frame.onload=()=>{
   if(printFrame.current!==frame||!frame.isConnected)return;
   const target=frame.contentWindow;
   try{
    if(!target)throw new Error("Print preview unavailable");
    target.addEventListener("afterprint",()=>{frame.remove();if(printFrame.current===frame)printFrame.current=null;},{once:true});
    target.focus();target.print();
    setStatus("Print dialog requested. You may print or save as PDF locally. Nothing was sent.");
   }catch{frame.remove();if(printFrame.current===frame)printFrame.current=null;setStatus("Print preview could not open. Try again in a browser that supports printing.");}
  };
  frame.srcdoc=buyerPacketHtml(current);
  document.body.appendChild(frame);
 }
 return <section className="command-card deal-comparison" aria-labelledby="compare-heading">
  <div className="deal-compare-heading"><div><h2 id="compare-heading">Compare saved deals</h2><p>Choose 2–4 saved analyses. Compare what matters before deciding which deal to research further. Save an unsaved deal first.</p></div><button className="scanner-primary" aria-expanded={open} onClick={()=>{setOpen(!open);setApprovedKey("");}}>{open?"Hide comparison":"Choose deals to compare"}</button></div>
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
   {canManageAcquisition(role)&&ready.length>0&&<section className="deal-packet-controls"><h3>Prepare buyer-ready report</h3><p>Choose one saved buyer scenario. The exact private print preview excludes your wholesale profit, private seller contract assumptions, notes, contacts, listing links and photos. Nothing is sent or published.</p>
    <label className="wholesale-field">Property for buyer report<select value={packetId} onChange={event=>{setPacketId(event.target.value);setScenario("central");setApprovedKey("");}}><option value="">Choose saved deal</option>{ready.map(record=><option key={record.property_id} value={record.property_id}>{record.market_snapshot.row.address}</option>)}</select></label>
    {packet&&<><label className="wholesale-field">Buyer scenario<select value={scenario} onChange={event=>{setScenario(event.target.value as ScenarioName);setApprovedKey("");}}><option value="conservative">Cautious estimate</option><option value="central">Middle estimate</option><option value="optimistic">Optimistic estimate</option></select></label>
     <PacketPreview packet={packet}/>
     {!packetAllowed&&<div role="alert"><strong>Not ready to print</strong><ul>{packet.blockers.map(reason=><li key={reason}>{reason}</li>)}</ul></div>}
     <label className="deal-packet-approval"><input type="checkbox" disabled={!packetAllowed} checked={approvedKey===reviewKey} onChange={event=>setApprovedKey(event.target.checked?reviewKey:"")}/>I reviewed every displayed fact and estimate, independently checked current listing and assignment terms, and am authorized to use these facts for my intended recipient. I understand no returns or verified status are promised and any legally required fee disclosures must be provided separately.</label>
     <button className="scanner-primary" disabled={!exportAllowed} onClick={printReport}>Print buyer report / Save as PDF</button>
     <p role="status">{status}</p></>}
   </section>}
  </>}
 </section>;
}
export default function DealComparisonWorkspace({rows}:{rows:SavedOpportunitySummary[]}) {
 const {organizationId,session,role}=useAuth();
 return <Workspace key={JSON.stringify([organizationId,session?.user.id,role])} rows={rows}/>;
}
