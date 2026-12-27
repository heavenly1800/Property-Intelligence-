import type { MaterialLaborRates, RepairAllowance, RepairScope, RepairSource, UnderwritingDraft } from "./wholesaleAnalysisModel";

export const repairSourceLabels: Record<RepairSource, string> = {
  manual_estimate: "Your own estimate",
  regional_allowance: "Regional labor + material allowance",
  contractor_quote: "Your entered contractor quote (not independently verified)",
  prior_actual_reference: "Previous completed repairs (your records)",
  template_reference: "Copied budget template (needs checking)",
};
const maxAmount = 100_000_000;
const maxQuantity = 100_000;
const maxTemplates = 20;
const maxActuals = 60;
const amount = (value: unknown, max = maxAmount): value is number =>
  typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= max;
const label = (value: unknown, max: number): value is string =>
  typeof value === "string" && value.trim().length > 0 && value.trim().length <= max;
const money = (value: number) => Math.round((value + Number.EPSILON) * 100) / 100;
type Range = {low: number; central: number; high: number};
export type BudgetPreview = { items: Range[]; subtotal: Range; buffer: Range; total: Range };

export const emptyManualRepair: RepairAllowance = {
  category: "Manual allowance", unit: "lump sum", quantity: 1, unit_cost_low: 0, unit_cost_high: 0,
  minimum_low: 0, minimum_high: 0, override: null, source_kind: "manual_estimate",
};

function validSplit(value: unknown): value is MaterialLaborRates {
  if (!value || typeof value !== "object") return false;
  const v = value as MaterialLaborRates;
  return [v.material_low, v.material_high, v.labor_low, v.labor_high].every(n => amount(n)) &&
    v.material_low <= v.material_high && v.labor_low <= v.labor_high;
}

export function normalizeRepairScope(value: unknown): RepairScope | null {
  if (!value || typeof value !== "object") return null;
  const source = value as RepairScope;
  if (!(source.profile_name === null || label(source.profile_name, 120)) ||
      !amount(source.contingency_rate, 1) || !Array.isArray(source.items) ||
      source.items.length < 1 || source.items.length > 30) return null;
  const items: RepairAllowance[] = [];
  for (const item of source.items) {
    if (!item || !label(item.category, 120) || !label(item.unit, 120) || !amount(item.quantity, maxQuantity) ||
        ![item.unit_cost_low, item.unit_cost_high, item.minimum_low, item.minimum_high].every(n => amount(n)) ||
        !(item.override === null || amount(item.override)) ||
        item.unit_cost_low > item.unit_cost_high || item.minimum_low > item.minimum_high) return null;
    const kind = item.source_kind;
    if (kind != null && !Object.hasOwn(repairSourceLabels, kind)) return null;
    if (item.source_detail != null && (typeof item.source_detail !== "string" || item.source_detail.length > 240)) return null;
    const split = item.material_labor;
    if (split != null && (kind === "regional_allowance" || !validSplit(split) ||
        Math.abs(item.unit_cost_low - split.material_low - split.labor_low) > .005 ||
        Math.abs(item.unit_cost_high - split.material_high - split.labor_high) > .005)) return null;
    items.push({ category: item.category.trim(), unit: item.unit.trim(), quantity: item.quantity,
      unit_cost_low: item.unit_cost_low, unit_cost_high: item.unit_cost_high,
      minimum_low: item.minimum_low, minimum_high: item.minimum_high, override: item.override,
      ...(kind != null ? {source_kind: kind} : {}),
      ...(item.source_detail ? {source_detail: item.source_detail} : {}),
      ...(split != null ? {material_labor: {material_low: split.material_low, material_high: split.material_high,
        labor_low: split.labor_low, labor_high: split.labor_high}} : {}),
    });
  }
  return { profile_name: source.profile_name?.trim() ?? null, contingency_rate: source.contingency_rate, items };
}

