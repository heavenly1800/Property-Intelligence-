import { negotiationProfitWindow } from "./wholesaleAnalysisModel.ts";
import type { SavedOpportunity, UnderwritingOutcome } from "./wholesaleAnalysisModel.ts";
import { completeMoneyRange, validNegotiationRange } from "./wholesaleDealPresentationModel.ts";
import type { MoneyRange } from "./wholesaleDealPresentationModel.ts";
import { researchEntryComplete, type ResearchTopic } from "./wholesaleAcquisitionModel.ts";

export const minCompare = 2;
export const maxCompare = 4;
const numberOrNull = (value:unknown):number|null => typeof value === "number" && Number.isFinite(value) ? value : null;
const textOrNull = (value:unknown):string|null => typeof value==="string"&&value.trim()?value.trim().slice(0,300):null;
export const compareMoney = (value:unknown) => numberOrNull(value)===null?"Unknown":new Intl.NumberFormat("en-US",{style:"currency",currency:"USD",maximumFractionDigits:0}).format(value as number);
export const comparePercent = (value:unknown) => numberOrNull(value)===null?"Unknown":`${(value as number).toFixed(1)}%`;
function sourceDate(value:unknown) {
  if(typeof value!=="string" || !/^\d{4}-\d{2}-\d{2}(?:$|T)/.test(value) || !Number.isFinite(Date.parse(value))) return "Unknown";
  const day=value.slice(0,10), timestamp=Date.parse(day+"T00:00:00Z");
  return Number.isFinite(timestamp)&&new Date(timestamp).toISOString().slice(0,10)===day?day:"Unknown";
}
export function compareRange(value:MoneyRange|null) {
  return !value?"Full range unavailable":value.low===value.high?compareMoney(value.low):`${compareMoney(value.low)} to ${compareMoney(value.high)}`;
}
/** The same 30-day cached-reference limit used by listed assignment underwriting.
 * An observed date is not a live status check. Never call the provider here. */
