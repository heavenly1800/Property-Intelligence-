import { useEffect, useLayoutEffect, useState } from "react";
import { ExaPriorityResearch, useExaBudget } from "./ExaSourceResearch";
import { conditionFilters, conditionLabel, listingRepresentationLabel, type ConditionFilter, type ReviewedCondition } from "./wholesaleConditionModel";
import type { ReactNode } from "react";
import { Link, useMatch } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import { useWholesaleMarket, WholesaleViewToggle } from "../context/WholesaleMarketSession";
import EmptyState from "../components/ui/EmptyState";
import FormattedNumberInput from "../components/ui/FormattedNumberInput";
import { ApiError, api } from "../lib/api";
import SavedWholesaleOpportunity from "./SavedWholesaleOpportunity";
import SaveWholesaleOpportunity from "./SaveWholesaleOpportunity";
import { marketDiscoveryPath } from "./marketDiscoveryModel";
import { savedOpportunitiesPath } from "./savedOpportunitiesModel";
import WholesalePropertyAnalysis from "./WholesalePropertyAnalysis";
import ListingPhotoAvailability from "./ListingPhotoAvailability";
import { OptimizationDetails } from "./WholesaleOptimization";
import { StrategyControls } from "./WholesaleStrategy";
import { acquisitionCounts, acquisitionResults, acquisitionViews, assessAcquisition, auctionStatus, isScreenableSale, eligibilityOptions, exclusionOptions,
  negotiationWithinPreference, strategyStatuses } from "./wholesaleAcquisitionModel";
import type { AcquisitionView, Exclusion } from "./wholesaleAcquisitionModel";
import {
  analysisPath, analysisPattern, canManageAcquisition, percent, savedAnalysisPattern, scannerPath,
  optimizationMoney, optimizationShortfall, optimizationThreshold, preferredSellerPrice,
  isResearchPropertyType, providerPropertyTypes, safeListingLink, scanAssumptions, selectedComparables, selectedDeal, usd,
} from "./wholesaleAnalysisModel";
import type { Budget, Deal, ProviderPropertyType, SaveOutcome, ScannerAssumptions, ScanResult } from "./wholesaleAnalysisModel";
import {
  categories, defaultFilters, newWholesaleScanFilters, evidenceQuality, marketSorts, minimumMatchPercent, prioritizeSaleVerification, rankByMatch, resultPage, resultState, reviewFlag, screenFinancialMatches, selectOpportunities, sellerMotivation, summarizeListedStrategy, summarizeMarket, summarizeSaleCoverage,
} from "./wholesaleMarketModel";
import type { FinancialMatch, MarketFilters, MarketSort } from "./wholesaleMarketModel";
import InvestmentStrategyWorkspace from "./InvestmentStrategyWorkspace";
import { investmentStrategies } from "./investmentStrategyModel";
import type { InvestmentStrategy, InvestmentInputs } from "./investmentStrategyModel";
import "./WholesaleScanner.css";

const labels: Record<Exclude<keyof ScannerAssumptions, "strategy" | "auto_repair" | "property_type">, string> = {
  max_price: "Maximum asking price ($)", repair: "Manual rehabilitation budget ($)", holding: "Buyer holding and financing allowance ($)",
  buy_rate: "Buyer closing (%)", resale_rate: "Resale expenses (%)", investor_margin: "Investor profit (% of value)",
  own_cost: "Optional estimated wholesaler out-of-pocket cost ($)", buyer_contingency_rate: "Buyer contingency reserve (% of non-purchase costs)", target_fee: "Desired net wholesale income ($, optional)",
};
const primaryFinancialInputs = ["target_fee"] as const;
const optimizationFilters = ["Near target", "Negotiation opportunity", "Cost-sensitive opportunity", "Potentially salvageable"];

function freshnessDate(value: string | null | undefined) {
  if (!value) return "Unavailable";
  const date = new Date(value);
  return Number.isNaN(date.valueOf()) ? "Unavailable" : date.toLocaleString();
}

function MarketSummary({ result, budget, technical }: { result: ScanResult; budget: Budget | null; technical: boolean }) {
  const summary = summarizeMarket(result);
  const research = isResearchPropertyType(result.property_type ?? result.underwriting_inputs?.property_type);
  const coverage = summarizeSaleCoverage(result);
  const metrics = research ? [
    ["Listings retrieved", summary.retrieved], ["Research listings reviewed", coverage.analyzed],
    ["Non-auction terms reported", coverage.nonAuctionReported], ["Likely conventional", coverage.likelyNonAuction], ["Awaiting sale-term evidence", coverage.unverified],
    ["RentCast requests remaining", budget?.remaining ?? summary.remaining],
  ] as const : [
    ["Listings retrieved", summary.retrieved], ["Properties financially screened", coverage.analyzed],
    ["Provisional valuation estimates", coverage.valuationProxy], ["Non-auction terms reported", coverage.nonAuctionReported], ["Likely conventional", coverage.likelyNonAuction],
    ["Awaiting sale-term evidence", coverage.unverified], ["RentCast requests remaining", budget?.remaining ?? summary.remaining],
  ] as const;
  const confirmedRows = result.rows.filter(isScreenableSale);
  const isListed = result.underwriting_inputs?.strategy?.mode === "listed_assignment" ||
    result.rows.some(row => row.strategy_analysis?.central?.mode === "listed_assignment");
  const listed = isListed && !research ? summarizeListedStrategy(confirmedRows) : null;
  return <section className="command-card scanner-summary" aria-labelledby="scanner-summary">
    <div className="scanner-section-heading">
      <h2 id="scanner-summary">{[result.city, result.state].filter(Boolean).join(", ") || "Market"} · {result.property_type ?? result.underwriting_inputs?.property_type ?? "Single Family"} summary</h2>
      {!research && result.valuation_engine_version && <span>Valuation v{result.valuation_engine_version}</span>}
    </div>
    <dl className="scanner-metrics">{metrics.map(([label, value]) => <div key={label}>
      <dt>{label}</dt><dd>{value.toLocaleString()}</dd>
    </div>)}</dl>
    {listed && <details open={technical}>
      <summary>Listed-assignment negotiation screen</summary>
      <p>{listed.both} of {listed.total} within preference in both bands. Includes reported and likely conventional sales. Named-contact assumptions are not confirmed sale terms.</p>
      <div className="wholesale-table"><table>
        <thead><tr><th scope="col">Financial outcome</th><th scope="col">Conservative</th><th scope="col">Central</th></tr></thead>
        <tbody>{strategyStatuses.map(status => <tr key={status}>
          <th scope="row">{status === negotiationWithinPreference ? "Negotiation within preference" : status}</th>
          <td>{listed.conservative[status] ?? 0}</td><td>{listed.central[status] ?? 0}</td>
        </tr>)}</tbody>
      </table></div>
    </details>}
    {!research && <details open={technical && !isListed}>
      <summary>Downside / at-ask screen</summary>
      <p className="scanner-muted">{confirmedRows.length} screened listings have reported or likely conventional terms. Each has one downside / at-ask category.</p>
      <dl className="scanner-metrics">{categories.map(category => <div key={category}>
        <dt>{category}</dt><dd>{confirmedRows.filter(row => row.category === category).length}</dd>
      </div>)}</dl>
    </details>}
    <div className="scanner-cache-freshness">
      <span>Listing cache · {freshnessDate(result.cache_freshness?.["listings/sale"])}</span>
      {!research && <span>Sales cache · {freshnessDate(result.cache_freshness?.properties)}</span>}
    </div>
    <p className="scanner-muted">{research ? "Listing inventory for research only; no financial model." : "One page per endpoint. Market estimates are provisional."}</p>
  </section>;
}

