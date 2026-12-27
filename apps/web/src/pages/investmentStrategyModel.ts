import type { Deal, ScannerAssumptions } from "./wholesaleAnalysisModel.ts";

export type InvestmentStrategy = "hold" | "flip" | "rent";
export const investmentStrategies = { hold: "Buy & hold", flip: "Flip & sell", rent: "Buy & rent (mild renovation)" } as const;
export type InvestmentInputs = { purchase?: number | null; rehab?: number | null; resale?: number | null; rent?: number | null; expenses?: number | null; renovation?: number | null; };
export type InvestmentResult = { score: number | null; returnRate: number | null; profit: number | null; missing: string[]; basis: number | null; monthly: number | null; notes: string[] };
const nonnegative = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n) && n >= 0;
const positive = (n: unknown): n is number => nonnegative(n) && n > 0;
export function investmentKey(row: Deal, index: number) { return row.property_id ?? `${row.address}:${index}`; }
export function assessInvestment(row: Deal, mode: InvestmentStrategy, inputs: InvestmentInputs, assumptions: ScannerAssumptions, targetPercent: number): InvestmentResult {
  const result: InvestmentResult = { score: null, returnRate: null, profit: null, missing: [], basis: null, monthly: null, notes: [] };
  const reserveRate = assumptions.buyer_contingency_rate ?? 0;
  if (!nonnegative(reserveRate) || reserveRate > 1) result.missing.push("Buyer contingency reserve rate");
  const purchase = inputs.purchase ?? row.asking_price;
  const rehab = mode === "flip" ? inputs.rehab ?? row.rehab_scenarios?.conservative : mode === "rent" ? inputs.renovation : inputs.rehab;
  if (!positive(purchase)) result.missing.push("Full purchase price");
  if (!nonnegative(rehab)) result.missing.push(mode === "rent" ? "Mild renovation budget" : mode === "hold" ? "Initial repairs (enter 0 if none)" : "Rehab budget");
  if (!nonnegative(assumptions.buy_rate) || assumptions.buy_rate > 1) result.missing.push("Purchase closing rate");
  if (!positive(targetPercent)) result.missing.push("Positive return target");
  if (row.acquisition_evidence?.price_warnings.length || row.listing_anomalies?.some(flag => flag.startsWith("extreme asking price"))) result.missing.push("Verify full asking price");
  if (row.acquisition_evidence?.transactions.some(t => t.kind === "fractional" && (t.certainty === "explicit" || t.certainty === "reported"))) result.missing.push("Full ownership listing required");
  if (mode === "flip") {
    const resale = inputs.resale ?? row.market_value_low;
    if (!positive(resale)) result.missing.push("Conservative resale estimate");
    if (!nonnegative(assumptions.holding)) result.missing.push("Holding and financing costs");
    if (!nonnegative(assumptions.resale_rate) || assumptions.resale_rate > 1) result.missing.push("Selling cost rate");
    if (!result.missing.length) {
      const basis = purchase + (rehab! + purchase * assumptions.buy_rate + assumptions.holding) * (1 + reserveRate);
      result.basis = basis; result.profit = resale! * (1 - assumptions.resale_rate * (1 + reserveRate)) - basis;
      result.returnRate = result.profit / basis * 100;
    }
    result.notes = [inputs.resale != null ? "User-entered resale assumption." : "Cached conservative current-value proxy; not validated after-repair value.", inputs.rehab != null ? "User-entered rehab budget." : "Conservative screening repair allowance; verify actual scope.", "Profit = resale less selling costs, purchase, repairs, purchase closing, holding, financing and contingency reserve on non-purchase expenses. Return = profit / total acquisition and holding costs."];
  } else {
    if (!positive(inputs.rent)) result.missing.push("Estimated total monthly rent");
    if (!nonnegative(inputs.expenses)) result.missing.push("Monthly operating costs and reserves (including vacancy)");
    if (!result.missing.length) {
      result.basis = purchase + (rehab! + purchase * assumptions.buy_rate) * (1 + reserveRate);
      result.monthly = inputs.rent! - inputs.expenses!;
      result.profit = result.monthly * 12; result.returnRate = result.profit / result.basis * 100;
    }
    result.notes = ["Rent and costs are user-entered screening assumptions, not verified rent comparables.", "Annual unlevered yield = 12 × (monthly rent less monthly operating costs and reserves) / (purchase + repairs + purchase closing + reserve on those upfront expenses). Cash purchase basis: excludes debt service, income tax, appreciation and exit costs.", mode === "rent" ? "Use expected post-renovation rent and mild renovation budget. Confirm property condition." : "Use current or as-is rentable total rent and initial repair allowance. Confirm lease and condition."];
  }
  if (result.returnRate != null) result.score = Math.round(Math.max(0, Math.min(100, result.returnRate / targetPercent * 100)));
  return result;
}
export function rankInvestments<T extends { analysis: InvestmentResult; row: Deal }>(items: T[]) {
  return [...items].sort((a, b) => (b.analysis.score ?? -1) - (a.analysis.score ?? -1) || (b.analysis.returnRate ?? -Infinity) - (a.analysis.returnRate ?? -Infinity) || a.row.address.localeCompare(b.row.address));
}
