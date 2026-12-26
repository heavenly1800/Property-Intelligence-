import type { Deal, ScanResult, ScenarioName } from "./wholesaleAnalysisModel.ts";
import { assessAcquisition, defaultExclusions, negotiationWithinPreference } from "./wholesaleAcquisitionModel.ts";
import type { Exclusion } from "./wholesaleAcquisitionModel.ts";

export const marketSorts = {
  ranked: "Risk-adjusted rank",
  potential: "Conservative net at preferred negotiation terms",
  downside: "Conservative net income",
  central: "Central net income",
  evidence: "Comparable evidence",
  asking: "Asking price, low to high",
  discount: "Required discount, low to high",
  optimization_discount: "Target-compliant discount",
  negotiation: "Listed-assignment seller discount",
  preferenceGap: "Closest to preferred seller discount",
  shortfall: "Income shortfall, smallest first",
  flexibility: "Financial flexibility",
  days: "Days on market, longest first",
  risk: "Verification flags first",
  address: "Address A–Z",
} as const;
export type MarketSort = keyof typeof marketSorts;

export const categories = [
  "Meets target provisionally",
  "Positive but below target",
  "Negotiation candidate",
  "Verification required",
  "Not viable under assumptions",
  "Insufficient evidence",
] as const;

export type MarketFilters = {
  category: string; address: string; evidence: string; risk: string; sort: MarketSort;
  optimization?: string;
  strategy?: string;
  strategyBand?: ScenarioName | "both";
  eligibility?: string;
  verification?: string;
  anomaly?: string;
};

export const defaultFilters: MarketFilters = { category: "", address: "", evidence: "", risk: "", sort: "ranked" };

export function reviewFlag(row: Deal) {
  return row.category === "Verification required" || evidenceQuality(row) === "weak" || Boolean(row.listing_anomalies?.length) ||
    /extreme asking price|listing text:/.test(row.flags ?? "");
}

export function evidenceQuality(row: Deal) {
  return row.comparable_evidence_quality ?? row.comp_quality;
}

/** Hypothetical net at the maximum seller discount the user is prepared to request.
 *  Never interpret this as a prediction that a seller will agree. */
export function preferredNegotiationNet(row: Deal, band: ScenarioName): number | null {
  const strategy = row.strategy_analysis?.[band];
  if (strategy?.mode !== "listed_assignment") {
    return band === "conservative" ? row.downside_net : band === "central" ? row.net_assignment_at_asking_proxy : row.upside_net;
  }
  const value = strategy.max_buyer_acquisition_price;
  const price = strategy.reference_asking_price;
  const discount = strategy.max_seller_discount_pct;
  const cost = strategy.wholesaler_expenses;
  if (value == null || row.market_value_proxy == null || ![value, price, discount, cost].every(Number.isFinite)
    || value < 0 || price <= 0 || discount < 0 || discount > 100 || cost < 0) return null;
  const sellerFloor = Math.max(1, Math.ceil(price * (1 - discount / 100) * 100 - 1e-8) / 100);
  return value - sellerFloor - cost;
}

function compareNumber(left: number | null | undefined, right: number | null | undefined, descending: boolean) {
  if (left == null || right == null) return left == null ? (right == null ? 0 : 1) : -1;
  return descending ? right - left : left - right;
}

const impossible = "Mathematically impossible under selected strategy";

export function strategyOutcome(row: Deal, band: ScenarioName) {
  const strategy = row.strategy_analysis?.[band];
  const status = strategy?.mode === "listed_assignment" ? strategy.status : undefined;
  if (row.market_value_proxy == null) {
    const central = row.strategy_analysis?.central;
    return central?.mode === "listed_assignment" && central.status === impossible ? impossible : "Insufficient valuation evidence";
  }
  if (strategy?.mode === "listed_assignment" && strategy.within_seller_preference &&
      status === "Requires listing or valuation verification") return negotiationWithinPreference;
  return status ?? "Requires listing or valuation verification";
}

export function summarizeListedStrategy(rows: Deal[]) {
  const conservative: Record<string, number> = {};
  const central: Record<string, number> = {};
  let both = 0;
  for (const row of rows) {
    const down = strategyOutcome(row, "conservative"), base = strategyOutcome(row, "central");
    conservative[down] = (conservative[down] ?? 0) + 1;
    central[base] = (central[base] ?? 0) + 1;
    if (down === negotiationWithinPreference && base === negotiationWithinPreference) both++;
  }
  return { conservative, central, both, total: rows.length };
}

