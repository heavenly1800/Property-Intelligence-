import { plainDealLabel } from "./plainDealLanguage";
import { useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import FormattedNumberInput from "../components/ui/FormattedNumberInput";
import { useWholesaleMarket } from "../context/WholesaleMarketSession";
import { scannerPath, usd } from "./wholesaleAnalysisModel";
import { marketCatalog, catalogYear, catalogRelease } from "./marketDiscoveryCatalog";
import { censusSummaryUrl, censusGazetteerUrl, fhfaHpiUrl, prepareScannerMarket, rankMarkets, rankingProfiles, validDiscoveryBudget } from "./marketDiscoveryModel";
import type { MarketScore, RankingProfile } from "./marketDiscoveryModel";
import "./WholesaleScanner.css";

const pct = (n:number) => `${Math.round(n * 100)}%`;
const states = [...new Set(marketCatalog.map(m=>m.state))].sort();
const pageSize = 18;
const number = (n:number) => n.toLocaleString("en-US");

function MarketCard({ item, rank, onSelect }: { item:MarketScore; rank:number; onSelect:()=>void }) {
  const {market,score,warnings,oldShare,recentOwnerMoveShare,renterShare,oneUnitShare,vacancyShare,components,vacancyPenalty}=item;
  const stronger=[...components].sort((a,b)=>(b.points/b.maximum)-(a.points/a.maximum)).slice(0,2);
  return <article className="command-card scanner-card">
    <div className="scanner-section-heading">
      <span className="scanner-classification">Rank {rank}</span>
      <span className="scanner-classification">{Math.round(score)} / 100 city score</span>
    </div>
    <h3>{market.city}, {market.state}</h3>
    <p className="scanner-muted">{number(market.population)} residents · {market.censusName}</p>
    <div className="scanner-price-line"><span>Typical home value (owner estimate)<br/><small>Not an asking price or after-repair value</small></span><strong>{usd(market.medianValue)}</strong></div>
    <dl className="scanner-card-metrics">
      <div><dt>Single homes</dt><dd>{number(market.oneUnitHomes)} ({pct(oneUnitShare)})</dd></div>
      <div><dt>Built before 1980</dt><dd>{pct(oldShare)}</dd></div>
      <div><dt>Owners who moved in recently</dt><dd>{pct(recentOwnerMoveShare)}</dd></div>
      <div><dt>Renting households</dt><dd>{number(market.renters)} ({pct(renterShare)})</dd></div>
      <div><dt>Typical monthly rent</dt><dd>{usd(market.medianRent)}/mo</dd></div>
      <div><dt>Empty homes</dt><dd>{pct(vacancyShare)}</dd></div>
    </dl>
    {market.metroHpi ? <p className="scanner-muted"><strong>Metro price trend:</strong> {market.metroHpi.change>0?"+":""}{market.metroHpi.change.toFixed(1)}% year over year · {market.metroHpi.period} · {market.metroHpi.name} metro (FHFA).</p> : <p className="scanner-muted">Metro price trend unavailable.</p>}
    <p className="scanner-muted">City score, not a count of available or financially matching properties.</p>
    <p><strong>Why this city stands out:</strong> {stronger.map(c=>c.label).join(" · ")}.</p>
    {warnings.length>0 && <p className="scanner-muted"><strong>Check first:</strong> {warnings.join(" ")}</p>}
    <details><summary>How this score was calculated</summary>
      <ul>{components.map(c=><li key={c.key}>{c.label}: {c.points.toFixed(1)} of {c.maximum} points</li>)}</ul>
      {vacancyPenalty>0&&<p>High-vacancy caution: −{vacancyPenalty.toFixed(1)} points.</p>}
      <p>Median-value estimate ±{usd(market.valueMoe)} (90% Census margin of error). Household move-in timing covers 2023 or later, not recorded purchases; age is not condition; rental share is not investor purchase demand. FHFA metro trend is additional context from the latest quarterly all-transactions index (sales and appraisals), associated only if the Census place reference point lies inside a matching metro; it does not represent the city or enter the score.</p>
      <a href={`https://data.census.gov/table/ACSDT1Y${catalogYear}.B25077?g=${market.id}`} target="_blank" rel="noreferrer">View Census value table</a>
    </details>
    <div className="scanner-card-actions"><button type="button" className="scanner-primary" onClick={onSelect}>Prepare property search →</button></div>
  </article>;
}

export default function MarketDiscovery() {
  const [market,setMarket]=useWholesaleMarket();
  const navigate=useNavigate();
  const [budget,setBudget]=useState<number|null>(validDiscoveryBudget(market.inputs.max_price)?market.inputs.max_price:200000);
  const [state,setState]=useState("");
  const [query,setQuery]=useState("");
  const [profile,setProfile]=useState<RankingProfile>("balanced");
  const [page,setPage]=useState(0);
  const ranked=useMemo(()=>rankMarkets(marketCatalog,{budget:budget??0,state,address:query,profile}),[budget,state,query,profile]);
  const count=Math.max(1,Math.ceil(ranked.length/pageSize));
  const currentPage=Math.min(page,count-1);
  const visible=ranked.slice(currentPage*pageSize,(currentPage+1)*pageSize);
  const selectionValid=budget!=null&&validDiscoveryBudget(budget);
  const select=(item:MarketScore)=>{
    if (!selectionValid || budget==null) return;
    setMarket(current=>prepareScannerMarket(current,item.market,budget));
    navigate(scannerPath);
  };

  return <main className="acquisition-workspace wholesale-workspace professional-scanner">
    <Link className="scanner-back" to="/">← Dashboard</Link>
    <header className="workspace-header"><div>
      <p className="scanner-kicker">Step 1 / Find cities</p>
      <h1>Find promising cities</h1>
      <p>Compare {number(marketCatalog.length)} U.S. cities and towns to see where your budget might go furthest. This does not use search credits.</p>
    </div><div className="scanner-card-actions"><Link className="scanner-primary" to={scannerPath}>Find properties</Link></div></header>
    <section className="command-card" aria-label="Market discovery preferences">
      <div className="scanner-section-heading"><h2>Choose your budget and preferences</h2><span>No search credits used</span></div>
      <div className="scanner-filter-grid">
        <label className="wholesale-field"><span>Your property price budget ($)</span>
          <FormattedNumberInput value={budget} min={1000} max={100000000} required onValueChange={value=>{setBudget(value);setPage(0);}}/>
          <small>Compares typical home prices. You can set an exact price range when you search for properties.</small>
        </label>
        <label className="wholesale-field"><span>State</span><select value={state} onChange={e=>{setState(e.target.value);setPage(0);}}><option value="">All available states</option>{states.map(s=><option value={s} key={s}>{s}</option>)}</select></label>
        <label className="wholesale-field"><span>What matters most?</span><select value={profile} onChange={e=>{setProfile(e.target.value as RankingProfile);setPage(0);}}>{Object.entries(rankingProfiles).map(([key,value])=><option value={key} key={key}>{plainDealLabel(value.label)}</option>)}</select></label>
        <label className="wholesale-field"><span>Filter city or state (optional)</span><input type="search" value={query} onChange={e=>{setQuery(e.target.value);setPage(0);}} placeholder="No city required"/></label>
      </div>
      {!selectionValid&&<p role="alert" className="scanner-error">Enter a budget of at least $1,000 to rank markets.</p>}
      <details>
        <summary>How we rank cities</summary>
        <p>The ranking combines affordability relative to your budget, older housing, recent owner move-ins, rental-market depth and one-unit home supply. High vacancy reduces the score because it can signal a harder resale environment. No demographic or personal attributes are used.</p>
        <p>Sources: <a href={censusSummaryUrl} target="_blank" rel="noreferrer">{catalogYear} American Community Survey 1-year summary tables</a>, published {catalogRelease}, and <a href={censusGazetteerUrl} target="_blank" rel="noreferrer">{catalogYear} Census Place Gazetteer</a>, plus <a href={fhfaHpiUrl} target="_blank" rel="noreferrer">FHFA metropolitan house-price trends (2026 Q3)</a> where the place reference point matches a metro. The catalog includes qualifying places across {states.length} states/DC with complete, usable estimates. Smaller places without published one-year estimates and places with unavailable or inconsistent fields are not scored.</p>
        <p>These are city/place-level survey estimates, not live listings, verified distressed properties, actual cash-buyer activity, closed-sale velocity or profits. Investor purchases, assignment rules, market liquidity, pricing and sale terms must be checked separately before pursuing deals. Census place names may differ from postal listing coverage.</p>
      </details>
    </section>
    <section className="scanner-results" aria-labelledby="market-results">
      <div className="scanner-section-heading"><h2 id="market-results">Cities worth exploring</h2><span role="status">{ranked.length ? `${number(ranked.length)} markets ranked` : "No markets ranked"}</span></div>
      <p className="scanner-muted">A higher score means a city may be worth a closer look. It does not promise profitable deals. Choose a city, then search for properties there. No paid search starts automatically.</p>
      {ranked.length===0&&selectionValid&&<p className="command-card">No cities match these filters. Clear the state or city filter to explore nationwide.</p>}
      <div className="scanner-cards">{visible.map((item,i)=><MarketCard key={item.market.id} item={item} rank={currentPage*pageSize+i+1} onSelect={()=>select(item)}/>)}</div>
      {count>1&&<nav className="scanner-pages" aria-label="Market result pages">
        <button className="wholesale-button" type="button" disabled={currentPage===0} onClick={()=>setPage(currentPage-1)}>Previous</button>
        <span>Page {currentPage+1} of {count}</span>
        <button className="wholesale-button" type="button" disabled={currentPage+1===count} onClick={()=>setPage(currentPage+1)}>Next</button>
      </nav>}
    </section>
  </main>;
}
