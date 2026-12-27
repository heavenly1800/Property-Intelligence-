/** National research ranking from public, city-level Census aggregates.
 * The score is an explanatory heuristic, not a probability or property valuation. */
export const marketDiscoveryPath = "/market-discovery";
export const censusSummaryUrl = "https://www.census.gov/programs-surveys/acs/data/summary-file.html";
export const censusGazetteerUrl = "https://www.census.gov/geographies/reference-files/time-series/geo/gazetteer-files.2025.html";

export const fhfaHpiUrl = "https://www.fhfa.gov/data/hpi/datasets";
export type MarketRecord = {
  id: string; city: string; state: string; censusName: string; population: number;
  medianValue: number; valueMoe: number; medianRent: number;
  housingUnits: number; occupied: number; vacant: number; owners: number; renters: number;
  oneUnitHomes: number; pre1980: number; recentOwnerMoves: number;
  metroHpi?: { code:string; name:string; period:string; change:number } | null;
};
export const rankingProfiles = {
  balanced: { label: "Balanced wholesale research", weights: [35,20,20,10,15] },
  affordable: { label: "Lower acquisition-price markets", weights: [50,20,10,5,15] },
  exit: { label: "Deeper potential buyer exits", weights: [25,10,30,15,20] },
} as const;
export type RankingProfile = keyof typeof rankingProfiles;

export type MarketPreferences = {
  budget: number; state?: string; address?: string; profile?: RankingProfile;
};
export type MarketScore = {
  market: MarketRecord; score: number; components: { key: string; label: string; points: number; maximum: number }[];
  vacancyPenalty: number; oldShare: number; recentOwnerMoveShare: number; renterShare: number;
  oneUnitShare: number; vacancyShare: number; warnings: string[];
};
const clamp = (n: number) => Math.max(0, Math.min(1, n));
const fraction = (n: number, d: number) => clamp(n / d);
const linear = (n: number, lo: number, hi: number) => clamp((n - lo) / (hi - lo));
export const validDiscoveryBudget = (n: number) => Number.isFinite(n) && n >= 1000 && n <= 100_000_000;

function validMarket(m: MarketRecord) {
  const numeric = [m.population, m.medianValue, m.valueMoe, m.medianRent, m.housingUnits, m.occupied,
    m.vacant, m.owners, m.renters, m.oneUnitHomes, m.pre1980, m.recentOwnerMoves];
  return !!m.id && !!m.city && !!m.state &&
    numeric.every(n => Number.isFinite(n) && n >= 0) &&
    m.population > 0 && m.medianValue > 0 && m.housingUnits > 0 && m.occupied > 0 && m.owners > 0 &&
    m.vacant + m.occupied === m.housingUnits && m.owners + m.renters === m.occupied &&
    m.oneUnitHomes <= m.housingUnits && m.pre1980 <= m.housingUnits && m.recentOwnerMoves <= m.owners;
}

export function scoreMarket(market: MarketRecord, budget: number, profile: RankingProfile = "balanced"): MarketScore | null {
  if (!validDiscoveryBudget(budget) || !validMarket(market) || !Object.hasOwn(rankingProfiles, profile)) return null;
  const oldShare = fraction(market.pre1980, market.housingUnits);
  const recentOwnerMoveShare = fraction(market.recentOwnerMoves, market.owners);
  const renterShare = fraction(market.renters, market.occupied);
  const oneUnitShare = fraction(market.oneUnitHomes, market.housingUnits);
  const vacancyShare = fraction(market.vacant, market.housingUnits);
  const weights = rankingProfiles[profile].weights;
  // Affordability is a proxy: a high median relative to budget does not rule
  // out discounted houses, and the median is neither asking price nor ARV.
  const factors = [
    { key:"affordability", label:"Budget fit", value:linear(budget / market.medianValue, .35, 1.1) },
    { key:"older_stock", label:"Older housing stock", value:linear(oldShare, .15, .65) },
    { key:"turnover", label:"Recent owner move-ins", value:linear(recentOwnerMoveShare, .04, .18) },
    { key:"rental_depth", label:"Rental-market depth", value:.6 * linear(renterShare, .10, .45) + .4 * linear(Math.log10(1+market.renters), 3.2, 4.8) },
    { key:"house_supply", label:"One-unit home supply", value:.6 * linear(oneUnitShare, .25, .75) + .4 * linear(Math.log10(1+market.oneUnitHomes), 3.5, 5) },
  ];
  const components = factors.map((f,i)=>({key:f.key,label:f.label,maximum:weights[i],points:f.value*weights[i]}));
  // Very high vacancy can make exits harder. It does not imply a motivated seller.
  const vacancyPenalty = linear(vacancyShare,.15,.30)*10;
  const score = Math.max(0, Math.min(100, components.reduce((sum,c)=>sum+c.points,0)-vacancyPenalty));
  const warnings: string[] = [];
  if (vacancyShare >= .15) warnings.push("Elevated vacancy: confirm resale activity and local demand.");
  if (market.medianValue > budget * 1.5) warnings.push("Owner-reported median home value is well above the search budget.");
  if (market.valueMoe / market.medianValue > .15) warnings.push("Home-value survey estimate has a wider margin of error.");
  if (oneUnitShare < .40) warnings.push("Smaller share of one-unit homes; verify relevant inventory.");
  if (market.metroHpi && Number.isFinite(market.metroHpi.change) && market.metroHpi.change < -2) warnings.push("Recent metro home-price decline: stress-test exit values.");
  return { market, score, components, vacancyPenalty, oldShare, recentOwnerMoveShare, renterShare, oneUnitShare, vacancyShare, warnings };
}

export function rankMarkets(catalog: readonly MarketRecord[], preferences: MarketPreferences): MarketScore[] {
  const address = preferences.address?.trim().toLocaleLowerCase() ?? "";
  const state = preferences.state ?? "";
  const seen = new Set<string>();
  const scored: MarketScore[] = [];
  for (const market of catalog) {
    if (seen.has(market.id) || (state && market.state !== state) ||
        (address && !`${market.city} ${market.state} ${market.censusName}`.toLocaleLowerCase().includes(address))) continue;
    const score = scoreMarket(market, preferences.budget, preferences.profile ?? "balanced");
    if (score) { seen.add(market.id); scored.push(score); }
  }
  return scored.sort((a,b)=> b.score-a.score || a.market.medianValue-b.market.medianValue ||
    a.market.city.localeCompare(b.market.city) || a.market.state.localeCompare(b.market.state));
}

/** Selecting a market prepares the existing scanner; it never executes a search
 * or clears a previously cached result, saved opportunity or in-progress note. */
export function prepareScannerMarket<T extends {
  city:string; state:string; inputs:{max_price:number}; page:number; resultsScroll:number|null;
}>(current: T, market: MarketRecord, budget: number): T {
  if (!validDiscoveryBudget(budget) || !validMarket(market)) return current;
  return { ...current, city:market.city, state:market.state,
    inputs:{...current.inputs,max_price:budget}, page:0, resultsScroll:null };
}
