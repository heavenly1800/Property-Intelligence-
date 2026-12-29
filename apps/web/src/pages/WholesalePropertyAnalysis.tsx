import { listingFreshness } from "./wholesaleCacheInventory";
import { plainDealLabel } from "./plainDealLanguage";
import { useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode, SetStateAction } from "react";
import { Link } from "react-router-dom";
import { api } from "../lib/api";
import FormattedNumberInput from "../components/ui/FormattedNumberInput";
import { useWholesaleMarket, WholesaleViewToggle } from "../context/WholesaleMarketSession";
import { RehabilitationControls, UnderwritingControls } from "./WholesaleUnderwritingControls";
import WholesaleOptimization, { RepairEvidenceOverview, RepairSourceExplanation } from "./WholesaleOptimization";
import { StrategyResults } from "./WholesaleStrategy";
import WholesaleDueDiligence from "./WholesaleDueDiligence";
import DealWorkflowRail from "./DealWorkflowRail";
import WholesalePhotoEvidence from "./WholesalePhotoEvidence";
import ListingPhotoAvailability from "./ListingPhotoAvailability";
import SellerProposalWorkspace from "./SellerProposalWorkspace";
import BuyerResearchPanel from "../components/property-detail/BuyerResearchPanel";
import SellerNegotiationEvidence from "../components/property-detail/SellerNegotiationEvidence";
import { listingRepresentationLabel } from "./wholesaleConditionModel";
import { activeRepairBudget } from "./repairEvidenceModel";
import { repairSourceLabels } from "./repairBudgetModel";
import { applyPhotoRepairRange } from "./wholesalePhotoEvidenceModel";
import { auctionStatus, effectiveDiligenceChecks, syncDiligenceChecks, type Exclusion } from "./wholesaleAcquisitionModel";
import { initialDraft, initialMatchedDraft, matchingNegotiationPrice, negotiatedProfitEstimate, negotiationProfitWindow, percent, restoreMarketValues, safeListingLink, scannerPath, scenarioNames, usd, withScenarioSellerPrice } from "./wholesaleAnalysisModel";
import type { Comp, Deal, ScanResult, ScannerAssumptions, ScenarioName, UnderwritingDraft, UnderwritingOutcome, UnderwritingResult, WorkspaceNotes } from "./wholesaleAnalysisModel";
import { buyerCostBreakdown, comparableAddressLink, comparableEvidenceFit, maxNegotiatedSellerPrice, scenarioMoneyRange,
  sellerPricesLinked, updateNegotiatedSellerPrice, validNegotiationRange } from "./wholesaleDealPresentationModel";
import type { MoneyRange, ContingencyOutcome } from "./wholesaleDealPresentationModel";
import "../components/property-detail/PropertyDetailPage.css";
import "./WholesalePropertyAnalysis.css";

const scenarioMetrics: Array<[string, (outcome: UnderwritingOutcome) => string]> = [
  ["Resale assumption", outcome => usd(outcome.resale_value)],
  ["Negotiated seller price", outcome => usd(outcome.negotiated_purchase_price)],
  ["Rehabilitation", outcome => usd(outcome.rehab_cost)],
  ["Buyer’s purchase closing costs", outcome => usd(outcome.acquisition.buyer_purchase_closing)],
  ["Buyer contingency reserve", outcome => usd((outcome as ContingencyOutcome).buyer_contingency_cost)],
  ["Buyer’s total costs", outcome => usd(outcome.buyer_project_cost)],
  ["Holding duration", outcome => outcome.holding_months + " mo"],
  ["Buyer acquisition ceiling", outcome => usd(outcome.buyer_ceiling)],
  ["Maximum seller offer", outcome => usd(outcome.max_seller_offer)],
  ["Required discount from ask", outcome => percent(outcome.required_discount_pct)],
  ["Net wholesale income", outcome => usd(outcome.net_wholesale_income)],
  ["Net at buyer ceiling", outcome => usd(outcome.net_at_buyer_ceiling)],
  ["Investor required profit", outcome => usd(outcome.investor_required_profit)],
  ["Investor projected net profit", outcome => usd(outcome.investor_net_profit)],
  ["Investor return on project cost", outcome => percent(outcome.investor_roi_pct)],
  ["Break-even resale value", outcome => usd(outcome.break_even_resale)],
  ["Break-even buyer acquisition", outcome => usd(outcome.break_even_buyer_price)],
  ["Seller ceiling for $0 net at investor target", outcome => usd(outcome.break_even_seller_price)],
];

const breakdownLabels: Record<string, string> = {
  buyer_purchase_closing: "Buyer’s purchase closing costs",
  buyer_closing_percentage_cost: "Percentage-based closing portion",
  buyer_closing_fixed_cost: "Fixed closing portion",
  wholesaler_expenses: "Your own expenses (optional)",
  bundled_holding_and_financing: "Bundled holding and financing",
  bundled_disposition: "Bundled disposition costs",
  origination: "Fixed lender origination",
  principal: "Loan principal due at resale",
  wholesaler_earnest: "Wholesaler earnest money",
  buyer_earnest: "Buyer earnest money",
  wholesaler_upfront: "Wholesaler upfront cash",
  buyer_cash_due_at_closing: "Buyer cash due after earnest credit",
  buyer_peak_cash_before_resale: "Peak buyer cash before resale",
};

