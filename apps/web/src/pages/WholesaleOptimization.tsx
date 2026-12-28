import { useEffect, useRef, useState } from "react";
import { api } from "../lib/api";
import { hypotheticalDraft, optimizationMoney, optimizationShortfall, optimizationThreshold, percent, scenarioNames, usd } from "./wholesaleAnalysisModel";
import type { Optimization, UnderwritingDraft, UnderwritingResult, RepairEstimateEvidence } from "./wholesaleAnalysisModel";
import { StrategyResults } from "./WholesaleStrategy";
import { claimSourceLabel, repairBreakdown, repairClaimPresentation, repairEvidenceSummary } from "./repairEvidenceModel";

export function RepairEvidenceOverview({evidence,allowance}:{evidence:RepairEstimateEvidence|undefined;allowance?:number|null}) {
  const summary=repairEvidenceSummary(evidence,allowance);
  return <div className="repair-evidence-overview">
    <p><strong>{summary.coverage}.</strong> No physical inspection confirmed by this source.</p>
    <p className="scanner-muted">{summary.source} · Cost data dated {summary.date}.</p>
    {summary.requiresReview&&<p className="wholesale-warning">Repair scope or pricing still needs checking. Missing information does not mean no repairs.</p>}
  </div>;
}

export function RepairSourceExplanation({ evidence, allowance, technical = false }: { evidence: RepairEstimateEvidence; allowance?:number|null; technical?: boolean }) {
  const summary=repairEvidenceSummary(evidence,allowance);
  const costs=repairBreakdown(evidence,allowance);
  const claims=Array.isArray(evidence.listing_repair_claims)?evidence.listing_repair_claims:[];
  const unknown=Array.isArray(evidence.unpriced_or_unquantified_claims)?evidence.unpriced_or_unquantified_claims:[];
  const deduped=[...new Map(unknown.map(item=>[JSON.stringify([item.category,item.observation,item.reason]),item])).values()];
  const money=(value:number|null)=>value===null?"Unknown":usd(value);
  return <div className="repair-evidence-detail">
    <p>Source coverage: {summary.descriptionFields.length?summary.descriptionFields.join(", ") : evidence.description_available===false?"No description fields supplied":"Specific description fields not recorded"}. Listing statements are unverified, not a contractor scope.</p>
    {claims.length>0&&<><h4>Work mentioned in the listing</h4><ul className="repair-evidence-claims">{claims.map((item,index)=>{
      const claim=repairClaimPresentation(item);
      return <li key={index}>
        <strong>“{item.observation}”</strong> · {claim.source}<br/>
        {claim.quantity}. <strong>{claim.estimate}</strong>. {claim.added}.
        {claim.unitRate&&<small>{claim.unitRate}.</small>}{technical&&item.basis&&<small>{item.basis}.</small>}
      </li>;
    })}</ul></>}
    {deduped.length>0&&<><h4>What still needs a quote or measurement</h4><ul className="repair-evidence-claims">{deduped.map((item,index)=><li key={index}><strong>“{item.observation}”</strong> · {claimSourceLabel(item.source)}<br/>{item.reason||"Extent or matching rate not recorded."}</li>)}</ul><p className="scanner-muted">Some checks overlap the work above. A minimum allowance or missing price is not a full repair budget.</p></>}
    <h4>How the original screening amount was built</h4>
    <dl className="deal-cost-breakdown repair-evidence-breakdown">
      <div><dt>General cosmetic-refresh planning budget</dt><dd>{money(costs.base)}</dd></div>
      <div><dt>Extra described work not already covered</dt><dd>{money(costs.extra)}</dd></div>
      <div><dt>Repair contingency{costs.reserveRate!==null? ` (${(costs.reserveRate*100).toLocaleString("en-US",{maximumFractionDigits:1})}%)`:""}</dt><dd>{money(costs.reserve)}</dd></div>
      {costs.rounding!==null&&costs.rounding>.02&&<div><dt>Rounding</dt><dd>{money(costs.rounding)}</dd></div>}
      <div><dt>Original screening allowance</dt><dd><strong>{money(costs.total)}</strong></dd></div>
    </dl>
    <p className="scanner-muted">{costs.base!==null?"The general amount assumes a cosmetic refresh using reported size and bathrooms, not that these repairs were observed.":"The original general budget breakdown is not recorded; no property-specific repair scope can be inferred."} {costs.listedClaimTotal!==null&&claims.some(item=>item.estimated_allowance!=null)?`Priced description claims totaled ${money(costs.listedClaimTotal)} before repair contingency; do not add that total again.`:"Unknown or unpriced claims are not a $0 quote."} Buyer project contingency, if enabled, is separate.</p>
    {costs.inconsistent&&<p className="wholesale-warning">Saved total and listed components do not fully reconcile; the amount may be capped or adjusted. Review the original assumptions before relying on them.</p>}
    <p><strong>Cost profile:</strong> {evidence.profile||"Unknown"} · {summary.source} · Effective {summary.date}. Combined material and labor allowances, not live quotes or independently checked prices.</p>
    {technical&&evidence.rate_source&&<p>Recorded rate source: {evidence.rate_source}</p>}
    {(technical||evidence.description_available===undefined)&&evidence.basis&&<details><summary>Original calculation notes</summary><p>{evidence.basis}</p></details>}
    {evidence.bathroom_count_assumed&&<p>One bathroom was assumed because the listing did not give a count.</p>}
    <p className="wholesale-warning">Hidden structural/mechanical work, permits, unseen rooms and actual contractor costs are not confirmed. Obtain a property-specific budget before relying on an offer.</p>
  </div>;
}

