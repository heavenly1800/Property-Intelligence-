import { useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode, SetStateAction } from "react";
import { Link } from "react-router-dom";
import { api } from "../lib/api";
import FormattedNumberInput from "../components/ui/FormattedNumberInput";
import { useWholesaleMarket, WholesaleViewToggle } from "../context/WholesaleMarketSession";
import { RehabilitationControls, UnderwritingControls } from "./WholesaleUnderwritingControls";
import WholesaleOptimization from "./WholesaleOptimization";
import { StrategyResults } from "./WholesaleStrategy";
import WholesaleDueDiligence from "./WholesaleDueDiligence";
import WholesalePhotoEvidence from "./WholesalePhotoEvidence";
import ListingPhotoAvailability from "./ListingPhotoAvailability";
import SellerProposalWorkspace from "./SellerProposalWorkspace";
import BuyerResearchPanel from "../components/property-detail/BuyerResearchPanel";
import SellerNegotiationEvidence from "../components/property-detail/SellerNegotiationEvidence";
import { listingRepresentationLabel } from "./wholesaleConditionModel";
import { applyPhotoRepairRange } from "./wholesalePhotoEvidenceModel";
import { auctionStatus, type Exclusion } from "./wholesaleAcquisitionModel";
import { initialDraft, initialMatchedDraft, matchingNegotiationPrice, percent, restoreMarketValues, safeListingLink, scannerPath, scenarioNames, usd, withScenarioSellerPrice } from "./wholesaleAnalysisModel";
import type { Comp, Deal, ScanResult, ScannerAssumptions, ScenarioName, UnderwritingDraft, UnderwritingOutcome, UnderwritingResult, WorkspaceNotes } from "./wholesaleAnalysisModel";
import { buyerCostBreakdown, comparableAddressLink, comparableEvidenceFit, maxNegotiatedSellerPrice, scenarioMoneyRange,
  sellerPricesLinked, updateNegotiatedSellerPrice, validNegotiationRange } from "./wholesaleDealPresentationModel";
import type { MoneyRange, ContingencyOutcome } from "./wholesaleDealPresentationModel";
import "../components/property-detail/PropertyDetailPage.css";
import "./WholesalePropertyAnalysis.css";

const checklist = [
  "Verify listing availability",
  "Verify ownership and title",
  "Review comparable sales",
  "Confirm comparable renovation condition",
  "Inspect property condition",
  "Verify rehabilitation scope",
  "Confirm transaction expenses",
  "Confirm applicable wholesaling and assignment requirements",
  "Identify an appropriate end buyer",
];

