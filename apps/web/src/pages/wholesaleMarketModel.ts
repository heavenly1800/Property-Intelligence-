import type { Deal, ScanResult, ScenarioName } from "./wholesaleAnalysisModel.ts";
import { minimumIncomeMatchPercent, preferredSellerPrice } from "./wholesaleAnalysisModel.ts";
import { assessAcquisition, auctionStatus, isScreenableSale, defaultExclusions, negotiationWithinPreference } from "./wholesaleAcquisitionModel.ts";
import type { Exclusion } from "./wholesaleAcquisitionModel.ts";
import { listingFreshness } from "./wholesaleCacheInventory.ts";

import { conditionPriority, matchesCondition, type ConditionFilter, type ReviewedConditionLookup } from "./wholesaleConditionModel.ts";

export const marketSorts = {
  condition: "Repairs first (listing or user review), then negotiation signals",
  ranked: "Risk-adjusted rank",
  motivation: "Seller negotiation signals (evidence only)",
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
  condition?: ConditionFilter;
};

export const defaultFilters: MarketFilters = { category: "", address: "", evidence: "", risk: "", sort: "ranked" };

/** New wholesale scans favor repair opportunities while preserving unknown and reported pre-foreclosure research. */
export const newWholesaleScanFilters: MarketFilters = { ...defaultFilters, condition: "exclude_renovated", sort: "condition" };

export function reviewFlag(row: Deal) {
  return listingFreshness(row.listing_last_seen_at).stale || row.category === "Verification required" || evidenceQuality(row) === "weak" || Boolean(row.listing_anomalies?.length) ||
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
    if (row.screened_net_exact && band in row.screened_net_exact) return row.screened_net_exact[band] ?? null;
    return band === "conservative" ? row.downside_net : band === "central" ? row.net_assignment_at_asking_proxy : row.upside_net;
  }
  const value = strategy.max_buyer_acquisition_price;
  const price = strategy.reference_asking_price;
  const discount = strategy.max_seller_discount_pct;
  const cost = strategy.wholesaler_expenses;
  if (value == null || row.market_value_proxy == null || ![value, price, discount, cost].every(Number.isFinite)
    || value < 0 || price <= 0 || discount < 0 || discount > 100 || cost < 0) return null;
  const sellerFloor = preferredSellerPrice(price, discount);
  return sellerFloor == null || price !== row.asking_price ? null : value - sellerFloor - cost;
}

export const minimumMatchPercent = minimumIncomeMatchPercent;
export type FinancialMatch = {
  percent: number;
  conservative: number;
  central: number;
};
type ScreenRejection = "price" | "auction" | "unavailable" | "unverifiedSale" | "terms" | "evidence" | "nonPositive" | "belowTarget";
export type MatchScreen = {
  rows: Deal[];
  matches: Map<Deal, FinancialMatch>;
  rejected: Record<ScreenRejection, number>;
};

/** Match is fit to the chosen financial constraints, not a chance of closing.
 *  All price/transaction restrictions are hard gates, never averaged away. */
export function screenFinancialMatches(
  rows: Deal[], minimum: number, maximum: number, target: number,
  exclusions: readonly Exclusion[] = defaultExclusions,
  strategyMode?: "listed_assignment" | "investor_value",
): MatchScreen {
  return evaluateFinancialScreen(rows, minimum, maximum, target, exclusions, strategyMode, "verified");
}

/** The only public path into qualifying matches is screenFinancialMatches.
 * This shared calculation prioritizes unknown sale-term research separately.
 * Likely conventional matches are assumptions, not verified asking prices. */
