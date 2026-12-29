import { negotiationProfitWindow } from "./wholesaleAnalysisModel.ts";
import type { SavedOpportunity, UnderwritingOutcome, ScenarioName } from "./wholesaleAnalysisModel.ts";
import { completeMoneyRange, validNegotiationRange } from "./wholesaleDealPresentationModel.ts";
import type { MoneyRange } from "./wholesaleDealPresentationModel.ts";
import { listingReviewAgeDays, validIsoDay } from "./wholesaleCacheInventory.ts";
import { currentResearchComplete, researchReviewDate, type ResearchTopic } from "./wholesaleAcquisitionModel.ts";

export const minCompare = 2;
export const maxCompare = 4;
const numberOrNull = (value:unknown):number|null => typeof value === "number" && Number.isFinite(value) ? value : null;
const textOrNull = (value:unknown):string|null => typeof value==="string"&&value.trim()?value.trim().slice(0,300):null;
export const compareMoney = (value:unknown) => numberOrNull(value)===null?"Unknown":new Intl.NumberFormat("en-US",{style:"currency",currency:"USD",maximumFractionDigits:0}).format(value as number);
export const comparePercent = (value:unknown) => numberOrNull(value)===null?"Unknown":`${(value as number).toFixed(1)}%`;
function sourceDate(value:unknown) {
  return validIsoDay(value)??"Unknown";
}
export function compareRange(value:MoneyRange|null) {
  return !value?"Full range unavailable":value.low===value.high?compareMoney(value.low):`${compareMoney(value.low)} to ${compareMoney(value.high)}`;
}
/** Seven-day review caution across scanner, saved deals and buyer reports.
 * The separate 30-day underwriting reference ceiling is not proof of availability. */
