import type { Deal } from "./wholesaleAnalysisModel.ts";
import { listingFreshness, listingReviewAgeDays, validIsoDay } from "./wholesaleCacheInventory.ts";

export const exclusionOptions = {
  reo: "Bank-owned / REO",
  foreclosure: "Foreclosure-related listings",
  auction: "Auction",
  sheriff: "Sheriff’s sale",
  tax: "Tax sale",
  short_sale: "Short sale",
  fractional: "Partial or fractional ownership",
  property_type: "Incompatible property type",
} as const;

export type Exclusion = keyof typeof exclusionOptions;
export const defaultExclusions = Object.keys(exclusionOptions) as Exclusion[];
export type AcquisitionView = "recommended" | "verification" | "excluded" | "research" | "candidates" | "all";
export const acquisitionViews: Record<AcquisitionView, string> = {
  recommended: "Recommended acquisitions",
  candidates: "Research candidates",
  verification: "Verification required",
  excluded: "Excluded / incompatible",
  research: "Financial restructuring",
  all: "All screened listings",
};

export type AuctionScreen = { status: "auction" | "unavailable" | "unverified" | "non_auction_reported" | "likely_non_auction"; source: string | null; observation: string; checked_on?: string; expires_on?: string };
export type AcquisitionEvidence = {
  auction_screen?: AuctionScreen;
  transactions: Array<{ kind: string; source: string; observation: string;
    certainty: "reported" | "explicit" | "negated" | "uncertain" }>;
  price_warnings: string[];
  indicators: Array<{kind: string; source: string; observation: string}>;
  remarks_available: boolean;
  price_history_available: boolean;
  listing_status: string;
  listing_source: string | null;
  provider_listing_type?: string | null;
};

/** Report explicit evidence separately from a provisional named-contact inference. */
export function auctionStatus(row: { acquisition_evidence?: AcquisitionEvidence; listing_anomalies?: string[]; flags?: string }, today=new Date().toISOString().slice(0,10)): AuctionScreen["status"] {
  const e = row.acquisition_evidence;
  if (e?.auction_screen?.status === "auction" || e?.transactions?.some(item =>
    ["auction", "sheriff", "tax"].includes(item.kind) && item.certainty !== "negated") ||
    /listing text: (?:auction|starting bid|minimum bid)/i.test([row.flags, ...(row.listing_anomalies ?? []), ...(e?.price_warnings ?? []).map(w => "listing text: " + w)].join("; "))) return "auction";
  if (e?.auction_screen?.status === "unavailable" || /^(?:off[ -]?market|inactive|pending|under contract|contingent|withdrawn|expired|sold|closed|cancelled|canceled)$/i.test(e?.listing_status?.trim() ?? "")) return "unavailable";
  if (e?.auction_screen?.expires_on !== undefined || (e?.auction_screen?.status==="non_auction_reported"&&e.auction_screen.checked_on!==undefined)) {
    const expires=validIsoDay(e.auction_screen.expires_on), checked=validIsoDay(e.auction_screen.checked_on);
    if(!expires||!checked||!validIsoDay(today)||checked>today||today>expires||checked>expires||
      (Date.parse(expires)-Date.parse(checked))/86400000>7)return "unverified";
  }
  if (e?.auction_screen?.status === "non_auction_reported") return "non_auction_reported";
  const restricted = new Set(["auction","foreclosure","pre_foreclosure","foreclosure_unspecified","reo","sheriff","tax","short_sale","fractional","non_assignable"]);
  if (e?.transactions?.some(item => restricted.has(item.kind) && item.certainty !== "negated") ||
      e?.price_warnings?.length ||
      /foreclos\w*|bank[ -]owned|\breo\b|short[ -]sale|trustee.?s? sale/i.test([e?.provider_listing_type, e?.listing_source, row.flags, ...(row.listing_anomalies ?? [])].join(" "))) return "unverified";
  if (e?.auction_screen?.status === "likely_non_auction") return "likely_non_auction";
  // A fresh cached scan must classify the raw listing; old snapshots remain unverified.
  return "unverified";
}

export function isScreenableSale(row: Parameters<typeof auctionStatus>[0]) {
  const status = auctionStatus(row);
  return status === "non_auction_reported" || status === "likely_non_auction";
}