function OpportunityCard({ row, result, exclusions, match, technical, children, reviewedCondition, onReviewCondition }: { row: Deal; result: ScanResult; exclusions: Exclusion[]; match: FinancialMatch; technical: boolean; children: ReactNode; reviewedCondition?: ReviewedCondition; onReviewCondition?: (value: ReviewedCondition | undefined) => void }) {
  const diagnostic = row.optimization;
  const acquisition = assessAcquisition(row, exclusions);
  const strategy = row.strategy_analysis?.central;
  const listed = strategy?.mode === "listed_assignment";
  const thresholds = diagnostic?.thresholds;
  const motivation = sellerMotivation(row);
  const matchedSellerPrice = listed ? preferredSellerPrice(row.asking_price, strategy.max_seller_discount_pct) : null;
  const facts = [
    row.property_type,
    row.sqft != null ? row.sqft.toLocaleString() + " sq ft" : null,
    row.bedrooms != null ? row.bedrooms + " beds" : null,
    row.bathrooms != null ? row.bathrooms + " baths" : null,
    row.days_on_market != null ? row.days_on_market + " days on market" : null,
  ].filter(Boolean);
  const metrics = [
    ["Central value", usd(row.market_value_proxy)], ["Conservative value", usd(row.market_value_low)],
    ["Max seller offer", listed ? optimizationThreshold("max_seller_price", strategy.max_seller_contract_price)
      : diagnostic ? optimizationThreshold("max_seller_price", thresholds?.max_seller_price.value) : usd(row.max_seller_offer_for_target_fee)],
    ["Required seller discount", listed ? optimizationThreshold("seller_discount_pct", strategy.required_seller_discount_pct)
      : diagnostic ? optimizationThreshold("seller_discount_pct", thresholds?.seller_discount_pct.value) : percent(row.required_seller_discount_pct)],
    ...(listed ? [["Buyer acquisition ceiling", optimizationThreshold("max_buyer_price", strategy.max_buyer_acquisition_price)],
      ["Net at proposed terms", optimizationMoney(strategy.proposed?.net_wholesale_income)]] : []),
  ];
  return <article className="command-card scanner-card">
    <div className="scanner-card-heading">
      <span className="scanner-classification">{match.percent}% search match</span>
      {reviewFlag(row) && <span className="scanner-classification scanner-review">Verification required</span>}
      <h3>{row.address}</h3>
      <p className="scanner-facts">{facts.length ? facts.join(" · ") : "Listing characteristics unavailable"}</p>
      <p className="scanner-muted"><strong>Listing representation:</strong> {listingRepresentationLabel(row)}</p>
      <p><strong>{acquisition.readiness}</strong> · {acquisition.eligibility}</p>
      {technical && <p className="scanner-muted">{acquisition.financial}</p>}
      {listed && technical && <p className="scanner-muted">Listed assignment · last seen {strategy.reference_last_seen_on ?? "unavailable"} · {strategy.reference_status.replaceAll("_", " ")}</p>}
    </div>
    <ListingPhotoAvailability row={row} />
    <div className="facts-card">
      <strong>{conditionLabel(row)}</strong>
      <p className="scanner-muted">{row.acquisition_evidence?.remarks_available ? "Listing statements only, not AI observations or a physical inspection." : "The listing data supplied no usable descriptive remarks. The feed does not include listing photos."}</p>
      {onReviewCondition && <label className="wholesale-field"><span>User-reviewed condition (optional)</span>
        <select value={reviewedCondition ?? ""} onChange={event => onReviewCondition((event.target.value || undefined) as ReviewedCondition | undefined)}>
          <option value="">No user review / clear</option><option value="repair">Repairs needed</option>
          <option value="renovated">Renovated or move-in ready</option><option value="unknown">Unknown after review</option>
        </select>
        <small>After checking the original listing or permitted photos, record your own review. Kept in this search session, not a source claim or AI conclusion.</small>
      </label>}
      {reviewedCondition && <p><strong>User review:</strong> {reviewedCondition === "repair" ? "Repairs needed" : reviewedCondition === "renovated" ? "Renovated or move-in ready" : "Unknown after review"} · used for sorting and condition filters only.</p>}
      {!!row.listing_condition_evidence?.claims.length && <details><summary>Listing condition evidence</summary>
        <ul>{row.listing_condition_evidence.claims.map((claim, index) => <li key={index}>{claim.source}: “{claim.observation}”</li>)}</ul>
      </details>}
    </div>
    <div className="scanner-price-line"><div><span>Asking price</span><strong>{usd(row.asking_price)}</strong></div>
      <div><span>Comparable evidence</span><strong className="wholesale-capitalize">{evidenceQuality(row)}
        {row.comparable_evidence_score != null && ` · ${row.comparable_evidence_score}/100`}</strong></div>
    </div>
    <div className="scanner-price-line"><div><span>{listed ? `Conservative net at ${strategy.max_seller_discount_pct}% seller discount` : "Conservative projected net"}</span>
      <strong>{usd(match.conservative)}</strong></div>
      <div><span>{listed ? "Central net at same discount" : "Central projected net"}</span><strong>{usd(match.central)}</strong></div></div>
    {listed && <p className="scanner-muted">Modeled seller price {usd(matchedSellerPrice)} at the preferred discount. Hypothetical net if those terms are achieved; seller acceptance, profit and property condition remain unverified.</p>}
    <p><strong>{motivation.signals.length ? "Seller negotiation signals" : "No attributed seller negotiation signals"}</strong>{motivation.signals.length ? " · " + motivation.signals.map(signal => signal.label).join(" · ") : ""}</p>
    {motivation.signals.length > 0 && <details open={technical}><summary>Negotiation evidence ({motivation.score}/100 evidence points)</summary>
      <ul>{motivation.signals.map(signal => <li key={signal.label}>{signal.label} · {signal.source} · {signal.observation}</li>)}</ul>
      <p className="scanner-muted">Points summarize listing evidence, not the seller's intent or probability of accepting a price.</p></details>}
    {listed && <details><summary>At-asking-price comparison (before negotiation)</summary>
      <p>Conservative: {usd(row.downside_net)} · Central: {usd(row.net_assignment_at_asking_proxy)}</p></details>}
    {technical ? <dl className="scanner-card-metrics">{metrics.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl> :
      <details><summary>Modeled property values and full-target seller offer</summary>
        <dl className="scanner-card-metrics">{metrics.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl></details>}
    {row.rehab_scenarios && <p className="scanner-muted">{row.rehab_estimate_evidence ? "Automatic rehab screening allowance" : "Rehab assumption"} · {usd(row.rehab_scenarios.optimistic)}–{usd(row.rehab_scenarios.conservative)}</p>}
    {row.rehab_estimate_evidence && <details><summary>Renovation estimate basis</summary><p>{row.rehab_estimate_evidence.profile} · {row.rehab_estimate_evidence.effective_date}</p><p>{row.rehab_estimate_evidence.basis}</p></details>}
    {Boolean(row.listing_anomalies?.length) && <p className="wholesale-warning">{row.listing_anomalies?.join(" · ")}</p>}
    {evidenceQuality(row) === "weak" && <p className="wholesale-warning">Weak comparable evidence. Verify resale value before relying on the modeled path.</p>}
    <details open={technical}>
      <summary>Acquisition evidence</summary>
      <ul>{acquisition.reasons.map(reason => <li key={reason}>{reason}</li>)}</ul>
      {row.acquisition_evidence?.provider_listing_type && <p>RentCast listing type · {row.acquisition_evidence.provider_listing_type}</p>}
      {acquisition.verification && <p className="wholesale-warning">Verification required before relying on this opportunity.</p>}
      {row.acquisition_evidence?.transactions.map((item, index) =>
        <p key={index}>{item.source} · {item.certainty} · {item.observation}</p>)}
      {row.acquisition_evidence?.indicators.map((item, index) =>
        <p key={index}>{item.source} · {item.observation}</p>)}
      {!row.acquisition_evidence?.remarks_available && <p>Listing remarks unavailable.</p>}
      {!row.acquisition_evidence?.price_history_available && <p>Usable listing price history unavailable.</p>}
      <p>{acquisition.nextAction}</p>
    </details>
    {diagnostic && <div>
      {technical && <p><strong>At-ask central scenario: {diagnostic.classification}</strong> · Target {optimizationMoney(diagnostic.target)} · Shortfall {optimizationShortfall(diagnostic.criteria.net_income?.shortfall)}</p>}
      <details open={technical}>
        <summary>Path to profitability · at-ask diagnostics</summary>
        <p>Projected net {optimizationMoney(diagnostic.criteria.net_income?.current)}. {diagnostic.next_action}</p>
        <p className="scanner-muted">Resale evidence is provisional. Confirm condition and review listing flags before relying on any threshold.</p>
        <OptimizationDetails diagnostic={diagnostic} />
      </details>
    </div>}
    <details open={technical}>
      <summary>Comparable sales and deal costs · {row.sold_comp_count} comps</summary>
      {row.flags && <p>{row.flags}</p>}
      <p>Upside net {usd(row.upside_net)} · Buyer closing {usd(row.buyer_purchase_closing_estimate)} · Resale costs {usd(row.buyer_resale_cost_estimate)} · Buyer contingency at ceiling {usd(row.buyer_contingency_estimate)} · Net margin {percent(row.net_margin_at_asking_pct)}</p>
      {row.downside_max_seller_offer != null && <p>Conservative seller offer {usd(row.downside_max_seller_offer)}</p>}
      {row.evidence_score_components && <p>Evidence points · {Object.entries(row.evidence_score_components)
        .map(([key, value]) => key.replaceAll("_", " ") + " " + value).join(" · ")}</p>}
      {selectedComparables(result, row).map((comp, index) => <p key={comp.source_id ?? index}>
        {comp.comp_address ?? "Address unavailable"} · {usd(comp.sale_price)} · {comp.sale_date?.slice(0, 10)} · {comp.distance_miles} mi · {comp.sqft?.toLocaleString()} sq ft
        {comp.valuation_weight != null && <> · {percent(comp.valuation_weight * 100)} weight</>}
      </p>)}
    </details>
    <p className="scanner-muted">{auctionStatus(row) === "likely_non_auction" ? <><strong>Likely conventional sale (assumed).</strong> Named listing contact; confirm sale method and full price before making an offer.</> : <>Non-auction sale method: {row.acquisition_evidence?.auction_screen?.observation ?? "Source reported."}</>}{row.acquisition_evidence?.auction_screen?.checked_on && <> · Reviewed {row.acquisition_evidence.auction_screen.checked_on}</>}{safeListingLink(row.acquisition_evidence?.auction_screen?.source) && <> · <a href={safeListingLink(row.acquisition_evidence?.auction_screen?.source)!} target="_blank" rel="noreferrer">Sale terms source</a></>}</p>
    <div className="scanner-card-actions">{children}</div>
  </article>;
}

export default function WholesaleScanner() {
  const { role, organizationId } = useAuth();
  const [market, setMarket] = useWholesaleMarket();
  const { city, state, inputs, result, lastAssumptions, workspaces, budget, filters, resultsScroll,
    acquisitionView, exclusions, minimumPrice, technicalView } = market;
  const validPriceBounds = Number.isFinite(minimumPrice) && Number.isFinite(inputs.max_price) &&
    minimumPrice >= 0 && inputs.max_price > 0 && minimumPrice <= inputs.max_price;
  function primaryInput(key: "max_price" | typeof primaryFinancialInputs[number]) {
    return <label className="wholesale-field" key={key}><span>{labels[key]}</span>
      <FormattedNumberInput required={key === "max_price"} disabled={busy} min={key === "max_price" ? 1 : 0} max={100000000}
        emptyWhenZero={key === "target_fee"} placeholder={key === "target_fee" ? "No minimum target" : undefined} value={inputs[key] ?? 0} onValueChange={value =>
          setMarket(current => ({ ...current, page: 0, inputs: { ...current.inputs, [key]: value ?? 0 } }))
        } />
    </label>;
  }
  const researchMode = isResearchPropertyType(inputs.property_type);
  const researchResult = isResearchPropertyType(result?.property_type ?? lastAssumptions.property_type);
  const [saleReviewPage, setSaleReviewPage] = useState(0);
  const [otherSalePageIndex, setOtherSalePageIndex] = useState(0);
  const exa = useExaBudget(role === "owner", Boolean(result));
  const [strategyView, setStrategyView] = useState<"wholesale" | InvestmentStrategy>("wholesale");
  const [investmentInputs, setInvestmentInputs] = useState<Partial<Record<InvestmentStrategy, Record<string, InvestmentInputs>>>>({});
  const [busy, setBusy] = useState(false);
  const [budgetBusy, setBudgetBusy] = useState(false);
  const [error, setError] = useState("");
  const [budgetError, setBudgetError] = useState("");
  const [allowLive, setAllowLive] = useState(false);
  const route = useMatch(analysisPattern);
  const savedRoute = useMatch(savedAnalysisPattern);
  const showingAnalysis = Boolean(route || savedRoute);
  const personalRemaining = budget?.live_searches_remaining;
  const searchAllowed = budget?.scan_allowed !== false;
  const allowedLive = budget !== null && budget.live_enabled && budget.remaining > 0 && personalRemaining !== 0;
  const liveMode = allowedLive && allowLive;
  const editable = canManageAcquisition(role);

  useLayoutEffect(() => {
    if (!showingAnalysis && resultsScroll != null) {
      window.scrollTo(0, resultsScroll);
      setMarket(current => ({ ...current, resultsScroll: null }));
    }
  }, [showingAnalysis, resultsScroll, setMarket]);

  useEffect(() => {
    if (budget !== null || showingAnalysis) return;
    let active = true;
    void api.get<Budget>("/wholesale-scanner/status").then(updated => {
      if (active) setMarket(current => ({ ...current, budget: updated }));
    }, () => { if (active) setBudgetError("Unable to check the budget. Retry before live discovery."); });
    return () => { active = false; };
  }, [budget, showingAnalysis, setMarket]);

  function filter<K extends keyof MarketFilters>(key: K, value: MarketFilters[K]) {
    setMarket(current => ({ ...current, page: 0, filters: { ...current.filters, [key]: value } }));
  }

  async function scan() {
    if (busy || !validPriceBounds || !searchAllowed) return;
    if (liveMode && !window.confirm("Authorize up to 2 RentCast requests for " + city.trim() + ", " +
      state.toUpperCase() + " (" + (inputs.property_type ?? "Single Family") + ")? Cached data will be reused when available." +
      (personalRemaining === 1 ? " This uses your one authorized live search, even if the search fails or uses cached data." : ""))) return;

    const assumptions = scanAssumptions(inputs);
    setAllowLive(false);
    setBusy(true);
    setError("");
    try {
      const response = await api.post<ScanResult>("/wholesale-scanner/scan", {
        city: city.trim(), state: state.toUpperCase(), allow_live: liveMode, ...assumptions,
      });
      setInvestmentInputs({});
      setSaleReviewPage(0);
      setOtherSalePageIndex(0);
      setMarket(current => ({
        ...current, result: response, budget: response.budget, page: 0,
        workspaces: {}, lastAssumptions: response.underwriting_inputs ?? assumptions,
        filters: { ...newWholesaleScanFilters }, acquisitionView: "all",
      }));
    } catch (failure) {
      setError(failure instanceof ApiError && failure.status === 409 && !liveMode
        ? "This market has no complete cached snapshot. Search a city that has existing cached data."
        : failure instanceof Error ? failure.message : "Market search failed.");
    } finally {
      if (liveMode) await checkBudget();
      setBusy(false);
    }
  }

  async function checkBudget() {
    setBudgetBusy(true);
    setBudgetError("");
    try {
      const updated = await api.get<Budget>("/wholesale-scanner/status");
      setMarket(current => ({ ...current, budget: updated }));
    } catch (failure) {
      setBudgetError(failure instanceof Error ? failure.message : "Budget unavailable.");
    } finally {
      setBudgetBusy(false);
    }
  }

  function onSaved(id: string, saved: SaveOutcome) {
    setMarket(current => ({ ...current, saved: { ...current.saved, [id]: saved } }));
  }

  function saveAction(row: Deal, currentMarket: ScanResult) {
    const id = row.property_id;
    return editable && id ? <SaveWholesaleOpportunity row={row} market={currentMarket}
      assumptions={lastAssumptions} notes={workspaces[id]} saved={market.saved[id]} onSaved={saved => onSaved(id, saved)} /> : null;
  }

  if (savedRoute?.params.crmId) {
    return <SavedWholesaleOpportunity key={JSON.stringify([organizationId, savedRoute.params.crmId])} propertyId={savedRoute.params.crmId} />;
  }
  if (route) {
    const row = selectedDeal(result, route.params.propertyId ?? "");
    if (!result || !row?.property_id) return <main className="acquisition-workspace">
      <h1>Market snapshot unavailable</h1><p>Open a property from a market search in this tab.</p>
      <Link to={scannerPath}>Return to market scanner</Link>
    </main>;
    if (!isScreenableSale(row)) return <main className="acquisition-workspace">
      <h1>Listing not eligible for analysis</h1><p>{auctionStatus(row) === "auction" ? "Auction or bid-based listing excluded." : "Non-auction sale terms have not been established."}</p>
      <Link to={scannerPath}>Return to market scanner</Link>
    </main>;
    const id = row.property_id;
    return <WholesalePropertyAnalysis key={id} row={row} market={result} actions={saveAction(row, result)} exclusions={exclusions}
      assumptions={lastAssumptions} comps={selectedComparables(result, row)} notes={workspaces[id]}
      updateNotes={update => setMarket(current => ({
        ...current, workspaces: { ...current.workspaces, [id]: update(current.workspaces[id] ?? {}) },
      }))} />;
  }

  const matchScreen = screenFinancialMatches(result?.rows ?? [], minimumPrice,
    Math.min(inputs.max_price, lastAssumptions.max_price), lastAssumptions.target_fee, exclusions, lastAssumptions.strategy?.mode);
  const matchingRows = matchScreen.rows;
  const marketListings = researchResult ? (result?.research_rows ?? []) : (result?.rows ?? []);
  const auctionExcluded = marketListings.filter(row => auctionStatus(row) === "auction");
  const pendingSaleTerms = marketListings.filter(row => auctionStatus(row) === "unverified");
  const likelySales = marketListings.filter(row => auctionStatus(row) === "likely_non_auction");
  const verifiedResearch = (result?.research_rows ?? []).filter(isScreenableSale);
  const saleReviewQueue = prioritizeSaleVerification(result?.rows ?? [], minimumPrice,
    Math.min(inputs.max_price, lastAssumptions.max_price), lastAssumptions.target_fee, exclusions, lastAssumptions.strategy?.mode);
  const reviewedSalePage = resultPage(saleReviewQueue.priority, saleReviewPage, 12);
  const otherPendingSaleTerms = researchResult ? pendingSaleTerms : saleReviewQueue.remaining;
  const otherSalePage = resultPage(otherPendingSaleTerms, otherSalePageIndex, 12);
  const scoped = acquisitionResults(matchingRows, minimumPrice, inputs.max_price, exclusions, acquisitionView);
  const counts = acquisitionCounts(matchingRows, minimumPrice, inputs.max_price, exclusions);
  const reviewedCondition = (row: Deal) => row.property_id ? workspaces[row.property_id]?.reviewedCondition : undefined;
  const visible = rankByMatch(selectOpportunities(scoped, filters, exclusions, reviewedCondition), matchScreen.matches);
  const page = resultPage(visible, market.page);
  const mode = resultState(result, busy, error, visible.length);

  return <main className="acquisition-workspace wholesale-workspace professional-scanner">
    <Link className="scanner-back" to="/">← Dashboard</Link>
    <header className="workspace-header">
      <div>
        <p className="scanner-kicker">Market intelligence / Discover</p>
        <h1>Wholesale Market Scanner</h1>
        <p>Discover listings, compare conservative returns, and save selected opportunities to your acquisition pipeline.</p>
      </div>
      <div className="scanner-card-actions">
        <WholesaleViewToggle />
        <Link className="scanner-primary" to={marketDiscoveryPath}>Discover markets</Link>
        <Link className="scanner-back" to={savedOpportunitiesPath}>Saved Opportunities</Link>
        <Link className="scanner-back" to="/properties">Acquisition pipeline →</Link>
      </div>
    </header>

    <div className="scanner-discovery-grid">
      <section className="command-card" aria-labelledby="market-search-title">
        <p className="scanner-kicker">01 / Search criteria</p>
        <h2 id="market-search-title">Market discovery</h2>
        <form onSubmit={event => { event.preventDefault(); void scan(); }}>
          <div className="scanner-search-fields">
            <label className="wholesale-field"><span>City</span><input required maxLength={100} disabled={busy} value={city}
              onChange={event => { const value = event.target.value; setMarket(current => ({ ...current, city: value })); }} /></label>
            <label className="wholesale-field"><span>State</span><input required disabled={busy} pattern="[A-Za-z]{2}" maxLength={2} value={state}
              onChange={event => { const value = event.target.value.toUpperCase(); setMarket(current => ({ ...current, state: value })); }} /></label>
            <label className="wholesale-field"><span>Property type</span>
              <select disabled={busy} value={inputs.property_type ?? "Single Family"} onChange={event => {
                const property_type = event.target.value as ProviderPropertyType;
                setMarket(current => ({ ...current, inputs: { ...current.inputs, property_type }, page: 0 }));
              }}>
                {providerPropertyTypes.map(type => <option key={type} value={type}>{type === "Multi-Family" ? "Multi-Family (2–4 units)" : type === "Apartment" ? "Apartment (5+ units) · research only" : type === "Land" ? "Vacant land · research only" : type}</option>)}
              </select>
            </label>
            {primaryInput("max_price")}
            <div className="scanner-primary-assumptions">
              <label className="wholesale-field"><span>Minimum asking price ($)</span>
                <FormattedNumberInput min={0} max={Math.max(0, inputs.max_price)} value={minimumPrice} emptyWhenZero
                  placeholder="No minimum" onValueChange={value =>
                    setMarket(current => ({ ...current, page: 0, minimumPrice: value ?? 0 }))
                  } />
              </label>
              {!researchMode && primaryFinancialInputs.map(primaryInput)}
            </div>
          </div>
          {!validPriceBounds && <p role="alert" className="scanner-error">Enter a positive maximum at least as high as the minimum.</p>}
          <p className="scanner-muted">One selected property type per scan. Office, retail, industrial and mixed-use listings are not available from RentCast; use authorized manual intake for those assets.</p>
          {researchMode && <p className="scanner-muted">Research-only discovery: pricing, source and parcel or building facts; no residential repair, inferred resale value, net income or financial rankings. Verify zoning, access, utilities or rental income and operating expenses independently.</p>}
          {!researchMode && <>
          <p className="scanner-muted">In Wholesaling, only positive-profit opportunities with at least a 50% match are shown. If a target is set, the match is the percentage of target net income reached in the conservative modeled scenario (up to 100%). Auction listings are always excluded; missing non-auction terms are held separately. Price bounds and prohibited transactions must pass. Blank target means any positive projected net can qualify; a match is not a probability of success.</p>
          <details className="wholesale-details"><summary>Rehabilitation budget · {inputs.auto_repair ? "Automatic screening" : "Manual override"}</summary>
            <label><input type="checkbox" checked={Boolean(inputs.auto_repair)} disabled={busy}
              onChange={event => { const auto_repair = event.target.checked; setMarket(current => ({ ...current, inputs: { ...current.inputs, auto_repair } })); }} /> Estimate for each property automatically</label>
            {inputs.auto_repair ? <p className="scanner-muted">Uses property size, baths and available regional cost assumptions for a hypothetical cosmetic refresh. Condition and actual repair scope remain unknown. No additional provider requests.</p> :
              <label className="wholesale-field"><span>{labels.repair}</span>
                <FormattedNumberInput required disabled={busy} min={0} max={100000000} value={inputs.repair}
                  onValueChange={value => setMarket(current => ({ ...current, inputs: { ...current.inputs, repair: value ?? 0 } }))} />
              </label>}
          </details>
          <StrategyControls value={inputs.strategy} disabled={busy} onChange={strategy =>
            setMarket(current => ({ ...current, inputs: { ...current.inputs, strategy } }))} />
          <details className="wholesale-details"><summary>Wholesale eligibility preferences</summary>
            <p>Exclude these types from recommendations. Removing a preference sends flagged listings to verification. Auction and explicit assignment restrictions are always incompatible.</p>
            <div className="wholesale-fields">{(Object.entries(exclusionOptions) as [Exclusion, string][]).map(([key, label]) =>
              <label key={key}><input type="checkbox" checked={key === "auction" || exclusions.includes(key)} disabled={key === "auction"} onChange={event => {
                const checked = event.target.checked;
                setMarket(current => ({ ...current, page: 0, exclusions: checked
                  ? [...current.exclusions, key] : current.exclusions.filter(value => value !== key) }));
              }} /> {label}</label>)}</div>
          </details>
          <details className="wholesale-details"><summary>Screening assumptions · buyer reserve {inputs.buyer_contingency_rate ?? 0}%</summary>
            <p className="scanner-muted">Buyer reserve applies to modeled non-purchase costs. If the repair allowance already includes a repair contingency, this project reserve is additional. Wholesaler expenses are optional estimated out-of-pocket costs, not mandatory fees. The investor’s carrying allowance is deducted from investor profit, not your wholesale income. Switch to Technical to adjust it.</p>
            <div className="wholesale-fields">{(Object.keys(labels) as (keyof typeof labels)[])
              .filter(key => key !== "max_price" && key !== "repair" && (key !== "holding" || technicalView) && !primaryFinancialInputs.some(primary => primary === key)).map(key => {
              const rate = key.endsWith("_rate") || key === "investor_margin";
              return <label className="wholesale-field" key={key}><span>{labels[key]}</span>
                <FormattedNumberInput required disabled={busy} min={0} max={rate ? 99 : 100000000}
                  value={inputs[key] ?? 0} onValueChange={value =>
                    setMarket(current => ({ ...current, inputs: { ...current.inputs, [key]: value ?? 0 } }))
                  } />
              </label>;
            })}</div>
          </details>
          </>}
          <div className="scanner-search-controls">
            <button type="submit" className="scanner-primary" disabled={busy || !validPriceBounds || !searchAllowed}>
              {busy ? "Searching…" : liveMode ? "Search market with live authorization" : "Search cached market"}
            </button>
            <label className="scanner-live"><input type="checkbox" checked={liveMode} disabled={busy || !allowedLive}
              onChange={event => setAllowLive(event.target.checked)} /> Authorize live market discovery</label>
          </div>
          {personalRemaining != null && <p className="scanner-muted" role="status">{personalRemaining === 1
            ? "Your allowance: one live market search (up to two provider requests)."
            : "Your live search allowance is exhausted or not enabled. Cached searches remain available if permitted."}</p>}
          {!searchAllowed && <p className="scanner-muted">Market searches have not been enabled for your account.</p>}
          <p className="scanner-muted">{liveMode ? "Confirmation is required. At most two uncached requests." :
            !allowedLive ? "Live discovery unavailable until the budget is verified and enabled. Cached markets still work." : "Cache-only search uses zero provider requests. Live mode retrieves missing market pages only."}</p>
        </form>
        {error && <p className="scanner-error" role="alert">{error}</p>}
        <p className="scanner-muted" role="status">{busy ? "Searching market…" : error ? "Search unsuccessful." : result ? (researchResult ? `${result.research_rows?.length ?? 0} research listings found.` : `${result.screened} properties screened.`) : ""}</p>
      </section>
      <aside className="command-card scanner-budget" aria-labelledby="market-budget-title">
        <p className="scanner-kicker">Data allowance</p>
        <h2 id="market-budget-title">API budget</h2>
        {budget ? <>
          <strong>{budget.remaining}</strong><p>requests remaining</p>
          <progress className="scanner-allowance" aria-label="Remaining API requests" max={budget.cap} value={budget.remaining}/>
          <p className="scanner-muted">{budget.reserved} of {budget.cap} reserved · {budget.live_enabled ? "Live switch enabled" : "Live switch disabled"}</p>
        </> : <p>Checking your remaining allowance. Live mode stays off until the budget is known.</p>}
        <button type="button" className="wholesale-button" disabled={busy || budgetBusy} onClick={() => void checkBudget()}>
          {budgetBusy ? "Checking…" : "Check API budget"}
        </button>
        {budgetError && <p role="alert" className="scanner-error">{budgetError}</p>}
      </aside>
    </div>

    {result && (result.city?.trim().toLowerCase() !== city.trim().toLowerCase() || result.state?.toUpperCase() !== state.toUpperCase()) &&
      <p className="command-card" role="status">Prepared market: {city}, {state.toUpperCase()}. The results below still belong to {result.city}, {result.state}; run a new market search when ready.</p>}
    {result ? <>
      <MarketSummary result={result} budget={budget} technical={technicalView} />
      <section className="command-card" aria-label="Auction eligibility">
        <strong>Auction eligibility check</strong>
        <p>{auctionExcluded.length} auction or suspected bid listings excluded · {likelySales.length} likely conventional sales · {pendingSaleTerms.length} held for missing sale evidence.</p>
        <p className="scanner-muted">A named listing agent, brokerage or owner with no auction, foreclosure or price warnings is treated as likely conventional and can qualify financially. A generic Standard label alone is not enough. Confirm sale terms before making an offer.</p>
        {auctionExcluded.length > 0 && <details><summary>Excluded auction evidence ({auctionExcluded.length})</summary><ul>{auctionExcluded.map(row => <li key={row.property_id ?? row.address}>{row.address} — {row.acquisition_evidence?.auction_screen?.observation ?? "Auction or bidding terms reported."}{safeListingLink(row.acquisition_evidence?.auction_screen?.source) && <> <a target="_blank" rel="noreferrer" href={safeListingLink(row.acquisition_evidence?.auction_screen?.source)!}>Source</a></>}</li>)}</ul></details>}
        {!researchResult && pendingSaleTerms.length > 0 && <>
          <p role="status"><strong>{saleReviewQueue.priority.length} priority checks</strong> of {pendingSaleTerms.length} listings awaiting sale terms. These would pass the current financial and transaction screen <em>if</em> the cached advertised amount is confirmed as a genuine asking price.</p>
          {saleReviewQueue.priority.length > 0 && role === "owner" && <p className="scanner-muted" role="status">
            {exa.error || (exa.budget?.enabled ? `Independent source searches: ${exa.budget.remaining ?? 0} of ${exa.budget.cap} remaining this UTC month. Uses a separate allowance; no RentCast credits.` : exa.budget ? "Independent source research is not connected or enabled yet." : "Checking independent source allowance…")}
          </p>}
          {saleReviewQueue.priority.length > 0 && <section aria-label="Priority sale-term checks">
            <h3>Priority sale-term checks ({saleReviewQueue.priority.length})</h3>
            <p className="scanner-muted">These are financially plausible research leads, not eligible deals. The cached amounts and hypothetical income may be wrong if the amount is an auction bid or a stale price. Known auction evidence is excluded.</p>
            <ExaPriorityResearch key={JSON.stringify([organizationId, result.city, result.state, result.screened_at])}
              candidates={reviewedSalePage.items} offset={reviewedSalePage.page * 12} market={result}
              exaBudget={role === "owner" ? exa.budget : null} onBudget={exa.setBudget} />
            {reviewedSalePage.count > 1 && <nav className="scanner-pages"><button type="button" disabled={reviewedSalePage.page === 0} onClick={() => setSaleReviewPage(reviewedSalePage.page - 1)}>Previous</button><span>Page {reviewedSalePage.page + 1} of {reviewedSalePage.count}</span><button type="button" disabled={reviewedSalePage.page + 1 === reviewedSalePage.count} onClick={() => setSaleReviewPage(reviewedSalePage.page + 1)}>Next</button></nav>}
          </section>}
        </>}
        {otherPendingSaleTerms.length > 0 && <details><summary>{researchResult ? "Sale terms awaiting verification" : "Other sale terms awaiting verification"} ({otherPendingSaleTerms.length})</summary>
          <p>These listings are not eligible deals. {researchResult ? "They have not been financially evaluated." : "They also do not currently pass the conditional financial screen, so start with priority checks instead."} Missing sale terms cannot be cleared by changing financial or eligibility filters.</p>
          <ul>{otherSalePage.items.map(row => {const link = safeListingLink(row.acquisition_evidence?.auction_screen?.source) ?? safeListingLink(row.listing_source_url) ?? safeListingLink(row.listing_search_url); return <li key={row.property_id ?? row.address}>{row.address}{row.acquisition_evidence?.auction_screen?.source && <small> · {row.acquisition_evidence.auction_screen.observation}</small>}{link && <> · <a href={link} target="_blank" rel="noreferrer">Check listing terms</a></>}</li>;})}</ul>
          {otherSalePage.count > 1 && <nav className="scanner-pages"><button type="button" disabled={otherSalePage.page === 0} onClick={() => setOtherSalePageIndex(otherSalePage.page - 1)}>Previous</button><span>Page {otherSalePage.page + 1} of {otherSalePage.count}</span><button type="button" disabled={otherSalePage.page + 1 === otherSalePage.count} onClick={() => setOtherSalePageIndex(otherSalePage.page + 1)}>Next</button></nav>}
        </details>}
      </section>
      {!researchResult && <div className="command-card"><label className="wholesale-field"><span>Investment strategy</span><select value={strategyView} onChange={event => setStrategyView(event.target.value as "wholesale" | InvestmentStrategy)}><option value="wholesale">Wholesaling</option>{Object.entries(investmentStrategies).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label></div>}
      {researchResult ? <section className="scanner-results" aria-labelledby="research-results">
        <div className="scanner-section-heading"><h2 id="research-results">Research inventory (unscored)</h2></div>
        <p>These listings have not been evaluated for profitability. The available data does not establish land development potential or apartment income and operating expenses. No house-repair or resale assumptions are applied.</p>
        <div className="scanner-cards">{verifiedResearch.filter(row => row.asking_price >= minimumPrice && row.asking_price <= inputs.max_price).map(row => {
          return <article className="command-card" key={row.property_id}>
            <p className="scanner-kicker">{row.property_type} · Research only</p><h3>{row.address}</h3>
            <p>Asking {usd(row.asking_price)} · {row.days_on_market ?? "Unknown"} days on market</p>
            {row.property_type === "Land" ? <p>Lot size: {row.lot_size ? `${row.lot_size.toLocaleString()} sq ft (${(row.lot_size / 43560).toFixed(2)} acres)` : "Unavailable"} · {row.lot_size ? `${(row.asking_price / row.lot_size).toFixed(2)} dollars per lot sq ft asking` : "No per-area asking price"}</p>
              : <p>Building size: {row.sqft ? `${row.sqft.toLocaleString()} sq ft` : "Unavailable"}</p>}
            <ListingPhotoAvailability row={row} />
          </article>;
        })}</div>
        {!verifiedResearch.some(row => row.asking_price >= minimumPrice && row.asking_price <= inputs.max_price) && <EmptyState message="No research listings fit these price bounds in the cached snapshot." />}
      </section> : strategyView !== "wholesale" ? <InvestmentStrategyWorkspace
        key={JSON.stringify([strategyView, result.city, result.state, result.screened_at])} rows={result.rows.filter(isScreenableSale)} mode={strategyView}
        assumptions={lastAssumptions} minimum={minimumPrice} maximum={inputs.max_price} technical={technicalView}
        inputs={investmentInputs[strategyView] ?? {}}
        onApply={(key, values) => setInvestmentInputs(current => ({ ...current, [strategyView]: { ...current[strategyView], [key]: values } }))} />
        : <section className="scanner-results" aria-labelledby="scanner-results">
        <div className="scanner-section-heading"><h2 id="scanner-results">Matching opportunities</h2><span>{visible.length} of {matchingRows.length} qualifying shown</span></div>
        <div className="command-card" aria-label="Match criteria">
          <strong>{matchingRows.length} of {result.rows.length} screened listings match at least {minimumMatchPercent}%</strong>
          <p className="scanner-muted">{lastAssumptions.target_fee > 0 ? `Income target for this search: ${usd(lastAssumptions.target_fee)}; minimum qualifying conservative net: ${usd(lastAssumptions.target_fee * minimumMatchPercent / 100)}.` : "No target set for this search: any positive conservative and central net can qualify. All passing rows have 100% financial fit."} Results are conditional on the modeled assumptions and not verified earnings. Search again after changing underwriting inputs.</p>
          <p className="scanner-muted">Excluded: {matchScreen.rejected.price} price bounds · {matchScreen.rejected.auction} auction/bid listings · {matchScreen.rejected.unverifiedSale} unverified sale methods · {matchScreen.rejected.terms} transaction/price restrictions · {matchScreen.rejected.evidence} insufficient financial evidence · {matchScreen.rejected.nonPositive} non-positive projected net · {matchScreen.rejected.belowTarget} below {minimumMatchPercent}% of target.</p>
        </div>
        <div className="scanner-filter-grid">
          <label className="wholesale-field"><span>Listing condition</span><select value={filters.condition ?? "all"} onChange={event => filter("condition", event.target.value as ConditionFilter)}>
            {Object.entries(conditionFilters).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
          </select><small>New wholesale searches hide reported renovated homes by default, except reported pre-foreclosures that may qualify for review. Unknown condition stays visible; choose Any condition to see every financial match. No new provider requests.</small></label>
          <label className="wholesale-field"><span>Search address</span><input type="search" value={filters.address} onChange={event => filter("address", event.target.value)} /></label>
          <label className="wholesale-field"><span>Tie-break sort (same match percentage)</span><select value={filters.sort} onChange={event => filter("sort", event.target.value as MarketSort)}>
            {Object.entries(marketSorts).map(([key, label]) => <option value={key} key={key}>{label}</option>)}
          </select></label>
        </div>
        <details className="command-card" open={technicalView}><summary>Advanced result filters</summary>
        <div className="scanner-filter-grid">
          {lastAssumptions.strategy?.mode === "listed_assignment" && <label className="wholesale-field"><span>Strategy feasibility</span>
            <select value={filters.strategy ?? ""} onChange={event => {
              const value = event.target.value;
              setMarket(current => ({ ...current, page: 0,
                filters: { ...current.filters, strategy: value } }));
            }}>
              <option value="">All feasibility outcomes</option>
              {strategyStatuses.map(status => <option key={status}>{status}</option>)}
            </select>
          </label>}
          {lastAssumptions.strategy?.mode === "listed_assignment" && <label className="wholesale-field"><span>Valuation band</span>
            <select value={filters.strategyBand ?? "central"} onChange={event =>
              filter("strategyBand", event.target.value as MarketFilters["strategyBand"])}>
              <option value="central">Central</option><option value="conservative">Conservative</option>
              <option value="optimistic">Optimistic</option><option value="both">Conservative and central</option>
            </select>
          </label>}
          <label className="wholesale-field"><span>Acquisition view</span>
            <select value={acquisitionView} onChange={event => {
              const view = event.target.value as AcquisitionView;
              setMarket(current => ({ ...current, acquisitionView: view, page: 0 }));
            }}>
              {Object.entries(acquisitionViews).filter(([key]) => key !== "excluded").map(([key, label]) => <option key={key} value={key}>
                {key === "all" ? "All qualifying matches" : label} ({key === "all" ? counts.screened - counts.priceFiltered : counts[key as Exclude<AcquisitionView, "all">]})
              </option>)}
            </select>
          </label>
          <p className="scanner-muted">{counts.screened} financially qualifying properties. Additional filters only narrow those matches.</p>
        </div>
        <div className="scanner-filter-grid">
          <label className="wholesale-field"><span>Path to profitability</span>
            <select value={filters.optimization ?? ""} onChange={event => filter("optimization", event.target.value)}>
              <option value="">All paths</option>{optimizationFilters.map(path => <option key={path}>{path}</option>)}
            </select>
          </label>
          <label className="wholesale-field"><span>Deal category</span><select value={filters.category} onChange={event => filter("category", event.target.value)}>
            <option value="">All categories</option>{categories.map(category => <option key={category}>{category}</option>)}
          </select></label>
          <label className="wholesale-field"><span>Evidence quality</span><select value={filters.evidence} onChange={event => filter("evidence", event.target.value)}>
            <option value="">All evidence</option>{[...new Set(result.rows.map(evidenceQuality))].map(quality =>
              <option className="wholesale-capitalize" key={quality}>{quality}</option>)}
          </select></label>
          <label className="wholesale-field"><span>Transaction eligibility</span>
            <select value={filters.eligibility ?? ""} onChange={event => filter("eligibility", event.target.value)}>
              <option value="">All eligibility statuses</option>
              {eligibilityOptions.map(status => <option key={status}>{status}</option>)}
            </select>
          </label>
          <label className="wholesale-field"><span>Verification status</span>
            <select value={filters.verification ?? ""} onChange={event => filter("verification", event.target.value)}>
              <option value="">All verification statuses</option><option value="required">Required</option>
              <option value="clear">No screening verification flag</option>
            </select>
          </label>
          <label className="wholesale-field"><span>Listing anomalies</span>
            <select value={filters.anomaly ?? ""} onChange={event => filter("anomaly", event.target.value)}>
              <option value="">All listings</option><option value="flagged">Flagged</option><option value="clear">None reported</option>
            </select>
          </label>
          <label className="wholesale-field"><span>Risk classification</span><select value={filters.risk} onChange={event => filter("risk", event.target.value)}>
            <option value="">All risk classifications</option><option value="review">Verification flag</option><option value="other">No verification flag</option>
          </select></label>
        </div>
        </details>

        {!matchingRows.length && <EmptyState message={saleReviewQueue.priority.length ? `No matching reported or likely conventional opportunities yet. ${saleReviewQueue.priority.length} financially plausible listings have been prioritized above for sale-term checks. These still need sale-term evidence.` : "No eligible matching opportunities under the current assumptions. Review the sale-term and financial screening breakdown above."} />}
        {matchingRows.length > 0 && !visible.length && <div className="command-card scanner-empty">
          <EmptyState message="No opportunities match these filters." />
          {acquisitionView === "recommended" && counts.recommended === 0 && <>
            <p>Recommendations require conservative and central feasibility, eligible sale terms, and usable evidence without unresolved listing flags.</p>
            <p>{counts.verification} routed to verification · {counts.excluded} excluded · {counts.research} routed to restructuring.</p>
            <button type="button" className="wholesale-button" onClick={() => setMarket(current => ({
              ...current, page: 0, acquisitionView: "candidates", filters: { ...defaultFilters, sort: "motivation" },
            }))}>View research candidates ({counts.candidates})</button>
          </>}
          <button type="button" className="wholesale-button" onClick={() => setMarket(current => ({ ...current, page: 0, acquisitionView: "all", filters: { ...defaultFilters, sort: "motivation" } }))}>Clear filters</button>
        </div>}

        <div className="scanner-cards">{page.items.map((row, index) => <OpportunityCard key={row.property_id ?? row.address + index} row={row} result={result} exclusions={exclusions} match={matchScreen.matches.get(row)!} technical={technicalView} reviewedCondition={reviewedCondition(row)} onReviewCondition={row.property_id ? value => {
            const id = row.property_id!;
            setMarket(current => ({ ...current, workspaces: { ...current.workspaces, [id]: { ...current.workspaces[id], reviewedCondition: value } } }));
          } : undefined}>
          {row.property_id && <Link className="scanner-primary" to={analysisPath(row.property_id)}
            onClick={() => { const scroll = window.scrollY; setMarket(current => ({ ...current, resultsScroll: scroll })); }}>Analyze property</Link>}
          {saveAction(row, result)}
        </OpportunityCard>)}</div>
        {page.count > 1 && <nav className="scanner-pages" aria-label="Opportunity pages">
          <button type="button" className="wholesale-button" disabled={page.page === 0}
            onClick={() => setMarket(current => ({ ...current, page: page.page - 1 }))}>Previous</button>
          <span>Page {page.page + 1} of {page.count}</span>
          <button type="button" className="wholesale-button" disabled={page.page + 1 === page.count}
            onClick={() => setMarket(current => ({ ...current, page: page.page + 1 }))}>Next</button>
        </nav>}
      </section>}
    </> : mode === "unsearched" && <section className="command-card scanner-empty">
      <EmptyState message="Search an existing cached market to review ranked opportunities." />
    </section>}
  </main>;
}