const scenarioMetrics: Array<[string, (outcome: UnderwritingOutcome) => string]> = [
  ["Resale assumption", outcome => usd(outcome.resale_value)],
  ["Negotiated seller price", outcome => usd(outcome.negotiated_purchase_price)],
  ["Rehabilitation", outcome => usd(outcome.rehab_cost)],
  ["Buyer purchase closing", outcome => usd(outcome.acquisition.buyer_purchase_closing)],
  ["Buyer contingency reserve", outcome => usd((outcome as ContingencyOutcome).buyer_contingency_cost)],
  ["Total investor project cost", outcome => usd(outcome.buyer_project_cost)],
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
  buyer_purchase_closing: "Buyer purchase closing",
  buyer_closing_percentage_cost: "Percentage-based closing portion",
  buyer_closing_fixed_cost: "Fixed closing portion",
  wholesaler_expenses: "Optional estimated wholesaler out-of-pocket expenses",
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

function MoneyMetric({ label, amount, range, pending = false, emphasized = false }: {
  label: string; amount: number | null | undefined; range?: MoneyRange | null; pending?: boolean; emphasized?: boolean;
}) {
  return <div className={`negotiation-metric${emphasized ? " negotiation-metric-emphasized" : ""}`}>
    <span>{label}</span>
    <strong className={emphasized && amount != null && amount < 0 ? "wholesale-warning" : undefined}>{pending ? "Calculating…" : usd(amount)}</strong>
    {range !== undefined && !pending && <small>{range ? (range.low === range.high ? `Scenario range: ${usd(range.low)} (same in all scenarios)` :
      `Scenario range: ${usd(range.low)} – ${usd(range.high)}`) : "Full scenario range unavailable"}</small>}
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
    <legend>Explore a negotiated seller price</legend>
    <div className="seller-price-inputs">
      <label className="seller-price-slider">
        <span>Adjust hypothetical seller price</span>
        <input type="range" min={1} max={upper} step={1} value={Math.min(upper, Math.max(1, Math.round(price)))}
          aria-valuetext={usd(price)} onChange={event => change(Number(event.target.value))} />
        <small><span>$1</span><span>{usd(upper)}</span></small>
      </label>
      <label className="wholesale-field">
        <span>Exact negotiated seller price ($)</span>
        <FormattedNumberInput value={price} onValueChange={change} min={1} max={maxNegotiatedSellerPrice} required disabled={!editable} />
      </label>
    </div>
    <p>{linked ? "Applies the chosen seller price to all three scenarios; their other assumptions stay unchanged." :
      "The scenarios have different seller prices. This control edits only the central price; your other scenario prices and assumptions stay intact."}</p>
    {!linked && editable && <button type="button" className="wholesale-button" onClick={() =>
      setDraft(current => updateNegotiatedSellerPrice(current, current.scenarios.central.seller_price ?? current.asking_price, true))}>Use central seller price in all scenarios</button>}
    {!editable && <p>This saved analysis is read-only for your role.</p>}
  </fieldset>;
}

function RepairAssumptionDetails({ row, result, draft }: { row: Deal; result: UnderwritingResult | null; draft: UnderwritingDraft }) {
  const basis = result?.scenarios.central.rehab_basis;
  const automatic = basis === "bundled_assumption" && row.rehab_assumption === draft.rehab_allowance ? row.rehab_estimate_evidence : undefined;
  return <details className="wholesale-details">
    <summary>Why this repair estimate?</summary>
    {basis === "manual_override" ? <p>The central scenario uses your explicit rehab total override. If applied from photo evidence, review the visible repair scope in the saved property’s photo analysis. This overrides the earlier bundled or itemized allowance.</p> :
      basis === "itemized_scope" && result?.rehab ? <>
        <p>Based on the selected itemized repair scope{draft.repair_scope?.profile_name ? ` using ${draft.repair_scope.profile_name}` : ""}.</p>
        <ul>{result.rehab.items.map((item, index) => <li key={index}>{item.category} · {usd(item.low)}–{usd(item.high)}</li>)}</ul>
        <p>Central itemized subtotal {usd(result.rehab.subtotals.central)} + repair-scope contingency {usd(result.rehab.contingencies.central)}.</p>
      </> : automatic ? <>
        <p>Automatic screening allowance: {automatic.profile} · Effective {automatic.effective_date}.</p>
        <p>{automatic.basis}</p>{automatic.bathroom_count_assumed && <p>Bathroom count was unavailable; one bath was assumed for screening.</p>}
      </> : basis === "bundled_assumption" ? <p>Based on the current bundled rehab allowance of {usd(draft.rehab_allowance)}, modeled across the conservative, central, and optimistic scenarios.</p> :
        <p>The current calculation has not returned a priced rehabilitation assumption.</p>}
    <p>Visible work and screening assumptions are not contractor bids or a physical inspection. Hidden damage and unphotographed work require independent verification.</p>
  </details>;
}

function Comparables({ comps, excluded, row, market }: {
  comps: Comp[]; excluded: Comp[]; row: Deal; market: Pick<ScanResult, "city" | "state" | "screened_at">;
}) {
  if (!comps.length && !excluded.length) return <p>No usable nearby comparable sales were returned.</p>;
  return <div className="comparable-evidence-list">
    <p>Evidence fit uses measured relative size, distance and sale age at the scan date (20:30:20 weighting, rescaled to 100%). It is not a complete assessment of physical similarity, condition, or likelihood of resale. Valuation weight is the comparable’s separate contribution to the model.</p>
    {[...comps, ...excluded].map((comp, index) => {
      const fit = comparableEvidenceFit(row.sqft, comp, market.screened_at);
      const link = comparableAddressLink(comp, market.city, market.state);
      const included = index < comps.length;
      return <details key={`${comp.source_id ?? comp.comp_address}-${index}`} className={`comparable-evidence-card${!included ? " comparable-evidence-excluded" : ""}`}>
        <summary><span>{comp.comp_address ?? "Address unavailable"}</span><span>{usd(comp.sale_price)} · {fit ? `${fit.evidenceFit}% evidence fit` : "Evidence fit unknown"}{included ? "" : " · Excluded"}</span></summary>
        <dl>
          <div><dt>Sale date</dt><dd>{comp.sale_date?.slice(0, 10) || "Unknown"}</dd></div>
          <div><dt>Square feet</dt><dd>{Number.isFinite(comp.sqft) ? comp.sqft.toLocaleString() : "Unknown"}</dd></div>
          <div><dt>Distance</dt><dd>{Number.isFinite(comp.distance_miles) ? `${comp.distance_miles} mi` : "Unknown"}</dd></div>
          <div><dt>Sale price / sq ft</dt><dd>{usd(comp.price_per_sqft)}</dd></div>
          <div><dt>Size similarity</dt><dd>{fit ? `${fit.sizeSimilarity}%` : "Unknown"}</dd></div>
          <div><dt>Location fit (within 3 mi)</dt><dd>{fit ? `${fit.locationFit}%` : "Unknown"}</dd></div>
          <div><dt>Recency fit (180-day window)</dt><dd>{fit ? `${fit.recencyFit}% · ${fit.ageDays} days before scan` : "Unknown"}</dd></div>
          <div><dt>Normalized valuation weight</dt><dd>{!included ? "Not used" : comp.valuation_weight == null || !Number.isFinite(comp.valuation_weight) || comp.valuation_weight < 0 || comp.valuation_weight > 1 ? "Unknown" : percent(comp.valuation_weight * 100)}</dd></div>
          <div><dt>Condition</dt><dd>{comp.condition ?? "Unknown / unverified"}</dd></div>
          <div><dt>Evidence decision</dt><dd>{comp.reason ?? (included ? "Scanner comparable" : "Excluded")}</dd></div>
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
  const initial = useMemo(() => stored ? initialDraft(row, assumptions) : initialMatchedDraft(row, assumptions), [row, assumptions, stored]);
  const matchPrice = matchingNegotiationPrice(row, assumptions);
  const draft = notes?.draft ?? initial;
  const checked = notes?.checked ?? [];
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
  const recommendation = validNegotiationRange(central?.negotiation_range) ? central.negotiation_range : null;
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
        <span>Scanner classification · {row.category}</span>
        <span>{row.comparable_evidence_score == null ? row.comp_quality : `${row.comparable_evidence_score}/100 evidence · ${row.comparable_evidence_quality ?? row.comp_quality}`}</span>
        <span>ARV and repair condition unverified</span>
        <span>Listing representation · {listingRepresentationLabel(row)}</span>
      </div></div>
      <div className="wholesale-workspace-actions"><WholesaleViewToggle />{actions}</div>
    </header>
    {auctionStatus(row) === "likely_non_auction" && <p className="command-card wholesale-warning" role="status"><strong>Likely conventional sale (assumed).</strong> Named listing contact, no reported auction or foreclosure evidence. Underwriting is provisional; confirm the full purchase price, sale method and assignment terms before making an offer.</p>}

    <section className="command-card decision-panel" aria-labelledby="wholesale-summary" aria-busy={pending}>
      <h2 id="wholesale-summary">{usesMatchPrice ? "Matched negotiation scenario" : atAsk ? "Asking-price scenario" : "Negotiated underwriting scenario"}</h2>
      <p>{usesMatchPrice ? "Uses the hypothetical seller price that qualified in market discovery. This is not an accepted offer or verified profit." :
        atAsk ? "Models paying the original asking price before any seller negotiation." :
        "Models the seller prices you have entered; confirm acceptance and condition independently."}</p>
      <div className="negotiation-hero">
        <div>
          <p>Recommended starting seller negotiation price</p>
          <strong className="negotiation-recommendation">{pending ? "Calculating…" : recommendation ? usd(recommendation.recommended) : "Not available"}</strong>
          <p className="negotiation-offer-range">{recommendation ? `Modeled offer range: ${usd(recommendation.low)} – ${usd(recommendation.high)}` :
            pending ? "Recalculating offer range…" : "No supported negotiation range for current assumptions."}</p>
          <small>Central model, targeting your configured net income and buyer return; not an accepted offer or verified value.</small>
          {recommendation && editable && <div className="wholesale-actions"><button type="button" className="wholesale-button"
            disabled={centralSeller === recommendation.recommended}
            onClick={() => setDraft(current => updateNegotiatedSellerPrice(current, recommendation.recommended))}>Use recommended starting price</button></div>}
        </div>
        <div className="negotiation-ask"><span>Original asking price</span><strong>{usd(row.asking_price)}</strong>
          <small>Negotiated price being modeled: {usd(centralSeller)}</small>
          <small>{assumedDiscount == null ? "Discount unavailable" : assumedDiscount === 0 ? "At asking price" :
            `${percent(Math.abs(assumedDiscount))} ${assumedDiscount > 0 ? "below" : "above"} ask`}</small>
        </div>
      </div>
      <NegotiatedPriceControl draft={draft} editable={editable} setDraft={setDraft} />
      {editable && <div className="wholesale-actions">
        {matchPrice != null && <button className="wholesale-button" type="button" disabled={usesMatchPrice}
          onClick={() => setDraft(current => withScenarioSellerPrice(current, matchPrice))}>Use scanner match price in all scenarios ({usd(matchPrice)})</button>}
        <button className="wholesale-button" type="button" disabled={atAsk}
          onClick={() => setDraft(current => withScenarioSellerPrice(current, null))}>Compare at asking price in all scenarios</button>
      </div>}
      <div className="negotiation-financial-grid">
        <MoneyMetric label="Gross assignment fee" amount={central?.assignment_fee} range={scenarioMoneyRange(result, "assignment_fee")} pending={pending} emphasized />
        <MoneyMetric label="Net wholesale income" amount={central?.net_wholesale_income} range={scenarioMoneyRange(result, "net_wholesale_income")} pending={pending} emphasized />
        <MoneyMetric label="Estimated investor profit after all modeled buyer costs" amount={central?.investor_net_profit}
          range={scenarioMoneyRange(result, "investor_net_profit")} pending={pending} emphasized />
      </div>
      <p>Central estimates and low–high ranges use the current conservative, central, and optimistic underwriting scenarios at their modeled seller prices. Gross assignment fee is before optional estimated wholesaler expenses; net wholesale income deducts those expenses.</p>
      {draft.terms.assignment_fee == null && <p className="scanner-muted">With no fixed assignment fee, the model uses the available spread at the buyer acquisition ceiling. Lowering the seller price can increase assignment income while the buyer acquisition price and investor profit stay the same; these are hypothetical buyer-return constraints, not promised earnings.</p>}
      {!atAsk && <details className="wholesale-details"><summary>Original asking-price snapshot (before negotiation)</summary>
        <p>Stored scan, not recalculated with later edits. Asking {usd(row.asking_price)} · Conservative signed net at buyer ceiling {usd(row.downside_net)} · Central signed net {usd(row.net_assignment_at_asking_proxy)}.</p>
      </details>}
      {technicalView && <div className="deal-metrics">{quickFacts.map(([label, value]) => <div className="metric" key={label}>
        <span>{label}</span><strong>{value}</strong>
      </div>)}</div>}
      {row.flags && <p className="wholesale-warning">{row.flags.replaceAll("; ", " · ")}</p>}
      {Array.from(new Set([...(central?.warnings ?? []), ...(conservative?.warnings ?? [])])).map(warning =>
        <p className="wholesale-warning" key={warning}>{warning}</p>)}
      <p role="status">{pending ? "Calculating assumptions…" : !storedResults && calculated?.error ? "Calculation needs attention." : "Assumptions calculated."}</p>
      {!pending && !storedResults && calculated?.error && <p role="alert">{calculated.error} Check rates, durations, and repair ranges.</p>}
    </section>

    <ListingPhotoAvailability row={row} saved={Boolean(crmPropertyId)} editable={editable} />
    <div className="workspace-grid">
      <div className="workspace-primary">
        <section className="command-card deal-economics" aria-labelledby="wholesale-economics">
          <h2 id="wholesale-economics">Estimated property value, repairs and investor costs</h2>
          <div className="negotiation-financial-grid">
            <MoneyMetric label="Estimated ARV / resale assumption (unverified)" amount={central?.resale_value}
              range={scenarioMoneyRange(result, "resale_value")} pending={pending} />
            <MoneyMetric label="Estimated repair costs" amount={central?.rehab_cost}
              range={scenarioMoneyRange(result, "rehab_cost")} pending={pending} />
          </div>
          <RepairAssumptionDetails row={row} draft={draft} result={result} />
        <details className="wholesale-details" aria-labelledby="wholesale-comps">
          <summary id="wholesale-comps">Comparable sales behind estimated investor profit and ARV ({comps.length} usable)</summary>
          <p>V{market.valuation_engine_version ?? "4"} screens for similar properties within up to three miles and 180 days.
            Weights reflect proximity, recency, and size. Evidence points describe the quality of the input sample.</p>
          {row.evidence_score_components && <details className="wholesale-details">
            <summary>Evidence score breakdown</summary>
            <ul>{Object.entries(row.evidence_score_components).map(([key, value]) =>
              <li key={key}>{key.replaceAll("_", " ")} · {value} points</li>)}</ul>
          </details>}
          <Comparables comps={comps} excluded={row.excluded_comparables ?? []} row={row} market={market} />
        </details>

          <h3>Central buyer costs</h3>
          <div className="negotiation-financial-grid">
            <MoneyMetric label="Buyer acquisition price (includes assignment)" amount={costs?.acquisitionPrice} pending={pending} />
            <MoneyMetric label="Buyer purchase closing" amount={costs?.closing} pending={pending} />
            <MoneyMetric label="Resale expenses" amount={costs?.resale} pending={pending} />
            <MoneyMetric label={costs?.contingencyRate != null ? `Buyer contingency reserve (${percent(costs.contingencyRate * 100)})` : "Buyer contingency reserve"} amount={costs?.contingency} pending={pending} />
            <MoneyMetric label="Total investor project cost" amount={costs?.projectCost} pending={pending} />
            <MoneyMetric label="Estimated investor profit after costs" amount={costs?.profit} range={scenarioMoneyRange(result, "investor_net_profit")} pending={pending} />
          </div>
          {central && !pending && <details className="wholesale-details" open={technicalView}>
            <summary>Buyer purchase and resale closing cost breakdown</summary>
            <dl className="deal-cost-breakdown">
              <div><dt>Purchase closing — percentage portion</dt><dd>{usd(central.acquisition.buyer_closing_percentage_cost)}</dd></div>
              <div><dt>Purchase closing — fixed portion</dt><dd>{usd(central.acquisition.buyer_closing_fixed_cost)}</dd></div>
              {Object.entries(central.disposition).map(([key,value]) => <div key={key}><dt>{key === "closing" ? "Resale closing costs" : key === "commission" ? "Resale brokerage commission" : key === "other" ? "Other resale expenses" : "Bundled resale expenses"}</dt><dd>{usd(value)}</dd></div>)}
            </dl><p>Simple mode combines resale closing and commission in one allowance. Use Technical view for itemized assumptions. No commission rate is mandatory.</p>
          </details>}
          {!pending && costs?.contingency != null && <p>Reserve {usd(costs.contingency)}{costs.contingencyBasis != null ? ` on a nonpurchase expense basis of ${usd(costs.contingencyBasis)}` : ""} is already deducted in investor project cost and profit. If the repair allowance already includes a repair contingency, the project reserve is additional.</p>}
          {!pending && costs && costs.contingency == null && <p className="scanner-muted">A separate buyer contingency reserve is not reported in this calculation. Legacy saved results may need recalculation under current assumptions.</p>}
          {!pending && costs && (carryingCost == null || carryingCost > 0 || technicalView) && <details className="wholesale-details" open={technicalView}>
            <summary>Buyer holding and financing costs {carryingCost != null ? `· ${usd(carryingCost)} deducted` : "· amounts not fully available"}</summary>
            <dl className="deal-cost-breakdown">
              <div><dt>Holding expenses{draft.terms.mode === "simple" ? " (bundled holding and financing)" : ""}</dt><dd>{usd(costs.holding)}</dd></div>
              {draft.terms.mode === "detailed" && <div><dt>Financing costs (interest, points, origination)</dt><dd>{usd(costs.financing)}</dd></div>}
            </dl>
            <p>These are modeled buyer-side expenses, not charges automatically paid by the wholesaler. Included in the investor-profit calculation where modeled.</p>
          </details>}
          <p>Estimated investor profit subtracts the buyer’s acquisition price, rehabilitation, closing, applicable carrying and financing costs, resale expenses, and reported contingency reserve from the modeled resale value. Resale and repair assumptions remain unverified.</p>
          <div className="wholesaler-expense-box">
            <h3>Optional estimated wholesaler out-of-pocket expense</h3>
            <p>This is a user-set allowance for costs you expect to personally pay, not a mandatory fee or charge to use the platform. Net wholesale income is gross assignment fee less this allowance. Leave it at $0 if none are expected.</p>
            {!technicalView && editable ? <label className="wholesale-field"><span>Estimated wholesale expenses ($)</span>
              <FormattedNumberInput value={draft.terms.own_cost} emptyWhenZero min={0} max={100_000_000} onValueChange={value => {
                if (value !== null && (!Number.isFinite(value) || value < 0 || value > 100_000_000)) return;
                setDraft(current => ({ ...current, terms: { ...current.terms, own_cost: value ?? 0 } }));
              }} placeholder="No expense" /></label> : <strong>{usd(draft.terms.own_cost)}</strong>}
            <p>Desired net income target: {draft.terms.target_fee ? usd(draft.terms.target_fee) : "No minimum target"}.</p>
          </div>
          {!technicalView && <p className="scanner-muted">Expand Technical view to inspect or adjust scenario-specific valuations, repair, financing and cash assumptions.</p>}
        </section>
        {crmPropertyId ? <WholesalePhotoEvidence propertyId={crmPropertyId} editable={editable}
          applyEstimate={range => setDraft(current => applyPhotoRepairRange(current, range))} /> :
          <section className="command-card"><h2>Property photos and renovation evidence</h2>
            <p>{editable ? "Save this opportunity to the CRM and open its saved analysis to upload photos you took or have permission to reuse and review priced AI-visible repair evidence." :
              "Photo-informed renovation estimates are available in a saved CRM analysis."}</p></section>}
        {technicalView && <fieldset className="wholesale-controls-frame" disabled={!editable}>
          <UnderwritingControls draft={draft} setDraft={setDraft} restore={() => setDraft(current => restoreMarketValues(current, row))} />
          {row.rehab_estimate_evidence && <section className="command-card">
            <h2>Initial automatic rehabilitation allowance</h2>
            <p>{usd(row.rehab_assumption)} · {row.rehab_estimate_evidence.profile} · {row.rehab_estimate_evidence.effective_date}</p>
            <p>{row.rehab_estimate_evidence.basis}</p>
            {row.rehab_estimate_evidence.bathroom_count_assumed && <p>Bathroom count unknown; one bath assumed for screening.</p>}
          </section>}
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
        <BuyerResearchPanel city={market.city} state={market.state} propertyType={row.property_type} buyerPrice={central?.buyer_acquisition_price} sqft={row.sqft} zipCode={row.zip_code} county={row.county} scanType={assumptions.property_type} />
        <details className="command-card"><summary>Seller representation, recorded history and estimated proceeds</summary>
          <SellerNegotiationEvidence propertyId={row.property_id} city={market.city ?? row.city} state={market.state ?? row.state} county={row.county} propertyType={row.property_type ?? assumptions.property_type} sellerPrice={centralSeller} listingRepresentation={row.listing_representation} listingRepresentatives={Boolean(row.listing_contacts?.length)} />
        </details>
        <SellerProposalWorkspace key={row.address} row={row} suggestedPrice={centralSeller} editable={editable} crmPropertyId={crmPropertyId} />
        {crmPanel}
        <details open={technicalView} className="command-card"><summary>Due diligence research</summary><WholesaleDueDiligence row={row} exclusions={exclusions} draft={notes?.research ?? {}}
          setDraft={research => updateNotes(current => ({ ...current, research }))}
          editable={editable} propertyId={crmPropertyId} /></details>
      </div>

      <aside className="workspace-sidebar">
        <section className="command-card facts-card">
          <h2>Property overview</h2>
          <dl>{facts.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value ?? "Unknown"}</dd></div>)}</dl>
          {market.screened_at && <p>Screened {new Date(market.screened_at).toLocaleString()}</p>}
          {missing.length > 0 && <p>Missing information · {missing.join(", ")}</p>}
        </section>
        <section className="command-card">
          <h2>Verification checklist</h2>
          <p>Check each item after you confirm it. Your selections are kept with this market search.</p>
          <ul className="wholesale-checklist">{checklist.map(item => <li key={item}><label>
            <input type="checkbox" checked={checked.includes(item)} disabled={!editable} onChange={event => {
              const confirm = event.target.checked;
              updateNotes(current => ({ ...current, checked: confirm
                ? [...(current.checked ?? []), item] : (current.checked ?? []).filter(value => value !== item) }));
            }} /> {item}
          </label></li>)}</ul>
        </section>
      </aside>
    </div>
  </main>;
}