function CalculationBreakdown({ outcome }: { outcome: ContingencyOutcome }) {
  const groups = [
    ["Acquisition", { negotiated_seller_price: outcome.negotiated_purchase_price,
      gross_assignment_fee: outcome.assignment_fee, buyer_acquisition_price: outcome.buyer_acquisition_price, ...outcome.acquisition }],
    ["Rehabilitation", { rehab_cost: outcome.rehab_cost }],
    ["Holding expenses", outcome.holding],
    ["Financing expenses", { interest: outcome.financing.interest, points: outcome.financing.points, origination: outcome.financing.origination }],
    ["Disposition", outcome.disposition],
    ...(outcome.buyer_contingency_cost != null ? [["Buyer contingency reserve", { reserve_basis: outcome.buyer_contingency_basis,
      reserve_deducted: outcome.buyer_contingency_cost }]] as const : []),
    ["Cash and loan amounts", { ...outcome.cash, principal: outcome.financing.principal }],
  ] as const;
  return <>
    {outcome.warnings.length > 0 && <ul className="wholesale-warning">{outcome.warnings.map(value => <li key={value}>{value}</li>)}</ul>}
    <div className="wholesale-breakdown">
      {groups.map(([name, entries]) => <section className="facts-card" key={name}>
        <h3>{name}</h3>
        <dl>{Object.entries(entries).map(([label, amount]) => <div key={label}>
          <dt>{breakdownLabels[label] ?? label.replaceAll("_", " ")}</dt><dd>{usd(amount)}</dd>
        </div>)}</dl>
      </section>)}
    </div>
    {outcome.buyer_contingency_cost != null && <p>The contingency reserve is already deducted once in investor profit and project cost.</p>}
    <p>Earnest money is assumed credited or recoverable under the contract. Confirm deposit and loan terms before relying on the cash figures.</p>
  </>;
}

function MoneyMetric({ label, amount, range, rangeLabel = "Estimated range", pending = false, emphasized = false }: {
  label: string; amount: number | null | undefined; range?: MoneyRange | null; rangeLabel?: string; pending?: boolean; emphasized?: boolean;
}) {
  return <div className={`negotiation-metric${emphasized ? " negotiation-metric-emphasized" : ""}`}>
    <span>{label}</span>
    <strong className={emphasized && amount != null && amount < 0 ? "wholesale-warning" : undefined}>{pending ? "Calculating…" : usd(amount)}</strong>
    {range !== undefined && !pending && <small>{range ? (range.low === range.high ? `${rangeLabel}: ${usd(range.low)}` :
      `${rangeLabel}: ${usd(range.low)} – ${usd(range.high)}`) : "Full estimate range unavailable"}</small>}
  </div>;
}

function NegotiatedPriceControl({ draft, editable, setDraft }: {
  draft: UnderwritingDraft; editable: boolean; setDraft: (update: SetStateAction<UnderwritingDraft>) => void;
}) {
  const price = draft.scenarios.central.seller_price ?? draft.asking_price;
  const linked = sellerPricesLinked(draft);
  const upper = Math.min(maxNegotiatedSellerPrice, Math.max(1, Math.ceil(draft.asking_price), Math.ceil(price)));
  const change = (next: number | null) => {
    if (next === null || !editable) return;
    setDraft(current => updateNegotiatedSellerPrice(current, next));
  };
  return <fieldset className="seller-price-control" disabled={!editable}>
    <legend>Try a different offer price</legend>
    <div className="seller-price-inputs">
      <label className="seller-price-slider">
        <span>Move the slider to change the offer</span>
        <input type="range" min={1} max={upper} step={1} value={Math.min(upper, Math.max(1, Math.round(price)))}
          aria-valuetext={usd(price)} onChange={event => change(Number(event.target.value))} />
        <small><span>$1</span><span>{usd(upper)}</span></small>
      </label>
      <label className="wholesale-field">
        <span>Enter an offer price ($)</span>
        <FormattedNumberInput value={price} onValueChange={change} min={1} max={maxNegotiatedSellerPrice} required disabled={!editable} />
      </label>
    </div>
    <p>{linked ? "Changes only the seller price in all three estimates." :
      "Your three estimates use different offer prices. This changes only the middle estimate."}</p>
    {!linked && editable && <button type="button" className="wholesale-button" onClick={() =>
      setDraft(current => updateNegotiatedSellerPrice(current, current.scenarios.central.seller_price ?? current.asking_price, true))}>Use this price in all three estimates</button>}
    {!editable && <p>You can view this saved deal but cannot edit it.</p>}
  </fieldset>;
}