export function selectOpportunities(rows: Deal[], filters: MarketFilters, exclusions: readonly Exclusion[] = defaultExclusions) {
  const query = filters.address.trim().toLowerCase();
  const bands: ScenarioName[] = filters.strategyBand === "both" ? ["conservative", "central"] : [filters.strategyBand ?? "central"];
  const filtered = rows.filter(row =>
    (!query || row.address.toLowerCase().includes(query)) &&
    (!filters.category || row.category === filters.category) &&
    (!filters.evidence || evidenceQuality(row) === filters.evidence) &&
    (!filters.optimization || row.optimization?.classification === filters.optimization ||
      row.optimization?.characteristics.includes(filters.optimization)) &&
    (!filters.strategy || (row.strategy_analysis?.central?.mode === "listed_assignment" &&
      bands.every(band => strategyOutcome(row, band) === filters.strategy))) &&
    (!filters.anomaly || Boolean(row.listing_anomalies?.length) === (filters.anomaly === "flagged")) &&
    (!filters.risk || reviewFlag(row) === (filters.risk === "review")),
  ).filter(row => {
    if (!filters.eligibility && !filters.verification) return true;
    const assessment = assessAcquisition(row, exclusions);
    return (!filters.eligibility || assessment.eligibility === filters.eligibility) &&
      (!filters.verification || assessment.verification === (filters.verification === "required"));
  });
  if (filters.sort === "ranked") return filtered;

  const numericSort = {
    downside: ["downside_net", true], central: ["net_assignment_at_asking_proxy", true],
    evidence: ["comparable_evidence_score", true], asking: ["asking_price", false],
    discount: ["required_seller_discount_pct", false], days: ["days_on_market", true],
  } as const;
  const sort = filters.sort;
  return filtered.sort((a, b) => {
    if (sort === "address") return a.address.localeCompare(b.address, "en", { numeric: true, sensitivity: "base" });
    if (sort === "potential") return compareNumber(preferredNegotiationNet(a, "conservative"), preferredNegotiationNet(b, "conservative"), true);
    if (sort === "risk") return Number(reviewFlag(b)) - Number(reviewFlag(a));
    if (sort === "shortfall" || sort === "flexibility" || sort === "optimization_discount" || sort === "negotiation" || sort === "preferenceGap") {
      const risk = Number(reviewFlag(a)) - Number(reviewFlag(b));
      if (risk) return risk;
      if (sort === "negotiation" || sort === "preferenceGap") {
        const value = (row: Deal) => {
          const discounts = bands.map(band => {
            const item = row.strategy_analysis?.[band];
            if (item?.mode !== "listed_assignment" || item.required_seller_discount_pct == null) return null;
            return sort === "preferenceGap" ? Math.abs(item.required_seller_discount_pct - item.max_seller_discount_pct)
              : item.required_seller_discount_pct;
          });
          return discounts.some(value => value == null) ? null : Math.max(...discounts as number[]);
        };
        return compareNumber(value(a), value(b), false);
      }
      if (sort === "shortfall") return compareNumber(a.optimization?.criteria.net_income?.shortfall,
        b.optimization?.criteria.net_income?.shortfall, false);
      if (sort === "flexibility") return compareNumber(a.optimization?.flexibility, b.optimization?.flexibility, true);
      return compareNumber(a.optimization ? a.optimization.thresholds?.seller_discount_pct.value : a.required_seller_discount_pct,
        b.optimization ? b.optimization.thresholds?.seller_discount_pct.value : b.required_seller_discount_pct, false);
    }
    const [key, descending] = numericSort[sort];
    return compareNumber(a[key], b[key], descending);
  });
}

export function summarizeMarket(result: ScanResult) {
  const count = (category: typeof categories[number]) => result.rows.filter(row => row.category === category).length;
  return {
    retrieved: result.listing_count,
    screened: result.screened,
    sufficient: result.rows.filter(row => row.market_value_proxy != null).length,
    meetsTarget: count("Meets target provisionally"),
    verification: count("Verification required"),
    negotiation: count("Negotiation candidate"),
    notViable: count("Not viable under assumptions"),
    remaining: result.budget.remaining,
  };
}

export function resultState(result: ScanResult | null, busy: boolean, error: string, visibleCount: number) {
  if (busy) return "loading";
  if (!result && error) return "error";
  if (!result) return "unsearched";
  if (!result.rows.length) return "empty-market";
  if (!visibleCount) return "empty-filter";
  return "results";
}

export function resultPage(rows: Deal[], index: number, size = 12) {
  const count = Math.max(1, Math.ceil(rows.length / size));
  const page = Math.min(Math.max(0, index), count - 1);
  return { page, count, items: rows.slice(page * size, (page + 1) * size) };
}
