import { plainDealLabel } from "./plainDealLanguage";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ExaPriorityResearch, useExaBudget } from "./ExaSourceResearch";
import { conditionFilters, conditionLabel, listingRepresentationLabel, type ConditionFilter, type ReviewedCondition } from "./wholesaleConditionModel";
import type { ReactNode } from "react";
import { Link, useMatch } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import { useWholesaleMarket, WholesaleViewToggle } from "../context/WholesaleMarketSession";
import FormattedNumberInput from "../components/ui/FormattedNumberInput";
import { ApiError, api } from "../lib/api";
import SavedWholesaleOpportunity from "./SavedWholesaleOpportunity";
import SaveWholesaleOpportunity from "./SaveWholesaleOpportunity";
import { marketDiscoveryPath } from "./marketDiscoveryModel";
import { savedOpportunitiesPath } from "./savedOpportunitiesModel";
import WholesalePropertyAnalysis from "./WholesalePropertyAnalysis";
import ListingPhotoAvailability from "./ListingPhotoAvailability";
import { OptimizationDetails, SimpleDealGuidance, RepairEvidenceOverview, RepairSourceExplanation } from "./WholesaleOptimization";
import { StrategyControls } from "./WholesaleStrategy";
import { acquisitionCounts, acquisitionResults, acquisitionViews, assessAcquisition, auctionStatus, isScreenableSale, eligibilityOptions, exclusionOptions,
  negotiationWithinPreference, strategyStatuses } from "./wholesaleAcquisitionModel";