const kindNames: Record<string, string> = {
  ...exclusionOptions, traditional: "Traditional sale", pre_foreclosure: "Pre-foreclosure",
  foreclosure_unspecified: "Foreclosure stage unknown", new_construction: "New construction",
  non_assignable: "Assignment prohibited",
  assignable: "Assignment permitted",
};
export const transactionLabel = (kind: string) => kindNames[kind] ?? kind;
const qualifyingTypes = new Set(["single family", "single family residential", "single-family", "single family home", "condo", "condominium", "townhouse", "manufactured", "mobile home", "multi family", "multi-family"]);
const incompatibleTypes = new Set(["land", "vacant land", "lot", "apartment", "commercial", "mixed use", "mixed-use"]);
const competingSaleKinds = new Set(["traditional", "reo", "foreclosure", "pre_foreclosure", "short_sale"]);
export const eligibilityOptions = ["Provisionally eligible", "Verification required", "Excluded by acquisition strategy",
  "Confirmed incompatible transaction terms", "Insufficient information"] as const;
export const negotiationWithinPreference = "Potential negotiation opportunity within configured constraints";
export const strategyStatuses = [
  negotiationWithinPreference, "Negotiation exceeding preferred discount limits",
  "Requires verified cost improvements", "Significant financial restructuring required",
  "Mathematically impossible under selected strategy", "Requires listing or valuation verification",
  "Insufficient valuation evidence",
] as const;

