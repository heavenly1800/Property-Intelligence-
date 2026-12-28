import type { AcquisitionEvidence, ResearchDraft } from "./wholesaleAcquisitionModel.ts";

export type Budget = { reserved: number; cap: number; remaining: number; live_enabled: boolean; live_searches_remaining?: number | null; scan_allowed?: boolean };

export type RepairEstimateEvidence = {
  version: string; profile: string; effective_date: string; basis: string; bathroom_count_assumed: boolean;
  description_available?: boolean; description_fields?: string[]; rate_profile_match?: string; rate_source?: string;
  listing_repair_claims?: { category: string; source: string; observation: string; quantity?: number | null; quantity_unit?: string | null;
    estimated_allowance?: number | null; basis?: string; additional_allowance?: number | null; unit_rate_low?: number | null; unit_rate_high?: number | null }[];
  unpriced_or_unquantified_claims?: { category: string; source: string; observation: string; reason: string }[];
  description_priced_allowance?: number; planning_allowance?: number; additional_allowance?: number; repair_contingency_rate?: number; repair_contingency_cost?: number; scope_verification_required?: boolean;
};

export type Deal = {
  strategy_analysis?: Partial<Record<ScenarioName, StrategyAnalysis>>;
  acquisition_evidence?: AcquisitionEvidence;
  listing_condition_evidence?: { status: "repair" | "renovated" | "mixed" | "unknown"; claims: {kind: "repair" | "renovated"; source: string; observation: string}[]; basis: "listing_claims_only" };
  downside_target_met?: boolean;
  optimization?: Optimization;
  property_id?: string;
  address: string;
  property_type?: string | null;
  city?: string | null;
  state?: string | null;
  county?: string | null;
  zip_code?: string | null;
  bedrooms?: number | null;
  bathrooms?: number | null;
  year_built?: number | null;
  sqft?: number;
  lot_size?: number | null;
  days_on_market?: number | null;
  listing_source_url?: string | null;
  listing_representation?: { status: "owner_listed" | "agent_represented" | "unknown"; basis: string };
  listing_contacts?: Array<{ role: string; name: string | null; phone: string | null; email: string | null }>;
  listing_last_seen_at?: string | null;
  listing_reference?: ListingReference;
  missing_listing_fields?: string[];
  excluded_comparables?: Comp[];
  category: string;
  asking_price: number;
  market_value_proxy: number | null;
  market_value_low?: number | null;
  market_value_high?: number | null;
  net_assignment_at_asking_proxy: number | null;
  downside_net: number | null;
  screened_net_exact?: Partial<Record<ScenarioName, number | null>> | null;
  downside_max_seller_offer?: number | null;
  downside_required_seller_discount_pct?: number | null;
  upside_net: number | null;
  buyer_profit_range?: { buyer_price: number; low: number; central: number; high: number } | null;
  buyer_purchase_closing_estimate: number | null;
  buyer_resale_cost_estimate: number | null;
  buyer_contingency_estimate?: number | null;
  max_seller_offer_for_target_fee: number | null;
  required_seller_discount_dollars: number | null;
  required_seller_discount_pct?: number | null;
  net_margin_at_asking_pct: number | null;
  comp_quality: string;
  comparable_evidence_quality?: string;
  comparable_evidence_score?: number;
  evidence_score_components?: Record<string, number>;
  arv_verification_status?: string;
  rehab_estimate_basis?: string;
  rehab_estimate_evidence?: RepairEstimateEvidence;
  rehab_assumption?: number;
  rehab_scenarios?: { conservative: number; central: number; optimistic: number };
  sold_comp_count: number;
  flags: string;
  listing_anomalies?: string[];
  listing_search_url: string;
};

export type Comp = {
  subject: string;
  subject_property_id?: string;
  comp_address: string | null;
  sale_price: number;
  sale_date: string;
  sqft: number;
  distance_miles: number;
  price_per_sqft?: number;
  valuation_weight?: number | null;
  condition?: string;
  reason?: string;
  source_id?: string | null;
};

