import {useEffect,useRef,useState} from "react";
import {api} from "../../lib/api";
import {shortlistWarnings,shortlistStages,validStageReview,nextShortlistReview,sortShortlistForReview,type CandidateSelection,type ShortlistCandidate,type ShortlistStage} from "../../pages/dealInvestorShortlistModel";
const money=(n:number)=>new Intl.NumberFormat("en-US",{style:"currency",currency:"USD",maximumFractionDigits:0}).format(n);
const errorMessage=(e:unknown)=>e instanceof Error?e.message:"Shortlist unavailable.";
export function useInvestorShortlist(propertyId:string|undefined,permitted:boolean,onCount?:(n:number)=>void){
 const endpoint=permitted&&propertyId?`/wholesale-scanner/opportunities/${encodeURIComponent(propertyId)}/investor-shortlist`:"";
 const [rows,setRows]=useState<ShortlistCandidate[]|null>(null),[error,setError]=useState(""),[busy,setBusy]=useState(false);
 const lock=useRef(false),scope=useRef(endpoint);scope.current=endpoint;
 async function refresh(){
  if(!endpoint)return;
  try{const result=await api.get<ShortlistCandidate[]>(endpoint);if(scope.current===endpoint){setRows(result);setError("");onCount?.(result.length);}}
  catch(e){if(scope.current===endpoint){setRows(null);setError(errorMessage(e));onCount?.(0);}}
 }
 useEffect(()=>{setRows(null);setError("");onCount?.(0);if(endpoint)void refresh();},[endpoint]);
 async function change(action:()=>Promise<unknown>){
  if(!endpoint||lock.current)return;
  lock.current=true;setBusy(true);setError("");
  try{await action();await refresh();}
  catch(e){if(scope.current===endpoint){setError(errorMessage(e));}}
  finally{lock.current=false;if(scope.current===endpoint)setBusy(false);}
 }
 return {rows,error,busy,refresh,add:(candidate:CandidateSelection)=>change(()=>api.post(endpoint,candidate)),
  update:(row:ShortlistCandidate,stage:ShortlistStage,reference:string,note:string)=>change(()=>api.patch(endpoint+"/"+encodeURIComponent(row.candidate_id),{expected_version:row.version,stage,verification_reference:reference,verification_note:note})),
  remove:(row:ShortlistCandidate)=>change(()=>api.delete(endpoint+"/"+encodeURIComponent(row.candidate_id)+"?expected_version="+row.version)),
  available:Boolean(endpoint&&rows)};
}
type ShortlistState=ReturnType<typeof useInvestorShortlist>;
function CandidateCard({row,currentPrice,state}:{row:ShortlistCandidate;currentPrice?:number|null;state:ShortlistState}){
 const [stage,setStage]=useState<ShortlistStage>(row.stage),[reference,setReference]=useState(row.verification_reference),[note,setNote]=useState(row.verification_note);
 const changed=stage!==row.stage||reference!==row.verification_reference||note!==row.verification_note;
 return <article className="facts-card"><h4>{row.display_name}</h4>
  <p>{row.source_kind==="private_directory"?"Private buyer preferences":"Cached business-owner records"} · {shortlistStages[row.stage]}</p>
  <p>{row.reason}</p><small>Source date {row.source_at?new Date(row.source_at).toLocaleDateString():"Unknown"} · Modeled buyer price when selected {money(row.modeled_buyer_price)}. No buyer interest or funds verified.</small>
  <p><strong>Next review:</strong> {nextShortlistReview(row,currentPrice).label}</p>
  {shortlistWarnings(row,currentPrice).map(message=><p key={message} className="scanner-muted">{message}</p>)}
  <details><summary>Record your independent review</summary>
   <label className="wholesale-field">Review stage<select value={stage} onChange={e=>setStage(e.target.value as ShortlistStage)}>{Object.entries(shortlistStages).map(([key,label])=><option value={key} key={key}>{label}</option>)}</select></label>
   <label className="wholesale-field">Source or reference (no personal contact details)<input value={reference} maxLength={250} onChange={e=>setReference(e.target.value)}/></label>
   <label className="wholesale-field">Your finding<textarea value={note} maxLength={300} onChange={e=>setNote(e.target.value)}/></label>
   <p>Check the record or authorized preferences independently. Do not enter private financial details. A review does not mean the buyer has agreed to purchase.</p>
   <button type="button" className="wholesale-button" disabled={state.busy||!changed||!validStageReview(stage,reference,note)} onClick={()=>void state.update(row,stage,reference,note)}>Save review</button>
  </details>
  <button type="button" className="wholesale-button" disabled={state.busy} onClick={()=>{if(window.confirm("Remove this candidate from this deal's private shortlist?"))void state.remove(row);}}>Remove candidate</button>
 </article>;
}
export default function DealInvestorShortlist({propertyId,currentPrice,state}:{propertyId?:string;currentPrice?:number|null;state:ShortlistState}){
 return <section className="facts-card" aria-labelledby="investor-shortlist-heading">
  <h3 id="investor-shortlist-heading">Private buyer shortlist {state.rows&&`(${state.rows.length})`}</h3>
  <p>Save promising business candidates or buyers from your private list to this deal. This is private to acquisition managers; it is not included in reports or shared with buyers. Rechecks are listed first, followed by outstanding review steps; this is not a ranking of buyer interest.</p>
  {!propertyId?<p>Save this deal first, then add candidates from either search below.</p>:<>
   {state.error&&<p role="alert">{state.error} <button type="button" disabled={state.busy} onClick={()=>void state.refresh()}>Reload shortlist</button></p>}
   {state.rows===null&&!state.error&&<p role="status">Loading private shortlist…</p>}
   {state.rows?.length===0&&<p>No candidates saved. Use the research or matching buttons below.</p>}
   {state.rows&&sortShortlistForReview(state.rows,currentPrice).map(row=><CandidateCard key={row.candidate_id+":"+row.version} row={row} currentPrice={currentPrice} state={state}/>)}
  </>}
  {state.busy&&<p role="status">Saving shortlist changes…</p>}
 </section>;
}