export function listingFreshness(value:unknown,today:string) {
  const observed=sourceDate(value), current=sourceDate(today);
  if(observed==="Unknown"||current==="Unknown") return {observed:"Unknown",label:"Last-seen date unknown; verify listing"};
  const days=Math.round((Date.parse(current)-Date.parse(observed))/86400000);
  if(days<0)return {observed:"Unknown",label:"Last-seen date invalid; verify listing"};
  const dated=`${observed} · ${days===0?"today":`${days} day${days===1?"":"s"} ago`}`;
  return {observed,label:days>30?`${dated} · Stale cached observation; recheck listing`:`${dated} · Cached observation; not a live check`};
}
function researchStatus(record:SavedOpportunity,topic:ResearchTopic) {
  const entry=record.current_underwriting.research?.[topic];
  if(entry?.status==="Conflicting evidence")return "Conflicting evidence; resolve";
  if(entry&&typeof entry.finding==="string"&&typeof entry.reference==="string"&&researchEntryComplete(entry))return "User verified in saved research; check date not recorded";
  return entry?.status==="Provisionally supported"?"Provisionally supported; not verified":"Not verified";
}
export function publicPacketSource(value:unknown) {
  if(typeof value!=="string")return null;
  try{
    const parsed=new URL(value);
    if(!["https:","http:"].includes(parsed.protocol)||parsed.username||parsed.password||!parsed.hostname)return null;
    parsed.search="";parsed.hash="";
    return parsed.toString();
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
  if(screen?.expires_on&&(sourceDate(screen.expires_on)==="Unknown"||today>screen.expires_on))return "Sale evidence expired; verify again";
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
  const recommended=screenable?(window?{recommended:window.sellerRecommended,low:window.sellerLow,high:window.sellerHigh}
    :validNegotiationRange(central?.negotiation_range)?central.negotiation_range:null):null;
  const freshness=listingFreshness(row.listing_last_seen_at??record.original_listing.listing_last_seen_at,today);
  const sourceObserved=sourceDate(screen?.checked_on);
  const sourceExpires=sourceDate(screen?.expires_on);
  const saleCheckDate=sourceObserved!=="Unknown"&&sourceObserved<=today?sourceObserved:"Unknown";
  const saleCheck= saleCheckDate!=="Unknown"?`Source checked ${saleCheckDate}${sourceExpires!=="Unknown"?` · ${sourceExpires<today?"Expired":"Expires"} ${sourceExpires}`:" · Expiration unknown"}`:"Source check date unknown";
  const resaleBasis=assumptions.scenarios.central.valuation_basis==="manual_assumption"?"Manually entered resale assumption; not an appraisal":"Estimated from available comparable data; not a verified ARV";
  return {id:record.property_id,address:textOrNull(row.address)??"Address unavailable",market:[row.city??record.market_snapshot.city,row.state??record.market_snapshot.state].filter(Boolean).join(", ")||"Unknown",revision:record.version,savedAt:sourceDate(record.updated_at),listingSeen:freshness.observed,listingFreshness:freshness.label,saleStatus:sale,saleCheck,excluded,
    listingResearch:researchStatus(record,"Listing identity and status"),priceResearch:researchStatus(record,"Full purchase price"),termsResearch:researchStatus(record,"Transaction type"),assignmentResearch:researchStatus(record,"Contract assignability"),
    asking:numberOrNull(row.asking_price),sellerPrice:numberOrNull(central?.negotiated_purchase_price),recommended, buyerPrice:numberOrNull(central?.buyer_acquisition_price),repair:numberOrNull(central?.rehab_cost),repairRange:scenarioRange("rehab_cost"),resale:numberOrNull(central?.resale_value),resaleBasis,resaleRange:scenarioRange("resale_value"),yourProfit:numberOrNull(central?.net_wholesale_income),yourProfitRange:scenarioRange("net_wholesale_income"),cautiousYourProfit:numberOrNull(cautious?.net_wholesale_income),buyerProfit:numberOrNull(central?.investor_net_profit),buyerProfitRange:scenarioRange("investor_net_profit"),cautiousBuyerProfit:numberOrNull(cautious?.investor_net_profit),buyerRoi:numberOrNull(central?.investor_roi_pct),evidence:textOrNull(row.comparable_evidence_quality??row.comp_quality)??"Unknown"};
}
export type ComparisonRow=ReturnType<typeof comparisonRow>;
function sum(record:Record<string,number|null>|undefined) {
  if(!record||!Object.keys(record).length)return null;
  const values=Object.values(record);
  return values.every(value=>numberOrNull(value)!==null)?values.reduce<number>((a,v)=>a+(v??0),0):null;
}
function buyerScenario(outcome:UnderwritingOutcome|undefined, label:string) {
  return {label,buyerPrice:numberOrNull(outcome?.buyer_acquisition_price),repair:numberOrNull(outcome?.rehab_cost),resale:numberOrNull(outcome?.resale_value),projectCost:numberOrNull(outcome?.buyer_project_cost),holdingMonths:numberOrNull(outcome?.holding_months),holding:sum(outcome?.holding),financing:sum(outcome?.financing),contingency:numberOrNull(outcome?.buyer_contingency_cost),buyerProfit:numberOrNull(outcome?.investor_net_profit),buyerRoi:numberOrNull(outcome?.investor_roi_pct)};
}
export function buildBuyerPacket(record:SavedOpportunity,today=new Date().toISOString().slice(0,10)){
  const row=record.market_snapshot.row, summary=comparisonRow(record,today), assumptions=record.current_underwriting.assumptions;
  const scenarios=record.current_underwriting.results.scenarios;
  // Explicit whitelist. Never expose internal seller proposal/wholesale profits,
  // private CRM data, buyer/seller contacts, original provider IDs or raw photos.
  const packet={
    title:"Property investment analysis · buyer review",
    address:summary.address,market:summary.market,
    propertyType:textOrNull(row.property_type)??"Unknown",
    beds:numberOrNull(row.bedrooms),baths:numberOrNull(row.bathrooms),sqft:numberOrNull(row.sqft),yearBuilt:numberOrNull(row.year_built),
    revision:summary.revision,savedAt:summary.savedAt,listingSeen:summary.listingSeen,listingStatus:textOrNull(row.acquisition_evidence?.listing_status)??"Unknown",
    saleStatus:summary.saleStatus,source:textOrNull(record.original_listing.source)??"Unknown",sourceUrl:publicPacketSource(row.listing_source_url),
    comparableEvidence:summary.evidence,screenedAt:sourceDate(record.market_snapshot.screened_at),
    assumptions:{financingMode:assumptions.terms.mode==="detailed"?"Detailed financing model":"Simplified cash-buyer model",
      valuation:assumptions.scenarios.central.valuation_basis==="manual_assumption"?"Manually entered resale assumption; not an appraisal":"Market-value estimate from similar sales; not a verified after-repair valuation",
      repairBasis:"Saved repair allowance; not a contractor quote"},
    scenarios:[buyerScenario(scenarios.conservative,"Cautious"),buyerScenario(scenarios.central,"Middle"),buyerScenario(scenarios.optimistic,"Optimistic")],
    caveats:["For review only. Not a binding offer, assignment contract, listing authorization, appraisal or guarantee of profit.",
      "The modeled buyer acquisition price includes the modeled assignment transaction; confirm actual contract terms and all fees before proceeding.",
      "Confirm the property identity, current price, sale status, legal right to assign, title, condition, comparable sales, financing and closing costs independently.",
      "Repair, resale, timing and investment results are estimates; actual amounts may be very different. The source may be stale.",
      "No listing photos or personal contact details are included."],
  };
  return packet;
}
export function packetCanExport(packet:BuyerPacket) {
  return ["Regular sale reported; verify actual terms","Likely regular sale; not confirmed"].includes(packet.saleStatus)
    && packet.scenarios.every(s=>s.buyerPrice!==null && s.buyerPrice>0);
}
export type BuyerPacket=ReturnType<typeof buildBuyerPacket>;
const escape=(value:unknown)=>String(value??"Unknown").replace(/[&<>"']/g,char=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[char]!));
const rows=(values:Array<[string,unknown]>)=>values.map(([label,value])=>`<tr><th scope="row">${escape(label)}</th><td>${escape(value)}</td></tr>`).join("");
export function buyerPacketHtml(packet:BuyerPacket){
  const safeSource=publicPacketSource(packet.sourceUrl);
  const factRows=rows([["Property type",packet.propertyType],["Market",packet.market],["Beds / baths",`${packet.beds??"Unknown"} / ${packet.baths??"Unknown"}`],["Square feet",packet.sqft??"Unknown"],["Year built",packet.yearBuilt??"Unknown"],["Saved revision",packet.revision],["Analysis saved",packet.savedAt],["Listing last seen",packet.listingSeen],["Source-reported status",packet.listingStatus],["Sale method",packet.saleStatus],["Market screened",packet.screenedAt],["Similar sale evidence",packet.comparableEvidence],["Source",packet.source]]);
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Property investment analysis</title><meta name="viewport" content="width=device-width, initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'"><style>
  :root{color-scheme:light}body{font:14px/1.5 system-ui,sans-serif;color:#17323c;margin:32px auto;padding:0 24px;max-width:920px;background:white}h1,h2{color:#155b57;line-height:1.2}h1{font-size:24px;margin-bottom:8px}h2{font-size:19px;margin-top:24px}p{margin-block:8px}header{border-bottom:3px solid #155b57;padding-bottom:14px}table{width:100%;border-collapse:collapse;table-layout:fixed;font-size:12px;margin:12px 0}th,td{padding:8px 6px;border:1px solid #d4dde0;text-align:left;overflow-wrap:anywhere}thead th{background:#edf3f1}th{font-weight:650}a{color:#155b57;overflow-wrap:anywhere}.notice{padding:10px;background:#edf3f1;border-left:3px solid #155b57}ul{padding-left:20px}li{margin:6px 0}@media print{@page{margin:15mm}body{margin:0;padding:0;max-width:none;font-size:11pt}h2{break-after:avoid}tr{break-inside:avoid}.notice{background:white}a{color:inherit;text-decoration:underline}}
  </style></head><body><header><p>PROPERTY INTELLIGENCE · BUYER REVIEW</p><h1>${escape(packet.title)}</h1><strong>${escape(packet.address)}</strong></header><p class="notice">Estimates only · Review source, sale conditions and costs independently.</p><h2>Saved listing facts</h2><table><tbody>${factRows}</tbody></table>
  ${safeSource?`<p>Original listing source: <a href="${escape(safeSource)}" rel="noreferrer noopener">${escape(safeSource)}</a></p>`:"<p>Original listing URL unavailable.</p>"}
  <h2>Buyer scenario comparison</h2><p>${escape(packet.assumptions.financingMode)} · ${escape(packet.assumptions.valuation)} · ${escape(packet.assumptions.repairBasis)}</p>
  <table><thead><tr><th scope="col">Buyer estimate</th>${packet.scenarios.map(s=>`<th scope="col">${escape(s.label)}</th>`).join("")}</tr></thead><tbody>${([
   ["Buyer purchase price","buyerPrice",compareMoney],["Repair allowance","repair",compareMoney],["Resale value","resale",compareMoney],["Total buyer project cost","projectCost",compareMoney],["Holding months","holdingMonths",(v:unknown)=>numberOrNull(v)??"Unknown"],["Contingency","contingency",compareMoney],["Estimated buyer profit","buyerProfit",compareMoney],["Estimated buyer ROI","buyerRoi",comparePercent]
  ] as const).map(([label,key,format])=>`<tr><th scope="row">${escape(label)}</th>${packet.scenarios.map(s=>`<td>${escape(format(s[key]))}</td>`).join("")}</tr>`).join("")}</tbody></table>
  <h2>Important limitations</h2><ul>${packet.caveats.map(value=>`<li>${escape(value)}</li>`).join("")}</ul></body></html>`;
}
