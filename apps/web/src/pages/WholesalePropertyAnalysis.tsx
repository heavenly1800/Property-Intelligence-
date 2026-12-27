import { useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode, SetStateAction } from "react";
import { Link } from "react-router-dom";
import { api } from "../lib/api";
import { useWholesaleMarket, WholesaleViewToggle } from "../context/WholesaleMarketSession";
import { RehabilitationControls, UnderwritingControls } from "./WholesaleUnderwritingControls";
import WholesaleOptimization from "./WholesaleOptimization";
import { StrategyResults } from "./WholesaleStrategy";
import WholesaleDueDiligence from "./WholesaleDueDiligence";
import WholesalePhotoEvidence from "./WholesalePhotoEvidence";
import { applyPhotoRepairRange } from "./wholesalePhotoEvidenceModel";
import type { Exclusion } from "./wholesaleAcquisitionModel";
import { initialDraft, initialMatchedDraft, matchingNegotiationPrice, percent, restoreMarketValues, safeListingLink, scannerPath, scenarioNames, usd, withScenarioSellerPrice } from "./wholesaleAnalysisModel";
import type { Comp, Deal, ScanResult, ScannerAssumptions, ScenarioName, UnderwritingDraft, UnderwritingOutcome, UnderwritingResult, WorkspaceNotes } from "./wholesaleAnalysisModel";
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
  wholesaler_expenses: "Wholesaler transaction expenses",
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

