import type { ProviderPropertyType } from "./wholesaleAnalysisModel";

export type CachedMarket = {
  city: string; state: string; property_type: ProviderPropertyType;
  listing_cached: boolean; sales_cached: boolean;
  listing_fetched: string | null; sales_fetched: string | null;
};
const propertyTypes = ["Single Family", "Condo", "Townhouse", "Manufactured", "Multi-Family", "Apartment", "Land"];
export function validCacheInventory(value: unknown): value is { markets: CachedMarket[] } {
  if (!value || typeof value !== "object") return false;
  const rows = (value as { markets?: unknown }).markets;
  if (!Array.isArray(rows) || rows.length > 500) return false;
  return rows.every(row => row && typeof row === "object" && typeof row.city === "string" && row.city.trim().length > 0 &&
    row.city.length <= 100 && typeof row.state === "string" && /^[A-Z]{2}$/.test(row.state) &&
    propertyTypes.includes(row.property_type) && typeof row.listing_cached === "boolean" &&
    typeof row.sales_cached === "boolean" && (row.listing_cached || row.sales_cached) &&
    (row.listing_fetched === null || typeof row.listing_fetched === "string") &&
    (row.sales_fetched === null || typeof row.sales_fetched === "string"));
}
export function findCachedMarket(markets: CachedMarket[] | null, city: string, state: string, type: ProviderPropertyType) {
  return (markets ?? []).filter(row => row.city.toLowerCase() === city.trim().toLowerCase() &&
    row.state === state.trim().toUpperCase() && row.property_type === type)
    .sort((a,b) => Number(completeCache(b)) - Number(completeCache(a)) ||
      Number(b.city === city.trim()) - Number(a.city === city.trim()) || a.city.localeCompare(b.city))[0] ?? null;
}
export const completeCache = (row: CachedMarket) => row.listing_cached && row.sales_cached;
export const liveCacheAllowed = (inventory: CachedMarket[] | null, matched: CachedMarket | null, locationValid: boolean) =>
  inventory !== null && matched === null && locationValid;
export function cacheDate(value: string | null): string {
  if (!value) return "date unknown";
  const date = new Date(value);
  return Number.isFinite(date.valueOf()) ? date.toISOString().slice(0,10) : "date unknown";
}

/** Age is a prompt to verify the current listing, never evidence of availability. */
export function listingFreshness(value: string | null | undefined, now = Date.now()) {
  const date = value ? new Date(value) : null;
  if (!date || !Number.isFinite(date.valueOf()) || date.valueOf() > now) return { label: "Last seen: unknown", stale: true };
  const days = Math.floor((now - date.valueOf()) / 86400000);
  return { label: "Last seen by RentCast: " + date.toISOString().slice(0, 10), stale: days >= 7 };
}