export const providerPropertyTypes = ["Single Family", "Condo", "Townhouse", "Manufactured", "Multi-Family", "Apartment", "Land"] as const;
export type ProviderPropertyType = typeof providerPropertyTypes[number];
export function isResearchPropertyType(value?: string) {
  return value === "Land" || value === "Apartment";
}
export type ResearchListing = {
  acquisition_evidence?: AcquisitionEvidence;
  property_id: string; address: string; property_type: ProviderPropertyType;
  city?: string | null; state?: string | null; asking_price: number; lot_size?: number | null;
  sqft?: number | null; days_on_market?: number | null; listing_source_url?: string | null;
  listing_search_url?: string | null; listing_last_seen_at?: string | null; research_only: true;
};
export type ScannerAssumptions = {
  property_type?: ProviderPropertyType;
  max_price: number; repair: number; auto_repair?: boolean; repair_catalog_revision?: string; holding: number; buy_rate: number;
  resale_rate: number; investor_margin: number; own_cost: number; target_fee: number; buyer_contingency_rate?: number;
  strategy?: WholesaleStrategy | null;
};

export type WholesaleStrategy = {
  mode: "listed_assignment" | "investor_value";
  buyer_discount_unit: "percent" | "dollars";
  buyer_discount: number;
  max_seller_discount_rate: number;
};
export type ListingReference = { source: "cached_listing"; last_seen_on: string | null;
  last_seen_at?: string | null; invalid_timestamp?: boolean };
export type StrategyAnalysis = { mode: "investor_value"; legacy: boolean } | {
  mode: "listed_assignment"; legacy: false; status: string; binding_constraints: string[];
  reference_asking_price: number; reference_source: string | null; reference_last_seen_on: string | null;
  reference_last_seen_at: string | null;
  reference_status: "missing" | "stale" | "invalid" | "recent_cached";
  required_buyer_discount: number; buyer_discount_ceiling: number; max_buyer_acquisition_price: number | null;
  investor_buyer_ceiling: number | null; max_seller_contract_price: number | null;
  required_seller_reduction: number | null; required_seller_discount_pct: number | null;
  max_seller_discount_pct: number; wholesaler_expenses: number; target_net_income: number;
  within_seller_preference?: boolean;
  expense_savings_at_preferred_seller_price: number | null;
  proposed: { negotiated_purchase_price: number; buyer_acquisition_price: number; assignment_fee: number;
    net_wholesale_income: number; investor_net_profit: number | null; investor_roi_pct: number | null;
    investor_required_profit: number | null; buyer_discount: number } | null;
};

export const listedStrategyDefaults: WholesaleStrategy = {
  mode: "listed_assignment", buyer_discount_unit: "percent", buyer_discount: 5, max_seller_discount_rate: .25,
};

export type ScanResult = {
  rows: Deal[]; research_rows?: ResearchListing[]; property_type?: ProviderPropertyType; comparables: Comp[]; budget: Budget; screened: number; listing_count: number; sold_count: number;
  valuation_engine_version?: string; screened_at?: string; city?: string; state?: string;
  cache_freshness?: Record<string, string | null>;
  underwriting_inputs?: ScannerAssumptions;
};

export const scannerDefaults: ScannerAssumptions = {
  max_price: 200000, repair: 35000, auto_repair: true, holding: 12000, buy_rate: 2, resale_rate: 7,
  investor_margin: 15, own_cost: 0, target_fee: 0, buyer_contingency_rate: 10,
  strategy: listedStrategyDefaults,
};

export function scanAssumptions(inputs: ScannerAssumptions): ScannerAssumptions {
  return { ...inputs, buy_rate: inputs.buy_rate / 100, resale_rate: inputs.resale_rate / 100,
    investor_margin: inputs.investor_margin / 100, buyer_contingency_rate: (inputs.buyer_contingency_rate ?? 0) / 100 };
}

export const scannerPath = "/wholesale-scanner";
export const analysisPattern = scannerPath + "/property/:propertyId";
export const savedAnalysisPattern = scannerPath + "/saved/:crmId";

export function analysisPath(propertyId: string) {
  return scannerPath + "/property/" + encodeURIComponent(propertyId);
}

export function savedAnalysisPath(propertyId: string) {
  return scannerPath + "/saved/" + encodeURIComponent(propertyId);
}

export function crmPropertyPath(propertyId: string) {
  return "/properties/" + encodeURIComponent(propertyId) + "?tab=Acquisition";
}

