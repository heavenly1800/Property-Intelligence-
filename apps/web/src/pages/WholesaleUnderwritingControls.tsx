import { useState } from "react";
import type { Dispatch, SetStateAction } from "react";
import { api } from "../lib/api";
import { StrategyControls } from "./WholesaleStrategy";
import { scenarioNames, usd } from "./wholesaleAnalysisModel";
import type { Catalog, Deal, RepairAllowance, ScanResult, ScenarioName, Terms, UnderwritingDraft, UnderwritingResult } from "./wholesaleAnalysisModel";

type DraftSetter = Dispatch<SetStateAction<UnderwritingDraft>>;

function NumberField({ label, value, onChange, min = 0, max = 100_000_000, step = "any", placeholder }: {
  label: string; value: number | null; onChange: (next: number | null) => void;
  min?: number; max?: number; step?: string | number; placeholder?: string;
}) {
  return <label className="wholesale-field">
    <span>{label}</span>
    <input type="number" value={value ?? ""} min={min} max={max} step={step} placeholder={placeholder}
      onChange={event => onChange(event.target.value === "" ? null : Number(event.target.value))} />
  </label>;
}

const simpleFields = [
  ["bundled_holding", "Holding and financing allowance ($)"],
  ["bundled_resale_rate", "Bundled resale expenses (%)"],
] as const;
const commonFields = [
  ["buy_rate", "Buyer purchase closing (%)"],
  ["investor_margin", "Investor profit target (% of resale)"],
  ["own_cost", "Optional estimated wholesaler out-of-pocket cost ($)"],
  ["buyer_contingency_rate", "Buyer contingency reserve (% of non-purchase costs)"],
  ["target_fee", "Desired net wholesale income ($)"],
] as const;
const otherFields = [
  ["minimum_investor_profit", "Minimum investor profit ($)"],
  ["wholesaler_earnest", "Wholesaler earnest money ($)"],
  ["buyer_earnest", "Buyer earnest money ($)"],
  ["renovation_months", "Renovation duration (months)"],
  ["holding_months", "Default holding duration (months)"],
] as const;
const detailedSections = {
  Acquisition: [["purchase_closing_fixed", "Fixed buyer purchase closing ($)"]],
  "Monthly holding": [
    ["monthly_taxes", "Property taxes ($/mo)"], ["monthly_insurance", "Insurance ($/mo)"],
    ["monthly_utilities", "Utilities ($/mo)"], ["monthly_other", "Other holding costs ($/mo)"],
  ],
  Financing: [
    ["loan_fraction", "Loan share of buyer price (%)"], ["annual_interest_rate", "Annual interest (%)"],
    ["points_rate", "Loan points (%)"], ["origination_fee", "Fixed lender origination fee ($)"],
  ],
  Disposition: [
    ["resale_closing_rate", "Resale closing (%)"], ["commission_rate", "Agent commission (%)"],
    ["resale_other", "Other disposition costs ($)"],
  ],
} as const;
const rates = new Set<keyof Terms>([
  "buy_rate", "bundled_resale_rate", "investor_margin", "loan_fraction", "annual_interest_rate",
  "points_rate", "resale_closing_rate", "commission_rate", "buyer_contingency_rate",
]);