function RepairAssumptionDetails({ row, result, draft, technical }: { row: Deal; result: UnderwritingResult | null; draft: UnderwritingDraft; technical:boolean }) {
  const active=activeRepairBudget(row,draft,result);
  const automatic=row.rehab_estimate_evidence;
  return <div className="repair-budget-context">
    <p><strong>Current repair budget: {active.label}.</strong> {active.detail}</p>
    {active.otherScenarioBasis&&<p className="scanner-muted">Other saved scenarios use different repair cost methods or overrides. The explanation above is for the middle estimate.</p>}
    {active.basis==="itemized_scope"&&result?.rehab&&<details className="wholesale-details">
      <summary>Review current itemized repair costs</summary>
      {draft.repair_scope?.profile_name&&<p>Recorded profile: {draft.repair_scope.profile_name}</p>}
      <ul className="repair-evidence-claims">{result.rehab.items.map((item,index)=><li key={index}><strong>{item.category}</strong> · {item.quantity} {item.unit} · {usd(item.low)}–{usd(item.high)}<br/>
        {item.source_kind?repairSourceLabels[item.source_kind]??"Cost source unknown":"Cost source not recorded"}
        {technical&&item.source_detail&&<small> · {item.source_detail}</small>}
        {technical&&item.material_labor&&<small> · Stored per-unit materials {usd(item.material_labor.material_low)}–{usd(item.material_labor.material_high)}, labor {usd(item.material_labor.labor_low)}–{usd(item.material_labor.labor_high)}</small>}
      </li>)}</ul>
      <p>Middle itemized subtotal {usd(result.rehab.subtotals.central)} + repair-scope contingency {usd(result.rehab.contingencies.central)}. Verify all recorded sources, quantities and costs.</p>
    </details>}
    {active.basis==="manual_override"&&<p className="scanner-muted">If you used a photo estimate, review <a href="#property-photo-evidence">stored photo evidence</a> separately; visible repairs do not establish a whole-property repair cost.</p>}
    {automatic?<section className="repair-original-evidence" aria-label="Original listing repair evidence">
      <h3>{active.originalMatch?"Original estimate source":"Original screening evidence (separate from the current budget)"}</h3>
      <RepairEvidenceOverview evidence={automatic} allowance={active.original}/>
      <details className="wholesale-details"><summary>Why this repair estimate?</summary>
        <RepairSourceExplanation evidence={automatic} allowance={active.original} technical={technical}/>
      </details>
    </section>:<p className="scanner-muted">No original automatic repair evidence is recorded. An entered or saved allowance is not verification of condition, scope, materials or labor costs.</p>}
    <p className="scanner-muted">No repair amounts are changed by viewing these sources. Estimates are not quotes or a property inspection.</p>
  </div>;
}

function Comparables({ comps, excluded, row, market }: {
  comps: Comp[]; excluded: Comp[]; row: Deal; market: Pick<ScanResult, "city" | "state" | "screened_at">;
}) {
  if (!comps.length && !excluded.length) return <p>No usable nearby comparable sales were returned.</p>;
  return <div className="comparable-evidence-list">
    <p>The match percentage uses home size, distance and how recently it sold. We do not know whether the homes look alike or are in similar condition. The weight shows how much that sale affects the estimated price.</p>
    {[...comps, ...excluded].map((comp, index) => {
      const fit = comparableEvidenceFit(row.sqft, comp, market.screened_at);
      const link = comparableAddressLink(comp, market.city, market.state);
      const included = index < comps.length;
      return <details key={`${comp.source_id ?? comp.comp_address}-${index}`} className={`comparable-evidence-card${!included ? " comparable-evidence-excluded" : ""}`}>
        <summary><span>{comp.comp_address ?? "Address unavailable"}</span><span>{usd(comp.sale_price)} · {fit ? `${fit.evidenceFit}% match based on available facts` : "Match unknown"}{included ? "" : " · Excluded"}</span></summary>
        <dl>
          <div><dt>Sale date</dt><dd>{comp.sale_date?.slice(0, 10) || "Unknown"}</dd></div>
          <div><dt>Square feet</dt><dd>{Number.isFinite(comp.sqft) ? comp.sqft.toLocaleString() : "Unknown"}</dd></div>
          <div><dt>Distance</dt><dd>{Number.isFinite(comp.distance_miles) ? `${comp.distance_miles} mi` : "Unknown"}</dd></div>
          <div><dt>Sale price / sq ft</dt><dd>{usd(comp.price_per_sqft)}</dd></div>
          <div><dt>Size similarity</dt><dd>{fit ? `${fit.sizeSimilarity}%` : "Unknown"}</dd></div>
          <div><dt>Location fit (within 3 mi)</dt><dd>{fit ? `${fit.locationFit}%` : "Unknown"}</dd></div>
          <div><dt>Recency fit (180-day window)</dt><dd>{fit ? `${fit.recencyFit}% · ${fit.ageDays} days before scan` : "Unknown"}</dd></div>
          <div><dt>How much this sale affects price</dt><dd>{!included ? "Not used" : comp.valuation_weight == null || !Number.isFinite(comp.valuation_weight) || comp.valuation_weight < 0 || comp.valuation_weight > 1 ? "Unknown" : percent(comp.valuation_weight * 100)}</dd></div>
          <div><dt>Condition</dt><dd>{comp.condition ?? "Unknown / unverified"}</dd></div>
          <div><dt>Why we used or skipped this sale</dt><dd>{comp.reason ?? (included ? "Scanner comparable" : "Excluded")}</dd></div>
        </dl>
        {link && <a href={link.href} target="_blank" rel="noopener noreferrer">{link.label} ↗</a>}
        {link?.label === "Search this sold address" && <p className="scanner-muted">Address-search link only; no direct listing page was supplied or verified.</p>}
      </details>;
    })}
  </div>;
}

