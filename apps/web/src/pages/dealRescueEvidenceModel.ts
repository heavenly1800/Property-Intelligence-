import type { Deal, ScannerAssumptions, ScanResult } from "./wholesaleAnalysisModel.ts";
import { selectedComparables, usd } from "./wholesaleAnalysisModel.ts";
import { assessAcquisition, auctionStatus, defaultExclusions } from "./wholesaleAcquisitionModel.ts";
import type { Exclusion } from "./wholesaleAcquisitionModel.ts";
import { listingFreshness, validIsoDay } from "./wholesaleCacheInventory.ts";
import { minimumMatchPercent, preferredNegotiationNet, screenFinancialMatches } from "./wholesaleMarketModel.ts";

type Gate = keyof ReturnType<typeof screenFinancialMatches>["rejected"];
export type ReviewStep = { label: string; detail: string };
export type DealRescueEvidence = { matches: boolean; rejection: Gate | null; reason: string; rescue: string[]; checklist: ReviewStep[] };
type Scope = { minimum: number; maximum: number; assumptions: ScannerAssumptions; exclusions?: readonly Exclusion[] };
const valid = (n: number | null | undefined): n is number => typeof n === "number" && Number.isFinite(n);
const money = (n: number) => usd(n);
const roundUp = (n: number) => Math.ceil(n * 100 - 1e-8) / 100;
const roundDown = (n: number) => Math.floor(n * 100 + 1e-8) / 100;

/** Read-only explanation of the existing financial screen; never modifies filters,
 * underwriting, saved evidence, source review or eligibility. */