function evaluateFinancialScreen(
  rows: Deal[], minimum: number, maximum: number, target: number,
  exclusions: readonly Exclusion[], strategyMode: "listed_assignment" | "investor_value" | undefined,
  purpose: "verified" | "verification_queue",
): MatchScreen {
  const matches = new Map<Deal, FinancialMatch>();
  const rejected = { price: 0, auction: 0, unavailable: 0, unverifiedSale: 0, terms: 0, evidence: 0, nonPositive: 0, belowTarget: 0 };
  for (const row of rows) {
    if (![minimum, maximum, row.asking_price].every(Number.isFinite) || minimum < 0 ||
      maximum <= 0 || minimum > maximum || row.asking_price < minimum || row.asking_price > maximum || row.asking_price <= 0) {
      rejected.price++;
      continue;
    }
    const saleMethod = auctionStatus(row);
    if (saleMethod === "auction") { rejected.auction++; continue; }
    if (saleMethod === "unavailable") { rejected.unavailable++; continue; }
    if ((purpose === "verified" && !isScreenableSale(row)) ||
        (purpose === "verification_queue" && saleMethod !== "unverified")) { rejected.unverifiedSale++; continue; }
    const assessment = assessAcquisition(row, exclusions);
    const restrictiveTerms = row.acquisition_evidence?.transactions.some(item =>
      (item.certainty === "explicit" || item.certainty === "reported") &&
      (item.kind === "non_assignable" || exclusions.includes(item.kind as Exclusion) ||
       (item.kind === "foreclosure_unspecified" && exclusions.includes("foreclosure"))));
    const invalidPrice = Boolean(row.acquisition_evidence?.price_warnings.length ||
      row.listing_anomalies?.some(flag => flag.startsWith("extreme asking price")));
    if (assessment.view === "excluded" || restrictiveTerms || invalidPrice ||
        [row.strategy_analysis?.conservative, row.strategy_analysis?.central].some(strategy =>
          strategy?.mode === "listed_assignment" && strategy.status === impossible)) {
      rejected.terms++;
      continue;
    }
    const listed = strategyMode === "listed_assignment" || row.strategy_analysis?.central?.mode === "listed_assignment";
    if (!Number.isFinite(target) || target < 0 || row.market_value_proxy == null ||
      !Number.isFinite(row.market_value_proxy) || row.market_value_proxy <= 0 ||
      (listed && (row.market_value_low == null || !Number.isFinite(row.market_value_low) || row.market_value_low <= 0 ||
        row.strategy_analysis?.conservative?.mode !== "listed_assignment" ||
        row.strategy_analysis?.central?.mode !== "listed_assignment" ||
        row.strategy_analysis.conservative.max_seller_discount_pct !== row.strategy_analysis.central.max_seller_discount_pct ||
        row.strategy_analysis.conservative.wholesaler_expenses !== row.strategy_analysis.central.wholesaler_expenses))) {
      rejected.evidence++;
      continue;
    }
    const conservative = preferredNegotiationNet(row, "conservative");
    const central = preferredNegotiationNet(row, "central");
    if (conservative == null || central == null || !Number.isFinite(conservative) || !Number.isFinite(central)) {
      rejected.evidence++;
      continue;
    }
    if (conservative <= 0 || central <= 0) {
      rejected.nonPositive++;
      continue;
    }
    // The target is optional. With no target, 100% just means that the hard
    // criteria and positive-profit test passed; it never implies certainty.
    // Cap/floor after calculating the bounded target attainment ratio.
    const percent = target === 0 ? 100 : Math.min(100, Math.floor(conservative / target * 100 + 1e-9));
    if (percent < minimumMatchPercent) {
      rejected.belowTarget++;
      continue;
    }
    matches.set(row, { percent, conservative, central });
  }
  return { rows: [...matches.keys()], matches, rejected };
}

export type SaleReviewCandidate = { row: Deal; screening: FinancialMatch; status: "unverified" };
export function prioritizeSaleVerification(
  rows: Deal[], minimum: number, maximum: number, target: number,
  exclusions: readonly Exclusion[] = defaultExclusions,
  strategyMode?: "listed_assignment" | "investor_value",
): { priority: SaleReviewCandidate[]; remaining: Deal[] } {
  const pending = rows.filter(row => auctionStatus(row) === "unverified");
  const screen = evaluateFinancialScreen(pending, minimum, maximum, target, exclusions, strategyMode, "verification_queue");
  const priority = screen.rows.map(row => ({ row, screening: screen.matches.get(row)!, status: "unverified" as const }))
    .sort((a, b) => b.screening.percent - a.screening.percent ||
      b.screening.conservative - a.screening.conservative ||
      sellerMotivation(b.row).score - sellerMotivation(a.row).score ||
      (b.row.comparable_evidence_score ?? 0) - (a.row.comparable_evidence_score ?? 0) ||
      a.row.address.localeCompare(b.row.address));
  return { priority, remaining: pending.filter(row => !screen.matches.has(row)) };
}

/** Bound the batch to the currently displayed shortlist and available allowance.
 * Only rows still missing sale terms may be sent. No provider action here. */