export default function WholesalePropertyAnalysis({ row, market, assumptions, comps, notes, updateNotes, actions, crmPanel,
  stored, editable = true, exclusions, crmPropertyId }: {
  row: Deal; market: Pick<ScanResult, "city" | "state" | "screened_at" | "valuation_engine_version">;
  assumptions: ScannerAssumptions; comps: Comp[];
  notes?: WorkspaceNotes; updateNotes: (update: (current: WorkspaceNotes) => WorkspaceNotes) => void;
  actions?: ReactNode; crmPanel?: ReactNode; editable?: boolean;
  exclusions?: Exclusion[]; crmPropertyId?: string;
  stored?: { assumptions: UnderwritingDraft; results: UnderwritingResult };
}) {
  const [{ technicalView }] = useWholesaleMarket();
  const [proposalPrepared,setProposalPrepared]=useState(false);
  const [deliveryStatus,setDeliveryStatus]=useState<string|null>(null);
  const [shortlistCount,setShortlistCount]=useState(0);
  const initial = useMemo(() => stored ? initialDraft(row, assumptions) : initialMatchedDraft(row, assumptions), [row, assumptions, stored]);
  const matchPrice = negotiatedProfitEstimate(row, assumptions)?.sellerRecommended ?? matchingNegotiationPrice(row, assumptions);
  const draft = notes?.draft ?? initial;
  const title = useRef<HTMLHeadingElement>(null);
  function setDraft(update: SetStateAction<UnderwritingDraft>) {
    updateNotes(current => ({ ...current, draft: typeof update === "function" ? update(current.draft ?? initial) : update }));
  }
  const [calculated, setCalculated] = useState<{
    draft: typeof draft; result: UnderwritingResult | null; error: string;
  } | null>(null);
  const [itemizedScenario, setItemizedScenario] = useState<ScenarioName>("central");
  const storedResults = stored?.assumptions === draft ? stored.results : null;

  useEffect(() => {
    window.scrollTo(0, 0);
    title.current?.focus({ preventScroll: true });
  }, []);

  useEffect(() => {
    if (!editable || storedResults) return;
    const controller = new AbortController();
    const timeout = setTimeout(() => {
      void api.post<UnderwritingResult>("/wholesale-scanner/underwrite", draft, controller.signal).then(
        result => { if (!controller.signal.aborted) setCalculated({ draft, result, error: "" }); },
        error => {
          if (!controller.signal.aborted) setCalculated({
            draft, result: null, error: error instanceof Error ? error.message : "Calculation unavailable.",
          });
        },
      );
    }, 300);
    return () => { clearTimeout(timeout); controller.abort(); };
  }, [draft, editable, storedResults]);

  const pending = editable && !storedResults && calculated?.draft !== draft;
  const result = storedResults ?? (calculated?.draft === draft ? calculated.result : null);
  const central = result?.scenarios.central;
  const conservative = result?.scenarios.conservative;
  const marketName = [market.city, market.state].filter(Boolean).join(", ");
  const listingSource = safeListingLink(row.listing_source_url);
  const age=listingFreshness(row.listing_last_seen_at);
  const facts = [
    ["Property type", row.property_type], ["Square footage", row.sqft?.toLocaleString()],
    ["Bedrooms", row.bedrooms], ["Bathrooms", row.bathrooms], ["Year built", row.year_built],
    ["Days on market", row.days_on_market], ["Listing last seen", row.listing_last_seen_at],
  ];
  const missing = [...new Set([...(row.missing_listing_fields ?? []),
    ...facts.filter(([, value]) => value == null).map(([label]) => String(label).toLowerCase()),
    ...(listingSource ? [] : ["direct source URL"]),
  ])];
  const centralSeller = draft.scenarios.central.seller_price ?? draft.asking_price;
  const conservativeSeller = draft.scenarios.conservative.seller_price ?? draft.asking_price;
  const assumedDiscount = row.asking_price > 0 ? (1 - centralSeller / row.asking_price) * 100 : null;
  const atAsk = scenarioNames.every(name => (draft.scenarios[name].seller_price ?? draft.asking_price) === draft.asking_price);
  const usesMatchPrice = matchPrice != null && scenarioNames.every(name => draft.scenarios[name].seller_price === matchPrice);
  const profitWindow = draft.strategy?.mode === "listed_assignment" && draft.terms.assignment_fee == null && central && conservative
    ? negotiationProfitWindow(draft.asking_price, draft.strategy.max_seller_discount_rate * 100, draft.terms.target_fee,
      draft.terms.own_cost, conservative.buyer_ceiling, central.buyer_ceiling) : null;
  const recommendation = profitWindow
    ? { low: profitWindow.sellerLow, high: profitWindow.sellerHigh, recommended: profitWindow.sellerRecommended }
    : validNegotiationRange(central?.negotiation_range) ? central.negotiation_range : null;
  const costs = buyerCostBreakdown(central, draft.terms.mode);
  const carryingCost = costs && costs.holding != null && costs.financing != null ? costs.holding + costs.financing : null;
  const quickFacts = [
    ["Conservative net at buyer ceiling", usd(conservative?.net_at_buyer_ceiling)],
    ["Assumed seller price (central)", usd(centralSeller)],
    ...(centralSeller !== conservativeSeller ? [["Assumed seller price (conservative)", usd(conservativeSeller)]] : []),
    ["Conservative seller ceiling for full income target", usd(conservative?.max_seller_offer)],
    ["Discount needed for full income target", percent(conservative?.required_discount_pct)],
    ["Assumed discount from original asking", percent(row.asking_price > 0 ? (1 - centralSeller / row.asking_price) * 100 : null)],
    ["Central buyer acquisition ceiling", usd(central?.buyer_ceiling)],
  ];

  return <main className="acquisition-workspace wholesale-workspace">
    <Link to={scannerPath}>← Back to {marketName || "market results"}</Link>
    <header className="workspace-header">
      <div><h1 ref={title} tabIndex={-1}>{row.address}</h1><div className="property-meta">
        <span>Search result · {plainDealLabel(row.category)}</span>
        <span>{row.comparable_evidence_score == null ? row.comp_quality : `${row.comparable_evidence_score}/100 evidence · ${row.comparable_evidence_quality ?? row.comp_quality}`}</span>
        <span>After-repair value and condition not confirmed</span>
        <span>Listed by · {plainDealLabel(listingRepresentationLabel(row))}</span>
      </div></div>
      <div className="wholesale-workspace-actions"><WholesaleViewToggle />{actions}</div>
    </header>
    <p className={age.stale?"command-card wholesale-warning":"command-card scanner-muted"} role="status">{age.label} · {age.stale?"Historical estimates only. Confirm the current listing and full asking price before using any suggested offer.":"Cached listing observation only. Verify current availability and full asking price."}</p>
    {!technicalView&&<DealWorkflowRail row={row} notes={notes} saved={Boolean(crmPropertyId)} editable={editable} progress={{proposalPrepared,deliveryStatus,shortlistCount}}/>}
    {auctionStatus(row) === "likely_non_auction" && <p className="command-card wholesale-warning" role="status"><strong>Likely regular sale (not confirmed).</strong> A listing contact is named, and no auction or foreclosure signs were found. Confirm the full price, sale type and whether you may transfer the contract to a buyer before making an offer.</p>}

    <section className="command-card decision-panel" aria-labelledby="wholesale-summary" aria-busy={pending}>
      <h2 id="wholesale-summary">{usesMatchPrice ? "Deal at the suggested offer" : atAsk ? "Deal at the asking price" : "Deal at your chosen offer"}</h2>
      <p>{usesMatchPrice ? "Uses a lower offer price that fits your search. The seller has not accepted it and profit is not confirmed." :
        atAsk ? "Shows what happens if you pay the original asking price." :
        "Shows what could happen at your chosen price. Check that the seller accepts and verify condition."}</p>
      <div className="negotiation-hero">
        <div>
          <p>Suggested starting offer</p>
          <strong className="negotiation-recommendation">{pending ? "Calculating…" : recommendation ? usd(recommendation.recommended) : "Not available"}</strong>
          <p className="negotiation-offer-range">{recommendation ? `Estimated offer range: ${usd(recommendation.low)} – ${usd(recommendation.high)}` :
            pending ? "Recalculating offer range…" : "No supported negotiation range for current assumptions."}</p>
          <small>Based on your profit goal and the buyer’s target profit. We do not know what the seller will accept.</small>
          {recommendation && editable && <div className="wholesale-actions">{centralSeller === recommendation.recommended
            ? <span className="scanner-classification recommended-price-applied" role="status">✓ Recommended price applied</span>
            : <button type="button" className="scanner-primary"
              onClick={() => setDraft(current => updateNegotiatedSellerPrice(current, recommendation.recommended))}>Use recommended starting price</button>}</div>}
        </div>
        <div className="negotiation-ask"><span>Original asking price</span><strong>{usd(row.asking_price)}</strong>
          <small>Offer price being tested: {usd(centralSeller)}</small>
          <small>{assumedDiscount == null ? "Discount unavailable" : assumedDiscount === 0 ? "At asking price" :
            `${percent(Math.abs(assumedDiscount))} ${assumedDiscount > 0 ? "below" : "above"} ask`}</small>
        </div>
      </div>
      <NegotiatedPriceControl draft={draft} editable={editable} setDraft={setDraft} />
      {editable && <div className="wholesale-actions">
        {matchPrice != null && <button className="wholesale-button" type="button" disabled={usesMatchPrice}
          onClick={() => setDraft(current => withScenarioSellerPrice(current, matchPrice))}>Use suggested search offer ({usd(matchPrice)})</button>}
        <button className="wholesale-button" type="button" disabled={atAsk}
          onClick={() => setDraft(current => withScenarioSellerPrice(current, null))}>Compare at asking price in all scenarios</button>
      </div>}
      <div className="negotiation-financial-grid">
        <MoneyMetric label="Your estimated profit after expenses" amount={central?.net_wholesale_income}
          range={profitWindow ? {low:profitWindow.profitLow, high:profitWindow.profitHigh} : technicalView ? scenarioMoneyRange(result, "net_wholesale_income") : undefined}
          rangeLabel={profitWindow ? "Profit across offer range" : "Estimated range"} pending={pending} emphasized />
        {technicalView && <MoneyMetric label="Your fee before expenses (assignment fee)" amount={central?.assignment_fee} range={scenarioMoneyRange(result, "assignment_fee")} pending={pending} emphasized />}
        <MoneyMetric label="Buyer’s estimated profit after costs" amount={central?.investor_net_profit}
          range={scenarioMoneyRange(result, "investor_net_profit")} pending={pending} emphasized />
      </div>
      <p>{profitWindow ? "Your profit range changes with the seller's accepted price, assuming the estimated home value and buyer price. Actual value and repair costs can change it." : "Your profit reflects the offer price being tested and the estimated home value."} Your profit is what remains after your own expenses.</p>
      {draft.terms.assignment_fee == null && <p className="scanner-muted">If you have not set your fee, we estimate it from the most the buyer could pay minus the seller price. A lower offer may increase your earnings while leaving the buyer’s profit unchanged. These are estimates, not promised earnings.</p>}
      {!atAsk && <details className="wholesale-details"><summary>Compare with the original asking price</summary>
        <p>Stored scan, not recalculated with later edits. Asking {usd(row.asking_price)} · Conservative signed net at buyer ceiling {usd(row.downside_net)} · Central signed net {usd(row.net_assignment_at_asking_proxy)}.</p>
      </details>}
      {technicalView && <div className="deal-metrics">{quickFacts.map(([label, value]) => <div className="metric" key={label}>
        <span>{label}</span><strong>{value}</strong>
      </div>)}</div>}
      {row.flags && <p className="wholesale-warning">{row.flags.replaceAll("; ", " · ")}</p>}
      {Array.from(new Set([...(central?.warnings ?? []), ...(conservative?.warnings ?? [])])).map(warning =>
        <p className="wholesale-warning" key={warning}>{warning}</p>)}
      <p role="status">{pending ? "Updating your estimates…" : !storedResults && calculated?.error ? "Check your inputs." : "Estimates updated."}</p>
      {!pending && !storedResults && calculated?.error && <p role="alert">{calculated.error} Check rates, durations, and repair ranges.</p>}
    </section>

    <ListingPhotoAvailability row={row} saved={Boolean(crmPropertyId)} editable={editable} />
    {crmPropertyId ? <WholesalePhotoEvidence propertyId={crmPropertyId} editable={editable}
      currentRepairEstimate={central?.rehab_cost ?? draft.scenarios.central.repair_override ?? draft.rehab_allowance}
      applyEstimate={range => setDraft(current => applyPhotoRepairRange(current, range))} /> :
      <section id="property-photo-evidence" className="command-card"><h2>Property photos and repair estimates</h2>
        <p>{actions ? "Save this deal to upload photos you took or have permission to use. AI can estimate the repairs it sees." :
          "Photo-based repair estimates are available for saved deals."}</p>
        {actions && row.property_id && <a href={`#save-deal-for-photos-${row.property_id}`} className="wholesale-button">Save deal to add photos</a>}</section>}
    <div className="workspace-grid">
      <div className="workspace-primary">
        <section className="command-card deal-economics" aria-labelledby="wholesale-economics">
          <h2 id="wholesale-economics">Estimated property value, repairs and investor costs</h2>
          <div className="negotiation-financial-grid">
            <MoneyMetric label="Estimated price after repairs (ARV, not confirmed)" amount={central?.resale_value}
              range={scenarioMoneyRange(result, "resale_value")} pending={pending} />
            <MoneyMetric label="Estimated repair costs" amount={central?.rehab_cost}
              range={scenarioMoneyRange(result, "rehab_cost")} pending={pending} />
          </div>
          <RepairAssumptionDetails row={row} draft={draft} result={result} technical={technicalView} />
        {technicalView && <details className="wholesale-details" aria-labelledby="wholesale-comps">
          <summary id="wholesale-comps">Similar homes sold nearby ({comps.length} usable)</summary>
          <p>We look for similar homes sold within three miles in the last 180 days.
            Closer, more recent, similarly sized sales matter more. The score shows how strong the available sales data is.</p>
          {row.evidence_score_components && <details className="wholesale-details">
            <summary>How we score the sales data</summary>
            <ul>{Object.entries(row.evidence_score_components).map(([key, value]) =>
              <li key={key}>{key.replaceAll("_", " ")} · {value} points</li>)}</ul>
          </details>}
          <Comparables comps={comps} excluded={row.excluded_comparables ?? []} row={row} market={market} />
        </details>}

          <h3>Buyer’s estimated costs</h3>
          <div className="negotiation-financial-grid">
            <MoneyMetric label="Price buyer pays (including your fee)" amount={costs?.acquisitionPrice} pending={pending} />
            <MoneyMetric label="Buyer’s purchase closing costs" amount={costs?.closing} pending={pending} />
            <MoneyMetric label="Cost to sell the home again" amount={costs?.resale} pending={pending} />
            <MoneyMetric label={costs?.contingencyRate != null ? `Buyer’s extra-cost buffer (${percent(costs.contingencyRate * 100)})` : "Buyer’s extra-cost buffer"} amount={costs?.contingency} pending={pending} />
            <MoneyMetric label="Buyer’s total costs" amount={costs?.projectCost} pending={pending} />
            <MoneyMetric label="Buyer’s estimated profit after costs" amount={costs?.profit} range={scenarioMoneyRange(result, "investor_net_profit")} pending={pending} />
          </div>
          {central && !pending && <details className="wholesale-details" open={technicalView}>
            <summary>What the buyer pays to buy and sell</summary>
            <dl className="deal-cost-breakdown">
              <div><dt>Purchase closing — percentage portion</dt><dd>{usd(central.acquisition.buyer_closing_percentage_cost)}</dd></div>
              <div><dt>Purchase closing — fixed portion</dt><dd>{usd(central.acquisition.buyer_closing_fixed_cost)}</dd></div>
              {Object.entries(central.disposition).map(([key,value]) => <div key={key}><dt>{key === "closing" ? "Resale closing costs" : key === "commission" ? "Resale brokerage commission" : key === "other" ? "Other resale expenses" : "Bundled resale expenses"}</dt><dd>{usd(value)}</dd></div>)}
            </dl><p>Simple view groups selling costs and agent fees together. Technical view lets you adjust them separately. No agent fee rate is mandatory.</p>
          </details>}
          {!pending && costs?.contingency != null && <p>The buyer’s extra buffer is {usd(costs.contingency)}{costs.contingencyBasis != null ? ` on ${usd(costs.contingencyBasis)} of costs other than the purchase price` : ""}. It is included once in the profit estimate, in addition to any separate repair buffer.</p>}
          {!pending && costs && costs.contingency == null && <p className="scanner-muted">This saved estimate does not show a separate buyer buffer. Recalculate it using the current settings.</p>}
          {!pending && costs && (carryingCost == null || carryingCost > 0 || technicalView) && <details className="wholesale-details" open={technicalView}>
            <summary>Buyer costs while owning and borrowing {carryingCost != null ? `· ${usd(carryingCost)} deducted` : "· amounts not fully available"}</summary>
            <dl className="deal-cost-breakdown">
              <div><dt>Holding expenses{draft.terms.mode === "simple" ? " (bundled holding and financing)" : ""}</dt><dd>{usd(costs.holding)}</dd></div>
              {draft.terms.mode === "detailed" && <div><dt>Financing costs (interest, points, origination)</dt><dd>{usd(costs.financing)}</dd></div>}
            </dl>
            <p>These are the buyer’s costs, not yours. They are subtracted from the buyer’s estimated profit.</p>
          </details>}
          <p>Buyer profit = estimated selling price after repairs minus all buyer costs. The selling price and repair costs still need checking.</p>
          <div className="wholesaler-expense-box">
            <h3>Your own expenses (optional)</h3>
            <p>Enter expenses you expect to pay yourself. We subtract them from your fee to estimate your profit. This is not a website fee. Leave it at $0 if you expect no expenses.</p>
            {!technicalView && editable ? <label className="wholesale-field"><span>Estimated wholesale expenses ($)</span>
              <FormattedNumberInput value={draft.terms.own_cost} emptyWhenZero min={0} max={100_000_000} onValueChange={value => {
                if (value !== null && (!Number.isFinite(value) || value < 0 || value > 100_000_000)) return;
                setDraft(current => ({ ...current, terms: { ...current.terms, own_cost: value ?? 0 } }));
              }} placeholder="No expense" /></label> : <strong>{usd(draft.terms.own_cost)}</strong>}
            <p>Your profit goal: {draft.terms.target_fee ? usd(draft.terms.target_fee) : "No minimum target"}.</p>
          </div>
          {!technicalView && <p className="scanner-muted">Choose Technical to see or change the detailed calculations.</p>}
        </section>
        {technicalView && <fieldset className="wholesale-controls-frame" disabled={!editable}>
          <UnderwritingControls draft={draft} setDraft={setDraft} restore={() => setDraft(current => restoreMarketValues(current, row))} />
          <RehabilitationControls row={row} market={market} draft={draft} setDraft={setDraft} result={result} />
        </fieldset>}
        {technicalView && <section className="command-card" aria-labelledby="wholesale-finances" aria-busy={pending}>
          <h2 id="wholesale-finances">Financial scenarios</h2>
          {result ? <>
            <StrategyResults cases={{ conservative: result.scenarios.conservative.strategy,
              central: result.scenarios.central.strategy, optimistic: result.scenarios.optimistic.strategy }} />
            {editable && !pending && <WholesaleOptimization draft={draft} baseline={result} apply={setDraft} />}
            <p>When the fee is blank, the calculation uses available spread at the buyer ceiling with a $0 minimum fee. The signed net at the ceiling shows any shortfall.
              {draft.terms.mode === "simple" && " Simple mode models buyer cash without an acquisition loan."}</p>
            <div className="wholesale-table"><table>
              <thead><tr><th scope="col">Metric</th>{scenarioNames.map(name =>
                <th key={name} scope="col" className="wholesale-capitalize">{name}</th>)}</tr></thead>
              <tbody>{scenarioMetrics.map(([label, show]) => <tr key={label}><th scope="row">{label}</th>
                {scenarioNames.map(name => <td key={name}>{show(result.scenarios[name])}</td>)}
              </tr>)}</tbody>
            </table></div>
            <details className="wholesale-details"><summary>Itemized calculation and cash requirements</summary>
              <label className="wholesale-field"><span>Scenario</span>
                <select value={itemizedScenario} onChange={event => setItemizedScenario(event.target.value as ScenarioName)}>
                  {scenarioNames.map(name => <option key={name} value={name}>{name[0].toUpperCase() + name.slice(1)}</option>)}
                </select>
              </label>
              <CalculationBreakdown outcome={result.scenarios[itemizedScenario]} />
              <details><summary>Formulas</summary><ul>{Object.values(result.formulas).map(value => <li key={value}>{value}</li>)}</ul></details>
            </details>
            <details className="wholesale-details"><summary>Sensitivity to changes in the central scenario</summary>
              <div className="wholesale-table"><table>
                <thead><tr><th scope="col">Change</th><th scope="col">Net wholesale income</th><th scope="col">Net at ceiling</th>
                  <th scope="col">Investor profit</th><th scope="col">Max seller offer</th></tr></thead>
                <tbody>{result.sensitivity.map(entry => <tr key={entry.label}><th scope="row">{entry.label}</th>
                  <td>{usd(entry.net_wholesale_income)}</td><td>{usd(entry.net_at_buyer_ceiling)}</td>
                  <td>{usd(entry.investor_net_profit)}</td><td>{usd(entry.max_seller_offer)}</td>
                </tr>)}</tbody>
              </table></div>
            </details>
          </> : <p>Enter usable assumptions to calculate financial scenarios.</p>}
        </section>}
        <BuyerResearchPanel propertyId={crmPropertyId} onShortlistCount={setShortlistCount} technicalView={technicalView} city={market.city} state={market.state} propertyType={row.property_type} buyerPrice={central?.buyer_acquisition_price} sqft={row.sqft} zipCode={row.zip_code} county={row.county} scanType={assumptions.property_type} />
        <details className="command-card"><summary>Seller representation, recorded history and estimated proceeds</summary>
          <SellerNegotiationEvidence propertyId={row.property_id} city={market.city ?? row.city} state={market.state ?? row.state} county={row.county} propertyType={row.property_type ?? assumptions.property_type} sellerPrice={centralSeller} listingRepresentation={row.listing_representation} listingRepresentatives={Boolean(row.listing_contacts?.length)} />
        </details>
        <SellerProposalWorkspace onDraftReady={setProposalPrepared} onDeliveryStatus={setDeliveryStatus} key={row.address} row={row} suggestedPrice={centralSeller} editable={editable} crmPropertyId={crmPropertyId} />
        {crmPanel}
        <details id="deal-evidence-checks" open={technicalView} className="command-card"><summary>Due diligence research ({effectiveDiligenceChecks(notes?.research??{},notes?.checked??[]).length} of 9 checked)</summary><WholesaleDueDiligence row={row} exclusions={exclusions} draft={notes?.research ?? {}}
          setDraft={research => updateNotes(current => ({ ...current, research,
            checked: syncDiligenceChecks(current.research ?? {}, research, current.checked ?? []) }))}
          checked={notes?.checked ?? []}
          setCheck={(item, confirm) => updateNotes(current => ({ ...current, checked: confirm
            ? [...new Set([...(current.checked ?? []), item])] : (current.checked ?? []).filter(value => value !== item) }))}
          editable={editable} propertyId={crmPropertyId} /></details>
      </div>

      <aside className="workspace-sidebar">
        <section className="command-card facts-card">
          <h2>Property overview</h2>
          <dl>{facts.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value ?? "Unknown"}</dd></div>)}</dl>
          {market.screened_at && <p>Screened {new Date(market.screened_at).toLocaleString()}</p>}
          {missing.length > 0 && <p>Missing information · {missing.join(", ")}</p>}
        </section>
      </aside>
    </div>
  </main>;
}
