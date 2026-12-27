import FormattedNumberInput from "../components/ui/FormattedNumberInput";
import { listedStrategyDefaults, optimizationMoney, optimizationThreshold, percent, scenarioNames } from "./wholesaleAnalysisModel";
import type { ScenarioName, StrategyAnalysis, WholesaleStrategy } from "./wholesaleAnalysisModel";

export function StrategyControls({ value, onChange, disabled = false }: {
  value?: WholesaleStrategy | null; onChange: (value: WholesaleStrategy) => void; disabled?: boolean;
}) {
  const strategy = value ?? { ...listedStrategyDefaults, mode: "investor_value" as const };
  return <div className="wholesale-fields">
    <label className="wholesale-field"><span>How should the buyer price be set?</span>
      <select value={strategy.mode} disabled={disabled}
        onChange={event => onChange({ ...strategy, mode: event.target.value as WholesaleStrategy["mode"] })}>
        <option value="listed_assignment">Buyer pays less than the asking price</option>
        <option value="investor_value">Buyer price based on investment profit</option>
      </select>
    </label>
    {strategy.mode === "listed_assignment" && <>
      <label className="wholesale-field"><span>Measure buyer discount by</span>
        <select value={strategy.buyer_discount_unit} disabled={disabled} onChange={event =>
          onChange({ ...strategy, buyer_discount_unit: event.target.value as WholesaleStrategy["buyer_discount_unit"],
            buyer_discount: event.target.value === "percent" ? 5 : 1_000 })}>
          <option value="percent">Percent of asking price</option><option value="dollars">Dollars below ask</option>
        </select>
      </label>
      <label className="wholesale-field"><span>Minimum savings for buyer</span>
        <FormattedNumberInput key={strategy.buyer_discount_unit} value={strategy.buyer_discount} disabled={disabled} min={0}
          max={strategy.buyer_discount_unit === "percent" ? 99.99 : 100_000_000}
          onValueChange={next => onChange({ ...strategy, buyer_discount: next ?? 0 })} />
      </label>
      <label className="wholesale-field"><span>Largest discount you want to request (%)</span>
        <FormattedNumberInput value={Number((strategy.max_seller_discount_rate * 100).toFixed(4))} disabled={disabled} min={0}
          max={100} onValueChange={next =>
            onChange({ ...strategy, max_seller_discount_rate: (next ?? 0) / 100 })} />
      </label>
    </>}
  </div>;
}

const bindingNames: Record<string, string> = {
  buyer_discount: "Buyer discount from asking price", investor_return: "Investor profit requirement",
  fixed_assignment_fee: "Fixed assignment fee",
};

export function StrategyResults({ cases }: { cases: Partial<Record<ScenarioName, StrategyAnalysis>> }) {
  const current = cases.central;
  if (!current || current.mode === "investor_value") return <p>
    {current?.legacy !== false ? "Legacy investor-value assignment." : "Buyer price based on investment profit."} A buyer can pay above ask if investor economics support it.
  </p>;
  return <section className="facts-card">
    <h3>Listed-property assignment</h3>
    <p>Reference ask {optimizationMoney(current.reference_asking_price)} · {current.reference_source ? "Cached listing" : "Source unavailable"} ·
      {" "}Last seen {current.reference_last_seen_at ?? current.reference_last_seen_on ?? "unavailable"} ({current.reference_status.replaceAll("_", " ")}).</p>
    <p>Minimum savings for buyer {optimizationMoney(current.required_buyer_discount)} · Preferred seller discount limit {percent(current.max_seller_discount_pct)}.</p>
    <p>Figures show a potential contract at the seller ceiling. Verify the current asking price, contract terms and investor assumptions before relying on it.</p>
    {scenarioNames.map(name => {
      const result = cases[name];
      if (result?.mode !== "listed_assignment") return null;
      const proposal = result.proposed;
      const seller = optimizationThreshold("max_seller_price", result.max_seller_contract_price);
      return <details key={name} open={name === "central"} className="wholesale-details">
        <summary><span className="wholesale-capitalize">{name}</span> · Seller ceiling {seller}</summary>
        <p>{result.status}. {result.binding_constraints.map(key => bindingNames[key] ?? key).join(" · ")}</p>
        <dl className="wholesale-fields">
          <div><dt>Buyer ceiling</dt><dd>{optimizationThreshold("max_buyer_price", result.max_buyer_acquisition_price)}</dd></div>
          <div><dt>Proposed buyer price</dt><dd>{optimizationMoney(proposal?.buyer_acquisition_price)}</dd></div>
          <div><dt>Buyer discount from ask</dt><dd>{optimizationMoney(proposal?.buyer_discount)}</dd></div>
          <div><dt>Required seller reduction</dt><dd>{optimizationThreshold("seller_reduction", result.required_seller_reduction)} · {optimizationThreshold("seller_discount_pct", result.required_seller_discount_pct)}</dd></div>
          <div><dt>Gross assignment fee</dt><dd>{optimizationMoney(proposal?.assignment_fee)}</dd></div>
          <div><dt>Wholesaler expenses</dt><dd>{optimizationMoney(result.wholesaler_expenses)}</dd></div>
          <div><dt>Net wholesale income</dt><dd>{optimizationMoney(proposal?.net_wholesale_income)}</dd></div>
          <div><dt>Investor profit vs target</dt><dd>{optimizationMoney(proposal?.investor_net_profit)} vs {optimizationMoney(proposal?.investor_required_profit)}</dd></div>
          <div><dt>Investor return</dt><dd>{percent(proposal?.investor_roi_pct)}</dd></div>
        </dl>
      </details>;
    })}
    {current.expense_savings_at_preferred_seller_price != null && <p>Central scenario needs {optimizationThreshold("required_savings",
      current.expense_savings_at_preferred_seller_price)} in verified savings at the preferred seller discount limit.</p>}
  </section>;
}
