import { useLayoutEffect, useRef, useState } from "react";
import { Link, useMatch } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import { api } from "../lib/api";
import WholesalePropertyAnalysis from "./WholesalePropertyAnalysis";
import {
  analysisPath, analysisPattern, scannerDefaults as defaults, scannerPath, scanAssumptions,
  selectedComparables, selectedDeal, usd,
} from "./wholesaleAnalysisModel";
import type { Budget, ScannerAssumptions, ScanResult, WorkspaceNotes } from "./wholesaleAnalysisModel";
const labels: Record<keyof typeof defaults, string> = { max_price: "Maximum asking price ($)", repair: "Repairs ($)", holding: "Holding / financing ($)", buy_rate: "Buyer closing (%)", resale_rate: "Resale expenses (%)", investor_margin: "Investor profit (% of value)", own_cost: "Wholesaler expenses ($)", target_fee: "Target net income ($)" };
const compWeight = (weight: number) =>
  weight.toLocaleString("en-US", { style: "percent", maximumFractionDigits: 1 });

export default function WholesaleScanner() {
  const { session, organizationId } = useAuth();
  return <WholesaleMarket key={JSON.stringify([session?.user.id, organizationId])} />;
}

function WholesaleMarket() {
  const [city, setCity] = useState("Toledo");
  const [state, setState] = useState("OH");
  const [inputs, setInputs] = useState(defaults);
  const [lastAssumptions, setLastAssumptions] = useState<ScannerAssumptions>(scanAssumptions(defaults));
  const [result, setResult] = useState<ScanResult | null>(null);
  const [budget, setBudget] = useState<Budget | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [filter, setFilter] = useState("");
  const [query, setQuery] = useState("");
  const [allowLive, setAllowLive] = useState(false);
  const [workspaces, setWorkspaces] = useState<Record<string, WorkspaceNotes>>({});
  const resultsScroll = useRef<number | null>(null);
  const route = useMatch(analysisPattern);
  const propertyId = route?.params.propertyId;

  useLayoutEffect(() => {
    if (!propertyId && resultsScroll.current != null) {
      window.scrollTo(0, resultsScroll.current);
      resultsScroll.current = null;
    }
  }, [propertyId]);

  async function scan() {
    if (busy) return;

    if (allowLive && !window.confirm(
      "Authorize up to 2 RentCast requests for " +
      city.trim() + ", " + state.toUpperCase() +
      "? Cached data will be reused when available."
    )) return;

    const assumptions = scanAssumptions(inputs);
    setAllowLive(false);
    setBusy(true);
    setError("");
    setResult(null);
    setWorkspaces({});
    try {
      const response = await api.post<ScanResult>("/wholesale-scanner/scan", {
        city: city.trim(), state: state.toUpperCase(), allow_live: allowLive, ...assumptions,
      });
      setResult(response);
      setBudget(response.budget);
      setLastAssumptions(response.underwriting_inputs ?? assumptions);
    } catch (error) {
      setError(error instanceof Error ? error.message : "Scan failed. Check the backend and cached market.");
    } finally {
      setBusy(false);
    }
  }
  async function status() { setError(""); try {setBudget(await api.get<Budget>("/wholesale-scanner/status"));} catch(e) {setError(e instanceof Error ? e.message : "Budget unavailable");} }
  const visible = (result?.rows ?? []).filter(r=>(!filter||r.category===filter)&&r.address.toLowerCase().includes(query.toLowerCase()));
  if (route) {
    const row = selectedDeal(result, propertyId ?? "");
    if (!result || !row?.property_id) return <main className="acquisition-workspace">
      <h1>Market snapshot unavailable</h1>
      <p>Open a property from a market search in this tab.</p>
      <Link to={scannerPath}>Return to market scanner</Link>
    </main>;
    const id = row.property_id;
    return <WholesalePropertyAnalysis key={id} row={row} market={result}
      assumptions={lastAssumptions} comps={selectedComparables(result, row)} notes={workspaces[id]}
      updateNotes={update => setWorkspaces(current => ({ ...current, [id]: update(current[id] ?? {}) }))} />;
  }

  return <main style={{padding:24,maxWidth:1600,margin:"auto"}}>
  <section style={{padding:16,marginBottom:20,border:"1px solid #64748b",borderRadius:12}}>
    <h3>Market Search Mode</h3>
    <label style={{display:"flex",alignItems:"center",gap:10}}>
      <input type="checkbox" checked={allowLive} disabled={busy}
        onChange={e=>setAllowLive(e.target.checked)} />
      Authorize live market discovery
    </label>
    <p>{allowLive
      ? "Up to 2 API requests. Confirmation required."
      : "Cache-only mode. No API requests."}</p>
    <p>Cached responses are always reused.</p>
    <button type="button" disabled={busy} onClick={status}>
      Check API Budget
    </button>
  </section><Link to="/">← Dashboard</Link><h1>Wholesale Opportunity Scanner</h1>
  <p>Market estimates are provisional. Verify ARV and repairs before underwriting an offer.</p>
  {budget && <strong>{budget.reserved}/{budget.cap} reserved · {budget.remaining} remaining</strong>}
  <form onSubmit={e=>{e.preventDefault();void scan();}}><fieldset disabled={busy} style={{display:"grid",gridTemplateColumns:"repeat(auto-fit,minmax(210px,1fr))",gap:12,margin:"20px 0"}}><legend>Market and financial assumptions</legend>
  <label>City<br/><input required value={city} onChange={e=>setCity(e.target.value)}/></label><label>State<br/><input required pattern="[A-Za-z]{2}" maxLength={2} value={state} onChange={e=>setState(e.target.value)}/></label>
  {(Object.keys(defaults) as (keyof typeof defaults)[]).map(k=><label key={k}>{labels[k]}<br/><input required type="number" min={k==="max_price"||k==="target_fee"?1:0} max={k.endsWith("rate")||k==="investor_margin"?99:100000000} step="any" value={inputs[k]} onChange={e=>setInputs(p=>({...p,[k]:Number(e.target.value)}))}/></label>)}
  <button type="submit">{busy ? "Analyzing…" : allowLive ? "Scan market" : "Scan cached market"}</button></fieldset></form>
  {error&&<p role="alert" style={{color:"#c45345"}}>{error}</p>}
  {result && <>
  <h2>{result.screened} properties screened</h2>
  <p>{result.listing_count} listings · {result.sold_count} sale records · One page per endpoint
    {result.valuation_engine_version && <> · Valuation engine v{result.valuation_engine_version}</>}
  </p>
  <label>Search address <input value={query} onChange={e => setQuery(e.target.value)} /></label>{" "}
  <label>Category <select value={filter} onChange={e => setFilter(e.target.value)}>
    <option value="">All categories</option>
    {[...new Set(result.rows.map(r => r.category))].map(category => <option key={category}>{category}</option>)}
  </select></label>
  <div style={{ overflowX: "auto", marginTop: 16 }}>
    <table style={{ width: "100%", borderCollapse: "collapse", textAlign: "left" }}>
      <thead><tr>{[
        "Property / comps", "Category", "Asking", "Market estimate", "Base net", "Downside net",
        "Upside net", "Buyer closing", "Resale costs", "Max seller offer", "Required discount", "Net margin",
      ].map(heading => <th key={heading} style={{ padding: 8 }}>{heading}</th>)}</tr></thead>
      <tbody>{visible.map((row, index) => <tr key={row.property_id ?? `${row.address}-${index}`} style={{ borderTop: "1px solid #64748b" }}>
        <td style={{ padding: 8, minWidth: 240 }}>
          <a href={row.listing_search_url} target="_blank" rel="noreferrer">{row.address}</a>
          {row.property_id && <p><Link to={analysisPath(row.property_id)}
            onClick={() => { resultsScroll.current = window.scrollY; }}>Analyze property</Link></p>}
          <details>
            <summary>{row.sold_comp_count} comps · {row.comparable_evidence_quality ?? row.comp_quality}
              {row.comparable_evidence_score != null && <> · {row.comparable_evidence_score}/100 evidence</>}
            </summary>
            {row.flags && <p>{row.flags}</p>}
            {row.arv_verification_status === "unverified_no_renovation_evidence" && <p>ARV unverified. No verified renovated comps.</p>}
            {row.rehab_estimate_basis === "underwriting_assumption" && row.rehab_scenarios && <p>
              Rehab assumptions · Conservative {usd(row.rehab_scenarios.conservative)} · Central {usd(row.rehab_scenarios.central)}
              {" · "}Optimistic {usd(row.rehab_scenarios.optimistic)}
            </p>}
            {row.downside_max_seller_offer != null && row.downside_required_seller_discount_pct != null && <p>
              Conservative seller offer {usd(row.downside_max_seller_offer)} · Required discount {row.downside_required_seller_discount_pct}%
            </p>}
            {row.evidence_score_components && Object.entries(row.evidence_score_components).map(([component, points]) =>
              <div key={component}>{component.replaceAll("_", " ")} · {points} pts</div>
            )}
            {selectedComparables(result, row).map((comp, compIndex) => <p key={compIndex}>
              {comp.comp_address ?? "Address unavailable"} · {usd(comp.sale_price)} · {comp.sale_date?.slice(0, 10)}
              {" · "}{comp.distance_miles} mi · {comp.sqft} sqft
              {comp.valuation_weight != null && <> · {compWeight(comp.valuation_weight)} weight</>}
            </p>)}
          </details>
        </td>
        <td>{row.category}</td>
        <td style={{ padding: 8, whiteSpace: "nowrap" }}>{usd(row.asking_price)}</td>
        <td style={{ padding: 8, whiteSpace: "nowrap" }}>
          {usd(row.market_value_proxy)}
          {row.market_value_low != null && row.market_value_high != null && <div>
            <small>Range {usd(row.market_value_low)}–{usd(row.market_value_high)}</small>
          </div>}
        </td>
        {[
          row.net_assignment_at_asking_proxy, row.downside_net, row.upside_net, row.buyer_purchase_closing_estimate,
          row.buyer_resale_cost_estimate, row.max_seller_offer_for_target_fee, row.required_seller_discount_dollars,
        ].map((amount, cell) => <td key={cell} style={{ padding: 8, whiteSpace: "nowrap" }}>{usd(amount)}</td>)}
        <td>{row.net_margin_at_asking_pct == null ? "—" : `${row.net_margin_at_asking_pct}%`}</td>
      </tr>)}</tbody>
    </table>
  </div></>}
  </main>;
}