function CalculationBreakdown({ outcome }: { outcome: UnderwritingOutcome }) {
  const groups = [
    ["Acquisition", { negotiated_seller_price: outcome.negotiated_purchase_price,
      gross_assignment_fee: outcome.assignment_fee, buyer_acquisition_price: outcome.buyer_acquisition_price, ...outcome.acquisition }],
    ["Rehabilitation", { rehab_cost: outcome.rehab_cost }],
    ["Holding expenses", outcome.holding],
    ["Financing expenses", { interest: outcome.financing.interest, points: outcome.financing.points, origination: outcome.financing.origination }],
    ["Disposition", outcome.disposition],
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
    <p>Earnest money is assumed credited or recoverable under the contract. Confirm deposit and loan terms before relying on the cash figures.</p>
  </>;
}

function Comparables({ comps, excluded }: { comps: Comp[]; excluded: Comp[] }) {
  if (!comps.length && !excluded.length) return <p>No usable nearby comparable sales were returned.</p>;
  return <div className="wholesale-table"><table>
    <thead><tr>{["Comparable", "Sale date", "Sale price", "Sq ft", "Distance", "$/sq ft", "Weight", "Condition", "Evidence decision"].map(heading =>
      <th key={heading} scope="col">{heading}</th>)}</tr></thead>
    <tbody>{[...comps, ...excluded].map((comp, index) => <tr key={`${comp.source_id ?? comp.comp_address}-${index}`}>
      <th scope="row">{comp.comp_address ?? "Address unavailable"}</th><td>{comp.sale_date?.slice(0, 10)}</td>
      <td>{usd(comp.sale_price)}</td><td>{comp.sqft.toLocaleString()}</td><td>{comp.distance_miles} mi</td>
      <td>{usd(comp.price_per_sqft)}</td><td>{percent(comp.valuation_weight == null ? null : comp.valuation_weight * 100)}</td>
      <td>{comp.condition ?? "Unknown"}</td><td>{comp.reason ?? "Scanner comparable"}</td>
    </tr>)}</tbody>
  </table></div>;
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
  const listingLink = listingSource ?? safeListingLink(row.listing_search_url);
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
  const atAsk = scenarioNames.every(name => (draft.scenarios[name].seller_price ?? draft.asking_price) === draft.asking_price);
  const usesMatchPrice = matchPrice != null && scenarioNames.every(name => draft.scenarios[name].seller_price === matchPrice);
  const quickFacts = [
    ["Central projected net wholesale income", usd(central?.net_wholesale_income)],
    ["Conservative net at buyer ceiling", usd(conservative?.net_at_buyer_ceiling)],
    ["Assumed seller price (central)", usd(centralSeller)],
    ...(centralSeller !== conservativeSeller ? [["Assumed seller price (conservative)", usd(conservativeSeller)]] : []),
    ["Conservative seller ceiling for full income target", usd(conservative?.max_seller_offer)],
    ["Discount needed for full income target", percent(conservative?.required_discount_pct)],
    ["Assumed discount from original asking", percent(row.asking_price > 0 ? (1 - centralSeller / row.asking_price) * 100 : null)],
    ["Central buyer acquisition ceiling", usd(central?.buyer_ceiling)],
    ["Asking price", usd(row.asking_price)],
  ];

  return <main className="acquisition-workspace wholesale-workspace">
    <Link to={scannerPath}>← Back to {marketName || "market results"}</Link>
    <header className="workspace-header">
      <div><h1 ref={title} tabIndex={-1}>{row.address}</h1><div className="property-meta">
        <span>Scanner classification · {row.category}</span>
        <span>{row.comparable_evidence_score == null ? row.comp_quality : `${row.comparable_evidence_score}/100 evidence · ${row.comparable_evidence_quality ?? row.comp_quality}`}</span>
        <span>ARV and repair condition unverified</span>
      </div></div>
      <div className="wholesale-workspace-actions"><WholesaleViewToggle />{actions}</div>
    </header>

    <section className="command-card decision-panel" aria-labelledby="wholesale-summary" aria-busy={pending}>
      <h2 id="wholesale-summary">{usesMatchPrice ? "Matched negotiation scenario" : atAsk ? "Asking-price scenario" : "Negotiated underwriting scenario"}</h2>
      <p>{usesMatchPrice ? "Uses the hypothetical seller price that qualified in market discovery. This is not an accepted offer or verified profit." :
        atAsk ? "Models paying the original asking price before any seller negotiation." :
        "Models the seller prices you have entered; confirm acceptance and condition independently."}</p>
      {matchPrice != null && editable && <div className="wholesale-actions">
        <button className="wholesale-button" type="button" disabled={usesMatchPrice}
          onClick={() => setDraft(current => withScenarioSellerPrice(current, matchPrice))}>Use scanner match price ({usd(matchPrice)})</button>
        <button className="wholesale-button" type="button" disabled={atAsk}
          onClick={() => setDraft(current => withScenarioSellerPrice(current, null))}>Compare at asking price</button>
      </div>}
      {!atAsk && <details className="wholesale-details"><summary>Original asking-price snapshot (before negotiation)</summary>
        <p>Stored scan, not recalculated with later edits. Asking {usd(row.asking_price)} · Conservative signed net at buyer ceiling {usd(row.downside_net)} · Central signed net {usd(row.net_assignment_at_asking_proxy)}.</p>
      </details>}
      <div className="deal-metrics">{quickFacts.map(([label, value]) => <div className="metric" key={label}>
        <span>{label}</span><strong>{value}</strong>
      </div>)}</div>
      {central?.negotiation_range && <p>
        Model full-target offer range {usd(central.negotiation_range.low)}–{usd(central.negotiation_range.high)}.
        {" "}Suggested starting point {usd(central.negotiation_range.recommended)}.
      </p>}
      {row.flags && <p className="wholesale-warning">{row.flags.replaceAll("; ", " · ")}</p>}
      {Array.from(new Set([...(central?.warnings ?? []), ...(conservative?.warnings ?? [])])).map(warning =>
        <p className="wholesale-warning" key={warning}>{warning}</p>)}
      <p role="status">{pending ? "Calculating assumptions…" : !storedResults && calculated?.error ? "Calculation needs attention." : "Assumptions calculated."}</p>
      {!pending && !storedResults && calculated?.error && <p role="alert">{calculated.error} Check rates, durations, and repair ranges.</p>}
    </section>

    <div className="workspace-grid">
      <div className="workspace-primary">
        {!technicalView && <section className="command-card">
          <h2>Key deal numbers</h2>
          <div className="deal-metrics">{[
            ["Estimated central resale value", usd(central?.resale_value)],
            ["Central rehab allowance", usd(central?.rehab_cost ?? draft.scenarios.central.repair_override ?? draft.rehab_allowance)],
            ["Holding and financing", usd(central ? Object.values(central.holding).reduce<number>((sum, value) => sum + (value ?? 0), 0) + (central.financing.interest ?? 0) + (central.financing.points ?? 0) + (central.financing.origination ?? 0) : draft.terms.mode === "simple" ? draft.terms.bundled_holding : null)],
            ["Wholesale transaction expenses", usd(draft.terms.own_cost)],
            ["Estimated investor profit", usd(central?.investor_net_profit)],
            ["Net income target", draft.terms.target_fee ? usd(draft.terms.target_fee) : "No target"],
          ].map(([label, value]) => <div className="metric" key={label}><span>{label}</span><strong>{value}</strong></div>)}</div>
          <p>Estimates only. Expand Technical view to adjust valuation, rehab, financing, transaction expenses and strategy.</p>
        </section>}
        {crmPropertyId ? <WholesalePhotoEvidence propertyId={crmPropertyId} editable={editable}
          applyEstimate={range => setDraft(current => applyPhotoRepairRange(current, range))} /> :
          <section className="command-card"><h2>Property photos and renovation evidence</h2>
            <p>{editable ? "Save this opportunity to the CRM and open its saved analysis to upload photos and review priced AI-visible repair evidence." :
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
        <section className="command-card" aria-labelledby="listing-contacts">
          <h2 id="listing-contacts">Seller’s listing contacts</h2>
          <p>From the cached listing, if supplied. These are listing representatives, not verified owners. Confirm current contact details before outreach.</p>
          {row.listing_contacts?.length ? row.listing_contacts.map((contact, index) =>
            <div key={index}><strong>{contact.role}{contact.name ? " · " + contact.name : ""}</strong>
              {contact.phone && <p>Phone: {contact.phone}</p>}
              {contact.email && <p>Email: {contact.email}</p>}
            </div>) : <p>No listing contact was supplied. Open the listing to look for the seller’s representative.</p>}
        </section>
        <section className="command-card" aria-labelledby="wholesale-comps">
          <h2 id="wholesale-comps">Comparable sales</h2>
          <p>V{market.valuation_engine_version ?? "4"} screens for similar properties within up to three miles and 180 days.
            Weights reflect proximity, recency, and size. Evidence points describe the quality of the input sample.</p>
          {row.evidence_score_components && <details className="wholesale-details">
            <summary>Evidence score breakdown</summary>
            <ul>{Object.entries(row.evidence_score_components).map(([key, value]) =>
              <li key={key}>{key.replaceAll("_", " ")} · {value} points</li>)}</ul>
          </details>}
          {technicalView ? <Comparables comps={comps} excluded={row.excluded_comparables ?? []} /> :
            <details><summary>{comps.length} comparable sale{comps.length === 1 ? "" : "s"} · inspect evidence</summary>
              <Comparables comps={comps} excluded={row.excluded_comparables ?? []} /></details>}
        </section>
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
          {listingLink && <a href={listingLink} target="_blank" rel="noreferrer">
            {listingSource ? "Open listing source" : "Look up listing"}
          </a>}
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