export function planExaPriorityResearch(candidates: SaleReviewCandidate[], remaining: number | null,
  attempted: ReadonlySet<string> = new Set(), maximum = 12): Deal[] {
  if (remaining == null || !Number.isInteger(remaining) || remaining <= 0 ||
      !Number.isInteger(maximum) || maximum <= 0) return [];
  const seen = new Set(attempted);
  const rows: Deal[] = [];
  for (const candidate of candidates) {
    if (rows.length >= Math.min(remaining, maximum, 12)) break;
    const row = candidate.row;
    if (!row.property_id || seen.has(row.property_id) || candidate.status !== "unverified" ||
        auctionStatus(row) !== "unverified") continue;
    seen.add(row.property_id);
    rows.push(row);
  }
  return rows;
}

/** Preserve a chosen tie-break order, but make fit the primary rank. */
export function rankByMatch(rows: Deal[], matches: Map<Deal, FinancialMatch>) {
  return [...rows].filter(row => matches.has(row)).sort((a, b) =>
    matches.get(b)!.percent - matches.get(a)!.percent);
}

export type MotivationSignal = { label: string; source: string; observation: string; weight: number };

/** Rank deduplicated, attributed listing evidence only. This is not a
 * probability or a claim about a seller's intentions or circumstances. */
export function sellerMotivation(row: Deal): { score: number; signals: MotivationSignal[] } {
  const items = row.acquisition_evidence?.indicators ?? [];
  const evidence = (kind: string, source: string) => items.find(item =>
    item.kind === kind && item.source === source && !!item.observation?.trim());
  const signals: MotivationSignal[] = [];
  const add = (item: (typeof items)[number] | undefined, label: string, weight: number) => {
    if (item) signals.push({ label, source: item.source, observation: item.observation, weight });
  };
  const priceReduction = evidence("price_reduction", "listing price history");
  if (priceReduction) add(priceReduction, "Recorded price reduction", 40);
  else add(evidence("price_reduction_claim", "listing remarks"), "Price reduction claimed", 20);
  const offerLanguage = evidence("offers_requested", "listing remarks") ?? evidence("motivated_seller", "listing remarks");
  add(offerLanguage, "Listing requests offers or describes motivation", 25);
  add(evidence("market_exposure", "days on market"), "Extended market exposure", 20);
  add(evidence("back_on_market", "listing remarks"), "Back on market claim", 15);
  return { score: signals.reduce((sum, item) => sum + item.weight, 0), signals };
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

export function selectOpportunities(rows: Deal[], filters: MarketFilters, exclusions: readonly Exclusion[] = defaultExclusions, reviewed?: ReviewedConditionLookup) {
  const query = filters.address.trim().toLowerCase();
  const bands: ScenarioName[] = filters.strategyBand === "both" ? ["conservative", "central"] : [filters.strategyBand ?? "central"];
  const filtered = rows.filter(row =>
    matchesCondition(row, filters.condition, reviewed?.(row)) &&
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
    if (sort === "condition") return conditionPriority(b, reviewed?.(b)) - conditionPriority(a, reviewed?.(a))
      || compareNumber(sellerMotivation(a).score, sellerMotivation(b).score, true);
    if (sort === "motivation") return compareNumber(sellerMotivation(a).score, sellerMotivation(b).score, true)
      || compareNumber(preferredNegotiationNet(a, "conservative"), preferredNegotiationNet(b, "conservative"), true);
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

/** Report actual cached assessment separately from sale-method eligibility. */
export function summarizeSaleCoverage(result: ScanResult) {
  const research = result.property_type === "Land" || result.property_type === "Apartment" ||
    result.underwriting_inputs?.property_type === "Land" || result.underwriting_inputs?.property_type === "Apartment";
  const rows = research ? (result.research_rows ?? []) : result.rows;
  return {
    analyzed: rows.length,
    nonAuctionReported: rows.filter(row => auctionStatus(row) === "non_auction_reported").length,
    likelyNonAuction: rows.filter(row => auctionStatus(row) === "likely_non_auction").length,
    unverified: rows.filter(row => auctionStatus(row) === "unverified").length,
    auction: rows.filter(row => auctionStatus(row) === "auction").length,
    unavailable: rows.filter(row => auctionStatus(row) === "unavailable").length,
    valuationProxy: research ? 0 : result.rows.filter(row => row.market_value_proxy != null).length,
  };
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

export function resultPage<T>(rows: T[], index: number, size = 12) {
  const count = Math.max(1, Math.ceil(rows.length / size));
  const page = Math.min(Math.max(0, index), count - 1);
  return { page, count, items: rows.slice(page * size, (page + 1) * size) };
}