export function canManageAcquisition(role: string | null) {
  return role === "owner" || role === "admin" || role === "acquisitions_manager";
}

export function safeListingLink(value?: string | null) {
  if (!value) return null;
  try {
    const link = new URL(value);
    return (link.protocol === "http:" || link.protocol === "https:") && !link.username && !link.password
      ? link.href : null;
  } catch {
    return null;
  }
}

export function selectedDeal(result: ScanResult | null, propertyId: string) {
  return result?.rows.find(row => row.property_id === propertyId);
}

export function selectedComparables(result: ScanResult, row: Deal) {
  const uniqueAddress = result.rows.filter(other => other.address === row.address).length === 1;
  return result.comparables.filter(comp => comp.subject_property_id
    ? comp.subject_property_id === row.property_id
    : uniqueAddress && comp.subject === row.address);
}

export const scenarioNames = ["conservative", "central", "optimistic"] as const;
export type ScenarioName = typeof scenarioNames[number];
export type Scenario = {
  resale_value: number | null;
  valuation_basis: "market_value_proxy" | "manual_assumption";
  seller_price: number | null;
  repair_override: number | null;
  holding_months: number | null;
  holding_savings?: number;
};

export type Terms = {
  mode: "simple" | "detailed";
  holding_months: number;
  renovation_months: number;
  bundled_holding: number;
  bundled_resale_rate: number;
  buy_rate: number;
  investor_margin: number;
  minimum_investor_profit: number;
  own_cost: number;
  buyer_contingency_rate?: number;
  target_fee: number;
  assignment_fee: number | null;
  wholesaler_earnest: number;
  buyer_earnest: number;
  purchase_closing_fixed: number;
  monthly_taxes: number;
  monthly_insurance: number;
  monthly_utilities: number;
  monthly_other: number;
  loan_fraction: number;
  annual_interest_rate: number;
  points_rate: number;
  origination_fee: number;
  resale_closing_rate: number;
  commission_rate: number;
  resale_other: number;
};

export type RepairSource = "manual_estimate" | "regional_allowance" | "contractor_quote" | "prior_actual_reference" | "template_reference";
export type MaterialLaborRates = { material_low: number; material_high: number; labor_low: number; labor_high: number };
export type RepairAllowance = {
  category: string; unit: string; quantity: number; unit_cost_low: number; unit_cost_high: number;
  minimum_low: number; minimum_high: number; override: number | null;
  source_kind?: RepairSource | null; source_detail?: string | null;
  material_labor?: MaterialLaborRates | null;
};
export type RepairScope = { profile_name: string | null; contingency_rate: number; items: RepairAllowance[] };

export type Catalog = {
  profile: { profile_name: string; effective_date: string };
  match_reason: string;
  contingency_pct: number;
  items: Array<{
    category: string; unit_type: string; cost_low_per_unit: number; cost_high_per_unit: number;
    minimum_job_cost_low: number; minimum_job_cost_high: number; labor_material_notes: string;
  }>;
};

export type UnderwritingDraft = {
  asking_price: number;
  rehab_allowance: number;
  scenarios: Record<ScenarioName, Scenario>;
  terms: Terms;
  repair_scope: RepairScope | null;
  strategy?: WholesaleStrategy | null;
  listing_reference?: ListingReference | null;
};

export type WorkspaceNotes = { draft?: UnderwritingDraft; checked?: string[]; research?: ResearchDraft; reviewedCondition?: "repair" | "renovated" | "unknown" };

export type SaveOutcome = { property_id: string; created: boolean; has_analysis: boolean; submittedDraft?: UnderwritingDraft };

export type SavedOpportunity = {
  property_id: string;
  version: number;
  imported_at: string;
  updated_at: string;
  checklist: string[];
  original_listing: { source: string; provider_property_id: string | null; listing_last_seen_at: string | null };
  market_snapshot: Omit<ScanResult, "rows" | "budget" | "screened" | "listing_count" | "sold_count"> & { row: Deal };
  original_underwriting: { assumptions: UnderwritingDraft; results: UnderwritingResult };
  current_underwriting: { assumptions: UnderwritingDraft; results: UnderwritingResult; research?: ResearchDraft };
};

