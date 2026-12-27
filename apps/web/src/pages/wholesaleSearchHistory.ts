import type { ProviderPropertyType } from "./wholesaleAnalysisModel";

const types = ["Single Family", "Condo", "Townhouse", "Manufactured", "Multi-Family", "Apartment", "Land"] as const;
export const recentSearchLimit = 10;
export const maximumSearchPrice = 100000000;
export type RecentSearch = {
  city: string;
  state: string;
  maximum: number;
  minimum: number;
  propertyType: ProviderPropertyType;
  target?: number;
};

export function validSearchBounds(minimum: number, maximum: number) {
  return Number.isFinite(minimum) && Number.isFinite(maximum) &&
    minimum >= 0 && maximum >= 1 && maximum <= maximumSearchPrice && minimum <= maximum;
}
export function validSearchLocation(city: string, state: string) {
  return city.trim().length > 0 && city.trim().length <= 100 && /^[A-Za-z]{2}$/.test(state.trim());
}

function normalize(value: unknown): RecentSearch | null {
  if (!value || typeof value !== "object") return null;
  const v = value as Partial<RecentSearch>;
  if (typeof v.city !== "string" || typeof v.state !== "string" ||
    !validSearchLocation(v.city, v.state) || typeof v.minimum !== "number" ||
    typeof v.maximum !== "number" || !validSearchBounds(v.minimum, v.maximum) ||
    !v.propertyType || !types.includes(v.propertyType)) return null;
  return {city: v.city.trim(), state: v.state.trim().toUpperCase(), minimum: v.minimum,
    maximum: v.maximum, propertyType: v.propertyType,
    ...(typeof v.target === "number" && Number.isFinite(v.target) && v.target >= 0 && v.target <= maximumSearchPrice ? {target: v.target} : {})};
}
const identity = (v: RecentSearch) => JSON.stringify([v.city.toLowerCase(), v.state, v.minimum, v.maximum, v.propertyType, v.target ?? null]);

export function rememberSearch(history: RecentSearch[], search: RecentSearch): RecentSearch[] {
  const normalized = normalize(search);
  if (!normalized) return history;
  return [normalized, ...history.filter(v => identity(v) !== identity(normalized))].slice(0, recentSearchLimit);
}
export function historyKey(userId: string | null | undefined, organizationId: string | null | undefined) {
  return userId && organizationId ? "pi:recent-property-searches:v1:" + JSON.stringify([userId, organizationId]) : null;
}
type HistoryStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;
export function readHistory(storage: HistoryStorage | null, key: string | null): RecentSearch[] {
  if (!storage || !key) return [];
  try {
    const data: unknown = JSON.parse(storage.getItem(key) ?? "[]");
    if (!Array.isArray(data)) return [];
    const seen = new Set<string>();
    const result: RecentSearch[] = [];
    for (const raw of data.slice(0, recentSearchLimit * 3)) {
      const item = normalize(raw);
      if (item && !seen.has(identity(item))) {
        seen.add(identity(item)); result.push(item);
      }
      if (result.length >= recentSearchLimit) break;
    }
    return result;
  } catch { return []; }
}
export function writeHistory(storage: HistoryStorage | null, key: string | null, history: RecentSearch[]) {
  if (!storage || !key) return;
  try {
    if (history.length) storage.setItem(key, JSON.stringify(history));
    else storage.removeItem(key);
  } catch { /* Private browsing or storage limits leave history available in memory. */ }
}
export function browserHistoryStorage(): HistoryStorage | null {
  try { return typeof window !== "undefined" ? window.localStorage : null; }
  catch { return null; }
}

/** New or recalled search never runs a search, changes permissions or discards the active result. */
export function prepareSearch<T extends {
  city: string; state: string; minimumPrice: number; inputs: { max_price: number; property_type?: ProviderPropertyType; target_fee?: number };
  page: number; resultsScroll: number | null;
}>(current: T, search?: RecentSearch): T {
  return { ...current, city: search?.city ?? "", state: search?.state ?? "", minimumPrice: search?.minimum ?? 0,
    inputs: { ...current.inputs, max_price: search?.maximum ?? 0,
      property_type: search?.propertyType ?? current.inputs.property_type,
      ...(search?.target !== undefined ? {target_fee: search.target} : {}) },
    page: 0, resultsScroll: null };
}
