import { safeListingLink, scenarioNames } from "./wholesaleAnalysisModel.ts";
import type { Comp, Deal, UnderwritingDraft, UnderwritingOutcome, UnderwritingResult } from "./wholesaleAnalysisModel.ts";

const finite = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);
const bounded = (value: number) => Math.max(0, Math.min(1, value));
export const maxNegotiatedSellerPrice = 100_000_000;

export function sellerPricesLinked(draft: UnderwritingDraft): boolean {
  const price = draft.scenarios.central.seller_price ?? draft.asking_price;
  return scenarioNames.every(name => (draft.scenarios[name].seller_price ?? draft.asking_price) === price);
}

/** A shared price remains shared. If a user chose different technical scenario
 * prices, changing the central price leaves those custom values intact. */
export function updateNegotiatedSellerPrice(draft: UnderwritingDraft, value: number, linkAll = sellerPricesLinked(draft)): UnderwritingDraft {
  if (!finite(value) || value < 1 || value > maxNegotiatedSellerPrice) return draft;
  const price = Math.round(value * 100) / 100;
  const names = linkAll ? scenarioNames : ["central"] as const;
  if (names.every(name => (draft.scenarios[name].seller_price ?? draft.asking_price) === price)) return draft;
  const scenarios = { ...draft.scenarios };
  for (const name of names) scenarios[name] = { ...scenarios[name], seller_price: price };
  return { ...draft, scenarios };
}

export type MoneyRange = { low: number; high: number };
export function completeMoneyRange(values: readonly (number | null | undefined)[]): MoneyRange | null {
  if (!values.length || !values.every(finite)) return null;
  return { low: Math.min(...values), high: Math.max(...values) };
}

/** Values come from the current deterministic calculation, never the scanner's
 * old at-asking-price snapshot. Do not present a partial range as all scenarios. */
export function scenarioMoneyRange(result: UnderwritingResult | null, field: "assignment_fee" | "net_wholesale_income" | "investor_net_profit" | "rehab_cost" | "resale_value"): MoneyRange | null {
  return result ? completeMoneyRange(scenarioNames.map(name => result.scenarios[name][field])) : null;
}

export function validNegotiationRange(value?: UnderwritingOutcome["negotiation_range"]): value is NonNullable<UnderwritingOutcome["negotiation_range"]> {
  return !!value && [value.low, value.recommended, value.high].every(finite) &&
    value.low >= 1 && value.low <= value.recommended && value.recommended <= value.high &&
    value.high <= maxNegotiatedSellerPrice;
}

export type ContingencyOutcome = UnderwritingOutcome & {
  buyer_contingency_rate?: number | null;
  buyer_contingency_basis?: number | null;
  buyer_contingency_cost?: number | null;
};

function knownSum(values: (number | null | undefined)[]): number | null {
  return values.length && values.every(finite) ? values.reduce<number>((total, value) => total + (value ?? 0), 0) : null;
}

/** Disclose actual deductions returned by the solver; do not re-estimate profit
 * or accidentally add loan principal or a contingency reserve a second time. */
export function buyerCostBreakdown(outcome: ContingencyOutcome | undefined, expenseMode: UnderwritingDraft["terms"]["mode"]) {
  if (!outcome) return null;
  const financing = expenseMode === "simple" ? 0 : knownSum([outcome.financing.interest, outcome.financing.points, outcome.financing.origination]);
  return {
    acquisitionPrice: outcome.buyer_acquisition_price,
    closing: outcome.acquisition.buyer_purchase_closing,
    rehabilitation: outcome.rehab_cost,
    holding: knownSum(Object.values(outcome.holding)),
    financing,
    resale: knownSum(Object.values(outcome.disposition)),
    contingency: finite(outcome.buyer_contingency_cost) ? outcome.buyer_contingency_cost : null,
    contingencyBasis: finite(outcome.buyer_contingency_basis) ? outcome.buyer_contingency_basis : null,
    contingencyRate: finite(outcome.buyer_contingency_rate) ? outcome.buyer_contingency_rate : null,
    projectCost: outcome.buyer_project_cost,
    profit: outcome.investor_net_profit,
  };
}

/** UTC calendar dates anchored to the saved scan, not today's changing date. */
function utcCalendarDay(value: unknown): number | null {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}(?:$|T)/.test(value)) return null;
  const date = value.slice(0, 10);
  const timestamp = Date.parse(date + "T00:00:00Z");
  return finite(timestamp) && new Date(timestamp).toISOString().slice(0, 10) === date ? timestamp : null;
}

export type ComparableEvidenceFit = { sizeSimilarity: number; locationFit: number; recencyFit: number; evidenceFit: number; ageDays: number };
/** A transparent presentation score using the valuation engine's proximity,
 * recency and relative-size dimensions (30:20:20). Not physical condition,
 * verified ARV, probability, or the normalized valuation weight. */
export function comparableEvidenceFit(subjectSqft: Deal["sqft"], comp: Comp, screenedAt?: string): ComparableEvidenceFit | null {
  if (!finite(subjectSqft) || subjectSqft <= 0 || !finite(comp.sqft) || comp.sqft <= 0 ||
      !finite(comp.distance_miles) || comp.distance_miles < 0) return null;
  const sale = utcCalendarDay(comp.sale_date), scan = utcCalendarDay(screenedAt);
  if (sale === null || scan === null || sale > scan) return null;
  const ageDays = (scan - sale) / 86_400_000;
  const size = bounded(1 - Math.abs(comp.sqft - subjectSqft) / subjectSqft);
  const location = bounded(1 - comp.distance_miles / 3);
  const recency = bounded(1 - ageDays / 180);
  return {
    sizeSimilarity: Math.round(size * 100), locationFit: Math.round(location * 100), recencyFit: Math.round(recency * 100),
    evidenceFit: Math.round((size * 20 + location * 30 + recency * 20) / 70 * 100), ageDays,
  };
}

export function comparableAddressLink(comp: Comp, city?: string, state?: string): { href: string; label: string } | null {
  const possible = comp as Comp & { listing_source_url?: string | null; source_url?: string | null };
  const direct = safeListingLink(possible.listing_source_url) ?? safeListingLink(possible.source_url);
  if (direct) return { href: direct, label: "Open provided comparable source" };
  const address = comp.comp_address?.trim();
  if (!address) return null;
  const query = [address, city?.trim(), state?.trim(), "sold property"].filter(Boolean).join(" ");
  return { href: "https://www.google.com/search?" + new URLSearchParams({ q: query }), label: "Search this sold address" };
}