export function UnderwritingControls({ draft, setDraft, restore }: {
  draft: UnderwritingDraft; setDraft: DraftSetter; restore: () => void;
}) {
  function updateCase(name: ScenarioName, field: "resale_value" | "seller_price" | "repair_override" | "holding_months" | "holding_savings", value: number | null) {
    setDraft(current => ({
      ...current,
      scenarios: { ...current.scenarios, [name]: { ...current.scenarios[name], [field]: value,
        ...(field === "resale_value" ? { valuation_basis: "manual_assumption" as const } : {}) } },
    }));
  }

  function updateTerms<K extends keyof Terms>(key: K, value: Terms[K]) {
    setDraft(current => ({ ...current, terms: { ...current.terms, [key]: value } }));
  }

  function term(field: Exclude<keyof Terms, "mode">, label: string) {
    const isRate = rates.has(field);
    const months = field === "holding_months" || field === "renovation_months";
    const value = draft.terms[field] ?? (field === "assignment_fee" ? null : 0);
    return <NumberField key={field} label={label} min={months ? 1 : 0}
      max={isRate ? 100 : months ? 120 : undefined} step={months ? 1 : "any"}
      value={isRate && value !== null ? Number((value * 100).toFixed(6)) : value}
      onChange={next => updateTerms(field, next === null
        ? field === "assignment_fee" ? null : months ? 1 : 0
        : isRate ? next / 100 : next)} placeholder={field === "assignment_fee" ? "Use modeled ceiling" : undefined} />;
  }

  return <section className="command-card" aria-labelledby="wholesale-assumptions">
    <h2 id="wholesale-assumptions">Valuation and assumptions</h2>
    <p>Valuation uses recent neighborhood sales. The range is an underwriting stress range. ARV remains unverified.</p>
    <StrategyControls value={draft.strategy} onChange={strategy => setDraft(current => ({ ...current, strategy }))} />
    <div className="wholesale-scenarios">
      {scenarioNames.map(name => {
        const entry = draft.scenarios[name];
        return <fieldset key={name}>
          <legend className="wholesale-capitalize">{name}</legend>
          <NumberField label="Estimated resale value ($)" value={entry.resale_value} min={1}
            onChange={value => updateCase(name, "resale_value", value)} placeholder="Value unavailable" />
          <small>{entry.valuation_basis === "manual_assumption" ? "Manual assumption" : "Scanner market-value proxy"}</small>
          <NumberField label="Negotiated seller price ($)" value={entry.seller_price}
            onChange={value => updateCase(name, "seller_price", value)} placeholder={`Asking ${usd(draft.asking_price)}`} />
          <details>
            <summary>Scenario overrides</summary>
            <NumberField label="Rehab total override ($)" value={entry.repair_override}
              onChange={value => updateCase(name, "repair_override", value)} placeholder="Use selected rehab scenario" />
            <NumberField label="Holding (months)" value={entry.holding_months} min={1} max={120} step={1}
              onChange={value => updateCase(name, "holding_months", value)} placeholder={String(draft.terms.holding_months)} />
            <NumberField label="Hypothetical holding savings ($)" value={entry.holding_savings ?? 0}
              onChange={value => updateCase(name, "holding_savings", value ?? 0)} />
          </details>
        </fieldset>;
      })}
    </div>
    {scenarioNames.some(name => draft.scenarios[name].valuation_basis === "manual_assumption") &&
      <button className="wholesale-button" type="button" onClick={restore}>Restore scanner values</button>}
    <div className="wholesale-fields">{commonFields.map(([field, label]) => term(field, label))}</div>
    <p>Buyer contingency reserves cover modeled non-purchase buyer project costs, including repairs, holding, financing, closing and resale costs. The reserve is deducted once, not a verified cost. If the repair allowance already includes a repair contingency, this project reserve is additional. Wholesaler expenses are optional estimates: enter only anticipated out-of-pocket costs.</p>
    <details className="wholesale-details">
      <summary>Advanced expenses, deposits, and financing</summary>
      <label className="wholesale-field"><span>Expense mode</span>
        <select value={draft.terms.mode} onChange={event => updateTerms("mode", event.target.value === "detailed" ? "detailed" : "simple")}>
          <option value="simple">Simple bundled allowances</option>
          <option value="detailed">Detailed itemized expenses</option>
        </select>
      </label>
      <div className="wholesale-fields">{term("assignment_fee", "Fixed assignment fee ($)")}
        {otherFields.map(([field, label]) => term(field, label))}
      </div>
      {draft.terms.mode === "simple"
        ? <div className="wholesale-fields">{simpleFields.map(([field, label]) => term(field, label))}</div>
        : <>
          <p>The loan is modeled as interest-only on the end buyer’s purchase through resale. Detailed expenses replace the bundled holding and resale allowances.</p>
          {Object.entries(detailedSections).map(([heading, fields]) => <fieldset className="wholesale-fields" key={heading}>
            <legend>{heading}</legend>{fields.map(([field, label]) => term(field, label))}
          </fieldset>)}
        </>}
    </details>
  </section>;
}