export type UnderwritingOutcome = {
  strategy?: StrategyAnalysis;
  optimization?: Optimization;
  holding_savings_applied?: number;
  resale_value: number | null;
  negotiated_purchase_price: number;
  buyer_acquisition_price: number | null;
  assignment_fee: number | null;
  net_wholesale_income: number | null;
  net_at_buyer_ceiling: number | null;
  investor_required_profit: number | null;
  buyer_ceiling: number | null;
  max_seller_offer: number | null;
  negotiation_range: { low: number; recommended: number; high: number } | null;
  required_discount: number | null;
  required_discount_pct: number | null;
  investor_net_profit: number | null;
  investor_roi_pct: number | null;
  break_even_resale: number | null;
  break_even_buyer_price: number | null;
  break_even_seller_price: number | null;
  buyer_project_cost: number | null;
  buyer_contingency_rate?: number;
  buyer_contingency_basis?: number | null;
  buyer_contingency_cost?: number | null;
  holding_months: number;
  rehab_cost: number;
  rehab_basis: string;
  acquisition: Record<string, number | null>;
  holding: Record<string, number | null>;
  financing: Record<string, number | null>;
  disposition: Record<string, number | null>;
  cash: Record<string, number | null>;
  warnings: string[];
};

export type Optimization = {
  classification: string;
  characteristics: string[];
  flexibility: number | null;
  next_action: string;
  target: number;
  criteria: Record<string, { status: string; current: number | null; threshold: number | null;
    shortfall: number | null; shortfall_pct: number | null }>;
  thresholds: Record<string, { status: string; value: number | null }> | null;
};

const optimizationCurrency = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });

export function optimizationMoney(value: number | null | undefined) {
  return value == null ? "—" : optimizationCurrency.format(value);
}

export function optimizationThreshold(key: string, value: number | null | undefined) {
  if (value == null) return "—";
  const ceiling = key.startsWith("max_") || key.endsWith("seller_price");
  const rounded = (ceiling ? Math.floor(value * 100 + 1e-8) : Math.ceil(value * 100 - 1e-8)) / 100;
  const nonnegative = Math.max(0, rounded);
  return key.endsWith("_pct") ? percent(nonnegative) : optimizationMoney(nonnegative);
}

export function optimizationShortfall(value: number | null | undefined) {
  return value != null && value > 0 && value < .01 ? "< $0.01" : optimizationMoney(value);
}

export function hypotheticalDraft(draft: UnderwritingDraft, result: UnderwritingResult,
  adjustments: { discount: number; rehab: number; holding: number }): UnderwritingDraft {
  const { discount, rehab, holding } = adjustments;
  if (![discount, rehab, holding].every(value => Number.isFinite(value) && value >= 0) || discount >= 100) {
    throw new Error("Enter nonnegative savings and a seller discount below 100%.");
  }
  const scenarios = { ...draft.scenarios };
  for (const name of scenarioNames) {
    const original = scenarios[name];
    const outcome = result.scenarios[name];
    const carry = Object.values(outcome.holding).reduce<number>((sum, value) => sum + (value ?? 0), 0);
    if (rehab > outcome.rehab_cost || holding > carry) {
      throw new Error("Savings must fit the modeled expense in every valuation scenario.");
    }
    const price = outcome.negotiated_purchase_price * (1 - discount / 100);
    if (discount && price < .01) throw new Error("The resulting seller price must be at least one cent.");
    scenarios[name] = {
      ...original,
      ...(discount ? { seller_price: price } : {}),
      ...(rehab ? { repair_override: outcome.rehab_cost - rehab } : {}),
      ...(holding ? { holding_savings: (outcome.holding_savings_applied ?? original.holding_savings ?? 0) + holding } : {}),
    };
  }
  return { ...draft, scenarios };
}

export type UnderwritingResult = {
  scenarios: Record<ScenarioName, UnderwritingOutcome>;
  rehab: {
    items: Array<RepairAllowance & { low: number; central: number; high: number }>;
    subtotals: Record<"low" | "central" | "high", number>;
    contingencies: Record<"low" | "central" | "high", number>;
    totals: Record<"low" | "central" | "high", number>;
  } | null;
  sensitivity: Array<{
    label: string; net_at_buyer_ceiling: number | null; net_wholesale_income: number | null;
    investor_net_profit: number | null; max_seller_offer: number | null;
  }>;
  formulas: Record<string, string>;
};