const criteriaLabels: Record<string, string> = {
  net_income: "Net wholesale income",
  investor_profit: "Investor profit",
  positive_seller_price: "Minimum valid seller price",
  buyer_discount: "Maximum buyer price at required discount",
};
const thresholdLabels: Record<string, string> = {
  max_seller_price: "Maximum seller price at all targets",
  income_only_seller_price: "Income-only seller price ceiling",
  seller_reduction: "Seller price reduction required",
  seller_discount_pct: "Seller discount required",
  max_rehab: "Maximum rehabilitation budget",
  max_holding: "Maximum holding budget",
  rehab_savings: "Rehabilitation savings required",
  holding_savings: "Holding savings required",
  combined_expense_savings: "Combined expense savings required",
  min_resale: "Minimum resale threshold requiring evidence",
  break_even_seller_price: "Seller ceiling at zero wholesale income",
};

/** Plain-language at-asking explanation; detailed solver output stays in Technical mode. */
export function SimpleDealGuidance({ diagnostic, asking }: { diagnostic: Optimization; asking: number }) {
  const ceiling = diagnostic.thresholds?.max_seller_price;
  const reduction = diagnostic.thresholds?.seller_reduction;
  const net = diagnostic.criteria.net_income?.current;
  return <div>
    <p>At the listed price{Number.isFinite(asking) ? ` of ${usd(asking)}` : ""}, {net == null || !Number.isFinite(net) ? "your profit is not known" :
      net < 0 ? `the deal is short by ${usd(Math.abs(net))}` : `your estimated profit is ${usd(net)}`}.</p>
    {ceiling?.status === "achievable" && ceiling.value != null && Number.isFinite(ceiling.value) && ceiling.value > 0
      ? <p>{ceiling.value < asking
        ? <>To meet your full profit goal and the buyer’s requirements, offer <strong>{usd(Math.floor(ceiling.value))} or less</strong>{reduction?.value != null && reduction.value > 0 ? ` (at least ${usd(Math.ceil(reduction.value))} below asking)` : ""}.</>
        : <>The asking price is within the calculated limit for your full profit goal and the buyer’s requirements.</>}</p>
      : <p>We don’t have a supported offer price for all your goals yet. Check the resale value, condition and costs before proceeding.</p>}
  </div>;
}

export function OptimizationDetails({ diagnostic }: { diagnostic: Optimization }) {
  return <>
    <dl>{Object.entries(diagnostic.criteria).map(([key, criterion]) => <div key={key}>
      <dt>{criteriaLabels[key]}</dt><dd>{criterion.status} · {optimizationMoney(criterion.current)} vs {optimizationMoney(criterion.threshold)}
        {criterion.status === "violated" && <> · {optimizationShortfall(criterion.shortfall)} shortfall ({percent(criterion.shortfall_pct)})</>}</dd>
    </div>)}</dl>
    {diagnostic.thresholds && <dl>{Object.entries(diagnostic.thresholds).map(([key, threshold]) => <div key={key}>
      <dt>{thresholdLabels[key]}</dt>
      <dd>{threshold.status === "achievable" ? optimizationThreshold(key, threshold.value)
        : threshold.status.replaceAll("_", " ")}</dd>
    </div>)}</dl>}
    {diagnostic.flexibility != null && <p>Financial flexibility {diagnostic.flexibility}/100. This describes modeled adjustments. Verify actual costs and seller terms independently.</p>}
  </>;
}

