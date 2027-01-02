import { useState } from "react";
import type { Deal, ScanResult, ScannerAssumptions } from "./wholesaleAnalysisModel";
import type { Exclusion } from "./wholesaleAcquisitionModel";
import { dealRescueEvidence } from "./dealRescueEvidenceModel";
import { DealRescueEvidence } from "./DealRescueEvidence";
import { resultPage, screenFinancialMatches } from "./wholesaleMarketModel";
type Props = { rows: Deal[]; result: ScanResult; assumptions: ScannerAssumptions; minimum: number; maximum: number; exclusions: Exclusion[] };
const groups = { belowTarget: "Below your profit target", nonPositive: "No positive estimated profit", evidence: "Financial evidence missing",
  unverifiedSale: "Sale method needs verification", terms: "Restricted terms or price", price: "Outside search bounds",
  auction: "Auction or bid", unavailable: "Unavailable" } as const;
type Group = keyof typeof groups;
export default function RejectedDealReview({rows,result,assumptions,minimum,maximum,exclusions}: Props) {
 const [filter,setFilter] = useState<Group|"">(""), [page,setPage]=useState(0), [query,setQuery]=useState("");
 const scope = {minimum,maximum,assumptions,exclusions};
 // Filter only cached rows; never calls a property provider or modifies the market screen.
 const candidates = rows.filter(row => !query.trim() || row.address.toLowerCase().includes(query.trim().toLowerCase()))
   .map(row => {const screen=screenFinancialMatches([row],minimum,maximum,assumptions.target_fee,exclusions,assumptions.strategy?.mode);const rejection=(Object.keys(screen.rejected) as Group[]).find(k=>screen.rejected[k]>0);return {row,rejection};})
   .filter(item => item.rejection && (!filter || item.rejection===filter));
 const priorities = Object.keys(groups);
 candidates.sort((a,b)=>priorities.indexOf(a.rejection??"")-priorities.indexOf(b.rejection??"") || a.row.address.localeCompare(b.row.address));
 const shown=resultPage(candidates,page,8);
 if(!rows.length)return null;
 return <details className="command-card" aria-label="Rejected deal review"><summary>Why other deals did not qualify ({rows.length})</summary>
   <p>Find out what blocks a property, what adjustments might help and what evidence to check. Known auctions, unavailable listings and prohibited terms cannot be rescued by better numbers.</p>
   <div className="scanner-filter-grid"><label className="wholesale-field"><span>Filter reason</span><select value={filter} onChange={e=>{setFilter(e.target.value as Group|"");setPage(0)}}>
     <option value="">All reasons</option>{Object.entries(groups).map(([key,label])=><option value={key} key={key}>{label}</option>)}
   </select></label><label className="wholesale-field"><span>Search excluded address</span><input type="search" value={query} onChange={e=>{setQuery(e.target.value);setPage(0)}}/></label></div>
   {!candidates.length&&<p role="status">No excluded properties match this filter.</p>}
   {shown.items.map(({row},i)=>{const review=dealRescueEvidence(row,result,scope);return <article className="facts-card" key={row.property_id+"-"+i}>
     <h3>{row.address}</h3><p>{review.rejection?groups[review.rejection]:"Unable to screen"}: {review.reason}</p>
     <DealRescueEvidence row={row} result={result} assumptions={assumptions} minimum={minimum} maximum={maximum} exclusions={exclusions}/>
   </article>})}
   {shown.count>1&&<nav className="scanner-pages" aria-label="Excluded property pages"><button className="wholesale-button" disabled={shown.page===0} onClick={()=>setPage(shown.page-1)}>Previous</button><span>Page {shown.page+1} of {shown.count}</span><button className="wholesale-button" disabled={shown.page+1===shown.count} onClick={()=>setPage(shown.page+1)}>Next</button></nav>}
 </details>;
}