const emptyAllowance: RepairAllowance = {
  category: "Manual allowance", unit: "lump sum", quantity: 1,
  unit_cost_low: 0, unit_cost_high: 0, minimum_low: 0, minimum_high: 0, override: null,
};

export function RehabilitationControls({ row, market, draft, setDraft, result }: {
  row: Deal; market: Pick<ScanResult, "city" | "state">; draft: UnderwritingDraft; setDraft: DraftSetter; result: UnderwritingResult | null;
}) {
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [catalogItem, setCatalogItem] = useState("");
  const [catalogStatus, setCatalogStatus] = useState("");
  const [loading, setLoading] = useState(false);
  const scope = draft.repair_scope;

  async function loadCatalog() {
    setLoading(true);
    setCatalogStatus("");
    try {
      const query = new URLSearchParams({
        city: row.city ?? market.city ?? "", state: row.state ?? market.state ?? "",
        county: row.county ?? "", zip_code: row.zip_code ?? "",
      });
      const response = await api.get<Catalog>("/wholesale-scanner/repair-catalog?" + query);
      setCatalog(response);
      setCatalogItem(response.items[0]?.category ?? "");
    } catch (error) {
      setCatalogStatus(error instanceof Error ? error.message : "The catalog is unavailable. Manual allowances are available.");
    } finally {
      setLoading(false);
    }
  }

  function add(allowance: RepairAllowance, regional?: Catalog) {
    setDraft(current => {
      const existing = current.repair_scope;
      if (existing && existing.items.length >= 30) return current;
      return { ...current, repair_scope: {
        profile_name: regional?.profile.profile_name ?? existing?.profile_name ?? null,
        contingency_rate: existing?.contingency_rate ?? (regional ? regional.contingency_pct / 100 : 0),
        items: [...(existing?.items ?? []), { ...allowance }],
      } };
    });
  }

  function updateItem(index: number, updates: Partial<RepairAllowance> | null) {
    setDraft(current => {
      const existing = current.repair_scope;
      if (!existing) return current;
      const items = updates === null ? existing.items.filter((_, i) => i !== index)
        : existing.items.map((item, i) => i === index ? { ...item, ...updates } : item);
      return { ...current, repair_scope: items.length ? { ...existing, items } : null };
    });
  }

  const rate = catalog?.items.find(item => item.category === catalogItem);
  return <section className="command-card" aria-labelledby="wholesale-rehab">
    <h2 id="wholesale-rehab">Rehabilitation</h2>
    <p>Property condition is unknown. Select only scope you intend to underwrite. Verify quantities and labor and material allowances before use.</p>
    {!scope && <NumberField label="Central rehab allowance ($)" value={draft.rehab_allowance}
      onChange={value => setDraft(current => ({ ...current, rehab_allowance: value ?? 0 }))} />}
    <details className="wholesale-details">
      <summary>Itemized repairs and regional pricing</summary>
      <p>Adding a line replaces the bundled rehab estimate across scenarios. A scenario total override takes precedence.</p>
      <div className="wholesale-actions">
        <button className="wholesale-button" type="button" disabled={loading} onClick={() => void loadCatalog()}>
          {loading ? "Loading rates…" : catalog ? "Reload regional rates" : "Load regional rates"}
        </button>
        <button className="wholesale-button" type="button" disabled={(scope?.items.length ?? 0) >= 30}
          onClick={() => add(emptyAllowance)}>Add manual line</button>
        {scope && <button className="wholesale-button" type="button"
          onClick={() => setDraft(current => ({ ...current, repair_scope: null }))}>Use bundled rehab</button>}
      </div>
      {catalogStatus && <p role="status">{catalogStatus}</p>}
      {catalog && <>
        <p>{catalog.profile.profile_name} · {catalog.match_reason} · Effective {catalog.profile.effective_date}</p>
        <div className="wholesale-actions">
          <label className="wholesale-field"><span>Repair category</span><select value={catalogItem} onChange={event => setCatalogItem(event.target.value)}>
            {catalog.items.map(item => <option key={item.category}>{item.category}</option>)}
          </select></label>
          <button className="wholesale-button" type="button" disabled={!rate || (scope?.items.length ?? 0) >= 30}
            onClick={() => rate && add({
              category: rate.category, unit: rate.unit_type, quantity: 1, unit_cost_low: rate.cost_low_per_unit,
              unit_cost_high: rate.cost_high_per_unit, minimum_low: rate.minimum_job_cost_low,
              minimum_high: rate.minimum_job_cost_high, override: null,
            }, catalog)}>Add regional line</button>
        </div>
        {rate && <p>{usd(rate.cost_low_per_unit)}–{usd(rate.cost_high_per_unit)} per {rate.unit_type}. {rate.labor_material_notes}</p>}
      </>}
      {scope && <>
        {scope.profile_name && <p>Rate profile used in scope · {scope.profile_name}</p>}
        <NumberField label="Rehab contingency (%)" value={Number((scope.contingency_rate * 100).toFixed(6))} max={100}
          onChange={value => setDraft(current => current.repair_scope
            ? { ...current, repair_scope: { ...current.repair_scope, contingency_rate: (value ?? 0) / 100 } }
            : current)} />
        {scope.items.map((item, index) => <fieldset key={index} className="wholesale-fields">
          <legend>Repair line {index + 1}</legend>
          <label className="wholesale-field"><span>Category</span><input value={item.category} maxLength={120}
            onChange={event => updateItem(index, { category: event.target.value })} /></label>
          <label className="wholesale-field"><span>Unit</span><input value={item.unit} maxLength={120}
            onChange={event => updateItem(index, { unit: event.target.value })} /></label>
          <NumberField label="Quantity" value={item.quantity} max={100_000} onChange={value => updateItem(index, { quantity: value ?? 0 })} />
          <NumberField label="Unit allowance low ($)" value={item.unit_cost_low} onChange={value => updateItem(index, { unit_cost_low: value ?? 0 })} />
          <NumberField label="Unit allowance high ($)" value={item.unit_cost_high} onChange={value => updateItem(index, { unit_cost_high: value ?? 0 })} />
          <NumberField label="Minimum job cost low ($)" value={item.minimum_low} onChange={value => updateItem(index, { minimum_low: value ?? 0 })} />
          <NumberField label="Minimum job cost high ($)" value={item.minimum_high} onChange={value => updateItem(index, { minimum_high: value ?? 0 })} />
          <NumberField label="Line total override ($)" value={item.override} onChange={value => updateItem(index, { override: value })} />
          <button className="wholesale-button" type="button" onClick={() => updateItem(index, null)}>Remove line {index + 1}</button>
        </fieldset>)}
        {result?.rehab && <div className="wholesale-table"><table>
          <caption>Itemized rehab totals</caption>
          <thead><tr><th scope="col">Allowance</th><th scope="col">Low</th><th scope="col">Central</th><th scope="col">High</th></tr></thead>
          <tbody>
            {result.rehab.items.map((item, index) => <tr key={index}><th scope="row">{item.category}</th>
              <td>{usd(item.low)}</td><td>{usd(item.central)}</td><td>{usd(item.high)}</td></tr>)}
            <tr><th scope="row">Subtotal</th><td>{usd(result.rehab.subtotals.low)}</td><td>{usd(result.rehab.subtotals.central)}</td><td>{usd(result.rehab.subtotals.high)}</td></tr>
            <tr><th scope="row">Contingency</th><td>{usd(result.rehab.contingencies.low)}</td><td>{usd(result.rehab.contingencies.central)}</td><td>{usd(result.rehab.contingencies.high)}</td></tr>
            <tr><th scope="row">Total</th><td>{usd(result.rehab.totals.low)}</td><td>{usd(result.rehab.totals.central)}</td><td>{usd(result.rehab.totals.high)}</td></tr>
          </tbody>
        </table></div>}
      </>}
    </details>
  </section>;
}