export function initialDraft(row: Deal, inputs: ScannerAssumptions): UnderwritingDraft {
  const scenario = (value?: number | null): Scenario => ({
    resale_value: value && value > 0 ? value : null, valuation_basis: "market_value_proxy",
    seller_price: null, repair_override: null, holding_months: null,
  });
  return {
    asking_price: row.asking_price,
    strategy: inputs.strategy ?? null,
    listing_reference: row.listing_reference ?? null,
    rehab_allowance: row.rehab_assumption ?? row.rehab_scenarios?.central ?? inputs.repair,
    scenarios: {
      conservative: scenario(row.market_value_low),
      central: scenario(row.market_value_proxy),
      optimistic: scenario(row.market_value_high),
    },
    terms: {
      mode: "simple", holding_months: 6, renovation_months: 3,
      buy_rate: inputs.buy_rate, bundled_resale_rate: inputs.resale_rate, investor_margin: inputs.investor_margin,
      bundled_holding: inputs.holding, own_cost: inputs.own_cost, target_fee: inputs.target_fee, buyer_contingency_rate: inputs.buyer_contingency_rate ?? 0,
      assignment_fee: null, wholesaler_earnest: 0, buyer_earnest: 0, minimum_investor_profit: 0,
      purchase_closing_fixed: 0, monthly_taxes: 0, monthly_insurance: 0, monthly_utilities: 0, monthly_other: 0,
      loan_fraction: 0, annual_interest_rate: 0, points_rate: 0, origination_fee: 0,
      resale_closing_rate: Math.min(0.02, inputs.resale_rate),
      commission_rate: Math.max(0, inputs.resale_rate - 0.02), resale_other: 0,
    },
    repair_scope: null,
  };
}

export const minimumIncomeMatchPercent = 50;

/** Same cent-rounded preferred negotiation floor used to rank scanner matches. */
export function preferredSellerPrice(asking: number, discountPercent: number): number | null {
  if (!Number.isFinite(asking) || asking < 1 || !Number.isFinite(discountPercent) ||
      discountPercent < 0 || discountPercent > 100) return null;
  return Math.max(1, Math.ceil(asking * (1 - discountPercent / 100) * 100 - 1e-8) / 100);
}

/** Carry the hypothetical seller price that qualified at discovery into a new
 * draft only when both valuation bands support it. Never imply acceptance. */
export function matchingNegotiationPrice(row: Deal, inputs: ScannerAssumptions): number | null {
  const preference = inputs.strategy;
  if (preference?.mode !== "listed_assignment" || !Number.isFinite(inputs.target_fee) || inputs.target_fee < 0 ||
      row.market_value_proxy == null || row.market_value_low == null ||
      !Number.isFinite(row.market_value_proxy) || row.market_value_proxy <= 0 ||
      !Number.isFinite(row.market_value_low) || row.market_value_low <= 0 ||
      !Number.isFinite(inputs.own_cost) || inputs.own_cost < 0) return null;
  const floor = preferredSellerPrice(row.asking_price, preference.max_seller_discount_rate * 100);
  if (floor == null) return null;
  for (const band of ["conservative", "central"] as const) {
    const strategy = row.strategy_analysis?.[band];
    if (strategy?.mode !== "listed_assignment" ||
        strategy.reference_asking_price !== row.asking_price ||
        !Number.isFinite(strategy.max_seller_discount_pct) ||
        Math.abs(strategy.max_seller_discount_pct - preference.max_seller_discount_rate * 100) > 1e-7 ||
        strategy.wholesaler_expenses !== inputs.own_cost ||
        strategy.max_buyer_acquisition_price == null || !Number.isFinite(strategy.max_buyer_acquisition_price) ||
        strategy.status === "Mathematically impossible under selected strategy") return null;
    const net = strategy.max_buyer_acquisition_price - floor - strategy.wholesaler_expenses;
    if (net <= 0 || (band === "conservative" && inputs.target_fee > 0 &&
        Math.floor(net / inputs.target_fee * 100 + 1e-9) < minimumIncomeMatchPercent)) return null;
  }
  return floor;
}