export function previewRepairBudget(value: unknown): BudgetPreview | null {
  const scope = normalizeRepairScope(value);
  if (!scope) return null;
  const items = scope.items.map(item => {
    const low = item.override ?? (item.quantity === 0 ? 0 : Math.max(item.minimum_low, item.quantity * item.unit_cost_low));
    const high = item.override ?? (item.quantity === 0 ? 0 : Math.max(item.minimum_high, item.quantity * item.unit_cost_high));
    return {low: money(low), central: money((low + high) / 2), high: money(high)};
  });
  const range = (calc: (band: keyof Range) => number): Range => ({
    low: money(calc("low")), central: money(calc("central")), high: money(calc("high")),
  });
  const subtotal = range(band => items.reduce((sum, item) => sum + item[band], 0));
  const buffer = range(band => subtotal[band] * scope.contingency_rate);
  const total = range(band => subtotal[band] + buffer[band]);
  // Keep the user-selected totals within the existing explicit repair-override limit.
  if (!Object.values(total).every(n => amount(n))) return null;
  return {items, subtotal, buffer, total};
}

export function splitRepairRates(item: RepairAllowance, split: MaterialLaborRates): RepairAllowance {
  return { ...item, material_labor: split,
    unit_cost_low: split.material_low + split.labor_low,
    unit_cost_high: split.material_high + split.labor_high,
    source_kind: "manual_estimate", source_detail: null };
}

export function hasRepairOverrides(draft: UnderwritingDraft): boolean {
  return Object.values(draft.scenarios).some(item => item.repair_override != null);
}

/** Explicit replacement only; don't change price/value, financing, other terms or source evidence. */
export function applyItemizedBudget(draft: UnderwritingDraft, value: unknown, replaceOverrides: boolean): UnderwritingDraft {
  const scope = normalizeRepairScope(value);
  if (!scope || !previewRepairBudget(scope) || (hasRepairOverrides(draft) && !replaceOverrides)) return draft;
  return {...draft, repair_scope: scope, scenarios: {
    conservative: {...draft.scenarios.conservative, repair_override: null},
    central: {...draft.scenarios.central, repair_override: null},
    optimistic: {...draft.scenarios.optimistic, repair_override: null},
  }};
}

export type RepairBudgetTemplate = {name: string; saved_on: string; scope: RepairScope};
export type ActualRepair = {
  category: string; unit: string; city: string; state: string; completed_on: string;
  quantity: number; total: number;
};
export type RepairBudgetLibrary = {templates: RepairBudgetTemplate[]; actuals: ActualRepair[]};
const empty = (): RepairBudgetLibrary => ({templates: [], actuals: []});

export function repairLibraryKey(user: string | null | undefined, organization: string | null | undefined) {
  return user && organization ? "pi:repair-budget-library:v1:" + JSON.stringify([user, organization]) : null;
}
export const normalized = (s: string) => s.trim().replace(/\s+/g, " ").toLowerCase();
function validDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value + "T00:00:00Z");
  return Number.isFinite(date.valueOf()) && date.toISOString().slice(0, 10) === value;
}
export function normalizeActual(value: unknown, today = new Date().toISOString().slice(0, 10)): ActualRepair | null {
  if (!value || typeof value !== "object") return null;
  const v = value as ActualRepair;
  if (!label(v.category, 120) || !label(v.unit, 120) || !label(v.city, 100) || typeof v.state !== "string" ||
      !/^[A-Za-z]{2}$/.test(v.state.trim()) || !validDate(v.completed_on) || v.completed_on > today ||
      !amount(v.quantity, maxQuantity) || v.quantity <= 0 || !amount(v.total) || !amount(v.total / v.quantity)) return null;
  return { category: v.category.trim(), unit: v.unit.trim(), city: v.city.trim(), state: v.state.trim().toUpperCase(),
    completed_on: v.completed_on, quantity: v.quantity, total: v.total };
}
function normalizeTemplate(value: unknown): RepairBudgetTemplate | null {
  if (!value || typeof value !== "object") return null;
  const v = value as RepairBudgetTemplate;
  const scope = normalizeRepairScope(v.scope);
  return label(v.name, 60) && validDate(v.saved_on) && scope && previewRepairBudget(scope)
    ? {name: v.name.trim(), saved_on: v.saved_on, scope} : null;
}