export function dealRescueEvidence(row: Deal, result: ScanResult, scope: Scope): DealRescueEvidence {
  const { minimum, maximum, assumptions, exclusions = defaultExclusions } = scope;
  const screen = screenFinancialMatches([row], minimum, maximum, assumptions.target_fee, exclusions, assumptions.strategy?.mode);
  const matches = screen.matches.has(row);
  const rejection = (Object.keys(screen.rejected) as Gate[]).find(key => screen.rejected[key] > 0) ?? null;
  const assessed = assessAcquisition(row, exclusions);
  const reasons: Record<Gate, string> = {
    price: !valid(row.asking_price) || row.asking_price<=0 ? "A valid full asking price is missing." : minimum>maximum||minimum<0||!valid(minimum)||!valid(maximum) ? "The selected search range is invalid." : "The asking price of "+money(row.asking_price)+" is outside your selected range of "+money(minimum)+" to "+money(maximum)+".",
    auction: "Auction or bid terms do not fit this strategy.",
    unavailable: "The stored listing status reports this home unavailable.",
    unverifiedSale: "The sale method is unknown; the advertised amount may not be the actual asking price.",
    terms: assessed.view==="excluded" ? assessed.reasons.join(" ") : "Reported transaction restrictions, price warnings, or impossible modeled terms block this deal.",
    evidence: "The financial model is missing a supported value estimate or required scenario inputs.",
    nonPositive: "At least one modeled scenario does not leave a positive profit for you.",
    belowTarget: "The lower-value scenario does not reach your minimum profit requirement.",
  };
  const reason = matches ? "Passes your financial screen; this is not confirmation of a profitable or available deal." : rejection ? reasons[rejection] : "Unable to screen this listing.";
  const checklist: ReviewStep[] = [];
  const fresh = listingFreshness(row.listing_last_seen_at);
  checklist.push({ label: "Current asking price and availability", detail: fresh.stale ? "Last-seen date is old or unknown. Confirm availability and full asking price first." : fresh.label + ". Confirm that the listing remains active and the price is unchanged." });
  const sale = auctionStatus(row);
  checklist.push({ label: "Sale and assignment terms", detail: sale === "auction" ? "Do not use a bid as an ordinary asking price." :
    sale === "unavailable" ? "Do not pursue unless trustworthy new evidence establishes availability." :
    assessed.reasons.join(" ") || "Confirm ownership, sale method and written assignability." });
  const comps = selectedComparables(result,row);
  const completeComps = comps.filter(c => valid(c.sale_price)&&c.sale_price>0&&valid(c.sqft)&&c.sqft>0&&valid(c.distance_miles)&&c.distance_miles>=0&&validIsoDay(c.sale_date)!==null);
  checklist.push({label:"Comparable sales and resale value",detail: (completeComps.length ? completeComps.length + " comparable sale record(s) have price, date, size and distance. " : "No comparable sale records with all four essential fields are associated with this listing. ") +
    "Check sold dates, condition, proximity and size; obtain enough relevant closed sales to support the value range."});
  checklist.push({label:"Repair scope and cost",detail: !row.rehab_estimate_evidence?.description_available ? "No usable condition description is recorded. Obtain current photos, inspect the property and request quotes." :
    row.rehab_estimate_evidence.unpriced_or_unquantified_claims?.length ? row.rehab_estimate_evidence.unpriced_or_unquantified_claims.length+" repair claim(s) lack scope or pricing. Obtain measurements and quotes; the estimate is not an inspection." :
    "Listing descriptions are unverified claims. Inspect the property and check contractor quotes and hidden work."});
  checklist.push({label:"Buyer expenses and profit",detail:"Confirm financing, buyer closing and resale costs, carrying time, risk reserves, and the buyer's required profit before relying on the model."});
  const rescue: string[] = [];
  const nonFinancial = rejection && !["nonPositive","belowTarget"].includes(rejection);
  if (nonFinancial) {
    if (rejection === "price" && valid(row.asking_price) && row.asking_price > 0 && (row.asking_price<minimum || row.asking_price>maximum)) rescue.push("Only adjust your search range if it reflects your actual budget, then re-screen the cache. This does not fix deal economics.");
    if (rejection==="unverifiedSale"||rejection==="evidence"||rejection==="terms") rescue.push("Resolve the evidence or transaction problem before considering a price or cost adjustment.");
  } else if (!matches && (rejection==="nonPositive"||rejection==="belowTarget")) {
    if (assessAcquisition(row,exclusions).view==="excluded") rescue.push("Excluded transaction: no financial rescue should override that restriction.");
    else {
      const low = preferredNegotiationNet(row,"conservative");
      const central=preferredNegotiationNet(row,"central");
      if(valid(low)&&valid(central)) {
        const target=assumptions.target_fee*minimumMatchPercent/100;
        // This is a net-income difference, NOT a seller discount or a predicted saving.
        if(target>0 && low<target) rescue.push("Lower-value scenario needs at least "+money(roundUp(target-low))+" more net income to reach the "+minimumMatchPercent+"% screen.");
        if(low<=0||central<=0) rescue.push("Both lower and middle value scenarios must leave positive profit; re-run the model using verified revised terms.");
      }
      const listed = row.strategy_analysis?.central?.mode === "listed_assignment" || assumptions.strategy?.mode==="listed_assignment";
      const down=row.strategy_analysis?.conservative, center=row.strategy_analysis?.central;
      if(listed && down?.mode==="listed_assignment" && center?.mode==="listed_assignment") {
        const caps=[down.max_seller_contract_price,center.max_seller_contract_price];
        if(down.target_net_income===assumptions.target_fee&&center.target_net_income===assumptions.target_fee&&down.reference_status==="recent_cached"&&center.reference_status==="recent_cached"&&down.reference_asking_price===row.asking_price&&center.reference_asking_price===row.asking_price&&caps.every(n=>valid(n)&&n>0)) {
          const ceiling=Math.min(...caps as number[]);
          rescue.push("For the full modeled goals in both value bands, the seller price ceiling is "+money(roundDown(ceiling))+(ceiling<row.asking_price?" (at least "+money(roundUp(row.asking_price-ceiling))+" below asking).":".")+" This is conditional, not a seller agreement; recheck your discount limit.");
        }
      } else if (!listed) {
        const thresholds=row.optimization?.thresholds;
        const centerCap=thresholds?.max_seller_price;
        if(centerCap?.status==="achievable"&&valid(centerCap.value)&&centerCap.value>0) {
          rescue.push("Central at-asking scenario full-target modeled seller price ceiling: "+money(roundDown(centerCap.value))+". This does not establish downside profit; verify the listing and re-run before outreach.");
        }
        for(const [key,label] of [["rehab_savings","repair"],["holding_savings","holding"]] as const) {
          const threshold=thresholds?.[key];
          if(threshold?.status==="achievable"&&valid(threshold.value)&&threshold.value>0) rescue.push("Central at-asking scenario: model shows "+money(roundUp(threshold.value))+" in "+label+" savings needed. Verify feasibility; this does not establish downside profit.");
        }
      }
      if(!rescue.some(text=>text.includes("ceiling")||text.includes("savings needed"))) rescue.push("No supported adjustment is available from this snapshot; obtain evidence and re-screen instead of guessing.");
    }
  }
  return { matches, rejection, reason, rescue, checklist };
}
