import { listingFreshness } from "./wholesaleCacheInventory.ts";
import type { AcquisitionEvidence } from "./wholesaleAcquisitionModel";

export type SavedOpportunitySummary = {
  property_id: string;
  version: number;
  updated_at: string;
  property: { address: string | null; city: string | null; state: string | null; workflow_stage: string | null };
  strategy: string | null;
  asking_price: number | null;
  target_income: number | null;
  rehab: number | null;
  estimated_income: number | null;
  max_seller_price: number | null;
  evidence_quality: string | null;
  listing_anomalies: string[] | null;
  listing_verification: AcquisitionEvidence | null;
  listing_last_seen_at?: string | null;
  original_listing_last_seen_at?: string | null;
  financial_verification: string | null;
};

export const savedOpportunitiesPath = "/saved-opportunities";

export function savedMarket(row: SavedOpportunitySummary) {
  return [row.property.city, row.property.state].filter(Boolean).join(", ");
}

export function savedStrategy(row: SavedOpportunitySummary) {
  if (row.strategy === "listed_assignment") return "Listed-property assignment";
  if (row.strategy === "investor_value") return "Investor-value assignment";
  return row.strategy ? "Unknown strategy" : "Legacy investor-value assignment";
}

export function filterSaved(rows: SavedOpportunitySummary[], address: string, market: string, strategy: string, newest: boolean) {
  const needle = address.trim().toLowerCase();
  return rows.filter(row => (row.property.address ?? "").toLowerCase().includes(needle)
    && (!market || savedMarket(row) === market)
    && (!strategy || savedStrategy(row) === strategy))
    .sort((a, b) => (newest ? 1 : -1) * (Date.parse(b.updated_at) - Date.parse(a.updated_at))
      || a.property_id.localeCompare(b.property_id));
}

export function savedListingFreshness(row:SavedOpportunitySummary,now=Date.now()) {
  // The snapshot timestamp is distinct from underwriting edit time. Older
  // responses/records may lack it; only the actual original provider date is a fallback.
  return listingFreshness(row.listing_last_seen_at??row.original_listing_last_seen_at,now);
}
