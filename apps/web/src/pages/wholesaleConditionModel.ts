import type { Deal } from "./wholesaleAnalysisModel.ts";
export type ReviewedCondition = "repair" | "renovated" | "unknown";
export type ReviewedConditionLookup = (row: Deal) => ReviewedCondition | undefined;
export type ConditionFilter = "all" | "repair" | "exclude_renovated" | "renovated" | "mixed" | "unknown";
export const conditionFilters: Record<ConditionFilter, string> = {
  all: "Any condition (including unknown)",
  repair: "Repairs needed (listing claim or user review)",
  exclude_renovated: "Hide renovated (except qualifying reported pre-foreclosures)",
  renovated: "Renovated (listing claim or user review)",
  mixed: "Conflicting listing claims",
  unknown: "Unknown condition",
};
export function listingCondition(row: Deal) {
  return row.listing_condition_evidence?.status ?? "unknown";
}
export function reportedPreForeclosure(row: Deal) {
  return Boolean(row.acquisition_evidence?.transactions.some(item => item.kind === "pre_foreclosure" && (item.certainty === "reported" || item.certainty === "explicit"))
    && !row.acquisition_evidence?.transactions.some(item => item.kind === "pre_foreclosure" && item.certainty === "negated"));
}
export function matchesCondition(row: Deal, filter?: ConditionFilter, reviewed?: ReviewedCondition) {
  const status = reviewed ?? listingCondition(row);
  if (!filter || filter === "all") return true;
  if (filter === "exclude_renovated") return status !== "renovated" || reportedPreForeclosure(row);
  return status === filter;
}
export const conditionLabel = (row: Deal) => ({
  repair: "Repairs reported in listing",
  renovated: "Renovated / move-in ready reported",
  mixed: "Conflicting repair and renovation claims",
  unknown: "Condition unknown",
})[listingCondition(row)];
export function conditionPriority(row: Deal, reviewed?: ReviewedCondition) {
  return ({repair: 3, mixed: 2, unknown: 1, renovated: 0})[reviewed ?? listingCondition(row)];
}

export function listingRepresentationLabel(row: Deal) {
  const status = row.listing_representation?.status;
  if (status === "owner_listed") return "Owner-listed (source-reported)";
  if (status === "agent_represented" || (!status && row.listing_contacts?.length)) return "Agent/broker metadata supplied";
  return "Unknown";
}
