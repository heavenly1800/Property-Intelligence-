import type { Deal, ScanResult } from "./wholesaleAnalysisModel";
import type { ScannerAssumptions } from "./wholesaleAnalysisModel";
import type { Exclusion } from "./wholesaleAcquisitionModel";
import { dealRescueEvidence } from "./dealRescueEvidenceModel";
type Props = { row: Deal; result: ScanResult; assumptions: ScannerAssumptions; minimum: number; maximum: number; exclusions: Exclusion[]; technical?: boolean };
export function DealRescueEvidence({row,result,assumptions,minimum,maximum,exclusions,technical}:Props) {
 const review=dealRescueEvidence(row,result,{minimum,maximum,assumptions,exclusions});
 return <details open={technical} aria-label="Deal decision and evidence checklist">
   <summary>{review.matches?"What to verify next":"Why this does not pass the screen"}</summary>
   <p>{review.reason}</p>
   {review.rescue.length>0&&<><h4>Possible next steps</h4><ul>{review.rescue.map(item=><li key={item}>{item}</li>)}</ul></>}
   <h4>Evidence checklist</h4><ul>{review.checklist.map(item=><li key={item.label}><strong>{item.label}</strong> · {item.detail}</li>)}</ul>
   <p className="scanner-muted">Saved information only. Reviewing this checklist uses no search credits and does not submit an offer.</p>
 </details>;
}