export function assessAcquisition(row: Deal, exclusions: readonly Exclusion[] = defaultExclusions) {
  const evidence = row.acquisition_evidence;
  const saleStatus=auctionStatus(row);
  const assumedSale = saleStatus === "likely_non_auction";
  const freshness=listingFreshness(row.listing_last_seen_at);
  const positive = evidence?.transactions.filter(item => item.certainty === "reported" || item.certainty === "explicit") ?? [];
  const negatives = new Set(evidence?.transactions.filter(item => item.certainty === "negated").map(item => item.kind));
  const kinds = new Set(positive.map(item => item.kind));
  const conflicts = positive.some(item => negatives.has(item.kind))
    || (kinds.has("assignable") && kinds.has("non_assignable"))
    || (kinds.has("traditional") && [...kinds].some(kind => kind in exclusionOptions || kind === "foreclosure_unspecified"))
    || (kinds.has("pre_foreclosure") && (kinds.has("foreclosure") || kinds.has("reo")))
    || new Set(positive.filter(item => item.source === "source field" && competingSaleKinds.has(item.kind)).map(item => item.kind)).size > 1;
  const type = row.property_type?.trim().toLowerCase() ?? "";
  const propertyTypeExcluded = incompatibleTypes.has(type);
  const foreclosureReported = kinds.has("foreclosure_unspecified");
  const strategyReasons = exclusions.filter(kind => kind === "property_type" ? propertyTypeExcluded
    : kinds.has(kind) || (kind === "foreclosure" && foreclosureReported));
  const uncertain = Boolean(evidence?.transactions.some(item => item.certainty === "uncertain"));
  const restrictive = [...kinds].some(kind => kind in exclusionOptions);
  const priceRisk = Boolean(evidence?.price_warnings.length || row.listing_anomalies?.some(flag => flag.startsWith("extreme asking price")));
  const weakEvidence = row.comparable_evidence_quality === "weak" || row.comparable_evidence_quality === "insufficient" || row.market_value_proxy == null;
  let eligibility: "Provisionally eligible" | "Verification required" | "Excluded by acquisition strategy" |
    "Confirmed incompatible transaction terms" | "Insufficient information";
  const reasons: string[] = [];
  if (saleStatus === "auction") {
    eligibility = "Excluded by acquisition strategy";
    reasons.push("Auction or bidding terms are incompatible with this strategy.");
  } else if (saleStatus === "unavailable") {
    eligibility = "Excluded by acquisition strategy";
    reasons.push("Listing is no longer confirmed available for sale.");
  } else if (conflicts) {
    eligibility = "Verification required";
    reasons.push("Transaction indicators conflict. Confirm the applicable terms with the listing representative.");
  } else if (kinds.has("non_assignable")) {
    eligibility = "Confirmed incompatible transaction terms";
    reasons.push("The listing source explicitly prohibits assignment. Confirm the written contract.");
  } else if (strategyReasons.length) {
    eligibility = "Excluded by acquisition strategy";
    reasons.push(...strategyReasons.map(kind => exclusionOptions[kind]));
  } else if (uncertain || restrictive || foreclosureReported || propertyTypeExcluded || kinds.has("pre_foreclosure") || priceRisk) {
    eligibility = "Verification required";
    if (priceRisk) reasons.push("Verify the full purchase price.");
    if (restrictive || uncertain || foreclosureReported || kinds.has("pre_foreclosure")) reasons.push("Verify sale type, current ownership and contract terms.");
    if (propertyTypeExcluded) reasons.push("Verify property type and strategy fit.");
  } else if (evidence?.auction_screen && saleStatus === "unverified") {
    eligibility = "Verification required";
    reasons.push("Sale evidence is missing, expired or invalid. Confirm current terms.");
  } else if (assumedSale) {
    eligibility = "Verification required";
    reasons.push("Likely conventional sale based on a named listing contact. Confirm the full price, sale method and assignability.");
  } else if (!qualifyingTypes.has(type) ||
    (!kinds.has("traditional") && (!evidence?.remarks_available || Boolean(evidence.provider_listing_type)))) {
    eligibility = "Insufficient information";
    reasons.push("Verify property type and obtain current sale terms.");
  } else {
    eligibility = "Provisionally eligible";
    reasons.push(kinds.has("traditional") ? "Regular listing reported. Confirm written terms and assignability."
      : "Sale type is unverified. Confirm written terms before relying on eligibility.");
  }

  const diagnostic = row.optimization;
  const centralStrategy = row.strategy_analysis?.central;
  const downsideStrategy = row.strategy_analysis?.conservative;
  const listed = centralStrategy?.mode === "listed_assignment";
  const central = listed ? centralStrategy.status === negotiationWithinPreference : diagnostic?.classification === "Target achieved provisionally";
  const conservative = listed ? downsideStrategy?.mode === "listed_assignment" && downsideStrategy.status === negotiationWithinPreference
    : row.downside_target_met === true;
  const financial = listed ? centralStrategy.status : row.market_value_proxy == null || !diagnostic ? "Financial data unavailable"
    : conservative && central ? "Meets modeled targets across downside and central cases"
    : central ? "Central target met; downside needs restructuring"
    : diagnostic.classification;
  if(freshness.stale)reasons.push("Listing observation is at least seven days old or unknown. Verify current availability and asking price.");
  const excluded = eligibility === "Excluded by acquisition strategy" || eligibility === "Confirmed incompatible transaction terms";
  const verification = eligibility === "Verification required" || eligibility === "Insufficient information" ||
    foreclosureReported || weakEvidence || freshness.stale || Boolean(row.listing_anomalies?.length) ||
    (listed && centralStrategy.reference_status !== "recent_cached");
  const view: Exclude<AcquisitionView, "all" | "candidates"> = excluded ? "excluded" : verification ? "verification"
    : central && conservative ? "recommended" : "research";
  const readiness = view === "excluded" ? eligibility : view === "verification" ? "Listing verification required"
    : view === "research" ? "Financial restructuring required" : "Potential acquisition lead";
  const nextAction = view === "excluded" ? "Review the exclusion reason and current sale terms."
    : view === "verification" ? "Confirm listing identity, full price and sale terms before outreach."
    : view === "research" ? diagnostic?.next_action ?? "Collect financial evidence before underwriting."
    : "Verify ownership, condition and contract assignability before outreach.";
  return { eligibility, reasons, financial, view, readiness, nextAction, central, conservative, verification,
    researchCandidate: (central || (listed && centralStrategy.within_seller_preference === true)) &&
      !excluded && view !== "recommended" };
}

export function acquisitionCounts(rows: Deal[], minimum: number, maximum: number, exclusions: readonly Exclusion[]) {
  const counts = { screened: rows.length, priceFiltered: 0, recommended: 0, verification: 0, excluded: 0, research: 0, candidates: 0 };
  for (const row of rows) {
    if (row.asking_price < minimum || row.asking_price > maximum) counts.priceFiltered++;
    else {
      const assessment = assessAcquisition(row, exclusions);
      counts[assessment.view]++;
      if (assessment.researchCandidate) counts.candidates++;
    }
  }
  return counts;
}