export function addRepairTemplate(library: RepairBudgetLibrary, name: string, value: unknown, today = new Date().toISOString().slice(0, 10)) {
  const template = normalizeTemplate({name, scope: value, saved_on: today});
  if (!template || library.templates.length >= maxTemplates ||
      library.templates.some(t => normalized(t.name) === normalized(template.name))) return null;
  // Keep reusable categories/rates but not identifying free-form source details.
  template.scope = {...template.scope, items: template.scope.items.map(item => {
    const copy = {...item};
    delete copy.source_detail;
    return copy;
  })};
  return {...library, templates: [template, ...library.templates]};
}
export function loadRepairTemplate(template: RepairBudgetTemplate): RepairScope | null {
  const value = normalizeTemplate(template);
  if (!value) return null;
  return { profile_name: null, contingency_rate: value.scope.contingency_rate,
    items: value.scope.items.map(item => ({...item, source_kind: "template_reference",
      source_detail: ("Copied from " + value.name + " · saved " + value.saved_on +
        (item.source_kind ? " · previous basis: " + repairSourceLabels[item.source_kind] : "")).slice(0, 240)})) };
}
export function addRepairActual(library: RepairBudgetLibrary, value: unknown) {
  const actual = normalizeActual(value);
  if (!actual || library.actuals.length >= maxActuals ||
      library.actuals.some(v => JSON.stringify(v) === JSON.stringify(actual))) return null;
  return {...library, actuals: [actual, ...library.actuals]};
}
export function comparableActuals(actuals: ActualRepair[], category: string, unit: string, city: string, state: string) {
  const rows = actuals.map(v => normalizeActual(v)).filter((v): v is ActualRepair => v !== null)
    .filter(v => normalized(v.category) === normalized(category) && normalized(v.unit) === normalized(unit) &&
      normalized(v.city) === normalized(city) && normalized(v.state) === normalized(state));
  if (!rows.length) return null;
  const rates = rows.map(v => money(v.total / v.quantity)).sort((a, b) => a - b);
  const dates = rows.map(v => v.completed_on).sort();
  const middle = Math.floor(rates.length / 2);
  return {count: rates.length, low: rates[0], central: rates.length % 2 ? rates[middle] : money((rates[middle-1] + rates[middle]) / 2),
    high: rates[rates.length - 1], oldest: dates[0], newest: dates[dates.length - 1]};
}
export function useActualRateReference(item: RepairAllowance, stats: NonNullable<ReturnType<typeof comparableActuals>>, city: string, state: string): RepairAllowance {
  return {...item, unit_cost_low: stats.low, unit_cost_high: stats.high, override: null, material_labor: null,
    source_kind: "prior_actual_reference",
    source_detail: (`${stats.count} user-entered completed repair(s) · ${city}, ${state} · ${stats.oldest} to ${stats.newest}`).slice(0, 240)};
}

type LibraryStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;
export function browserRepairStorage(): LibraryStorage | null {
  try { return typeof window !== "undefined" ? window.localStorage : null; } catch { return null; }
}
export function readRepairLibrary(storage: LibraryStorage | null, key: string | null): RepairBudgetLibrary {
  if (!storage || !key) return empty();
  try {
    const raw = JSON.parse(storage.getItem(key) ?? "null");
    if (!raw || typeof raw !== "object") return empty();
    const templates: RepairBudgetTemplate[] = [];
    const seen = new Set<string>();
    for (const candidate of (Array.isArray(raw.templates) ? raw.templates.slice(0, maxTemplates * 2) : [])) {
      const template = normalizeTemplate(candidate);
      if (template && !seen.has(normalized(template.name))) {
        templates.push(template); seen.add(normalized(template.name));
      }
      if (templates.length >= maxTemplates) break;
    }
    const actuals: ActualRepair[] = [];
    for (const candidate of (Array.isArray(raw.actuals) ? raw.actuals.slice(0, maxActuals * 2) : [])) {
      const actual = normalizeActual(candidate);
      if (actual && !actuals.some(v => JSON.stringify(v) === JSON.stringify(actual))) actuals.push(actual);
      if (actuals.length >= maxActuals) break;
    }
    return {templates, actuals};
  } catch { return empty(); }
}
export function writeRepairLibrary(storage: LibraryStorage | null, key: string | null, library: RepairBudgetLibrary): boolean {
  if (!storage || !key) return false;
  try {
    if (!library.templates.length && !library.actuals.length) storage.removeItem(key);
    else storage.setItem(key, JSON.stringify(library));
    return true;
  } catch { return false; }
}
