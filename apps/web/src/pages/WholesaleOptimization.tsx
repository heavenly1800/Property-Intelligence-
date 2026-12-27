import { useEffect, useRef, useState } from "react";
import { api } from "../lib/api";
import { hypotheticalDraft, optimizationMoney, optimizationShortfall, optimizationThreshold, percent, scenarioNames, usd } from "./wholesaleAnalysisModel";
import type { Optimization, UnderwritingDraft, UnderwritingResult, RepairEstimateEvidence } from "./wholesaleAnalysisModel";
import { StrategyResults } from "./WholesaleStrategy";

export function RepairSourceExplanation({ evidence, technical = false }: { evidence: RepairEstimateEvidence; technical?: boolean }) {
  if (evidence.description_available === undefined) return <>
    <p>{evidence.profile} · {evidence.effective_date}</p><p>{evidence.basis}</p>
  </>;
  const priced = evidence.listing_repair_claims ?? [];
  const unknown = evidence.unpriced_or_unquantified_claims ?? [];
  return <>
    <p>{!evidence.description_available ? "No listing description was available. We estimated a general repair budget." : !priced.length && !unknown.length ?
      "The listing does not describe specific repairs. We still include a general repair budget." : "The listing describes the following work. These statements have not been verified:"}</p>
    {priced.length > 0 && <ul>{priced.map((item,index) => <li key={index}>
      {item.observation}: {item.estimated_allowance == null ? "Quote needed" : usd(item.estimated_allowance)}
      {item.additional_allowance === 0 && item.estimated_allowance != null ? " (already included in the general budget)" : ""}
      {item.quantity == null && item.estimated_allowance != null ? " (minimum cost only; amount of work unknown)" : ""}
      {technical && item.basis && <small> · {item.basis}</small>}
    </li>)}</ul>}
    {unknown.length > 0 && <p><strong>Needs checking:</strong> {unknown.map(item => item.observation).filter((value,index,all)=>all.indexOf(value)===index).join("; ")}.</p>}
    {evidence.planning_allowance != null && <p>General repair budget: {usd(evidence.planning_allowance)}
      {evidence.additional_allowance ? ` + ${usd(evidence.additional_allowance)} for extra listed work` : ""}
      {evidence.repair_contingency_cost ? ` + ${usd(evidence.repair_contingency_cost)} for unexpected repair costs` : ""}.</p>}
    <p>Cost source: {evidence.profile} ({evidence.rate_profile_match ?? "rate source unknown"}), {evidence.effective_date}. These are estimated material and labor costs, not confirmed contractor quotes.</p>
    {technical && <p>{evidence.rate_source}</p>}
    {evidence.scope_verification_required && <p className="wholesale-warning">Some repairs may cost more than this estimate. Confirm the work and get quotes before making an offer.</p>}
    {evidence.bathroom_count_assumed && <p>One bathroom was assumed because the listing did not give a count.</p>}
  </>;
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