export function acquisitionResults(rows: Deal[], minimum: number, maximum: number,
  exclusions: readonly Exclusion[], view: AcquisitionView) {
  if (!Number.isFinite(minimum) || !Number.isFinite(maximum) || minimum < 0 || maximum <= 0 || minimum > maximum) return [];
  return rows.filter(row => row.asking_price >= minimum && row.asking_price <= maximum &&
    (view === "all" || (view === "candidates" ? assessAcquisition(row, exclusions).researchCandidate
      : assessAcquisition(row, exclusions).view === view)));
}

const coreResearchTopics = ["Listing identity and status", "Full purchase price", "Transaction type",
  "Parcel and assessor information", "Ownership and seller authority", "Property characteristics",
  "Comparable sales", "Property condition", "Seller motivation evidence", "Contract assignability",
  "Other acquisition restrictions"] as const;
export const researchTopics = [...coreResearchTopics, "Title and liens", "Comparable renovation condition",
  "Property inspection", "Rehabilitation scope", "Transaction expenses", "Wholesaling requirements",
  "End buyer suitability"] as const;
export type ResearchTopic = typeof researchTopics[number];
export const researchStates = ["Unknown", "Unverified", "Provisionally supported", "Verified by user",
  "Conflicting evidence", "Not applicable"] as const;
export type ResearchEntry = { status: typeof researchStates[number]; finding: string; reference: string; reviewed_on?: string | null };
export type ResearchDraft = Partial<Record<ResearchTopic, ResearchEntry>>;
export const emptyResearchEntry: ResearchEntry = { status: "Unknown", finding: "", reference: "" };
export const RESEARCH_NOTE_PREFIX = "Acquisition due diligence";

// These labels are also the nine accepted values in the saved-opportunity API.
// Every automatic check requires the matching research findings, their sources,
// and an explicit confirmation by the user; model estimates or copied facts
// alone never mark a check as verified.
export const diligenceChecklist = {
  "Verify listing availability": ["Listing identity and status"],
  "Verify ownership and title": ["Ownership and seller authority", "Title and liens"],
  "Review comparable sales": ["Comparable sales"],
  "Confirm comparable renovation condition": ["Comparable renovation condition"],
  "Inspect property condition": ["Property inspection"],
  "Verify rehabilitation scope": ["Rehabilitation scope"],
  "Confirm transaction expenses": ["Transaction expenses"],
  "Confirm applicable wholesaling and assignment requirements": ["Contract assignability", "Wholesaling requirements"],
  "Identify an appropriate end buyer": ["End buyer suitability"],
} as const satisfies Record<string, readonly ResearchTopic[]>;
export type DiligenceItem = keyof typeof diligenceChecklist;
export const diligenceItems = Object.keys(diligenceChecklist) as DiligenceItem[];