const zero = { discount: 0, rehab: 0, holding: 0 };

export default function WholesaleOptimization({ draft, baseline, apply }: {
  draft: UnderwritingDraft;
  baseline: UnderwritingResult;
  apply: (draft: UnderwritingDraft) => void;
}) {
  const [adjustments, setAdjustments] = useState(zero);
  const [preview, setPreview] = useState<{ draft: UnderwritingDraft; result: UnderwritingResult } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const active = useRef<AbortController | null>(null);
  useEffect(() => () => active.current?.abort(), []);

  function reset() {
    active.current?.abort();
    setAdjustments(zero);
    setPreview(null);
    setError("");
    setBusy(false);
  }

  async function evaluate() {
    const controller = new AbortController();
    active.current?.abort();
    active.current = controller;
    setError("");
    setBusy(true);
    setPreview(null);
    try {
      const adjusted = hypotheticalDraft(draft, baseline, adjustments);
      const result = await api.post<UnderwritingResult>("/wholesale-scanner/underwrite", adjusted, controller.signal);
      if (!controller.signal.aborted) setPreview({ draft: adjusted, result });
    } catch (failure) {
      if (!controller.signal.aborted) setError(failure instanceof Error ? failure.message : "Optimization unavailable.");
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  const diagnostic = (preview?.result ?? baseline).scenarios.central.optimization;
  return <section className="facts-card">
    <h3>Deal optimization</h3>
    <p>Test hypothetical savings against each valuation band. Holding savings apply to modeled carry, excluding separately itemized financing. Validate the savings independently.</p>
    <div className="wholesale-fields">
      {([["discount", "Seller discount from modeled price (%)"], ["rehab", "Rehabilitation savings ($)"],
        ["holding", "Holding savings ($)"]] as const).map(([key, label]) =>
        <label key={key} className="wholesale-field"><span>{label}</span>
          <input type="number" min={0} max={key === "discount" ? 99.99 : undefined} step="any" disabled={busy}
            value={adjustments[key]} onChange={event => {
              const value = Number(event.target.value);
              setAdjustments(current => ({ ...current, [key]: value }));
              setPreview(null);
              setError("");
            }} /></label>)}
    </div>
    <div className="wholesale-actions">
      <button type="button" className="wholesale-button" disabled={busy || !Object.values(adjustments).some(Boolean)}
        onClick={() => void evaluate()}>{busy ? "Calculating…" : "Evaluate adjustments"}</button>
      <button type="button" className="wholesale-button" onClick={reset}>Reset preview</button>
    </div>
    {error && <p role="alert" className="wholesale-warning">{error}</p>}
    <div className="wholesale-table"><table>
      <thead><tr><th scope="col">Valuation band</th><th scope="col">Original net</th>
        {preview && <th scope="col">Adjusted net</th>}<th scope="col">Income shortfall</th><th scope="col">Investor profit vs target</th></tr></thead>
      <tbody>{scenarioNames.map(name => {
        const original = baseline.scenarios[name];
        const adjusted = preview?.result.scenarios[name] ?? original;
        return <tr key={name}><th scope="row" className="wholesale-capitalize">{name}</th>
          <td>{optimizationMoney(original.net_wholesale_income)}</td>{preview && <td>{optimizationMoney(adjusted.net_wholesale_income)}</td>}
          <td>{optimizationShortfall(adjusted.optimization?.criteria.net_income?.shortfall)}</td>
          <td>{optimizationMoney(adjusted.investor_net_profit)} vs {optimizationMoney(adjusted.investor_required_profit)}</td></tr>;
      })}</tbody>
    </table></div>
    {preview && <button type="button" className="wholesale-button" onClick={() => { apply(preview.draft); reset(); }}>
      Apply to underwriting draft
    </button>}
    {preview?.result.scenarios.central.strategy?.mode === "listed_assignment" && <details>
      <summary>Hypothetical listed-assignment outcomes</summary>
      <StrategyResults cases={{ conservative: preview.result.scenarios.conservative.strategy,
        central: preview.result.scenarios.central.strategy, optimistic: preview.result.scenarios.optimistic.strategy }} />
    </details>}
    {diagnostic && <details><summary>Central scenario requirements</summary>
      <OptimizationDetails diagnostic={diagnostic} />
    </details>}
  </section>;
}
