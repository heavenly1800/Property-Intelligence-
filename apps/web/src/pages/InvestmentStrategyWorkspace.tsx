import { listingFreshness } from "./wholesaleCacheInventory";
import { auctionStatus } from "./wholesaleAcquisitionModel";
import { useState } from "react";
import FormattedNumberInput from "../components/ui/FormattedNumberInput";
import { usd, safeListingLink } from "./wholesaleAnalysisModel";
import type { Deal, ScannerAssumptions } from "./wholesaleAnalysisModel";
import { assessInvestment, investmentKey, investmentStrategies, rankInvestments } from "./investmentStrategyModel";
import type { InvestmentInputs, InvestmentStrategy } from "./investmentStrategyModel";

export default function InvestmentStrategyWorkspace({ rows, mode, assumptions, minimum, maximum, technical, inputs, onApply }: { inputs: Record<string, InvestmentInputs>; onApply: (key: string, values: InvestmentInputs) => void; rows: Deal[]; mode: InvestmentStrategy; assumptions: ScannerAssumptions; minimum: number; maximum: number; technical: boolean }) {
  const [drafts, setDrafts] = useState<Record<string, InvestmentInputs>>({});
  const [target, setTarget] = useState<number | null>(mode === "flip" ? 15 : 8);
  const [search, setSearch] = useState("");
  const [onlyScored, setOnlyScored] = useState(false);
  const [page, setPage] = useState(0);
  const ranked = rankInvestments(rows.map((row, index) => {
    const key = investmentKey(row, index); const values = inputs[key] ?? {};
    return { row, key, values, analysis: assessInvestment(row, mode, values, assumptions, target ?? 0) };
  }).filter(({ row }) => row.asking_price >= minimum && row.asking_price <= maximum && row.address.toLowerCase().includes(search.toLowerCase())));
  const visible = ranked.filter(item => !onlyScored || item.analysis.score != null); const pages = Math.max(1, Math.ceil(visible.length / 12)); const currentPage = Math.min(page, pages - 1);
  function field(key: string, values: InvestmentInputs, name: keyof InvestmentInputs, label: string, placeholder?: string) {
    return <label className="wholesale-field"><span>{label}</span><FormattedNumberInput min={0} max={100000000} value={values[name] ?? null} placeholder={placeholder} onValueChange={value => {setDrafts(previous => ({ ...previous, [key]: { ...(previous[key] ?? values), [name]: value } }));}} /></label>;
  }
  return <section className="scanner-results" aria-label={investmentStrategies[mode]}>
    <div className="scanner-section-heading"><h2>{investmentStrategies[mode]}</h2><span>{ranked.filter(item => item.analysis.score != null).length} scored of {ranked.length}</span></div>
    <div className="command-card"><p>Deals are ranked by how close their estimated return comes to your goal. A score of 100 means your goal is met or exceeded, not guaranteed. Some homes need more information to get a score. This uses saved listings and no extra credits.</p>
      <p className="scanner-muted">{mode === "flip" ? "Conservative current-value proxy and repair estimate when available; enter your own resale and costs when verified." : "Cash purchase screening only. Enter property-specific rent, full monthly operating costs (tax, insurance, maintenance, management, vacancy and reserves), and initial repairs. No rental comparables are fetched."}</p>
      <div className="scanner-filter-grid"><label className="wholesale-field"><span>{mode === "flip" ? "Target return (%)" : "Target yearly return without a loan (%)"}</span><FormattedNumberInput min={0.01} max={100000} value={target} onValueChange={value => setTarget(value)} /></label><label className="wholesale-field"><span>Search address</span><input type="search" value={search} onChange={event => { setSearch(event.target.value); setPage(0); }} /></label><label><input type="checkbox" checked={onlyScored} onChange={event => { setOnlyScored(event.target.checked); setPage(0); }} /> Only show deals with a score</label></div>
      <p className="scanner-muted">Purchase closing {assumptions.buy_rate * 100}%{mode === "flip" ? ` · Selling expenses ${assumptions.resale_rate * 100}% · Holding and financing ${usd(assumptions.holding)}` : ""}. Contingency reserve {((assumptions.buyer_contingency_rate ?? 0) * 100).toFixed(1)}% of non-purchase project costs; this is additional to any reserve already included in a repair allowance. Costs use the most recent search assumptions. Change them in Technical view and run a cache-only search to update them.</p>
    </div>
    {!visible.length && <p className="command-card">No listings match these price or address filters. Clear the scored-only filter to see missing inputs.</p>}
    <div className="scanner-cards">{visible.slice(currentPage * 12, (currentPage + 1) * 12).map(({ row, key, values, analysis }) => <article className="command-card scanner-card" key={key}>
      <div className="scanner-card-heading"><span className="scanner-classification">{analysis.score == null ? "Unscored" : `${analysis.score}/100 target fit`}</span><h3>{row.address}</h3><p>{row.property_type ?? "Property type unavailable"} · Saved asking {usd(row.asking_price)}</p></div>
      <p className={listingFreshness(row.listing_last_seen_at).stale?"wholesale-warning":"scanner-muted"}>{listingFreshness(row.listing_last_seen_at).label} · {listingFreshness(row.listing_last_seen_at).stale?"Historical estimates; recheck price and availability.":"Cached listing, not live availability."}</p>
      {auctionStatus(row)==="likely_non_auction"&&<p className="scanner-muted">Likely regular sale; not confirmed.</p>}
      {analysis.score != null ? <dl className="scanner-card-metrics"><div><dt>{mode === "flip" ? "Estimated profit" : "Yearly income after expenses (no loan)"}</dt><dd>{usd(analysis.profit)}</dd></div><div><dt>{mode === "flip" ? "Modeled return" : "Yearly return (no loan)"}</dt><dd>{analysis.returnRate?.toFixed(1)}%</dd></div>{analysis.monthly != null && <div><dt>Monthly income after expenses (no loan)</dt><dd>{usd(analysis.monthly)}</dd></div>}{technical && <div><dt>Total cost basis</dt><dd>{usd(analysis.basis)}</dd></div>}</dl> : <p>Needs: {analysis.missing.join(" · ")}</p>}
      <details><summary>Enter your estimated costs and income</summary><form onSubmit={event => { event.preventDefault(); onApply(key, drafts[key] ?? values); setPage(0); }}><div className="wholesale-fields">
        {field(key, drafts[key] ?? values, "purchase", "Estimated purchase price ($)", usd(row.asking_price))}
        {mode === "flip" ? <>{field(key, drafts[key] ?? values, "resale", "Cautious resale estimate ($)", row.market_value_low != null ? usd(row.market_value_low) : "Unavailable")}{field(key, drafts[key] ?? values, "rehab", "Cautious repair budget ($)", row.rehab_scenarios ? usd(row.rehab_scenarios.conservative) : "Unavailable")}</> : <>{field(key, drafts[key] ?? values, mode === "rent" ? "renovation" : "rehab", mode === "rent" ? "Mild renovation budget ($)" : "Initial repair budget ($)")}{field(key, drafts[key] ?? values, "rent", "Total monthly rent ($)")}{field(key, drafts[key] ?? values, "expenses", "Total monthly operating costs & reserves ($)")}</>}
      </div><button type="submit" className="wholesale-button">Update estimates and ranking</button></form><p className="scanner-muted">These estimates only apply to this search. Blank fields use the shown saved estimate when available.</p></details>
      <details><summary>How this score is calculated</summary>{analysis.notes.map(note => <p key={note}>{note}</p>)}<p>Score = modeled percent return ÷ target percent × 100, bounded to 0–100. Negative returns score zero. Verify all inputs, price, transaction terms and condition before acting.</p></details>
      {(safeListingLink(row.listing_source_url) ?? safeListingLink(row.listing_search_url)) && <a href={safeListingLink(row.listing_source_url) ?? safeListingLink(row.listing_search_url)!} target="_blank" rel="noreferrer">Open listing</a>}
    </article>)}</div>
    {pages > 1 && <nav className="scanner-pages" aria-label="Strategy result pages"><button className="wholesale-button" type="button" disabled={currentPage === 0} onClick={() => setPage(currentPage - 1)}>Previous</button><span>Page {currentPage + 1} of {pages}</span><button className="wholesale-button" type="button" disabled={currentPage + 1 === pages} onClick={() => setPage(currentPage + 1)}>Next</button></nav>}
  </section>;
}
