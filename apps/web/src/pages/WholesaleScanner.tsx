import { useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../lib/api";

type Budget = { reserved: number; cap: number; remaining: number; live_enabled: boolean };
type Deal = {
  address: string;
  category: string;
  asking_price: number;
  market_value_proxy: number | null;
  market_value_low?: number | null;
  market_value_high?: number | null;
  net_assignment_at_asking_proxy: number | null;
  downside_net: number | null;
  downside_max_seller_offer?: number | null;
  downside_required_seller_discount_pct?: number | null;
  upside_net: number | null;
  buyer_purchase_closing_estimate: number | null;
  buyer_resale_cost_estimate: number | null;
  max_seller_offer_for_target_fee: number | null;
  required_seller_discount_dollars: number | null;
  net_margin_at_asking_pct: number | null;
  comp_quality: string;
  comparable_evidence_quality?: string;
  comparable_evidence_score?: number;
  evidence_score_components?: Record<string, number>;
  arv_verification_status?: string;
  rehab_estimate_basis?: string;
  rehab_scenarios?: { conservative: number; central: number; optimistic: number };
  sold_comp_count: number;
  flags: string;
  listing_search_url: string;
};
type Comp = {
  subject: string;
  comp_address: string | null;
  sale_price: number;
  sale_date: string;
  sqft: number;
  distance_miles: number;
  valuation_weight?: number | null;
};
type Result = {
  rows: Deal[];
  comparables: Comp[];
  budget: Budget;
  screened: number;
  listing_count: number;
  sold_count: number;
  valuation_engine_version?: string;
};
const defaults = { max_price: 200000, repair: 35000, holding: 12000, buy_rate: 2, resale_rate: 7, investor_margin: 15, own_cost: 1500, target_fee: 10000 };
const labels: Record<keyof typeof defaults, string> = { max_price: "Maximum asking price ($)", repair: "Repairs ($)", holding: "Holding / financing ($)", buy_rate: "Buyer closing (%)", resale_rate: "Resale expenses (%)", investor_margin: "Investor profit (% of value)", own_cost: "Wholesaler expenses ($)", target_fee: "Target net income ($)" };
const usd = (n: number | null | undefined) =>
  n == null ? "—" : n.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
const compWeight = (weight: number) =>
  weight.toLocaleString("en-US", { style: "percent", maximumFractionDigits: 1 });
export default function WholesaleScanner() {
  const [city,setCity] = useState("Toledo"); const [state,setState] = useState("OH");
  const [inputs,setInputs] = useState(defaults); const [result,setResult] = useState<Result|null>(null);
  const [budget,setBudget] = useState<Budget|null>(null); const [busy,setBusy] = useState(false); const [error,setError] = useState("");
  const [filter,setFilter] = useState(""); const [query,setQuery] = useState("");
  const [allowLive, setAllowLive] = useState(false);

  async function scan() {
    if (busy) return;

    if (allowLive && !window.confirm(
      "Authorize up to 2 RentCast requests for " +
      city.trim() + ", " + state.toUpperCase() +
      "? Cached data will be reused when available."
    )) return;

    setAllowLive(false); setBusy(true); setError(""); setResult(null); try { const r = await api.post<Result>("/wholesale-scanner/scan", {city:city.trim(),state:state.toUpperCase(),allow_live:allowLive,...inputs,buy_rate:inputs.buy_rate/100,resale_rate:inputs.resale_rate/100,investor_margin:inputs.investor_margin/100}); setResult(r); setBudget(r.budget); } catch(e) {setError(e instanceof Error ? e.message : "Scan failed; check local backend and cached city.");} finally {setBusy(false);} }
  async function status() { setError(""); try {setBudget(await api.get<Budget>("/wholesale-scanner/status"));} catch(e) {setError(e instanceof Error ? e.message : "Budget unavailable");} }
  const visible = (result?.rows ?? []).filter(r=>(!filter||r.category===filter)&&r.address.toLowerCase().includes(query.toLowerCase()));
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
      <tbody>{visible.map((row, index) => <tr key={`${row.address}-${index}`} style={{ borderTop: "1px solid #64748b" }}>
        <td style={{ padding: 8, minWidth: 240 }}>
          <a href={row.listing_search_url} target="_blank" rel="noreferrer">{row.address}</a>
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
            {result.comparables.filter(comp => comp.subject === row.address).map((comp, compIndex) => <p key={compIndex}>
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
