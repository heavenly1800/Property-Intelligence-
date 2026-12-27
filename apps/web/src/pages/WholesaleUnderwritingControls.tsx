import { useEffect, useState } from "react";
import type { Dispatch, SetStateAction } from "react";
import { api } from "../lib/api";
import { StrategyControls } from "./WholesaleStrategy";
import { scenarioNames, usd } from "./wholesaleAnalysisModel";
import type { Catalog, Deal, MaterialLaborRates, RepairAllowance, RepairScope, RepairSource, ScanResult, ScenarioName, Terms, UnderwritingDraft, UnderwritingResult } from "./wholesaleAnalysisModel";
import { applyItemizedBudget, emptyManualRepair, hasRepairOverrides, previewRepairBudget, repairSourceLabels, splitRepairRates } from "./repairBudgetModel";
import { PreviousRepairCosts, RepairTemplateTools, useRepairBudgetLibrary } from "./RepairBudgetTools";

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

function SplitRateControls({ item, onChange }: {
  item: RepairAllowance; onChange: (value: RepairAllowance) => void;
}) {
  const [entering, setEntering] = useState(false);
  const [parts, setParts] = useState<Record<keyof MaterialLaborRates, number | null>>({
    material_low: null, material_high: null, labor_low: null, labor_high: null,
  });
  const fields = [
    ["material_low", "Material per unit low ($)"], ["material_high", "Material per unit high ($)"],
    ["labor_low", "Labor per unit low ($)"], ["labor_high", "Labor per unit high ($)"],
  ] as const;
  const allValid = Object.values(parts).every(n => n != null && Number.isFinite(n) && n >= 0 && n <= 100_000_000);
  const valid = allValid && parts.material_low! <= parts.material_high! && parts.labor_low! <= parts.labor_high! &&
    parts.material_high! + parts.labor_high! <= 100_000_000;
  if (item.material_labor) return <>
    <p>Combined rate: {usd(item.unit_cost_low)}–{usd(item.unit_cost_high)} per {item.unit}.</p>
    <div className="wholesale-fields">{fields.map(([field, label]) => <NumberField key={field} label={label} value={item.material_labor![field]} onChange={value =>
      onChange(splitRepairRates(item, {...item.material_labor!, [field]: value ?? 0}))} />)}</div>
    <button className="wholesale-button" type="button"
      onClick={() => {onChange({...item, material_labor: null});setEntering(false);}}>Keep combined rates only</button>
  </>;
  return <>
    <div className="wholesale-fields">
      <NumberField label="Combined unit allowance low ($)" value={item.unit_cost_low} onChange={value =>
        onChange({...item, unit_cost_low: value ?? 0, source_kind: "manual_estimate", source_detail: null})} />
      <NumberField label="Combined unit allowance high ($)" value={item.unit_cost_high} onChange={value =>
        onChange({...item, unit_cost_high: value ?? 0, source_kind: "manual_estimate", source_detail: null})} />
    </div>
    {!entering ? <button className="wholesale-button" type="button" onClick={() => {
      setParts({material_low: null, material_high: null, labor_low: null, labor_high: null});
      setEntering(true);
    }}>Enter separate material and labor rates</button> : <>
      <p>Enter your own split; a combined regional rate does not tell us how much labor or materials cost individually.</p>
      <div className="wholesale-fields">{fields.map(([field,label]) => <NumberField key={field} label={label}
        value={parts[field]} onChange={value => setParts(current => ({...current,[field]:value}))} />)}</div>
      <div className="wholesale-actions">
        <button className="wholesale-button" disabled={!valid} type="button" onClick={() => {
          if (valid) {onChange(splitRepairRates(item, parts as MaterialLaborRates));setEntering(false);}
        }}>Use this split in working line</button>
        <button className="wholesale-button" type="button" onClick={() => setEntering(false)}>Cancel split</button>
      </div>
    </>}
  </>;
}