export function listingFreshness(value:unknown,today:string) {
  const observed=sourceDate(value), current=sourceDate(today);
  if(observed==="Unknown"||current==="Unknown") return {observed:"Unknown",label:"Last-seen date unknown; verify listing"};
  const days=Math.round((Date.parse(current)-Date.parse(observed))/86400000);
  if(days<0)return {observed:"Unknown",label:"Last-seen date invalid; verify listing"};
  const dated=`${observed} · ${days===0?"today":`${days} day${days===1?"":"s"} ago`}`;
  return {observed,label:days>=listingReviewAgeDays?`${dated} · Stale cached observation; recheck listing`:`${dated} · Cached observation; not a live check`};
}
function researchStatus(record:SavedOpportunity,topic:ResearchTopic,today:string) {
  const entry=record.current_underwriting.research?.[topic];
  if(entry?.status==="Conflicting evidence")return "Conflicting evidence; resolve";
  if(entry?.status==="Verified by user"){
    if(!entry.finding?.trim()||!entry.reference?.trim())return "Not verified";
    const date=researchReviewDate(entry.reviewed_on,today);
    if(!date)return "Previously marked verified; check date not recorded or invalid";
    if(currentResearchComplete(topic,entry,today))return "User review recorded "+date+"; not independent verification";
    return "Saved review needs recheck; recorded "+date;
  }
  return entry?.status==="Provisionally supported"?"Provisionally supported; not verified":"Not verified";
}
/** No listing URL leaves the workspace. Even a path/subdomain may contain credentials or private identifiers. */
export function publicPacketSource(value:unknown) {
  if(typeof value!=="string")return null;
  try{
    const parsed=new URL(value);
    if(!["https:","http:"].includes(parsed.protocol)||parsed.username||parsed.password||parsed.port)return null;
    const hosts=["zillow.com","redfin.com","realtor.com","homes.com","rentcast.io","trulia.com"];
    return hosts.find(host=>parsed.hostname===host||parsed.hostname.endsWith("."+host))??null;
  }catch{return null;}
}
export function toggleCompare(selected:string[], id:string) {
  if(selected.includes(id))return selected.filter(value=>value!==id);
  return selected.length<maxCompare?[...selected,id]:selected;
}
function saleStatus(record:SavedOpportunity, today:string) {
  const row=record.market_snapshot.row, evidence=row.acquisition_evidence, screen=evidence?.auction_screen;
  if(screen?.status==="auction"||evidence?.transactions?.some(t=>["auction","sheriff","tax"].includes(t.kind)&&t.certainty!=="negated")||/listing text: (?:auction|starting bid|minimum bid)/i.test([row.flags,...(row.listing_anomalies??[]),...(evidence?.price_warnings??[]).map(w=>"listing text: "+w)].join("; ")))return "Auction / bid sale; excluded";
  if(screen?.status==="unavailable"||/^(?:off[ -]?market|inactive|pending|under contract|contingent|withdrawn|expired|sold|closed|cancelled|canceled)$/i.test(evidence?.listing_status?.trim()??""))return "Listing unavailable; excluded";
  if(screen?.expires_on!==undefined||(screen?.status==="non_auction_reported"&&screen.checked_on!==undefined)){
    const expires=validIsoDay(screen.expires_on),checked=validIsoDay(screen.checked_on);
    if(!expires||!checked||checked>today||today>expires||checked>expires||
      (Date.parse(expires)-Date.parse(checked))/86400000>7)return "Sale evidence expired or invalid; verify again";
  }
  const positive=evidence?.transactions?.filter(t=>t.certainty==="explicit"||t.certainty==="reported")??[];
  const nonAssignable=positive.some(t=>t.kind==="non_assignable");
  if(nonAssignable&&positive.some(t=>t.kind==="assignable"))return "Conflicting assignment terms; resolve";
  if(nonAssignable)return "Reported non-assignable contract; excluded";
  const restricted=new Set(["auction","foreclosure","pre_foreclosure","foreclosure_unspecified","reo","sheriff","tax","short_sale","fractional","non_assignable"]);
  if(evidence?.transactions?.some(t=>restricted.has(t.kind)&&t.certainty!=="negated")||evidence?.price_warnings?.length||/foreclos\w*|auction|starting bid|minimum bid|bank[ -]owned|\breo\b|short[ -]sale|trustee.?s? sale/i.test([row.flags,evidence?.provider_listing_type,evidence?.listing_source,...(row.listing_anomalies??[])].join(" ")))return "Sale conditions require verification";
  if(screen?.status==="non_auction_reported")return "Regular sale reported; verify actual terms";
  if(screen?.status==="likely_non_auction")return "Likely regular sale; not confirmed";
  return "Sale type unknown; verify actual terms";
}
export function comparisonRow(record:SavedOpportunity,today=new Date().toISOString().slice(0,10)){
  const row=record.market_snapshot.row, scenarios=record.current_underwriting.results.scenarios, central=scenarios.central;
  const cautious=scenarios.conservative, optimistic=scenarios.optimistic;
  const assumptions=record.current_underwriting.assumptions;
  const scenarioRange=(field:"net_wholesale_income"|"investor_net_profit"|"rehab_cost"|"resale_value")=>completeMoneyRange([cautious?.[field],central?.[field],optimistic?.[field]]);
  const sale=saleStatus(record,today), screen=row.acquisition_evidence?.auction_screen;
  const excluded=sale.includes("excluded");
  // Mirror the analysis view's recommendation rather than conflating the
  // suggested offer with the separate price actually tested in saved estimates.
  const window=assumptions.strategy?.mode==="listed_assignment"&&assumptions.terms.assignment_fee==null&&central&&cautious
    ? negotiationProfitWindow(assumptions.asking_price,assumptions.strategy.max_seller_discount_rate*100,assumptions.terms.target_fee,
      assumptions.terms.own_cost,cautious.buyer_ceiling,central.buyer_ceiling):null;
  const screenable=["Regular sale reported; verify actual terms","Likely regular sale; not confirmed"].includes(sale);
  const freshness=listingFreshness(row.listing_last_seen_at??record.original_listing.listing_last_seen_at,today);
  const recommended=screenable&&freshness.label.endsWith("Cached observation; not a live check")?(window?{recommended:window.sellerRecommended,low:window.sellerLow,high:window.sellerHigh}
    :validNegotiationRange(central?.negotiation_range)?central.negotiation_range:null):null;
  const sourceObserved=sourceDate(screen?.checked_on);
  const sourceExpires=sourceDate(screen?.expires_on);
  const saleCheckDate=sourceObserved!=="Unknown"&&sourceObserved<=today?sourceObserved:"Unknown";
  const saleCheck= saleCheckDate!=="Unknown"?`Source checked ${saleCheckDate}${sourceExpires!=="Unknown"?` · ${sourceExpires<today?"Expired":"Expires"} ${sourceExpires}`:" · Expiration unknown"}`:"Source check date unknown";
  const resaleBasis=assumptions.scenarios.central.valuation_basis==="manual_assumption"?"Manually entered resale assumption; not an appraisal":"Estimated from available comparable data; not a verified ARV";
  return {id:record.property_id,address:textOrNull(row.address)??"Address unavailable",market:[row.city??record.market_snapshot.city,row.state??record.market_snapshot.state].filter(Boolean).join(", ")||"Unknown",revision:record.version,savedAt:sourceDate(record.updated_at),listingSeen:freshness.observed,listingFreshness:freshness.label,saleStatus:sale,saleCheck,excluded,
    listingResearch:researchStatus(record,"Listing identity and status",today),priceResearch:researchStatus(record,"Full purchase price",today),termsResearch:researchStatus(record,"Transaction type",today),assignmentResearch:researchStatus(record,"Contract assignability",today),
    asking:numberOrNull(row.asking_price),sellerPrice:numberOrNull(central?.negotiated_purchase_price),recommended, buyerPrice:numberOrNull(central?.buyer_acquisition_price),repair:numberOrNull(central?.rehab_cost),repairRange:scenarioRange("rehab_cost"),resale:numberOrNull(central?.resale_value),resaleBasis,resaleRange:scenarioRange("resale_value"),yourProfit:numberOrNull(central?.net_wholesale_income),yourProfitRange:scenarioRange("net_wholesale_income"),cautiousYourProfit:numberOrNull(cautious?.net_wholesale_income),buyerProfit:numberOrNull(central?.investor_net_profit),buyerProfitRange:scenarioRange("investor_net_profit"),cautiousBuyerProfit:numberOrNull(cautious?.investor_net_profit),buyerRoi:numberOrNull(central?.investor_roi_pct),evidence:textOrNull(row.comparable_evidence_quality??row.comp_quality)??"Unknown"};
}
export type ComparisonRow=ReturnType<typeof comparisonRow>;
const allowedText=(value:unknown,allowed:readonly string[]) => typeof value==="string"&&allowed.includes(value)?value:"Unknown";
const nonnegative=(value:unknown)=>typeof value==="number"&&Number.isFinite(value)&&value>=0?value:null;
function sumFields(group:Record<string,number|null>|undefined,fields:readonly string[]) {
  if(!group)return null;
  const values=fields.map(field=>nonnegative(group[field]));
  return values.every(value=>value!==null)?values.reduce<number>((a,v)=>a+(v??0),0):null;
}
const labels:Record<ScenarioName,string>={conservative:"Cautious",central:"Middle",optimistic:"Optimistic"};
function buyerScenario(outcome:UnderwritingOutcome|undefined,scenario:ScenarioName,detailed:boolean) {
  return {label:labels[scenario],buyerPrice:nonnegative(outcome?.buyer_acquisition_price),repair:nonnegative(outcome?.rehab_cost),resale:nonnegative(outcome?.resale_value),
    projectCost:nonnegative(outcome?.buyer_project_cost),holdingMonths:nonnegative(outcome?.holding_months),
    purchaseClosing:nonnegative(outcome?.acquisition?.buyer_purchase_closing),
    holding:sumFields(outcome?.holding,detailed?["taxes","insurance","utilities","other"]:["bundled_holding_and_financing"]),
    financing:detailed?sumFields(outcome?.financing,["interest","points","origination"]):null,
    resaleCosts:sumFields(outcome?.disposition,detailed?["closing","commission","other"]:["bundled_disposition"]),
    contingency:nonnegative(outcome?.buyer_contingency_cost),buyerProfit:numberOrNull(outcome?.investor_net_profit),buyerRoi:numberOrNull(outcome?.investor_roi_pct)};
}
export function buildBuyerPacket(record:SavedOpportunity,today=new Date().toISOString().slice(0,10),selected:ScenarioName="central"){
  const row=record.market_snapshot.row, summary=comparisonRow(record,today), assumptions=record.current_underwriting.assumptions;
  const outcomes=record.current_underwriting.results.scenarios;
  const detailed=assumptions.terms.mode==="detailed";
  const scenario=buyerScenario(outcomes[selected],selected,detailed);
  // Explicit whitelist. Never expose internal seller proposal/wholesale profits,
  // private CRM data, buyer/seller contacts, original provider IDs, raw URLs or photos.
  const source=record.original_listing.source==="RentCast"?"RentCast (cached listing and similar-sale records)":"Saved listing source not identified";
  const cacheDate=listingFreshness(record.market_snapshot.cache_freshness?.["properties"],today).label
    .replace("Last-seen date","Similar-sale cache date").replace("verify listing","verify comparable sales")
    .replace("Stale cached observation; recheck listing","Stale similar-sale cache; recheck comparable sales")
    .replace("Cached observation; not a live check","Cached comparable data; not refreshed");
  const blockers:string[]=[];
  if(!["Regular sale reported; verify actual terms","Likely regular sale; not confirmed"].includes(summary.saleStatus))blockers.push("Sale terms are unresolved or incompatible. Recheck before preparing a buyer report.");
  if(!summary.listingFreshness.endsWith("Cached observation; not a live check"))blockers.push("Listing observation is stale, invalid or unavailable. Refresh and verify before printing.");
  if([summary.listingResearch,summary.priceResearch,summary.termsResearch,summary.assignmentResearch].some(status=>status.startsWith("Conflicting")))blockers.push("Saved research contains conflicting evidence. Resolve before printing.");
  if(scenario.buyerPrice===null||scenario.buyerPrice<=0)blockers.push("The selected buyer acquisition price is unavailable.");
  if(!textOrNull(row.address))blockers.push("Property identity is unavailable.");
  const packet={
    title:"Property investment analysis · buyer review",
    address:summary.address,market:summary.market,
    propertyType:allowedText(row.property_type,["Single Family","Condo","Townhouse","Manufactured","Multi-Family","Apartment","Land"]),
    beds:nonnegative(row.bedrooms),baths:nonnegative(row.bathrooms),sqft:nonnegative(row.sqft),yearBuilt:nonnegative(row.year_built),
    savedAt:summary.savedAt,listingFreshness:summary.listingFreshness,
    listingStatus:allowedText(row.acquisition_evidence?.listing_status,["Active","Inactive","Pending","Under Contract","Contingent","Withdrawn","Expired","Sold","Closed","Cancelled","Canceled","Off Market"]),
    saleStatus:summary.saleStatus,saleCheck:summary.saleCheck,source,sourceHost:publicPacketSource(row.listing_source_url),
    comparableEvidence:allowedText(row.comparable_evidence_quality??row.comp_quality,["strong","stronger","moderate","weak","limited","insufficient","unavailable","none"]),
    comparableCache:cacheDate,screenedAt:sourceDate(record.market_snapshot.screened_at),reportDate:sourceDate(today),
    condition:row.listing_condition_evidence?.status==="repair"?"Listing reports repair needs; not inspected":row.listing_condition_evidence?.status==="renovated"?"Listing reports updates; not inspected":row.listing_condition_evidence?.status==="mixed"?"Conflicting listing condition claims; not inspected":"Unknown; not inspected",
    assumptions:{financingMode:detailed?"Detailed financing model":"Simplified combined holding and financing model",
      valuation:assumptions.scenarios[selected]?.valuation_basis==="manual_assumption"?"Manually entered resale assumption; not an appraisal":"Market-value estimate from similar sales; not a verified after-repair valuation",
      repairBasis:"Saved repair allowance; not a contractor quote"},
    scenario,detailed,blockers,
    caveats:["For review only. Not a binding offer, assignment contract, listing authorization, appraisal or guarantee of profit.",
      "The modeled buyer acquisition price includes the modeled assignment transaction; confirm actual contract terms and required fee disclosures separately.",
      "Confirm property identity, current asking price, listing availability, sale conditions, legal right to assign, title, condition, comparable sales, financing and closing costs independently.",
      "The selected scenario is an estimate, not an expected or guaranteed result. Repair, resale, timing and investment results may differ materially.",
      "No listing photos, internal transaction assumptions or personal contact details are included."],
  };
  return packet;
}
export function packetCanExport(packet:BuyerPacket) {
  return packet.blockers.length===0;
}
export type BuyerPacket=ReturnType<typeof buildBuyerPacket>;
type PacketRow=[string,string|number];
/** A shared rendering projection: the private preview and printed copy contain exactly the same reviewed fields. */
export function buyerPacketSections(packet:BuyerPacket):Array<{heading:string;rows:PacketRow[]}>{
  const s=packet.scenario;
  return [
    {heading:"Saved property facts and evidence",rows:[
      ["Property type",packet.propertyType],["Market",packet.market],["Beds / baths",`${packet.beds??"Unknown"} / ${packet.baths??"Unknown"}`],["Square feet",packet.sqft??"Unknown"],["Year built",packet.yearBuilt??"Unknown"],
      ["Analysis saved",packet.savedAt],["Report prepared",packet.reportDate],["Listing freshness",packet.listingFreshness],["Source-reported status",packet.listingStatus],["Sale method",packet.saleStatus],
      ["Sale evidence date",packet.saleCheck],["Market screened",packet.screenedAt],["Similar-sale evidence",packet.comparableEvidence],["Similar-sale source freshness",packet.comparableCache],["Source",packet.source],
      ["Listing site attribution",packet.sourceHost??"Not identified"],["Property condition",packet.condition],
    ]},
    {heading:`${s.label} buyer scenario · estimates only`,rows:[
      ["Buyer purchase price",compareMoney(s.buyerPrice)],["Repair allowance",compareMoney(s.repair)],["Resale estimate",compareMoney(s.resale)],
      ["Purchase closing costs",compareMoney(s.purchaseClosing)],["Holding months",s.holdingMonths??"Unknown"],
      [packet.detailed?"Holding costs":"Combined holding and financing",compareMoney(s.holding)],
      ...(packet.detailed?[["Financing costs (excludes loan principal)",compareMoney(s.financing)] as PacketRow]:[]),
      ["Resale closing and disposition costs",compareMoney(s.resaleCosts)],["Contingency",compareMoney(s.contingency)],
      ["Total buyer project costs",compareMoney(s.projectCost)],["Estimated buyer profit",compareMoney(s.buyerProfit)],["Estimated buyer ROI on project cost",comparePercent(s.buyerRoi)],
      ["Financing basis",packet.assumptions.financingMode],["Resale basis",packet.assumptions.valuation],["Repair basis",packet.assumptions.repairBasis],
    ]},
  ];
}
const escape=(value:unknown)=>String(value??"Unknown").replace(/[&<>"']/g,char=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[char]!));
const rows=(values:PacketRow[])=>values.map(([label,value])=>`<tr><th scope="row">${escape(label)}</th><td>${escape(value)}</td></tr>`).join("");
export function buyerPacketHtml(packet:BuyerPacket){
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Property investment analysis</title><meta name="viewport" content="width=device-width, initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'"><style>
  :root{color-scheme:light}body{font:14px/1.5 system-ui,sans-serif;color:#17323c;margin:24px auto;padding:0 16px;max-width:820px;background:white}h1,h2{color:#155b57;line-height:1.2}h1{font-size:24px;margin-bottom:8px}h2{font-size:19px;margin-top:20px}p{margin-block:8px}header{border-bottom:3px solid #155b57;padding-bottom:12px;overflow-wrap:anywhere}table{width:100%;border-collapse:collapse;table-layout:fixed;font-size:12px;margin:8px 0}th,td{padding:5px 6px;border:1px solid #d4dde0;text-align:left;overflow-wrap:anywhere;vertical-align:top}th{font-weight:650;width:38%;background:#edf3f1}.notice{padding:10px;background:#edf3f1;border-left:3px solid #155b57}ul{padding-left:20px}li{margin:6px 0}@media print{@page{margin:13mm}body{margin:0;padding:0;max-width:none;font-size:10pt}h2{break-after:avoid}tr{break-inside:avoid}.notice,th{background:white}}
  </style></head><body><header><p>PROPERTY INTELLIGENCE · BUYER REVIEW</p><h1>${escape(packet.title)}</h1><strong>${escape(packet.address)}</strong></header><p class="notice">Estimates only · Review source, sale conditions and costs independently.</p>
  ${buyerPacketSections(packet).map(section=>`<h2>${escape(section.heading)}</h2><table><tbody>${rows(section.rows)}</tbody></table>`).join("")}
  <h2>Important limitations</h2><ul>${packet.caveats.map(value=>`<li>${escape(value)}</li>`).join("")}</ul></body></html>`;
}
