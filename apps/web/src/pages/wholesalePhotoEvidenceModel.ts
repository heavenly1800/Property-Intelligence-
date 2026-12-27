import type { UnderwritingDraft } from "./wholesaleAnalysisModel";
import type { PropertyConditionSummary } from "../types/propertyMedia";

export type PhotoRepairRange = { low: number; high: number; central: number };

export function photoRepairRange(summary: Pick<PropertyConditionSummary,
  "estimated_visible_repair_cost_low" | "estimated_visible_repair_cost_high" | "analyzed_photo_count"> | null): PhotoRepairRange | null {
  if (!summary || !Number.isInteger(summary.analyzed_photo_count) || summary.analyzed_photo_count <= 0) return null;
  const low = summary.estimated_visible_repair_cost_low;
  const high = summary.estimated_visible_repair_cost_high;
  if (!Number.isFinite(low) || !Number.isFinite(high) || low < 0 || high < low || high > 100_000_000) return null;
  return { low, high, central: Math.round(((low + high) / 2) * 100) / 100 };
}

// Apply only after the user chooses the visible-condition estimate. This changes
// scenario assumptions, never the original evidence, the listed price, or terms.
export function applyPhotoRepairRange(draft: UnderwritingDraft, range: PhotoRepairRange): UnderwritingDraft {
  const valid = photoRepairRange({ estimated_visible_repair_cost_low: range.low,
    estimated_visible_repair_cost_high: range.high, analyzed_photo_count: 1 });
  if (!valid || valid.central !== range.central) return draft;
  return { ...draft, rehab_allowance: valid.central, scenarios: {
    conservative: { ...draft.scenarios.conservative, repair_override: valid.high },
    central: { ...draft.scenarios.central, repair_override: valid.central },
    optimistic: { ...draft.scenarios.optimistic, repair_override: valid.low },
  } };
}
