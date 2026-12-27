import { useEffect, useState } from "react";
import type { RepairAllowance, RepairScope } from "./wholesaleAnalysisModel";
import { canManageAcquisition, usd } from "./wholesaleAnalysisModel";
import {
  addRepairActual, addRepairTemplate, browserRepairStorage, comparableActuals, loadRepairTemplate,
  normalized, readRepairLibrary, repairLibraryKey, useActualRateReference, writeRepairLibrary,
  type RepairBudgetLibrary,
} from "./repairBudgetModel";
import type { ActualRepair } from "./repairBudgetModel";
import { useAuth } from "../context/AuthContext";

export function useRepairBudgetLibrary() {
  const { session, organizationId, role } = useAuth();
  const key = canManageAcquisition(role) ? repairLibraryKey(session?.user.id, organizationId) : null;
  const [current, setCurrent] = useState(() => ({key, library: readRepairLibrary(browserRepairStorage(), key)}));
  const [notice, setNotice] = useState("");
  const library = current.key === key ? current.library : {templates: [], actuals: []};
  useEffect(() => {
    setCurrent({key, library: readRepairLibrary(browserRepairStorage(), key)});
    setNotice("");
  }, [key]);
  function record(next: RepairBudgetLibrary) {
    // Never write a stale account's library into a new workspace.
    if (!key || current.key !== key) return false;
    const saved = writeRepairLibrary(browserRepairStorage(), key, next);
    setCurrent({key, library: next});
    setNotice(saved ? "" : "Browser storage is unavailable. Changes are available on this page only.");
    return true;
  }
  return {library, record, notice, available: !!key && current.key === key};
}
type LibraryControls = ReturnType<typeof useRepairBudgetLibrary>;

export function RepairTemplateTools({ scope, load, library }: {
  scope: RepairScope | null; load: (scope: RepairScope) => void; library: LibraryControls;
}) {
  const [name, setName] = useState("");
  const [selected, setSelected] = useState("");
  const [message, setMessage] = useState("");
  const template = library.library.templates.find(t => normalized(t.name) === normalized(selected));
  const usable = !!library.available;
  function save() {
    const next = addRepairTemplate(library.library, name, scope);
    if (!next) {
      setMessage("Choose a new name (up to 60 characters), prepare a valid budget, and keep at most 20 templates.");
      return;
    }
    if (library.record(next)) {
      setSelected(next.templates[0].name); setName("");
      setMessage("Template copied from your working budget.");
    }
  }
  function recall() {
    if (!template) return;
    const copy = loadRepairTemplate(template);
    if (copy) {
      load(copy);
      setMessage("Template loaded into your working budget. Check quantities and local prices before applying.");
    }
  }
  return <details className="wholesale-details">
    <summary>Reusable repair budget templates</summary>
    <p>Keep a starting budget for similar properties. Templates belong to your account and workspace on this browser only; they don't sync to other devices or teammates. Copied rates and quantities are not evidence about the next home.</p>
    {!usable ? <p>Templates are available to signed-in acquisition editors.</p> : <>
      <div className="wholesale-actions">
        <label className="wholesale-field"><span>Template name</span>
          <input maxLength={60} value={name} onChange={event => setName(event.target.value)} placeholder="e.g. Light cosmetic rehab" /></label>
        <button type="button" className="wholesale-button" disabled={!scope || !name.trim()}
          onClick={save}>Save working budget as template</button>
      </div>
      {library.library.templates.length ? <div className="wholesale-actions">
        <label className="wholesale-field"><span>Saved templates</span>
          <select value={template?.name ?? ""} onChange={event => setSelected(event.target.value)}>
            <option value="">Choose a saved template</option>
            {library.library.templates.map(t => <option key={t.name} value={t.name}>{t.name} · {t.saved_on}</option>)}
          </select></label>
        <button type="button" className="wholesale-button" disabled={!template}
          onClick={recall}>{scope ? "Replace working budget with template" : "Load template into working budget"}</button>
        <button type="button" className="wholesale-button" disabled={!template} onClick={() => {
          if (template && library.record({...library.library,
            templates: library.library.templates.filter(t => t.name !== template.name)})) {
            setSelected(""); setMessage("Template removed from this browser.");
          }
        }}>Remove selected template</button>
      </div> : <p>No templates yet. Prepare and save your first itemized budget.</p>}
      {library.library.actuals.length > 0 && <details>
        <summary>All past completed cost examples ({library.library.actuals.length})</summary>
        <ul>{library.library.actuals.map((example, i) => <li key={i}>
          {example.category} · {example.city}, {example.state} · {example.completed_on}: {usd(example.total)} / {example.quantity} {example.unit}
          {" "}<button type="button" className="wholesale-button" onClick={() => {
            if (library.record({...library.library, actuals: library.library.actuals.filter(v => v !== example)}))
              setMessage("Example removed from local history.");
          }}>Remove this example</button>
        </li>)}</ul>
      </details>}
    </>}
    {message && <p role="status">{message}</p>}
  </details>;
}