/**
 * Model a negotiating window rather than assuming the seller accepts the
 * largest discount. The upper end preserves the existing minimum income
 * match in the downside model; the headline estimates use the middle value
 * model and its buyer ceiling. No seller acceptance probability is implied.
 */
export function negotiationProfitWindow(asking: number, discountPercent: number, target: number, expenses: number,
    cautiousBuyerPrice: number | null | undefined, middleBuyerPrice: number | null | undefined) {
  const low = preferredSellerPrice(asking, discountPercent);
  if (low == null || cautiousBuyerPrice == null || middleBuyerPrice == null ||
      ![target, expenses, cautiousBuyerPrice, middleBuyerPrice].every(Number.isFinite) ||
      target < 0 || expenses < 0 || cautiousBuyerPrice <= 0 || middleBuyerPrice <= 0) return null;
  const minNet = Math.max(.01, Math.ceil(target * minimumIncomeMatchPercent) / 100);
  const buyerCeiling = Math.min(cautiousBuyerPrice, middleBuyerPrice);
  const high = Math.floor(Math.min(asking, buyerCeiling - expenses - minNet) * 100 + 1e-8) / 100;
  if (high < low) return null;
  const recommended = Math.round((low + high) * 50) / 100;
  const netAt = (seller: number) => Math.round((middleBuyerPrice - seller - expenses) * 100) / 100;
  return { sellerLow: low, sellerHigh: high, sellerRecommended: recommended,
    profitLow: netAt(high), profitHigh: netAt(low), profitEstimate: netAt(recommended),
    buyerPrice: middleBuyerPrice };
}

export function negotiatedProfitEstimate(row: Deal, inputs: ScannerAssumptions) {
  const floor = matchingNegotiationPrice(row, inputs);
  const cautious = row.strategy_analysis?.conservative;
  const middle = row.strategy_analysis?.central;
  if (floor == null || cautious?.mode !== "listed_assignment" || middle?.mode !== "listed_assignment") return null;
  return negotiationProfitWindow(row.asking_price, middle.max_seller_discount_pct, inputs.target_fee,
    inputs.own_cost, cautious.max_buyer_acquisition_price, middle.max_buyer_acquisition_price);
}

/** Don't substitute a different buyer price or imply a range from incomplete cached data. */
export function screeningBuyerProfitRange(row: Deal, modeledBuyerPrice?: number | null) {
  const range = row.buyer_profit_range;
  if (!range || ![range.buyer_price, range.low, range.central, range.high].every(Number.isFinite) ||
      range.buyer_price < 1 || range.low > range.central || range.central > range.high) return null;
  if (modeledBuyerPrice != null && (!Number.isFinite(modeledBuyerPrice) ||
      Math.abs(range.buyer_price - modeledBuyerPrice) > .01)) return null;
  return range;
}

/** Change only the scenario seller prices. Never rewrite the recorded asking
 * price or discard the user's other underwriting edits. Null means asking. */
export function withScenarioSellerPrice(draft: UnderwritingDraft, price: number | null): UnderwritingDraft {
  const scenarios = { ...draft.scenarios };
  for (const band of scenarioNames) scenarios[band] = { ...scenarios[band], seller_price: price };
  return { ...draft, scenarios };
}

export function initialMatchedDraft(row: Deal, inputs: ScannerAssumptions): UnderwritingDraft {
  const draft = initialDraft(row, inputs);
  const price = negotiatedProfitEstimate(row, inputs)?.sellerRecommended ?? matchingNegotiationPrice(row, inputs);
  return price == null ? draft : withScenarioSellerPrice(draft, price);
}

export function restoreMarketValues(draft: UnderwritingDraft, row: Deal): UnderwritingDraft {
  const values = [row.market_value_low, row.market_value_proxy, row.market_value_high];
  const scenarios = { ...draft.scenarios };
  scenarioNames.forEach((name, index) => {
    const value = values[index];
    scenarios[name] = { ...scenarios[name], resale_value: value && value > 0 ? value : null, valuation_basis: "market_value_proxy" };
  });
  return { ...draft, scenarios };
}

export const usd = (value: number | null | undefined) =>
  value == null ? "—" : value.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
export const percent = (value: number | null | undefined) =>
  value == null ? "—" : value.toLocaleString("en-US", { maximumFractionDigits: 2 }) + "%";
