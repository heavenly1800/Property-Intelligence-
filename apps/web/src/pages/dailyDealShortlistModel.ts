import type { Deal, ScanResult, ScannerAssumptions } from "./wholesaleAnalysisModel.ts";
import { isResearchPropertyType } from "./wholesaleAnalysisModel.ts";
import type { Exclusion } from "./wholesaleAcquisitionModel.ts";
import { assessAcquisition, auctionStatus } from "./wholesaleAcquisitionModel.ts";
import { listingFreshness } from "./wholesaleCacheInventory.ts";
import { evidenceQuality, screenFinancialMatches, sellerMotivation, type FinancialMatch } from "./wholesaleMarketModel.ts";

export type ShortlistEntry = {
  row: Deal; match: FinancialMatch; group: "review_first" | "verify_first";
  evidence: string; evidenceScore: number | null; signalCount: number; signalWeight: number;
  freshness: string; nextAction: string; reasons: string[];
};
const finiteScore = (value: number | null | undefined) => typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 100 ? value : null;

/** Rank only data already screened; no requests, persistence, or outreach.
 * Fit and net are conditional on the remembered scan assumptions, never success probability.
 * Verifiable sale and evidence concerns cannot be overridden by a high modeled profit. */
export function buildDailyDealShortlist(result: ScanResult | null, assumptions: ScannerAssumptions,
  minimum: number, maximum: number, exclusions: readonly Exclusion[], limit = 5) {
  const empty = { review: [] as ShortlistEntry[], verify: [] as ShortlistEntry[], matching: 0 };
  if (!result || isResearchPropertyType(result.property_type ?? assumptions.property_type) || !Number.isInteger(limit) || limit < 1) return empty;
  const screen = screenFinancialMatches(result.rows, minimum, maximum, assumptions.target_fee, exclusions, assumptions.strategy?.mode);
  const entries: ShortlistEntry[] = [];
  // The analysis route requires a unique provider property ID. Conflicting duplicated IDs
  // are not surfaced as a clickable recommendation; the full scanner retains them.
  const counts = new Map<string, number>();
  for (const row of result.rows) if (row.property_id) counts.set(row.property_id, (counts.get(row.property_id) ?? 0) + 1);
  for (const row of screen.rows) {
    if (!row.property_id || counts.get(row.property_id) !== 1) continue;
    const match = screen.matches.get(row);
    if (!match) continue;
    const assessment = assessAcquisition(row, exclusions);
    if (assessment.view === "excluded") continue;
    const evidence = evidenceQuality(row) || "unknown";
    const evidenceScore = finiteScore(row.comparable_evidence_score);
    const freshness = listingFreshness(row.listing_last_seen_at);
    const motivation = sellerMotivation(row);
    const reasons: string[] = [];
    if (auctionStatus(row) !== "non_auction_reported") reasons.push("Confirm conventional sale and total asking price.");
    if (freshness.stale) reasons.push("Verify current listing availability and price.");
    if (!["strong", "moderate"].includes(evidence) || evidenceScore === null) reasons.push("Review comparable sales and estimated value.");
    if (assessment.verification || row.listing_anomalies?.length || row.category === "Verification required")
      reasons.push(...assessment.reasons.filter(reason => !reasons.includes(reason)));
    if (row.rehab_estimate_evidence?.scope_verification_required || row.rehab_estimate_evidence?.unpriced_or_unquantified_claims?.length)
      reasons.push("Verify unpriced or uncertain repair work.");
    const group = reasons.length ? "verify_first" : "review_first";
    entries.push({ row, match, group, evidence, evidenceScore, signalCount: motivation.signals.length,
      signalWeight: motivation.score, freshness: freshness.label,
      nextAction: reasons[0] ?? (assessment.view === "research" ? assessment.nextAction : "Check condition and written assignment terms before outreach."),
      reasons });
  }
  function rank(a: ShortlistEntry, b: ShortlistEntry) {
    return b.match.percent - a.match.percent
      || ((b.evidenceScore ?? -1) - (a.evidenceScore ?? -1))
      || b.match.conservative - a.match.conservative
      || b.signalWeight - a.signalWeight
      || b.match.central - a.match.central
      || a.row.address.localeCompare(b.row.address)
      || (a.row.property_id ?? "").localeCompare(b.row.property_id ?? "");
  }
  const bound = Math.min(limit, 10);
  return { review: entries.filter(e => e.group === "review_first").sort(rank).slice(0, bound),
    verify: entries.filter(e => e.group === "verify_first").sort(rank).slice(0, bound), matching: entries.length };
}