import type { AcquisitionView, Exclusion } from "./wholesaleAcquisitionModel";
import {
  analysisPath, analysisPattern, canManageAcquisition, percent, savedAnalysisPattern, scannerPath,
  optimizationMoney, optimizationShortfall, optimizationThreshold, negotiatedProfitEstimate, screeningBuyerProfitRange,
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
import { maximumSearchPrice, prepareSearch, rememberSearch, validSearchBounds, validSearchLocation } from "./wholesaleSearchHistory";
import { focusScannerField, scannerSearchIssue } from "./scannerSearchValidation";
import type { RecentSearch } from "./wholesaleSearchHistory";
import { cacheDate, completeCache, findCachedMarket, liveCacheAllowed, validCacheInventory, listingFreshness } from "./wholesaleCacheInventory";
import type { CachedMarket } from "./wholesaleCacheInventory";
import MarketWatchlists from "./MarketWatchlists";
import DailyDealShortlist from "./DailyDealShortlist";
import { DealRescueEvidence } from "./DealRescueEvidence";
import RejectedDealReview from "./RejectedDealReview";
import { scannerSnapshotScope } from "./scannerSnapshotScope";
import "./WholesaleScanner.css";

const labels: Record<Exclude<keyof ScannerAssumptions, "strategy" | "auto_repair" | "property_type" | "repair_catalog_revision">, string> = {
  max_price: "Maximum asking price ($)", repair: "Repair budget you enter ($)", holding: "Buyer costs while owning or borrowing ($)",
  buy_rate: "Buyer closing costs (%)", resale_rate: "Costs to sell again (%)", investor_margin: "Buyer’s target profit (% of value)",
  own_cost: "Your own deal expenses ($, optional)", buyer_contingency_rate: "Buyer’s extra-cost buffer (% of other costs)", target_fee: "Your profit goal ($, optional)",
};
const primaryFinancialInputs = ["target_fee"] as const;
const optimizationFilters = ["Near target", "Negotiation opportunity", "Cost-sensitive opportunity", "Potentially salvageable"];

function freshnessDate(value: string | null | undefined) {
  if (!value) return "Unavailable";
  const date = new Date(value);
  return Number.isNaN(date.valueOf()) ? "Unavailable" : date.toLocaleString();
}

function MarketSummary({ result, technical }: { result: ScanResult; technical: boolean }) {
  const summary = summarizeMarket(result);
  const research = isResearchPropertyType(result.property_type ?? result.underwriting_inputs?.property_type);
  const coverage = summarizeSaleCoverage(result);
  const metrics = research ? [
    ["Listings retrieved", summary.retrieved], ["Research listings reviewed", coverage.analyzed],
    ["Reported not an auction", coverage.nonAuctionReported], ["Likely regular sale", coverage.likelyNonAuction], ["Need to confirm sale type", coverage.unverified],
  ] as const : [
    ["Listings retrieved", summary.retrieved], ["Properties checked for profit", coverage.analyzed],
    ["Estimated property values", coverage.valuationProxy], ["Reported not an auction", coverage.nonAuctionReported], ["Likely regular sale", coverage.likelyNonAuction],
    ["Need to confirm sale type", coverage.unverified],
  ] as const;
  const confirmedRows = result.rows.filter(isScreenableSale);
  const isListed = result.underwriting_inputs?.strategy?.mode === "listed_assignment" ||
    result.rows.some(row => row.strategy_analysis?.central?.mode === "listed_assignment");
  const listed = isListed && !research ? summarizeListedStrategy(confirmedRows) : null;
  return <details className="command-card scanner-summary scanner-collapsible" aria-label="Market summary" open={technical}>
    <summary>{[result.city, result.state].filter(Boolean).join(", ") || "Market"} · {result.property_type ?? result.underwriting_inputs?.property_type ?? "Single Family"} summary</summary>
    {!research && result.valuation_engine_version && <p className="scanner-muted">Valuation v{result.valuation_engine_version}</p>}
    <dl className="scanner-metrics">{metrics.map(([label, value]) => <div key={label}>
      <dt>{label}</dt><dd>{value.toLocaleString()}</dd>
    </div>)}</dl>
    {listed && <details open={technical}>
      <summary>Deals at a lower seller price</summary>
      <p>{listed.both} of {listed.total} within preference in both bands. Includes reported and likely regular sales. Named-contact assumptions are not confirmed sale terms.</p>
      <div className="wholesale-table"><table>
        <thead><tr><th scope="col">Financial outcome</th><th scope="col">Conservative</th><th scope="col">Central</th></tr></thead>
        <tbody>{strategyStatuses.map(status => <tr key={status}>
          <th scope="row">{status === negotiationWithinPreference ? "Negotiation within preference" : status}</th>
          <td>{listed.conservative[status] ?? 0}</td><td>{listed.central[status] ?? 0}</td>
        </tr>)}</tbody>
      </table></div>
    </details>}
    {!research && <details open={technical && !isListed}>
      <summary>Deals at the current asking price</summary>
      <p className="scanner-muted">{confirmedRows.length} screened listings have reported or likely conventional terms. Each has one downside / at-ask category.</p>
      <dl className="scanner-metrics">{categories.map(category => <div key={category}>
        <dt>{plainDealLabel(category)}</dt><dd>{confirmedRows.filter(row => row.category === category).length}</dd>
      </div>)}</dl>
    </details>}
    <div className="scanner-cache-freshness">
      <span>Listings last saved · {freshnessDate(result.cache_freshness?.["listings/sale"])}</span>
      {!research && <span>Sales data last saved · {freshnessDate(result.cache_freshness?.properties)}</span>}
    </div>
    <p className="scanner-muted">{research ? "Listing inventory for research only; no financial model." : "Saved listings are a snapshot, not a live for-sale feed. Verify current availability, asking price and financial estimates before pursuing a deal."}</p>
  </details>;
}

function OpportunityCard({ row, result, assumptions, exclusions, minimum, maximum, match, technical, children, reviewedCondition, onReviewCondition }: { row: Deal; result: ScanResult; assumptions: ScannerAssumptions; exclusions: Exclusion[]; minimum: number; maximum: number; match: FinancialMatch; technical: boolean; children: ReactNode; reviewedCondition?: ReviewedCondition; onReviewCondition?: (value: ReviewedCondition | undefined) => void }) {
  const diagnostic = row.optimization;
  const acquisition = assessAcquisition(row, exclusions);
  const strategy = row.strategy_analysis?.central;
  const listed = strategy?.mode === "listed_assignment";
  const thresholds = diagnostic?.thresholds;
  const motivation = sellerMotivation(row);
  const estimate = negotiatedProfitEstimate(row, assumptions);
  const buyerProfit = screeningBuyerProfitRange(row, estimate?.buyerPrice);
  const freshness = listingFreshness(row.listing_last_seen_at);
  const listingLink = safeListingLink(row.listing_source_url) ?? safeListingLink(row.listing_search_url);
  const facts = [
    row.property_type,
    row.sqft != null ? row.sqft.toLocaleString() + " sq ft" : null,
    row.bedrooms != null ? row.bedrooms + " beds" : null,
    row.bathrooms != null ? row.bathrooms + " baths" : null,
    row.days_on_market != null ? row.days_on_market + " days on market" : null,
  ].filter(Boolean);
  const metrics = [
    ["Middle value estimate", usd(row.market_value_proxy)], ["Cautious value estimate", usd(row.market_value_low)],
    ["Highest estimated offer", listed ? optimizationThreshold("max_seller_price", strategy.max_seller_contract_price)
      : diagnostic ? optimizationThreshold("max_seller_price", thresholds?.max_seller_price.value) : usd(row.max_seller_offer_for_target_fee)],
    ["Discount needed from seller", listed ? optimizationThreshold("seller_discount_pct", strategy.required_seller_discount_pct)
      : diagnostic ? optimizationThreshold("seller_discount_pct", thresholds?.seller_discount_pct.value) : percent(row.required_seller_discount_pct)],
    ...(listed ? [["Most the buyer could pay", optimizationThreshold("max_buyer_price", strategy.max_buyer_acquisition_price)],
      ["Your estimated profit", optimizationMoney(strategy.proposed?.net_wholesale_income)]] : []),
  ];
  return <article className="command-card scanner-card">
    <div className="scanner-card-heading">
      <span className="scanner-classification">{match.percent}% search match</span>
      {reviewFlag(row) && <span className="scanner-classification scanner-review">Needs checking</span>}
      <div className="scanner-listing-top">
        <ListingPhotoAvailability row={row} compact />
        <div className="scanner-listing-identity">
          <h3>{row.address}</h3>
          <p className="scanner-facts">{facts.length ? facts.join(" · ") : "Property details unavailable"}</p>
          <div className="scanner-asking-price"><span>Saved asking price</span><strong>{usd(row.asking_price)}</strong></div>
        </div>
      </div>
      <p className={freshness.stale ? "wholesale-warning" : "scanner-muted"}>{freshness.label} · {freshness.stale ? "May be out of date. Verify it is still for sale." : "Cached status; current availability not confirmed."}{listingLink && <> · <a href={listingLink} target="_blank" rel="noreferrer">Check current listing</a></>}</p>
      <p className="scanner-muted"><strong>Listed by:</strong> {plainDealLabel(listingRepresentationLabel(row))}</p>
      <p><strong>{plainDealLabel(acquisition.readiness)}</strong> · {plainDealLabel(acquisition.eligibility)}</p>
      {technical && <p className="scanner-muted">{acquisition.financial}</p>}
      {listed && technical && <p className="scanner-muted">Listed assignment · last seen {strategy.reference_last_seen_on ?? "unavailable"} · {strategy.reference_status.replaceAll("_", " ")}</p>}
    </div>
    <div className="scanner-profit-summary">
      <span>Your estimated profit after expenses</span>
      <strong>{estimate ? usd(estimate.profitEstimate) : listed ? "Not enough information" : usd(match.central)}</strong>
      {estimate && <p className="scanner-possible-profit">Possible profit: <b>{usd(estimate.profitLow)} – {usd(estimate.profitHigh)}</b></p>}
    </div>
    <div className="scanner-value-row">
      <div><span>Estimated value after repairs</span><strong>{usd(row.market_value_proxy)}</strong><small>Not verified</small></div>
      <div><span>Buyer’s estimated profit range</span><strong>{buyerProfit ? usd(buyerProfit.low) + " – " + usd(buyerProfit.high) : "Not available"}</strong>
        {technical && buyerProfit && <small>At a buyer price of {usd(buyerProfit.buyer_price)}</small>}</div>
    </div>
    {buyerProfit && buyerProfit.low < 0 && <p className="wholesale-warning">The buyer could lose money if repairs cost more or the home sells for less.</p>}
    {estimate && <div className="scanner-value-row scanner-offer-row">
      <div><span>Suggested offer</span><strong>{usd(estimate.sellerRecommended)}</strong></div>
      <div><span>Offer range</span><strong>{usd(estimate.sellerLow)} – {usd(estimate.sellerHigh)}</strong></div>
    </div>}
    <p className="scanner-muted">{estimate ? "These estimates depend on home value and costs. Confirm the seller’s price, sale terms and property condition." : listed ? "Check the listing and deal assumptions for a supported offer range." : "Based on the asking price. No supported negotiated price range is available."}</p>
    {technical && <details><summary>Profit calculations at your largest allowed discount</summary>
      <p>Lower-value estimate: {usd(match.conservative)} · Middle-value estimate: {usd(match.central)}</p></details>}
    <p className="scanner-muted">{auctionStatus(row) === "likely_non_auction" ? <><strong>Likely regular sale (not confirmed).</strong> A listing contact is named. Check the sale type and full price before making an offer.</> : <>Reported sale type: {row.acquisition_evidence?.auction_screen?.observation ?? "Source reported."}</>}{row.acquisition_evidence?.auction_screen?.checked_on && <> · Reviewed {row.acquisition_evidence.auction_screen.checked_on}</>}{safeListingLink(row.acquisition_evidence?.auction_screen?.source) && <> · <a href={safeListingLink(row.acquisition_evidence?.auction_screen?.source)!} target="_blank" rel="noreferrer">Sale terms source</a></>}</p>
    {Boolean(row.listing_anomalies?.length) && <p className="wholesale-warning">{row.listing_anomalies?.join(" · ")}</p>}
    {evidenceQuality(row) === "weak" && <p className="wholesale-warning">Not enough similar sales. Check the possible resale price before making an offer.</p>}
    <div className="scanner-card-actions">{children}</div>
    <DealRescueEvidence row={row} result={result} assumptions={assumptions} minimum={minimum} maximum={maximum} exclusions={exclusions} technical={technical}/>
    <div className="facts-card">
      <strong>{conditionLabel(row)}</strong>
      <p className="scanner-muted">{row.acquisition_evidence?.remarks_available ? "Listing statements only, not AI observations or a physical inspection." : "The listing data supplied no usable descriptive remarks. The feed does not include listing photos."}</p>
      {onReviewCondition && <label className="wholesale-field"><span>Your own condition review (optional)</span>
        <select value={reviewedCondition ?? ""} onChange={event => onReviewCondition((event.target.value || undefined) as ReviewedCondition | undefined)}>
          <option value="">Not reviewed / clear</option><option value="repair">Repairs needed</option>
          <option value="renovated">Renovated or move-in ready</option><option value="unknown">Unknown after review</option>
        </select>
        <small>After checking the original listing or permitted photos, record your own review. Kept in this search session, not a source claim or AI conclusion.</small>
      </label>}
      {reviewedCondition && <p><strong>User review:</strong> {reviewedCondition === "repair" ? "Repairs needed" : reviewedCondition === "renovated" ? "Renovated or move-in ready" : "Unknown after review"} · used for sorting and condition filters only.</p>}
      {!!row.listing_condition_evidence?.claims.length && <details><summary>What the listing says about condition</summary>
        <ul>{row.listing_condition_evidence.claims.map((claim, index) => <li key={index}>{claim.source}: “{claim.observation}”</li>)}</ul>
      </details>}
    </div>
    <div className="scanner-price-line">
      <div><span>Similar sold homes</span><strong className="wholesale-capitalize">{evidenceQuality(row)}
        {row.comparable_evidence_score != null && ` · ${row.comparable_evidence_score}/100`}</strong></div>
    </div>
    <p><strong>{motivation.signals.length ? "Signs the seller may negotiate" : "No clear signs the seller may negotiate"}</strong>{motivation.signals.length ? " · " + motivation.signals.map(signal => signal.label).join(" · ") : ""}</p>
    {motivation.signals.length > 0 && <details open={technical}><summary>Why the seller might negotiate{technical ? ` (${motivation.score}/100 evidence points)` : ""}</summary>
      <ul>{motivation.signals.map(signal => <li key={signal.label}>{signal.label} · {signal.source} · {signal.observation}</li>)}</ul>
      <p className="scanner-muted">Points summarize listing evidence, not the seller's intent or probability of accepting a price.</p></details>}
    {listed && <details><summary>What if you pay the asking price?</summary>
      <p>Estimated profit at the asking price: {usd(row.net_assignment_at_asking_proxy)}.</p>{technical && <p>Lower-value estimate: {usd(row.downside_net)}</p>}</details>}
    {technical ? <dl className="scanner-card-metrics">{metrics.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl> :
      <details><summary>Estimated home value and offer price</summary>
        <dl className="scanner-card-metrics">{metrics.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl></details>}
    {row.rehab_scenarios && <p className="scanner-muted">{row.rehab_estimate_evidence ? "Estimated repair costs" : "Repair budget estimate"} · {usd(row.rehab_scenarios.optimistic)}–{usd(row.rehab_scenarios.conservative)}</p>}
    {row.rehab_estimate_evidence ? <>
      <RepairEvidenceOverview evidence={row.rehab_estimate_evidence} allowance={row.rehab_assumption??row.rehab_scenarios?.central}/>
      <details><summary>Why this repair estimate?</summary><RepairSourceExplanation evidence={row.rehab_estimate_evidence} allowance={row.rehab_assumption??row.rehab_scenarios?.central} technical={technical} /></details>
    </> : <p className="scanner-muted">{assumptions.auto_repair?"Automatic repair evidence details are unavailable for this saved snapshot.":"Uses the entered general repair budget, not property-specific pricing."} Condition and actual costs remain unverified.</p>}
    <details open={technical}>
      <summary>What to check before making an offer</summary>
      <ul>{acquisition.reasons.map(reason => <li key={reason}>{reason}</li>)}</ul>
      {row.acquisition_evidence?.provider_listing_type && <p>RentCast listing type · {row.acquisition_evidence.provider_listing_type}</p>}
      {acquisition.verification && <p className="wholesale-warning">Check the listing before making an offer.</p>}
      {row.acquisition_evidence?.transactions.map((item, index) =>
        <p key={index}>{item.source} · {item.certainty} · {item.observation}</p>)}
      {row.acquisition_evidence?.indicators.map((item, index) =>
        <p key={index}>{item.source} · {item.observation}</p>)}
      {!row.acquisition_evidence?.remarks_available && <p>No listing description available.</p>}
      {!row.acquisition_evidence?.price_history_available && <p>Usable listing price history unavailable.</p>}
      <p>{acquisition.nextAction}</p>
    </details>
    {diagnostic && <div>
      {technical && <p><strong>At-ask central scenario: {diagnostic.classification}</strong> · Target {optimizationMoney(diagnostic.target)} · Shortfall {optimizationShortfall(diagnostic.criteria.net_income?.shortfall)}</p>}
      <details open={technical}>
        <summary>What could make this deal work?</summary>
        {technical ? <>
          <p>Projected net {optimizationMoney(diagnostic.criteria.net_income?.current)}. {diagnostic.next_action}</p>
          <OptimizationDetails diagnostic={diagnostic} />
        </> : <SimpleDealGuidance diagnostic={diagnostic} asking={row.asking_price} />}
        <p className="scanner-muted">Check the home's condition, estimated resale price and sale terms before making an offer.</p>
      </details>
    </div>}
    <details open={technical}>
      <summary>Similar sold homes and deal costs · {row.sold_comp_count} homes</summary>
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
  </article>;
}

export default function WholesaleScanner() {
  const { role, organizationId } = useAuth();
  const [market, setMarket] = useWholesaleMarket();
  const { city, state, inputs, result, lastAssumptions, workspaces, budget, filters, resultsScroll,
    acquisitionView, exclusions, minimumPrice, technicalView } = market;
  const validPriceBounds = validSearchBounds(minimumPrice, inputs.max_price);
  const validLocation = validSearchLocation(city, state);
  const snapshotScope=result?scannerSnapshotScope(result,lastAssumptions,inputs,city,state,minimumPrice,market.lastMinimumPrice):null;
  const minForResults=snapshotScope?.minimum??minimumPrice;
  const maxForResults=snapshotScope?.maximum??lastAssumptions.max_price;
  const [formRevision, setFormRevision] = useState(0);
  const [formError, setFormError] = useState("");
  const [scrollAfterSearch, setScrollAfterSearch] = useState(false);
  const resultsRef = useRef<HTMLDivElement>(null);
  function resetSearch(search?: RecentSearch) {
    setMarket(current => prepareSearch(current, search));
    setAllowLive(false);
    setError("");
    setFormRevision(i => i + 1);
    setFormError("");
  }
  function primaryInput(key: "max_price" | typeof primaryFinancialInputs[number]) {
    return <label className="wholesale-field" key={key} data-search-field={key === "max_price" ? "maximum" : undefined}><span>{labels[key]}</span>
      <FormattedNumberInput required={key === "max_price"} disabled={busy} min={key === "max_price" ? 1 : 0} max={100000000}
        emptyWhenZero={key === "target_fee" || key === "max_price"} placeholder={key === "target_fee" ? "Any profit" : key === "max_price" ? "Enter your maximum" : undefined} value={inputs[key] ?? 0} onValueChange={value =>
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
  useEffect(()=>setAllowLive(false),[city,state,inputs.property_type]);
  const [cacheInventory, setCacheInventory] = useState<CachedMarket[] | null>(null);
  const [cacheError, setCacheError] = useState(false);
  const [cacheRefresh, setCacheRefresh] = useState(0);
  const cachedMarket = findCachedMarket(cacheInventory, city, state, inputs.property_type ?? "Single Family");
  const partialCache = cachedMarket !== null && !completeCache(cachedMarket);
  const cacheAllowsLive = liveCacheAllowed(cacheInventory, cachedMarket, validLocation);
  function refreshCacheInventory() {
    setCacheInventory(null);
    setCacheError(false);
    setAllowLive(false);
    setCacheRefresh(value => value + 1);
  }
  const route = useMatch(analysisPattern);
  const savedRoute = useMatch(savedAnalysisPattern);
  const showingAnalysis = Boolean(route || savedRoute);
  const personalRemaining = budget?.live_searches_remaining;
  const searchAllowed = budget?.scan_allowed !== false;
  const allowedLive = budget !== null && budget.live_enabled && budget.remaining > 0 && personalRemaining !== 0 && cacheAllowsLive;
  const liveMode = allowedLive && allowLive;
  const editable = canManageAcquisition(role);

  useLayoutEffect(() => {
    if (!showingAnalysis && resultsScroll != null) {
      window.scrollTo(0, resultsScroll);
      setMarket(current => ({ ...current, resultsScroll: null }));
    }
  }, [showingAnalysis, resultsScroll, setMarket]);

  useLayoutEffect(() => {
    // Only a completed, deliberately submitted search requests this scroll.
    // Existing result snapshots and returning from detail views preserve their prior position.
    if (showingAnalysis || busy || !scrollAfterSearch || !result || !resultsRef.current) return;
    const target = resultsRef.current;
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    target.focus({ preventScroll: true });
    target.scrollIntoView({ block: "start", behavior: reducedMotion ? "instant" : "smooth" });
    setScrollAfterSearch(false);
  }, [showingAnalysis, busy, scrollAfterSearch, result]);

  useEffect(() => {
    if (budget !== null || showingAnalysis) return;
    let active = true;
    void api.get<Budget>("/wholesale-scanner/status").then(updated => {
      if (active) setMarket(current => ({ ...current, budget: updated }));
    }, () => { if (active) setBudgetError("Unable to check the budget. Retry before live discovery."); });
    return () => { active = false; };
  }, [budget, showingAnalysis, setMarket]);

  useEffect(() => {
    if (showingAnalysis) return;
    let active = true;
    void api.get<unknown>("/wholesale-scanner/cached-markets").then(value => {
      if (!active) return;
      if (!validCacheInventory(value)) { setCacheInventory(null); setCacheError(true); return; }
      setCacheInventory(value.markets);
      setCacheError(false);
    }, () => { if (active) { setCacheInventory(null); setCacheError(true); } });
    return () => { active = false; };
  }, [cacheRefresh, organizationId, showingAnalysis]);

  function filter<K extends keyof MarketFilters>(key: K, value: MarketFilters[K]) {
    setMarket(current => ({ ...current, page: 0, filters: { ...current.filters, [key]: value } }));
  }

  function submitSearch(form: HTMLFormElement) {
    if (busy || !searchAllowed) return;
    const issue = scannerSearchIssue(city, state, minimumPrice, inputs.max_price);
    if (issue) {
      setFormError(issue.message);
      const field = form.querySelector<HTMLElement>(`[data-search-field="${issue.field}"] input`);
      if (field) focusScannerField(field);
      return;
    }
    // Native validity still protects optional/technical inputs and incomplete numeric drafts,
    // even where a numeric model previously held a valid number.
    const invalid = form.querySelector<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>("input:invalid,select:invalid,textarea:invalid");
    if (invalid) {
      const label = invalid.closest("label")?.querySelector("span")?.textContent?.trim()
        || invalid.getAttribute("aria-label") || invalid.closest("label")?.textContent?.trim() || "Search settings";
      setFormError(`${label}: ${invalid.validationMessage || "Enter a valid value."}`);
      focusScannerField(invalid);
      return;
    }
    if (partialCache) {
      setFormError("This market has only partial saved data. Choose a complete cached market to run the search.");
      return;
    }
    setFormError("");
    void scan();
  }

  async function scan() {
    if (busy || !validLocation || !validPriceBounds || !searchAllowed || partialCache) return;
    if (liveMode && !window.confirm("Authorize up to 2 RentCast requests for " + city.trim() + ", " +
      state.toUpperCase() + " (" + (inputs.property_type ?? "Single Family") + ")? Cached data will be reused when available." +
      (personalRemaining === 1 ? " This uses your one authorized live search, even if the search fails or uses cached data." : ""))) return;

    const assumptions = scanAssumptions(inputs);
    setAllowLive(false);
    setScrollAfterSearch(false);
    setBusy(true);
    setError("");
    try {
      const response = await api.post<ScanResult>("/wholesale-scanner/scan", {
        city: cachedMarket?.city ?? city.trim(), state: state.trim().toUpperCase(), allow_live: liveMode, ...assumptions,
      });
      setInvestmentInputs({});
      setScrollAfterSearch(true);
      setSaleReviewPage(0);
      setOtherSalePageIndex(0);
      setMarket(current => ({
        ...current, result: response, budget: response.budget, page: 0,
        recentSearches: rememberSearch(current.recentSearches, { city: response.city ?? city, state, minimum: minimumPrice,
          maximum: inputs.max_price, propertyType: inputs.property_type ?? "Single Family", target: inputs.target_fee }),
        workspaces: {}, lastAssumptions: response.underwriting_inputs ?? assumptions, lastMinimumPrice: minimumPrice,
        filters: { ...newWholesaleScanFilters }, acquisitionView: "all",
      }));
    } catch (failure) {
      setError(failure instanceof ApiError && failure.status === 409 && !liveMode && !cachedMarket
        ? "This market has no complete cached snapshot. Search a city that has existing cached data."
        : failure instanceof Error ? failure.message : "Market search failed.");
    } finally {
      if (liveMode) { refreshCacheInventory(); await checkBudget(); }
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

  function saveAction(row: Deal, currentMarket: ScanResult, continueOnSave = false) {
    const id = row.property_id;
    return editable && id ? <SaveWholesaleOpportunity continueOnSave={continueOnSave} row={row} market={currentMarket}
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
      <h1>Listing not eligible for analysis</h1><p>{auctionStatus(row) === "auction" ? "Auction or bid-based listing excluded." : auctionStatus(row) === "unavailable" ? "Listing is off market or unavailable. Confirm it is listed for sale again." : "Non-auction sale terms have not been established."}</p>
      <Link to={scannerPath}>Return to market scanner</Link>
    </main>;
    const id = row.property_id;
    return <WholesalePropertyAnalysis key={id} row={row} market={result} actions={saveAction(row, result, true)} exclusions={exclusions}
      crmPropertyId={editable ? market.saved[id]?.property_id : undefined}
      assumptions={lastAssumptions} comps={selectedComparables(result, row)} notes={workspaces[id]}
      updateNotes={update => setMarket(current => ({
        ...current, workspaces: { ...current.workspaces, [id]: update(current.workspaces[id] ?? {}) },
      }))} />;
  }

  const matchScreen = screenFinancialMatches(result?.rows ?? [], minForResults,
    maxForResults, lastAssumptions.target_fee, exclusions, lastAssumptions.strategy?.mode);
  const matchingRows = matchScreen.rows;
  const marketListings = researchResult ? (result?.research_rows ?? []) : (result?.rows ?? []);
  const auctionExcluded = marketListings.filter(row => auctionStatus(row) === "auction");
  const availabilityExcluded = marketListings.filter(row => auctionStatus(row) === "unavailable");
  const staleListings=marketListings.filter(row=>listingFreshness(row.listing_last_seen_at).stale).length;
  const pendingSaleTerms = marketListings.filter(row => auctionStatus(row) === "unverified");
  const likelySales = marketListings.filter(row => auctionStatus(row) === "likely_non_auction");
  const verifiedResearch = (result?.research_rows ?? []).filter(isScreenableSale);
  const saleReviewQueue = prioritizeSaleVerification(result?.rows ?? [], minForResults,
    maxForResults, lastAssumptions.target_fee, exclusions, lastAssumptions.strategy?.mode);
  const reviewedSalePage = resultPage(saleReviewQueue.priority, saleReviewPage, 12);
  const otherPendingSaleTerms = researchResult ? pendingSaleTerms : saleReviewQueue.remaining;
  const otherSalePage = resultPage(otherPendingSaleTerms, otherSalePageIndex, 12);
  const scoped = acquisitionResults(matchingRows, minForResults, maxForResults, exclusions, acquisitionView);
  const counts = acquisitionCounts(matchingRows, minForResults, maxForResults, exclusions);
  const reviewedCondition = (row: Deal) => row.property_id ? workspaces[row.property_id]?.reviewedCondition : undefined;
  const visible = rankByMatch(selectOpportunities(scoped, filters, exclusions, reviewedCondition), matchScreen.matches);
  const page = resultPage(visible, market.page);
  const mode = resultState(result, busy, error, visible.length);

  return <main className="acquisition-workspace wholesale-workspace professional-scanner">
    <Link className="scanner-back" to="/">← Dashboard</Link>
    <header className="workspace-header">
      <div>
        <p className="scanner-kicker">Market intelligence / Discover</p>
        <h1>Find properties</h1>
        <p>Find homes for sale, see how much you might make, and save promising deals.</p>
      </div>
      <div className="scanner-card-actions">
        <WholesaleViewToggle />
        <Link className="scanner-primary" to={marketDiscoveryPath}>Find cities</Link>
        <Link className="scanner-back" to={savedOpportunitiesPath}>Saved deals</Link>
        <Link className="scanner-back" to="/properties">Track deals →</Link>
      </div>
    </header>

    <div className="scanner-discovery-grid">
      <section className="command-card" aria-labelledby="market-search-title">
        <p className="scanner-kicker">Step 2 / Search for properties</p>
        <h2 id="market-search-title">Where do you want to search?</h2>
        {market.recentSearches.length > 0 && <details className="wholesale-details">
          <summary>Recent searches ({market.recentSearches.length})</summary>
          <p className="scanner-muted">Choose a previous search to fill its location, property type, price range and profit goal. No search starts automatically. History is saved on this browser for your account and workspace.</p>
          <div className="scanner-card-actions">{market.recentSearches.map((search, index) =>
            <button type="button" className="wholesale-button" key={index} disabled={busy} onClick={() => resetSearch(search)}>
              {search.city}, {search.state} · {search.minimum > 0 ? usd(search.minimum) + "–" : "Up to "}{usd(search.maximum)} · {search.propertyType}{search.target !== undefined && <> · Goal {search.target > 0 ? usd(search.target) : "Any positive profit"}</>}
            </button>)}</div>
          <button type="button" className="wholesale-button" disabled={busy} onClick={() => setMarket(current => ({...current, recentSearches: []}))}>Clear recent searches</button>
        </details>}
        {cacheInventory === null ? <div className="scanner-card-actions"><p className="scanner-muted" role="status">{cacheError ? "Could not verify cached markets. Live search is disabled until the cache can be checked." : "Checking cached markets. Live search is off until the check finishes."}</p>
          {cacheError && <button type="button" className="wholesale-button" disabled={busy} onClick={refreshCacheInventory}>Retry cache check</button>}</div> :
          <label className="wholesale-field"><span>Cached markets and property types</span>
            <select value="" disabled={busy || cacheInventory.length === 0} onChange={event => {
              const choice = cacheInventory[Number(event.target.value)];
              if (!choice || event.target.value === "") return;
              setMarket(current => ({...current, city: choice.city, state: choice.state,
                inputs: {...current.inputs, property_type: choice.property_type}, page: 0, resultsScroll: null}));
              setAllowLive(false); setError(""); setFormRevision(i => i + 1); setFormError("");
            }}>
              <option value="">{cacheInventory.length ? "Choose a cached market" : "No cached markets found"}</option>
              {cacheInventory.map((row,index) => <option value={index} key={JSON.stringify([row.city,row.state,row.property_type])}>
                {row.city}, {row.state} · {row.property_type} · {completeCache(row) ? "Cached" : "Partial cache"}
              </option>)}
            </select>
            <small>Availability reflects stored listing and sale-record pages, which may be empty or out of date. No credits are used to check.</small>
          </label>}
        <form key={formRevision} noValidate onChange={() => formError && setFormError("")} onSubmit={event => { event.preventDefault(); submitSearch(event.currentTarget); }}>
          <div className="scanner-search-fields scanner-compact-search">
            <div className="scanner-location-pair">
            <label className="wholesale-field" data-search-field="city"><span>City</span><input required maxLength={100} disabled={busy} placeholder="Enter city" value={city}
              onChange={event => { const value = event.target.value; setAllowLive(false); setMarket(current => ({ ...current, city: value })); }} /></label>
            <label className="wholesale-field" data-search-field="state"><span>State</span><input required disabled={busy} pattern="[A-Za-z]{2}" maxLength={2} placeholder="e.g. CA" value={state}
              onChange={event => { const value = event.target.value.toUpperCase(); setAllowLive(false); setMarket(current => ({ ...current, state: value })); }} /></label>
            </div>
            {primaryInput("max_price")}
            {!researchMode && primaryFinancialInputs.map(primaryInput)}
            <label className="wholesale-field"><span>Property type</span>
              <select disabled={busy} value={inputs.property_type ?? "Single Family"} onChange={event => {
                const property_type = event.target.value as ProviderPropertyType;
                setAllowLive(false);
                setMarket(current => ({ ...current, inputs: { ...current.inputs, property_type }, page: 0 }));
              }}>
                {providerPropertyTypes.map(type => <option key={type} value={type}>{type === "Multi-Family" ? "Multi-Family (2–4 units)" : type === "Apartment" ? "Apartment (5+ units) · research only" : type === "Land" ? "Vacant land · research only" : type}</option>)}
              </select>
            </label>
              <label className="wholesale-field" data-search-field="minimum"><span>Minimum asking price ($)</span>
                <FormattedNumberInput disabled={busy} min={0} max={maximumSearchPrice} value={minimumPrice} emptyWhenZero
                  placeholder="No minimum" onValueChange={value =>
                    setMarket(current => ({ ...current, page: 0, minimumPrice: value ?? 0 }))
                  } />
              </label>
          </div>
          {validLocation && cacheInventory !== null && <p role="status" className="scanner-muted">
            {cachedMarket ? <>
              <strong>{partialCache ? "Partial cache — live search blocked." : "Already cached — search without credits."}</strong>{" "}
              Listings: {cachedMarket.listing_cached ? "stored " + cacheDate(cachedMarket.listing_fetched) : "missing"}.
              Sale records: {cachedMarket.sales_cached ? " stored " + cacheDate(cachedMarket.sales_fetched) : " missing"}.
              {partialCache ? " Both pages are needed to evaluate this market; choose a complete cached market instead." : " Search the stored listings without using credits. This does not update availability."}
            </> : <>No stored listing or sale-record page for this exact city, state and property type. A live search is possible only if allowed and explicitly confirmed.</>}
          </p>}
          {formError && <p role="alert" className="scanner-error">{formError}</p>}
          <div className="scanner-search-controls">
            <button type="submit" className="scanner-primary" disabled={busy || !searchAllowed}>
              {busy ? "Searching…" : liveMode ? "Search for new listings" : "Search saved listings (no credits)"}
            </button>
            <label className="scanner-live"><input type="checkbox" checked={liveMode} disabled={busy || !allowedLive}
              onChange={event => setAllowLive(event.target.checked)} /> Allow a live search (may use credits)</label>
          </div>
          <p className="scanner-muted">Search one property type at a time. For office, retail, industrial or mixed-use buildings, use Add a property with information you are allowed to use.</p>
          {researchMode && <p className="scanner-muted">Research-only discovery: pricing, source and parcel or building facts; no residential repair, inferred resale value, net income or financial rankings. Verify zoning, access, utilities or rental income and operating expenses independently.</p>}
          {!researchMode && <>
          <p className="scanner-muted">See deals that could earn at least half your profit goal using cautious estimates. For example, a $10,000 goal can show deals estimated to earn $5,000 or more. Leave your goal blank to see any qualifying positive profit. Auctions are excluded and unclear sale terms are set aside. A match is not a chance of success.</p>
          <details className="wholesale-details"><summary>New to wholesaling?</summary><p>Negotiate a price with a seller, then find a buyer to take over the contract for a fee, if the contract and local rules allow it. Both you and the buyer need room to make money.</p></details>
          <details className="wholesale-details"><summary>Repair budget · {inputs.auto_repair ? "Estimated for you" : "Enter your own"}</summary>
            <label><input type="checkbox" checked={Boolean(inputs.auto_repair)} disabled={busy}
              onChange={event => { const auto_repair = event.target.checked; setMarket(current => ({ ...current, inputs: { ...current.inputs, auto_repair } })); }} /> Estimate for each property automatically</label>
            {inputs.auto_repair ? <p className="scanner-muted">We estimate basic repairs using the size, bathrooms and local costs. We have not inspected the home. This does not spend search credits.</p> :
              <label className="wholesale-field"><span>{labels.repair}</span>
                <FormattedNumberInput required disabled={busy} min={0} max={100000000} value={inputs.repair}
                  onValueChange={value => setMarket(current => ({ ...current, inputs: { ...current.inputs, repair: value ?? 0 } }))} />
              </label>}
          </details>
          <details className="wholesale-details" open={technicalView}><summary>How the deal should work</summary>
            <StrategyControls value={inputs.strategy} disabled={busy} onChange={strategy =>
              setMarket(current => ({ ...current, inputs: { ...current.inputs, strategy } }))} />
          </details>
          <details className="wholesale-details"><summary>Types of sales to avoid</summary>
            <p>Choose which types of sales to leave out. Unchecking one does not make it a confirmed deal. Auctions and contracts that cannot be transferred to another buyer are always excluded.</p>
            <div className="wholesale-fields">{(Object.entries(exclusionOptions) as [Exclusion, string][]).map(([key, label]) =>
              <label key={key}><input type="checkbox" checked={key === "auction" || exclusions.includes(key)} disabled={key === "auction"} onChange={event => {
                const checked = event.target.checked;
                setMarket(current => ({ ...current, page: 0, exclusions: checked
                  ? [...current.exclusions, key] : current.exclusions.filter(value => value !== key) }));
              }} /> {label}</label>)}</div>
          </details>
          <details className="wholesale-details"><summary>Deal cost settings · buyer extra-cost buffer {inputs.buyer_contingency_rate ?? 0}%</summary>
            <p className="scanner-muted">The buyer gets an extra buffer for unexpected costs, except the purchase price. It is added on top of any repair buffer. Your own expenses are optional, not a fee charged by this website. Buyer costs reduce the buyer’s profit, not yours. Use Technical view to change those costs.</p>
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
          {personalRemaining != null && <p className="scanner-muted" role="status">{personalRemaining === 1
            ? "Your allowance: one live market search (up to two provider requests)."
            : "Your live search allowance is exhausted or not enabled. Cached searches remain available if permitted."}</p>}
          {!searchAllowed && <p className="scanner-muted">Market searches have not been enabled for your account.</p>}
          <p className="scanner-muted">{liveMode ? "Confirm before searching. Up to two listing-data requests may be used." :
            cachedMarket ? "Live search stays off for markets with any stored page." : !cacheAllowsLive ? "Live search is off until the cache check confirms this is an uncached market." : !allowedLive ? "New searches are unavailable until your search allowance is confirmed. You can still search saved listings." : "Saved listings use no credits. A live search fetches missing listings or sales data."}</p>
        </form>
        {searchAllowed && <MarketWatchlists current={{city,state,minimum:minimumPrice,maximum:inputs.max_price,
          propertyType:inputs.property_type??"Single Family",target:inputs.target_fee}} disabled={busy} load={resetSearch} onAttemptComplete={()=>{refreshCacheInventory();void checkBudget();}}/>}
        {error && <p className="scanner-error" role="alert">{error}</p>}
        <p className="scanner-muted" role="status">{busy ? "Searching market…" : error ? "Search unsuccessful." : result ? (researchResult ? `Last search: ${result.research_rows?.length ?? 0} research listings found.` : `Last search: ${result.screened} properties screened.`) : ""}</p>
      </section>
      <aside className="command-card scanner-budget scanner-budget-compact" aria-label="Search credits">
        <details>
          <summary><span>Search credits</span>{budget ? <span className="scanner-credit-count"> · {budget.remaining} data requests left</span> : " · Checking allowance"}</summary>
          {budget ? <>
            <progress className="scanner-allowance" aria-label="Remaining listing-data requests" max={budget.cap} value={budget.remaining}/>
            <p className="scanner-muted">{budget.reserved} of {budget.cap} reserved · {budget.live_enabled ? "Live search available" : "Live search off"}</p>
          </> : <p>Checking your remaining allowance. Live mode stays off until the budget is known.</p>}
          <button type="button" className="wholesale-button" disabled={busy || budgetBusy} onClick={() => void checkBudget()}>
            {budgetBusy ? "Checking…" : "Check search credits"}
          </button>
          {budgetError && <p role="alert" className="scanner-error">{budgetError}</p>}
        </details>
      </aside>
    </div>

    {result && snapshotScope ? <>
      <div ref={resultsRef} tabIndex={-1} className="scanner-result-anchor" role="region" aria-label="Search results">
      <section className="command-card scanner-snapshot-scope" aria-label="Displayed search scope">
        <p className="scanner-kicker">Previously evaluated listing snapshot</p>
        <h2>{[snapshotScope.city,snapshotScope.state].filter(Boolean).join(", ")||"Previous market (location unknown)"} · {snapshotScope.propertyType}</h2>
        <p><strong>Saved listings only:</strong> {freshnessDate(result.cache_freshness?.["listings/sale"])} · {result.screened} properties screened. This is not a live inventory or a city ranking.</p>
        <p className="scanner-muted">{auctionExcluded.length} auction/bid exclusions · {availabilityExcluded.length} unavailable exclusions · {pendingSaleTerms.length} held for sale terms · {staleListings} old or unknown listing dates across this snapshot (may overlap).</p>
        {!researchResult&&<p>Profit goal used: {snapshotScope.target>0?usd(snapshotScope.target):"Any positive profit"} · Asking-price ceiling already screened: {usd(snapshotScope.appliedMaximum)}.</p>}
        <p>Displayed price filter: {snapshotScope.minimum>snapshotScope.maximum?"No overlap with the previously screened price range":usd(snapshotScope.minimum)+" to "+usd(snapshotScope.maximum)}.</p>
        {!snapshotScope.sameScope&&<p className="wholesale-warning" role="status"><strong>New location or property type is only prepared.</strong> The prior results below keep their original price range and assumptions. Run a search to see properties in the prepared market.</p>}
        {snapshotScope.sameScope&&!snapshotScope.validBounds&&<p className="wholesale-warning">The edited price range is incomplete or invalid. Previous results retain the original bounds.</p>}
        {snapshotScope.expandedBudget&&<p className="wholesale-warning">Your new maximum exceeds what was screened. Search saved listings again to include higher-priced homes, without using credits when the market is cached.</p>}
        {snapshotScope.costsChanged&&!researchResult&&<p className="wholesale-warning" role="status"><strong>New profit goal or deal costs are not applied yet.</strong> Estimates still use the previous search settings. Search saved listings again to recalculate; no credits are used for a complete cached market.</p>}
        <p className="scanner-muted">Address, condition, sorting and narrower price filters update this snapshot immediately without credits. They do not discover new listings or verify current availability.</p>
      </section>
      <MarketSummary result={result} technical={technicalView} />
      <details id="scanner-sale-review" className="command-card scanner-collapsible" aria-label="Listing availability and sale type" open={technicalView}>
        <summary>Listing availability and sale type{saleReviewQueue.priority.length > 0 ? ` · ${saleReviewQueue.priority.length} priority ${saleReviewQueue.priority.length === 1 ? "check" : "checks"}` : ""}</summary>
        <p>{auctionExcluded.length} auction or suspected bid listings excluded · {availabilityExcluded.length} unavailable listings excluded · {likelySales.length} likely regular sales · {pendingSaleTerms.length} held for missing sale evidence.</p>
        <p className="scanner-muted">If a listing names an agent, real estate company or owner and has no auction, foreclosure or price warnings, it may be a regular sale. Check the current listing status, sale type and full price before making an offer.</p>
        {availabilityExcluded.length > 0 && <details><summary>Unavailable listings excluded ({availabilityExcluded.length})</summary><ul>{availabilityExcluded.map(row => <li key={row.property_id ?? row.address}>{row.address} — Unavailable / excluded. {row.acquisition_evidence?.auction_screen?.status==="unavailable"?row.acquisition_evidence.auction_screen.observation:"The current stored status reports the listing unavailable. Older sale-type observations do not override this."}{safeListingLink(row.acquisition_evidence?.auction_screen?.source) && <> <a target="_blank" rel="noreferrer" href={safeListingLink(row.acquisition_evidence?.auction_screen?.source)!}>Source</a></>}</li>)}</ul></details>}
        {auctionExcluded.length > 0 && <details><summary>Excluded auction evidence ({auctionExcluded.length})</summary><ul>{auctionExcluded.map(row => <li key={row.property_id ?? row.address}>{row.address} — Auction or bid evidence / excluded. {row.acquisition_evidence?.auction_screen?.status==="auction"?row.acquisition_evidence.auction_screen.observation:"Auction indicators conflict with the stored sale description. Do not treat the advertised amount as an ordinary asking price."}{safeListingLink(row.acquisition_evidence?.auction_screen?.source) && <> <a target="_blank" rel="noreferrer" href={safeListingLink(row.acquisition_evidence?.auction_screen?.source)!}>Source</a></>}</li>)}</ul></details>}
        {!researchResult && pendingSaleTerms.length > 0 && <>
          <p role="status"><strong>{saleReviewQueue.priority.length} priority checks</strong> of {pendingSaleTerms.length} listings awaiting sale terms. These would pass the current financial and transaction screen <em>if</em> the cached advertised amount is confirmed as a genuine asking price.</p>
          {saleReviewQueue.priority.length > 0 && role === "owner" && <p className="scanner-muted" role="status">
            {exa.error || (exa.budget?.enabled ? `Independent source searches: ${exa.budget.remaining ?? 0} of ${exa.budget.cap} remaining this UTC month. Uses a separate allowance; no RentCast credits.` : exa.budget ? "Independent source research is not connected or enabled yet." : "Checking independent source allowance…")}
          </p>}
          {saleReviewQueue.priority.length > 0 && <section aria-label="Promising deals to check first">
            <h3>Promising deals to check first ({saleReviewQueue.priority.length})</h3>
            <p className="scanner-muted">These may be profitable, but we have not confirmed the sale details. The price could be old or an auction bid. Known auctions are excluded.</p>
            <ExaPriorityResearch key={JSON.stringify([organizationId, result.city, result.state, result.screened_at])}
              candidates={reviewedSalePage.items} offset={reviewedSalePage.page * 12} market={result}
              exaBudget={role === "owner" ? exa.budget : null} onBudget={exa.setBudget} />
            {reviewedSalePage.count > 1 && <nav className="scanner-pages"><button type="button" disabled={reviewedSalePage.page === 0} onClick={() => setSaleReviewPage(reviewedSalePage.page - 1)}>Previous</button><span>Page {reviewedSalePage.page + 1} of {reviewedSalePage.count}</span><button type="button" disabled={reviewedSalePage.page + 1 === reviewedSalePage.count} onClick={() => setSaleReviewPage(reviewedSalePage.page + 1)}>Next</button></nav>}
          </section>}
        </>}
        {otherPendingSaleTerms.length > 0 && <details><summary>{researchResult ? "Listings needing a sale-type check" : "Other listings needing a sale-type check"} ({otherPendingSaleTerms.length})</summary>
          <p>These listings are not eligible deals. {researchResult ? "They have not been financially evaluated." : "They also do not currently pass the conditional financial screen, so start with priority checks instead."} Missing sale terms cannot be cleared by changing financial or eligibility filters.</p>
          <ul>{otherSalePage.items.map(row => {const link = safeListingLink(row.acquisition_evidence?.auction_screen?.source) ?? safeListingLink(row.listing_source_url) ?? safeListingLink(row.listing_search_url); return <li key={row.property_id ?? row.address}>{row.address}{row.acquisition_evidence?.auction_screen?.source && <small> · {["non_auction_reported","likely_non_auction"].includes(row.acquisition_evidence.auction_screen.status)?"Prior positive sale-method review is not usable now; confirm current terms.":row.acquisition_evidence.auction_screen.observation}</small>}{link && <> · <a href={link} target="_blank" rel="noreferrer">Check listing terms</a></>}</li>;})}</ul>
          {otherSalePage.count > 1 && <nav className="scanner-pages"><button type="button" disabled={otherSalePage.page === 0} onClick={() => setOtherSalePageIndex(otherSalePage.page - 1)}>Previous</button><span>Page {otherSalePage.page + 1} of {otherSalePage.count}</span><button type="button" disabled={otherSalePage.page + 1 === otherSalePage.count} onClick={() => setOtherSalePageIndex(otherSalePage.page + 1)}>Next</button></nav>}
        </details>}
      </details>
      {!researchResult && <div className="command-card"><label className="wholesale-field"><span>How do you want to make money?</span><select value={strategyView} onChange={event => setStrategyView(event.target.value as "wholesale" | InvestmentStrategy)}><option value="wholesale">Wholesaling</option>{Object.entries(investmentStrategies).map(([key, label]) => <option key={key} value={key}>{plainDealLabel(label)}</option>)}</select></label></div>}
      {researchResult ? <section className="scanner-results" aria-labelledby="research-results">
        <div className="scanner-section-heading"><h2 id="research-results">Listings to research (not scored)</h2></div>
        <p>These listings have not been evaluated for profitability. The available data does not establish land development potential or apartment income and operating expenses. No house-repair or resale assumptions are applied.</p>
        <div className="scanner-cards">{verifiedResearch.filter(row => row.asking_price >= minForResults && row.asking_price <= maxForResults).map(row => {
          return <article className="command-card" key={row.property_id}>
            <p className="scanner-kicker">{row.property_type} · Research only</p><h3>{row.address}</h3>
            <p>Asking {usd(row.asking_price)} · {row.days_on_market ?? "Unknown"} days on market</p>
            {row.property_type === "Land" ? <p>Lot size: {row.lot_size ? `${row.lot_size.toLocaleString()} sq ft (${(row.lot_size / 43560).toFixed(2)} acres)` : "Unavailable"} · {row.lot_size ? `${(row.asking_price / row.lot_size).toFixed(2)} dollars per lot sq ft asking` : "No per-area asking price"}</p>
              : <p>Building size: {row.sqft ? `${row.sqft.toLocaleString()} sq ft` : "Unavailable"}</p>}
            <p className={listingFreshness(row.listing_last_seen_at).stale?"wholesale-warning":"scanner-muted"}>{listingFreshness(row.listing_last_seen_at).label} · Cached listing, current availability not confirmed.</p>
            <ListingPhotoAvailability row={row} />
          </article>;
        })}</div>
        {!verifiedResearch.some(row => row.asking_price >= minForResults && row.asking_price <= maxForResults) && <p className="command-card" role="status">No research listings fit these price bounds in the cached snapshot.</p>}
      </section> : strategyView !== "wholesale" ? <InvestmentStrategyWorkspace
        key={JSON.stringify([strategyView, result.city, result.state, result.screened_at])} rows={result.rows.filter(isScreenableSale)} mode={strategyView}
        assumptions={lastAssumptions} minimum={minForResults} maximum={maxForResults} technical={technicalView}
        inputs={investmentInputs[strategyView] ?? {}}
        onApply={(key, values) => setInvestmentInputs(current => ({ ...current, [strategyView]: { ...current[strategyView], [key]: values } }))} />
        : <section className="scanner-results" aria-labelledby="scanner-results">
        <DailyDealShortlist result={result} assumptions={lastAssumptions} minimum={minForResults} maximum={maxForResults} exclusions={exclusions} />
        <div className="scanner-section-heading"><h2 id="scanner-results">Matching deals</h2><span>{visible.length} of {matchingRows.length} qualifying shown</span></div>
        <div className="command-card" aria-label="Match criteria">
          <strong>{matchingRows.length} of {result.rows.length} screened listings match at least {minimumMatchPercent}%</strong>
          <details className="scanner-collapsible scanner-match-details" open={technicalView}>
            <summary>Why listings match or were excluded</summary>
          <p className="scanner-muted">{lastAssumptions.target_fee > 0 ? `Your profit goal: ${usd(lastAssumptions.target_fee)}. Minimum profit needed to qualify: ${usd(lastAssumptions.target_fee * minimumMatchPercent / 100)}.` : "No profit goal set. Deals qualify only when the lower and middle home-value estimates both leave a profit. Those deals show a 100% match."} Profit is not confirmed. If you change the deal cost settings, search saved listings again to update the estimates.</p>
          <p className="scanner-muted">Excluded: {matchScreen.rejected.price} price bounds · {matchScreen.rejected.auction} auction/bid listings · {matchScreen.rejected.unavailable} unavailable listings · {matchScreen.rejected.unverifiedSale} unverified sale methods · {matchScreen.rejected.terms} transaction/price restrictions · {matchScreen.rejected.evidence} insufficient financial evidence · {matchScreen.rejected.nonPositive} non-positive projected net · {matchScreen.rejected.belowTarget} below {minimumMatchPercent}% of target.</p>
          </details>
        </div>
        <RejectedDealReview key={JSON.stringify([result.city,result.state,result.screened_at,minForResults,maxForResults])} rows={result.rows.filter(row=>!matchScreen.matches.has(row))} result={result} assumptions={lastAssumptions} minimum={minForResults} maximum={maxForResults} exclusions={exclusions} />
        <details className="command-card scanner-collapsible" open={technicalView}>
          <summary>Filter and sort matching deals</summary>
          <div className="scanner-filter-grid">
          <label className="wholesale-field"><span>Listing condition</span><select value={filters.condition ?? "all"} onChange={event => filter("condition", event.target.value as ConditionFilter)}>
            {Object.entries(conditionFilters).map(([key, label]) => <option key={key} value={key}>{plainDealLabel(label)}</option>)}
          </select><small>We hide renovated homes by default, except possible pre-foreclosure deals that need checking. Homes with unknown condition stay visible. Choose Any condition to see all matches (no extra credits).</small></label>
          <label className="wholesale-field"><span>Search address</span><input type="search" value={filters.address} onChange={event => filter("address", event.target.value)} /></label>
          <label className="wholesale-field"><span>Sort deals with the same match score</span><select value={filters.sort} onChange={event => filter("sort", event.target.value as MarketSort)}>
            {Object.entries(marketSorts).map(([key, label]) => <option value={key} key={key}>{plainDealLabel(label)}</option>)}
          </select></label>
          </div>
        </details>
        <details className="command-card" open={technicalView}><summary>Advanced result filters</summary>
        <div className="scanner-filter-grid">
          {lastAssumptions.strategy?.mode === "listed_assignment" && <label className="wholesale-field"><span>Can the deal work?</span>
            <select value={filters.strategy ?? ""} onChange={event => {
              const value = event.target.value;
              setMarket(current => ({ ...current, page: 0,
                filters: { ...current.filters, strategy: value } }));
            }}>
              <option value="">All feasibility outcomes</option>
              {strategyStatuses.map(status => <option key={status} value={status}>{plainDealLabel(status)}</option>)}
            </select>
          </label>}
          {lastAssumptions.strategy?.mode === "listed_assignment" && <label className="wholesale-field"><span>Estimate to use</span>
            <select value={filters.strategyBand ?? "central"} onChange={event =>
              filter("strategyBand", event.target.value as MarketFilters["strategyBand"])}>
              <option value="central">Middle estimate</option><option value="conservative">Cautious estimate</option>
              <option value="optimistic">More favorable estimate</option><option value="both">Cautious and middle estimates</option>
            </select>
          </label>}
          <label className="wholesale-field"><span>Which deals to show</span>
            <select value={acquisitionView} onChange={event => {
              const view = event.target.value as AcquisitionView;
              setMarket(current => ({ ...current, acquisitionView: view, page: 0 }));
            }}>
              {Object.entries(acquisitionViews).filter(([key]) => key !== "excluded").map(([key, label]) => <option key={key} value={key}>
                {key === "all" ? "All qualifying matches" : plainDealLabel(label)} ({key === "all" ? counts.screened - counts.priceFiltered : counts[key as Exclude<AcquisitionView, "all">]})
              </option>)}
            </select>
          </label>
          <p className="scanner-muted">{counts.screened} financially qualifying properties. Additional filters only narrow those matches.</p>
        </div>
        <div className="scanner-filter-grid">
          <label className="wholesale-field"><span>Path to profitability</span>
            <select value={filters.optimization ?? ""} onChange={event => filter("optimization", event.target.value)}>
              <option value="">All paths</option>{optimizationFilters.map(path => <option key={path} value={path}>{plainDealLabel(path)}</option>)}
            </select>
          </label>
          <label className="wholesale-field"><span>Deal category</span><select value={filters.category} onChange={event => filter("category", event.target.value)}>
            <option value="">All categories</option>{categories.map(category => <option key={category} value={category}>{plainDealLabel(category)}</option>)}
          </select></label>
          <label className="wholesale-field"><span>Evidence quality</span><select value={filters.evidence} onChange={event => filter("evidence", event.target.value)}>
            <option value="">All evidence</option>{[...new Set(result.rows.map(evidenceQuality))].map(quality =>
              <option className="wholesale-capitalize" key={quality}>{quality}</option>)}
          </select></label>
          <label className="wholesale-field"><span>Sale type restrictions</span>
            <select value={filters.eligibility ?? ""} onChange={event => filter("eligibility", event.target.value)}>
              <option value="">All eligibility statuses</option>
              {eligibilityOptions.map(status => <option key={status} value={status}>{plainDealLabel(status)}</option>)}
            </select>
          </label>
          <label className="wholesale-field"><span>What needs checking?</span>
            <select value={filters.verification ?? ""} onChange={event => filter("verification", event.target.value)}>
              <option value="">All verification statuses</option><option value="required">Required</option>
              <option value="clear">No screening verification flag</option>
            </select>
          </label>
          <label className="wholesale-field"><span>Unusual listing details</span>
            <select value={filters.anomaly ?? ""} onChange={event => filter("anomaly", event.target.value)}>
              <option value="">All listings</option><option value="flagged">Flagged</option><option value="clear">None reported</option>
            </select>
          </label>
          <label className="wholesale-field"><span>Risk level</span><select value={filters.risk} onChange={event => filter("risk", event.target.value)}>
            <option value="">All risk classifications</option><option value="review">Verification flag</option><option value="other">No verification flag</option>
          </select></label>
        </div>
        </details>

        {!matchingRows.length && <div className="command-card scanner-empty">
          <p role="status">{saleReviewQueue.priority.length ? `No deals match yet. ${saleReviewQueue.priority.length} listings could be profitable, but we still need to check how they are being sold.` : "No deals match the displayed snapshot and applied settings. Check the reasons above or adjust your search and try again."}</p>
          {saleReviewQueue.priority.length > 0 && <button type="button" className="wholesale-button" onClick={() => {
            const review = document.getElementById("scanner-sale-review") as HTMLDetailsElement | null;
            if (review) { review.open = true; review.querySelector("summary")?.focus(); }
          }}>Open priority checks</button>}
        </div>}
        {matchingRows.length > 0 && !visible.length && <div className="command-card scanner-empty">
          <p role="status">No opportunities match these filters.</p>
          {acquisitionView === "recommended" && counts.recommended === 0 && <>
            <p>Recommendations require conservative and central feasibility, eligible sale terms, and usable evidence without unresolved listing flags.</p>
            <p>{counts.verification} routed to verification · {counts.excluded} excluded · {counts.research} routed to restructuring.</p>
            <button type="button" className="wholesale-button" onClick={() => setMarket(current => ({
              ...current, page: 0, acquisitionView: "candidates", filters: { ...defaultFilters, sort: "motivation" },
            }))}>View research candidates ({counts.candidates})</button>
          </>}
          <button type="button" className="wholesale-button" onClick={() => setMarket(current => ({ ...current, page: 0, acquisitionView: "all", filters: { ...defaultFilters, sort: "motivation" } }))}>Clear filters</button>
        </div>}

        <div className="scanner-cards">{page.items.map((row, index) => <OpportunityCard key={row.property_id ?? row.address + index} row={row} result={result} assumptions={lastAssumptions} exclusions={exclusions} minimum={minForResults} maximum={maxForResults} match={matchScreen.matches.get(row)!} technical={technicalView} reviewedCondition={reviewedCondition(row)} onReviewCondition={row.property_id ? value => {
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
      </div>
    </> : mode === "unsearched" && <section className="command-card scanner-empty">
      <p>Search an existing cached market to review ranked opportunities.</p>
    </section>}
  </main>;
}
