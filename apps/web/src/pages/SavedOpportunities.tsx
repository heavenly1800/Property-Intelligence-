import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import { api, ApiError } from "../lib/api";
import { workflowStageLabels } from "../types/property";
import type { WorkflowStage } from "../types/property";
import { crmPropertyPath, savedAnalysisPath, scannerPath, usd } from "./wholesaleAnalysisModel";
import { auctionStatus } from "./wholesaleAcquisitionModel";
import { filterSaved, savedListingFreshness, savedMarket, savedStrategy } from "./savedOpportunitiesModel";
import type { SavedOpportunitySummary } from "./savedOpportunitiesModel";
import "./WholesaleScanner.css";
import DealComparisonWorkspace from "./DealComparisonWorkspace";

type LoadState = { status: "loading" } | { status: "ready"; rows: SavedOpportunitySummary[] } |
  { status: "forbidden" } | { status: "error"; message: string };

function choices(values: string[]) {
  return Array.from(new Set(values.filter(Boolean))).sort();
}

function OpportunityCard({ row }: { row: SavedOpportunitySummary }) {
  const age=savedListingFreshness(row);
  const ageText=<p className={age.stale?"wholesale-warning":"scanner-muted"}>{age.label} · {age.stale?"Prior listing may be out of date; verify availability and price.":"Cached observation only; availability is not confirmed."}</p>;
  const status = auctionStatus({acquisition_evidence: row.listing_verification ?? undefined, listing_anomalies: row.listing_anomalies ?? undefined});
  if (status !== "non_auction_reported" && status !== "likely_non_auction") return <article className="command-card scanner-card">
    <h2>{row.property.address ?? "Address unavailable"}</h2>
    <p>{status === "auction" ? "Auction excluded" : status === "unavailable" ? "On hold: listing unavailable" : "On hold: sale type not confirmed"} · Preserved historical record</p>
    {ageText}
    <Link to={savedAnalysisPath(row.property_id)}>Check saved deal</Link>
  </article>;
  const stage = row.property.workflow_stage;
  const warnings = new Set([
    ...(row.listing_anomalies ?? []), ...(row.listing_verification?.price_warnings ?? []),
    ...(row.listing_verification?.transactions?.map(signal => signal.observation) ?? []),
  ]);
  const metrics = [
    ["Saved asking price", row.asking_price], ["Saved repair estimate", row.rehab],
    ["Your profit goal", row.target_income], ["Your saved profit estimate", row.estimated_income],
    ["Highest estimated seller offer", row.max_seller_price],
  ] as const;
  return <article className="command-card scanner-card">
    <h2>{row.property.address ?? "Address unavailable"}</h2>
    <p>{savedMarket(row) || "Market unavailable"} · {savedStrategy(row)}</p>
    {ageText}
    {status === "likely_non_auction" && <p className="scanner-muted"><strong>Likely regular sale (not confirmed).</strong> Confirm terms before making an offer.</p>}
    <p className="scanner-muted">{stage ? workflowStageLabels[stage as WorkflowStage] ?? stage : "Deal stage unavailable"}
      {" · Revision "}{row.version}{" · Updated "}<time dateTime={row.updated_at}>{new Date(row.updated_at).toLocaleString()}</time></p>
    {age.stale&&<p className="scanner-muted">Historical profit estimates below are not current deal recommendations.</p>}
    <dl className="scanner-card-metrics">{metrics.map(([label, value]) => <div key={label}>
      <dt>{label}</dt><dd>{typeof value === "number" && Number.isFinite(value) ? usd(value) : "Unavailable"}</dd>
    </div>)}</dl>
    <p>Similar sold homes: {row.evidence_quality ?? "Unavailable"}</p>
    {row.financial_verification && <p>{row.financial_verification}</p>}
    {warnings.size > 0 && <ul>{Array.from(warnings, warning => <li key={warning}>{warning}</li>)}</ul>}
    <div className="scanner-card-actions">
      <Link className="scanner-primary" to={savedAnalysisPath(row.property_id)}>Open deal</Link>
      <Link className="scanner-back" to={crmPropertyPath(row.property_id)}>Property details</Link>
    </div>
  </article>;
}

function Workspace() {
  const [state, setState] = useState<LoadState>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [address, setAddress] = useState("");
  const [market, setMarket] = useState("");
  const [strategy, setStrategy] = useState("");
  const [newest, setNewest] = useState(true);

  useEffect(() => {
    let active = true;
    void api.get<SavedOpportunitySummary[]>("/wholesale-scanner/opportunities").then(
      rows => { if (active) setState({ status: "ready", rows }); },
      error => {
        if (!active) return;
        setState(error instanceof ApiError && error.status === 403 ? { status: "forbidden" }
          : { status: "error", message: error instanceof Error ? error.message : "Saved opportunities could not be loaded." });
      },
    );
    return () => { active = false; };
  }, [attempt]);

  const rows = state.status === "ready" ? state.rows : [];
  const visible = filterSaved(rows, address, market, strategy, newest);
  return <main className="acquisition-workspace wholesale-workspace professional-scanner">
    <div className="scanner-card-actions">
      <Link className="scanner-back" to="/">Dashboard</Link>
      <Link className="scanner-back" to={scannerPath}>Find properties</Link>
    </div>
    <header className="workspace-header"><div>
      <p className="scanner-kicker">Market intelligence / Research</p>
      <h1>Saved Deals</h1>
      <p>Open your saved deals to see earlier prices, estimates and notes. Check the current listing before making an offer.</p>
    </div></header>
    {state.status === "loading" && <p role="status">Loading saved opportunities…</p>}
    {state.status === "forbidden" && <p role="alert">You do not have permission to view saved opportunities in this organization.</p>}
    {state.status === "error" && <div>
      <p role="alert">{state.message}</p>
      <button className="scanner-primary" onClick={() => { setState({ status: "loading" }); setAttempt(value => value + 1); }}>Retry</button>
    </div>}
    {state.status === "ready" && rows.length === 0 && <p>No saved wholesale opportunities. Save an opportunity from the Find properties to see it here.</p>}
    {rows.length > 0 && <>
      <DealComparisonWorkspace rows={rows} />
      <div className="command-card scanner-cards">
        <label className="wholesale-field">Search address
          <input value={address} onChange={event => setAddress(event.target.value)} /></label>
        <label className="wholesale-field">Market
          <select value={market} onChange={event => setMarket(event.target.value)}>
            <option value="">All markets</option>
            {choices(rows.map(savedMarket)).map(value => <option key={value}>{value}</option>)}
          </select></label>
        <label className="wholesale-field">Strategy
          <select value={strategy} onChange={event => setStrategy(event.target.value)}>
            <option value="">All strategies</option>
            {choices(rows.map(savedStrategy)).map(value => <option key={value}>{value}</option>)}
          </select></label>
        <label className="wholesale-field">Sort
          <select value={newest ? "new" : "old"} onChange={event => setNewest(event.target.value === "new")}>
            <option value="new">Recently updated</option><option value="old">Oldest updated</option>
          </select></label>
      </div>
      <p className="scanner-muted" role="status">{visible.length} of {rows.length} saved opportunities shown</p>
      {visible.length === 0 && <p>No saved opportunities match these filters.</p>}
      <div className="scanner-cards">{visible.map(row => <OpportunityCard key={row.property_id} row={row} />)}</div>
    </>}
  </main>;
}

export default function SavedOpportunities() {
  const { organizationId, session, role } = useAuth();
  return <Workspace key={JSON.stringify([organizationId,session?.user.id,role])} />;
}
