import { Link } from "react-router-dom";
import type { ScanResult, ScannerAssumptions } from "./wholesaleAnalysisModel";
import { analysisPath, scannerPath, usd } from "./wholesaleAnalysisModel";
import type { Exclusion } from "./wholesaleAcquisitionModel";
import { buildDailyDealShortlist, type ShortlistEntry } from "./dailyDealShortlistModel";
import "./DailyDealShortlist.css";

function LeadCard({ entry, hasGoal }: { entry: ShortlistEntry; hasGoal: boolean }) {
  const { row, match, evidence, freshness, signalCount, nextAction } = entry;
  return <article className="daily-deal-card">
    <h3><Link to={analysisPath(row.property_id!)}>{row.address}</Link></h3>
    <p><strong>{usd(match.conservative)}</strong> lower-case estimated net · {usd(match.central)} middle-case estimated net</p>
    <p>{hasGoal ? match.percent + "% of profit goal" : "Positive net in both value cases"} · Asking {usd(row.asking_price)}</p>
    <p>Comparable evidence: {evidence} · {signalCount ? signalCount + " listing negotiation signal" + (signalCount === 1 ? "" : "s") : "No negotiation signals found"}</p>
    <p className="daily-deal-freshness">{freshness}</p>
    <p><strong>Next:</strong> {nextAction}</p>
    {entry.reasons.length > 1 && <details><summary>Other items to verify</summary><ul>{entry.reasons.slice(1).map((r,i) => <li key={i}>{r}</li>)}</ul></details>}
    <Link className="wholesale-button" to={analysisPath(row.property_id!)}>Review deal →</Link>
  </article>;
}

type Props = { result: ScanResult | null; assumptions: ScannerAssumptions; minimum: number; maximum: number; exclusions: readonly Exclusion[]; dashboard?: boolean };
export default function DailyDealShortlist({ result, assumptions, minimum, maximum, exclusions, dashboard = false }: Props) {
  const ranked = buildDailyDealShortlist(result, assumptions, minimum, maximum, exclusions);
  const market = [result?.city, result?.state].filter(Boolean).join(", ");
  const at = result?.screened_at ? new Date(result.screened_at) : null;
  const dateLabel = at && Number.isFinite(at.valueOf()) ? at.toLocaleString() : "Unknown scan time";
  return <section className="daily-deal-shortlist command-card" aria-label="Deal shortlist">
    <div className="daily-deal-title"><div><p className="scanner-kicker">No new search credits</p><h2>Deals worth your time</h2></div>{dashboard && <Link to={scannerPath}>Find properties →</Link>}</div>
    {!result ? <p>Run a search using saved listings to build this shortlist. It does not spend credits or run searches on its own.</p> : <>
      <p>{market || "Last searched market"} · {dateLabel}. This is the last scan in this signed-in session, not automatically refreshed listings.</p>
      <p>Ranked by financial target fit, comparable evidence, conservative estimated net and documented negotiation signals. Estimates assume modeled costs and terms; not a prediction of seller acceptance. Verify availability before contacting anyone.</p>
      {!ranked.matching && <p role="status">No uniquely identified properties in this snapshot currently pass your financial and sale-type screen.</p>}
      {!!ranked.review.length && <><h3>Review these first</h3><div className="daily-deal-grid">{ranked.review.map(entry => <LeadCard key={entry.row.property_id} entry={entry} hasGoal={assumptions.target_fee>0}/>)}</div></>}
      {!!ranked.verify.length && <><h3>Potential leads – verify the evidence first</h3><div className="daily-deal-grid">{ranked.verify.map(entry => <LeadCard key={entry.row.property_id} entry={entry} hasGoal={assumptions.target_fee>0}/>)}</div></>}
      {ranked.matching > ranked.review.length + ranked.verify.length && <p><Link to={scannerPath}>See all {ranked.matching} matching properties in the scanner</Link></p>}
    </>}
  </section>;
}