const currentTopics=new Set<ResearchTopic>(["Listing identity and status","Full purchase price","Transaction type","Contract assignability","End buyer suitability"]);
const todayIso=()=>new Date().toISOString().slice(0,10);
export function researchReviewDate(value:unknown,today=todayIso()):string|null {
  const date=validIsoDay(value);
  return typeof value==="string"&&date===value&&validIsoDay(today)!==null&&date<=today?date:null;
}
/** A historical verified label is retained, not silently recertified on reopen. */
export function researchEntryComplete(entry?: ResearchEntry,today=todayIso()): boolean {
  return entry?.status === "Verified by user" && typeof entry.finding==="string"&&typeof entry.reference==="string"&&
    Boolean(entry.finding.trim() && entry.reference.trim() && researchReviewDate(entry.reviewed_on,today));
}
export function currentResearchComplete(topic:ResearchTopic,entry?:ResearchEntry,today=todayIso()):boolean{
  if(!researchEntryComplete(entry,today))return false;
  return !currentTopics.has(topic)||(Date.parse(today)-Date.parse(entry!.reviewed_on!))/86400000<listingReviewAgeDays;
}
export function researchReviewDetail(topic:ResearchTopic,entry?:ResearchEntry,today=todayIso()):string|null{
  if(entry?.status!=="Verified by user")return null;
  const date=researchReviewDate(entry.reviewed_on,today);
  if(!entry.finding?.trim()||!entry.reference?.trim())return "Enter the reviewed finding, its source and check date before selecting Verified by user.";
  if(!date)return "Previously marked verified; check date missing or invalid. Recheck the source and record the date.";
  if(!currentResearchComplete(topic,entry,today))return "Review recorded "+date+"; this time-sensitive finding is at least seven days old. Check it again.";
  return "User review recorded "+date+". This is not independent verification.";
}
/** Changing the content, source, or review date cannot carry an earlier verification. */
export function editResearchEntry(previous:ResearchEntry|undefined,patch:Partial<ResearchEntry>):ResearchEntry{
  const before=previous??emptyResearchEntry;
  const changed=(["finding","reference","reviewed_on"] as const).some(key=>key in patch&&(patch[key]??null)!==(before[key]??null));
  const after={...before,...patch};
  if(changed&&before.status==="Verified by user"){
    after.status="Unverified";
    // A different finding or source needs a fresh explicitly entered check date.
    if((patch.finding!==undefined&&patch.finding!==before.finding)||(patch.reference!==undefined&&patch.reference!==before.reference))after.reviewed_on=null;
  }
  return after;
}
export function researchEntryStarted(entry?: ResearchEntry): boolean {
  return Boolean(entry && (entry.status !== "Unknown" || entry.finding.trim() || entry.reference.trim() || entry.reviewed_on));
}
export function diligenceHasConflict(draft: ResearchDraft, item: DiligenceItem): boolean {
  return diligenceChecklist[item].some(topic => draft[topic]?.status === "Conflicting evidence");
}
export function diligenceNeedsRecheck(draft:ResearchDraft,item:DiligenceItem,today=todayIso()):boolean{
  return diligenceChecklist[item].some(topic=>draft[topic]?.status==="Verified by user"&&!currentResearchComplete(topic,draft[topic],today));
}
export function autoDiligenceChecks(draft: ResearchDraft,today=todayIso()): DiligenceItem[] {
  return diligenceItems.filter(item => diligenceChecklist[item].every(topic => currentResearchComplete(topic,draft[topic],today)));
}
/** Existing independent manual checks without contradictory dated evidence are
 * retained. Archived undated/stale auto-checks are displayed as needing review. */
export function effectiveDiligenceChecks(draft:ResearchDraft,checked:readonly string[],today=todayIso()):DiligenceItem[]{
  const automatic=new Set<string>(autoDiligenceChecks(draft,today));
  return diligenceItems.filter(item=>!diligenceHasConflict(draft,item)&&!diligenceNeedsRecheck(draft,item,today)&&(automatic.has(item)||checked.includes(item)));
}
export function syncDiligenceChecks(previous: ResearchDraft, next: ResearchDraft, checked: readonly string[]): string[] {
  const oldAuto = new Set<string>(autoDiligenceChecks(previous));
  const newAuto = new Set<string>(autoDiligenceChecks(next));
  const sameEntry=(topic:ResearchTopic)=>{
    const a=previous[topic]??emptyResearchEntry,b=next[topic]??emptyResearchEntry;
    return a.status===b.status&&a.finding===b.finding&&a.reference===b.reference&&(a.reviewed_on??null)===(b.reviewed_on??null);
  };
  return diligenceItems.filter(item => !diligenceHasConflict(next, item)&&!diligenceNeedsRecheck(next,item)&&
    (newAuto.has(item) || (checked.includes(item) && !oldAuto.has(item)&&diligenceChecklist[item].every(sameEntry))));
}

export function researchNote(draft: ResearchDraft) {
  const lines = researchTopics.flatMap(topic => {
    const entry = draft[topic];
    if (!entry || (entry.status === "Unknown" && !entry.finding.trim() && !entry.reference.trim())) return [];
    return [[topic, entry.status, entry.finding.trim(), entry.reference.trim(), entry.reviewed_on? "Checked "+entry.reviewed_on : "Check date not recorded"].filter(Boolean).join(" | ")];
  });
  return lines.length ? [RESEARCH_NOTE_PREFIX, ...lines].join("\n") : "";
}

export function researchReadiness(assessment: ReturnType<typeof assessAcquisition>, draft: ResearchDraft) {
  if (assessment.view !== "recommended") return assessment.readiness;
  const critical = coreResearchTopics.filter(topic => topic !== "Seller motivation evidence" && topic !== "Other acquisition restrictions");
  if (critical.every(topic => currentResearchComplete(topic,draft[topic])) &&
    !Object.values(draft).some(entry => entry.status === "Conflicting evidence")) return "Research recorded; review before seller outreach";
  return researchNote(draft) ? "Due diligence in progress" : assessment.readiness;
}