export function PreviousRepairCosts({ item, city, state, library, useRates }: {
  item: RepairAllowance; city: string; state: string; library: LibraryControls;
  useRates: (item: RepairAllowance) => void;
}) {
  const [exampleCity, setExampleCity] = useState(city);
  const [exampleState, setExampleState] = useState(state);
  const [completed, setCompleted] = useState("");
  const [quantity, setQuantity] = useState<number | null>(null);
  const [total, setTotal] = useState<number | null>(null);
  const [status, setStatus] = useState("");
  const stats = comparableActuals(library.library.actuals, item.category, item.unit, city, state);
  const matches = library.library.actuals.filter(row =>
    normalized(row.category) === normalized(item.category) && normalized(row.unit) === normalized(item.unit) &&
    normalized(row.city) === normalized(city) && normalized(row.state) === normalized(state));
  function addExample() {
    if (quantity === null || total === null) {
      setStatus("Enter the completed quantity and actual paid amount."); return;
    }
    const example: ActualRepair = {category: item.category, unit: item.unit, city: exampleCity, state: exampleState,
      completed_on: completed, quantity, total};
    const next = addRepairActual(library.library, example);
    if (!next) {
      setStatus("Check the date, city, state, quantity and paid cost. Examples must be unique, valid, and at most 60 per workspace."); return;
    }
    if (library.record(next)) {
      setCompleted(""); setQuantity(null); setTotal(null);
      setStatus("Completed repair recorded. The working budget is unchanged.");
    }
  }
  return <details className="wholesale-details">
    <summary>Compare with past contractor costs</summary>
    <p>Record what you actually paid for completed work. The history is local to this browser, not verified contractor data. No addresses, names or invoices are needed.</p>
    {!library.available ? <p>Past-cost history is available to signed-in acquisition editors.</p> : <>
      {stats ? <div className="facts-card">
        <strong>{stats.count} past {stats.count === 1 ? "example" : "examples"} · {city}, {state}</strong>
        <p>{usd(stats.low)}–{usd(stats.high)} per {item.unit} · middle {usd(stats.central)} · {stats.oldest} to {stats.newest}</p>
        <small>Same category, unit and city/state only. Older or small samples may not reflect today's prices. Check a current quote.</small>
        <div className="wholesale-actions">
          <button type="button" className="wholesale-button"
            onClick={() => {useRates(useActualRateReference(item, stats, city, state)); setStatus("Past rates copied into this working line; minimum job charges kept. Review and apply the budget when ready.");}}>
            Copy past rate range into line</button>
        </div>
        <details><summary>Recorded examples</summary>
          <ul>{matches.map((row, i) => <li key={i}>{row.completed_on}: {usd(row.total)} / {row.quantity} {row.unit}
            {" "}<button type="button" className="wholesale-button" onClick={() => {
              library.record({...library.library, actuals: library.library.actuals.filter(v => v !== row)});
              setStatus("Example removed from local history.");
            }}>Remove example</button></li>)}</ul>
        </details>
      </div> : <p>No past completed work recorded for this category and unit in {city || "this city"}, {state || "this state"}.</p>}
      <details><summary>Record a completed repair</summary>
        <div className="wholesale-fields">
          <label className="wholesale-field"><span>Where the repair took place (city)</span>
            <input maxLength={100} value={exampleCity} onChange={e => setExampleCity(e.target.value)} /></label>
          <label className="wholesale-field"><span>State (two letters)</span>
            <input maxLength={2} value={exampleState} onChange={e => setExampleState(e.target.value.toUpperCase())} /></label>
          <label className="wholesale-field"><span>Completed date</span>
            <input type="date" value={completed} max={new Date().toISOString().slice(0, 10)} onChange={e => setCompleted(e.target.value)} /></label>
          <label className="wholesale-field"><span>Quantity ({item.unit})</span>
            <input type="number" min={0.000001} max={100_000} step="any" value={quantity ?? ""}
              onChange={e => setQuantity(e.target.value === "" ? null : Number(e.target.value))} /></label>
          <label className="wholesale-field"><span>Total paid, labor + material ($)</span>
            <input type="number" min={0} max={100_000_000} step="any" value={total ?? ""}
              onChange={e => setTotal(e.target.value === "" ? null : Number(e.target.value))} /></label>
        </div>
        <p>Record one completed scope in the same category and unit, excluding financing, resale costs and unrelated work.</p>
        <button type="button" className="wholesale-button" onClick={addExample}>Record actual cost</button>
      </details>
    </>}
    {status && <p role="status">{status}</p>}
  </details>;
}
