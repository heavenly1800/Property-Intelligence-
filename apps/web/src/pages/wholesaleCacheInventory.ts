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
/** Validate the literal calendar date too: JavaScript Date silently rolls over
 * impossible dates such as February 30. Accept only recognizable ISO dates. */
export function validIsoDay(value:unknown):string|null {
  if(typeof value!=="string"||!/^\d{4}-\d{2}-\d{2}(?:$|T)/.test(value)||!Number.isFinite(Date.parse(value)))return null;
  const day=value.slice(0,10),timestamp=Date.parse(day+"T00:00:00Z");
  return Number.isFinite(timestamp)&&new Date(timestamp).toISOString().slice(0,10)===day?day:null;
}
export function cacheDate(value: string | null): string {
  return validIsoDay(value)??"date unknown";
}

export const listingReviewAgeDays=7;
/** A seven-day age is a verification prompt, not proof of availability.
 * The underwriting engine's separate 30-day price-reference ceiling is not
 * a promise that any listing inside that window is currently for sale. */
export function listingFreshness(value: string | null | undefined, now = Date.now()) {
  const day=validIsoDay(value), current=Number.isFinite(new Date(now).valueOf())?new Date(now).toISOString().slice(0,10):null;
  if(!day||!current||day>current||Date.parse(value!)>now)return {label:"Last seen: unknown",stale:true,days:null,date:null};
  const days=Math.floor((Date.parse(current)-Date.parse(day))/86400000);
  return {label:"Last seen by RentCast: "+day+" · "+(days===0?"today":days+" day"+(days===1?"":"s")+" ago"),stale:days>=listingReviewAgeDays,days,date:day};
}
