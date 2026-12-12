import type { Deal, ScanResult } from "./wholesaleAnalysisModel.ts";

export const marketSorts = {
  ranked: "Risk-adjusted rank",
  downside: "Conservative net income",
  central: "Central net income",
  evidence: "Comparable evidence",
  asking: "Asking price, low to high",
  discount: "Required discount, low to high",
  optimization_discount: "Target-compliant discount",
  negotiation: "Listed-assignment seller discount",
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
};

export const defaultFilters: MarketFilters = { category: "", address: "", evidence: "", risk: "", sort: "ranked" };

export function reviewFlag(row: Deal) {
  return row.category === "Verification required" || evidenceQuality(row) === "weak" || Boolean(row.listing_anomalies?.length) ||
    /extreme asking price|listing text:/.test(row.flags ?? "");
}

export function evidenceQuality(row: Deal) {
  return row.comparable_evidence_quality ?? row.comp_quality;
}

function compareNumber(left: number | null | undefined, right: number | null | undefined, descending: boolean) {
  if (left == null || right == null) return left == null ? (right == null ? 0 : 1) : -1;
  return descending ? right - left : left - right;
}

export function selectOpportunities(rows: Deal[], filters: MarketFilters) {
  const query = filters.address.trim().toLowerCase();
  const filtered = rows.filter(row =>
    (!query || row.address.toLowerCase().includes(query)) &&
    (!filters.category || row.category === filters.category) &&
    (!filters.evidence || evidenceQuality(row) === filters.evidence) &&
    (!filters.optimization || row.optimization?.classification === filters.optimization ||
      row.optimization?.characteristics.includes(filters.optimization)) &&
    (!filters.strategy || (row.strategy_analysis?.central?.mode === "listed_assignment" &&
      row.strategy_analysis.central.status === filters.strategy)) &&
    (!filters.risk || reviewFlag(row) === (filters.risk === "review")),
  );
  if (filters.sort === "ranked") return filtered;

  const numericSort = {
    downside: ["downside_net", true], central: ["net_assignment_at_asking_proxy", true],
    evidence: ["comparable_evidence_score", true], asking: ["asking_price", false],
    discount: ["required_seller_discount_pct", false], days: ["days_on_market", true],
  } as const;
  const sort = filters.sort;
  return filtered.sort((a, b) => {
    if (sort === "address") return a.address.localeCompare(b.address, "en", { numeric: true, sensitivity: "base" });
    if (sort === "risk") return Number(reviewFlag(b)) - Number(reviewFlag(a));
    if (sort === "shortfall" || sort === "flexibility" || sort === "optimization_discount" || sort === "negotiation") {
      const risk = Number(reviewFlag(a)) - Number(reviewFlag(b));
      if (risk) return risk;
      if (sort === "negotiation") {
        const left = a.strategy_analysis?.central, right = b.strategy_analysis?.central;
        return compareNumber(left?.mode === "listed_assignment" ? left.required_seller_discount_pct : null,
          right?.mode === "listed_assignment" ? right.required_seller_discount_pct : null, false);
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