export function RehabilitationControls({ row, market, draft, setDraft, result }: {
  row: Deal; market: Pick<ScanResult, "city" | "state">; draft: UnderwritingDraft; setDraft: DraftSetter; result: UnderwritingResult | null;
}) {
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [catalogItem, setCatalogItem] = useState("");
  const [catalogStatus, setCatalogStatus] = useState("");
  const [loading, setLoading] = useState(false);
  const [scope, setScope] = useState<RepairScope | null>(draft.repair_scope);
  const [replaceOverrides, setReplaceOverrides] = useState(false);
  const [appliedMessage, setAppliedMessage] = useState("");
  const library = useRepairBudgetLibrary();
  const city = row.city ?? market.city ?? "";
  const state = row.state ?? market.state ?? "";
  useEffect(() => {
    setScope(draft.repair_scope); setReplaceOverrides(false);
  }, [draft.repair_scope]);
  const preview = previewRepairBudget(scope);
  const overrides = hasRepairOverrides(draft);
  const changed = JSON.stringify(scope) !== JSON.stringify(draft.repair_scope);
  const active = result?.scenarios.central.rehab_basis === "itemized_scope";

  async function loadCatalog() {
    setLoading(true);
    setCatalogStatus("");
    try {
      const query = new URLSearchParams({
        city, state, county: row.county ?? "", zip_code: row.zip_code ?? "",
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

  function editScope(change: (current: RepairScope | null) => RepairScope | null) {
    setScope(change);
    setReplaceOverrides(false);
    setAppliedMessage("");
  }
  function add(allowance: RepairAllowance, regional?: Catalog) {
    editScope(existing => {
      if (existing && existing.items.length >= 30) return existing;
      return {
        // The actual source lives on each line, not on a mixed-rate profile.
        profile_name: existing ? existing.profile_name === (regional?.profile.profile_name ?? null)
          ? existing.profile_name : null : regional?.profile.profile_name ?? null,
        // Don't stack (or silently replace) contingencies when adding more lines.
        contingency_rate: existing?.contingency_rate ?? 0,
        items: [...(existing?.items ?? []), { ...allowance }],
      };
    });
  }
  function replaceItem(index: number, replacement: RepairAllowance | null) {
    editScope(existing => {
      if (!existing) return existing;
      const items = replacement === null ? existing.items.filter((_, i) => i !== index)
        : existing.items.map((item, i) => i === index ? replacement : item);
      return items.length ? {...existing, items,
        profile_name: items.every(item => item.source_kind === "regional_allowance") &&
          items.every(item => item.source_detail === items[0].source_detail) ? existing.profile_name : null
      } : null;
    });
  }
  function manualChange(index: number, item: RepairAllowance, update: Partial<RepairAllowance>) {
    const rateEdited = "unit_cost_low" in update || "unit_cost_high" in update;
    const sourceEdited = Object.keys(update).some(key => key !== "quantity");
    replaceItem(index, {...item, ...update, ...(sourceEdited ? {source_kind: "manual_estimate" as const, source_detail: null} : {}),
      ...(rateEdited ? {material_labor: null} : {}),
    });
  }
  function apply() {
    if (!scope || !preview || (overrides && !replaceOverrides)) return;
    setDraft(current => applyItemizedBudget(current, scope, replaceOverrides));
    setAppliedMessage("Itemized budget applied to all three estimates. Review the updated calculation and save the deal when ready.");
    setReplaceOverrides(false);
  }

  const rate = catalog?.items.find(item => item.category === catalogItem);
  return <section className="command-card" aria-labelledby="wholesale-rehab">
    <h2 id="wholesale-rehab">Repair budget</h2>
    <p>Start with an estimate, then add only repairs you expect to be needed. Listing descriptions and photo observations are clues, not inspections. A regional rate is an editable combined material and labor allowance, not a contractor bid.</p>
    <p><strong>Current middle estimate: {result ? usd(result.scenarios.central.rehab_cost) : "Waiting for calculation"}</strong>
      {" · "}{active ? "Itemized budget" : result?.scenarios.central.rehab_basis === "manual_override" ? "Manual or photo-based override" : draft.repair_scope ? "Itemized assumption" : "Bundled allowance"}</p>
    {!draft.repair_scope && <NumberField label="Central bundled repair allowance ($)" value={draft.rehab_allowance}
      onChange={value => setDraft(current => ({ ...current, rehab_allowance: value ?? 0 }))} />}
    <details className="wholesale-details">
      <summary>Build an itemized repair budget{changed ? " · unapplied changes" : ""}</summary>
      <p>These changes stay in your working budget until you choose Apply. If you leave Technical view, unapplied edits may be lost; save them as a template or apply first.</p>
      <RepairTemplateTools scope={scope} load={next => editScope(() => next)} library={library} />
      {library.notice && <p role="alert">{library.notice}</p>}
      <div className="wholesale-actions">
        <button className="wholesale-button" type="button" disabled={loading} onClick={() => void loadCatalog()}>
          {loading ? "Loading rates…" : catalog ? "Reload regional rates" : "Load regional rates"}
        </button>
        <button className="wholesale-button" type="button" disabled={(scope?.items.length ?? 0) >= 30}
          onClick={() => add(emptyManualRepair)}>Add manual line</button>
        {changed && <button className="wholesale-button" type="button"
          onClick={() => editScope(() => draft.repair_scope)}>Reset working budget</button>}
        {draft.repair_scope && <button className="wholesale-button" type="button"
          onClick={() => {setAppliedMessage("");setDraft(current => ({ ...current, repair_scope: null }));}}>Stop using itemized budget</button>}
      </div>
      {draft.repair_scope && <small>Stopping the itemized budget returns to the bundled allowance, unless you have a separate manual or photo override.</small>}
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
              minimum_high: rate.minimum_job_cost_high, override: null, source_kind: "regional_allowance",
              source_detail: (`${catalog.profile.profile_name} · ${catalog.match_reason} · effective ${catalog.profile.effective_date}`).slice(0, 240),
            }, catalog)}>Add regional line</button>
        </div>
        {rate && <p>{usd(rate.cost_low_per_unit)}–{usd(rate.cost_high_per_unit)} per {rate.unit_type}, combined. {rate.labor_material_notes}</p>}
      </>}
      {scope && <>
        <NumberField label="Separate repair-only buffer (%)" value={Number((scope.contingency_rate * 100).toFixed(6))} max={100}
          onChange={value => editScope(existing => existing
            ? { ...existing, contingency_rate: (value ?? 0) / 100 } : existing)} />
        <p>The repair-only buffer defaults to 0%. The separate buyer project reserve ({Number(((draft.terms.buyer_contingency_rate ?? 0) * 100).toFixed(2))}% of modeled non-purchase costs) already covers repair costs among other expenses. Only add a repair-specific reserve if you deliberately want both.
          {catalog && <> The regional catalog suggests {catalog.contingency_pct}% for a repair-only buffer, not automatically applied.</>}</p>
        {scope.items.map((item, index) => <fieldset key={index}>
          <legend>Repair line {index + 1}</legend>
          <div className="wholesale-fields">
            <label className="wholesale-field"><span>Category</span><input value={item.category} maxLength={120}
              onChange={event => manualChange(index, item, { category: event.target.value })} /></label>
            <label className="wholesale-field"><span>Unit</span><input value={item.unit} maxLength={120}
              onChange={event => manualChange(index, item, { unit: event.target.value })} /></label>
            <NumberField label="Quantity" value={item.quantity} max={100_000} onChange={value => manualChange(index, item, { quantity: value ?? 0 })} />
            <label className="wholesale-field"><span>Cost source</span><select value={item.source_kind ?? "manual_estimate"} onChange={event => {
              const kind = event.target.value as RepairSource;
              if (kind === "manual_estimate" || kind === "contractor_quote")
                replaceItem(index, {...item, source_kind: kind, source_detail: null});
            }}>
              <option value="manual_estimate">{repairSourceLabels.manual_estimate}</option>
              <option value="contractor_quote">{repairSourceLabels.contractor_quote}</option>
              {item.source_kind && !["manual_estimate", "contractor_quote"].includes(item.source_kind) &&
                <option value={item.source_kind}>{repairSourceLabels[item.source_kind]}</option>}
            </select></label>
          </div>
          {item.source_detail && <p className="scanner-muted">{item.source_detail}</p>}
          <SplitRateControls key={JSON.stringify([item.category, item.unit])} item={item} onChange={next => replaceItem(index, next)} />
          <div className="wholesale-fields">
            <NumberField label="Minimum job cost low ($)" value={item.minimum_low} onChange={value => manualChange(index, item, { minimum_low: value ?? 0 })} />
            <NumberField label="Minimum job cost high ($)" value={item.minimum_high} onChange={value => manualChange(index, item, { minimum_high: value ?? 0 })} />
            <NumberField label="Line total override ($)" value={item.override} onChange={value => manualChange(index, item, { override: value })} placeholder="Use quantity and rates" />
          </div>
          <p><small>Minimums are floors, not extra fees. A line total override replaces all per-unit costs and minimums for that item.</small></p>
          {preview && <p><strong>Line estimate: {usd(preview.items[index].low)}–{usd(preview.items[index].high)}</strong></p>}
          <PreviousRepairCosts key={JSON.stringify([item.category, item.unit, city, state])} item={item} city={city} state={state}
            library={library} useRates={next => replaceItem(index, next)} />
          <button className="wholesale-button" type="button" onClick={() => replaceItem(index, null)}>Remove line {index + 1}</button>
        </fieldset>)}
        {preview ? <div className="wholesale-table"><table>
          <caption>Working budget preview (rounded; server recalculates when applied)</caption>
          <thead><tr><th scope="col">Allowance</th><th scope="col">Low</th><th scope="col">Middle</th><th scope="col">High</th></tr></thead>
          <tbody>
            {preview.items.map((item, index) => <tr key={index}><th scope="row">{scope.items[index].category}</th>
              <td>{usd(item.low)}</td><td>{usd(item.central)}</td><td>{usd(item.high)}</td></tr>)}
            {([["Subtotal", preview.subtotal], ["Repair-only buffer", preview.buffer], ["Total", preview.total]] as const).map(([name, cost]) =>
              <tr key={name}><th scope="row">{name}</th><td>{usd(cost.low)}</td><td>{usd(cost.central)}</td><td>{usd(cost.high)}</td></tr>)}
          </tbody></table></div> : <p role="alert" className="wholesale-warning">Check that every category and unit is present, amounts are valid and high costs are at least low costs. Total repair costs must not exceed $100,000,000.</p>}
        {overrides && <label><input type="checkbox" checked={replaceOverrides} onChange={e => setReplaceOverrides(e.target.checked)} />
          Replace all existing photo-based or manual repair total overrides with this itemized budget.</label>}
        <div className="wholesale-actions">
          <button type="button" className="scanner-primary" disabled={!preview || (overrides && !replaceOverrides) || (!changed && !overrides)}
            onClick={apply}>{!changed && !overrides ? "Budget already applied" : "Apply working budget to all three estimates"}</button>
        </div>
      </>}
      {appliedMessage && <p role="status">{appliedMessage}</p>}
    </details>
  </section>;
}
