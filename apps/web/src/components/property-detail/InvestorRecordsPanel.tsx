import { useState } from "react";
import { api } from "../../lib/api";
import { researchMarket, type ResearchMarket } from "../../pages/buyerResearchModel";
import type { ProviderPropertyType } from "../../pages/wholesaleAnalysisModel";
import { candidatesInZip, candidateZipCount, validateSaleActivity, type InvestorCandidate, type SaleActivity } from "../../pages/investorActivityModel";
import InvestorActivityMap from "./InvestorActivityMap";
import InvestorDeedReview from "./InvestorDeedReview";

const propertyTypes: ProviderPropertyType[] = ["Single Family", "Condo", "Townhouse", "Manufactured", "Multi-Family", "Apartment", "Land"];
const money = (value:number) => new Intl.NumberFormat("en-US",{style:"currency",currency:"USD",maximumFractionDigits:0}).format(value);
type Result = {source:string; source_url:string; cache_fetched_at:string|null; records_reviewed:number; comparable_records:number; business_candidates:number; candidates:InvestorCandidate[]; activity?:SaleActivity; price_range:{low:number;high:number}; size_filter_applied:boolean; lookback_days:number; live_requests:number; buyer_verification:string};
export type InvestorRecordMarket = ResearchMarket & {sqft?:number|null; zipCode?:string|null; county?:string|null; scanType?:ProviderPropertyType};

export default function InvestorRecordsPanel(market: InvestorRecordMarket & {onChooseBusiness?:(name:string)=>void;canReviewDeeds?:boolean;technicalView?:boolean;onShortlist?:(name:string)=>void;savedBusinesses?:Set<string>;shortlistBusy?:boolean}) {
 const validated = researchMarket(market), propertyType = market.scanType ?? propertyTypes.find(type=>type===market.propertyType);
 const validPrice = typeof market.buyerPrice === "number" && Number.isFinite(market.buyerPrice) && market.buyerPrice > 0;
 const body = validated && propertyType && validPrice ? {...validated,property_type:propertyType,buyer_price:market.buyerPrice,sqft:typeof market.sqft==="number"&&market.sqft>0?market.sqft:null,zip_code:market.zipCode&&/^\d{5}$/.test(market.zipCode)?market.zipCode:null}:null;
 const key = JSON.stringify(body);
 const [search,setSearch] = useState<{key:string; busy:boolean; result?:Result; error?:string; selectedZip?:string; run:number}|null>(null);
 const current = search?.key===key?search:null;
 const officialLucas = market.state?.toUpperCase()==="OH" && (market.county?.toLowerCase().replace(/ county$/,"")==="lucas" || (!market.county && market.city?.toLowerCase()==="toledo"));
 async function find(){
   if(!body||current?.busy)return;
   const run=(search?.run??0)+1;
   setSearch({key,busy:true,run});
   try{
     const result=await api.post<Result>("/wholesale-scanner/investor-records",body);
     setSearch(old=>old?.key===key&&old.run===run?{key,busy:false,result,run}:old);
   }catch(error){setSearch(old=>old?.key===key&&old.run===run?{key,busy:false,run,error:error instanceof Error?error.message:"Cached sale records unavailable."}:old);}
 }
 const showTechnical=market.technicalView!==false;
 const selectedZip=showTechnical?(current?.selectedZip??""):"";
 const chooseZip=(zip:string)=>setSearch(old=>old?.key===key?{...old,selectedZip:zip}:old);
 const result=current?.result;
 const activity=result?validateSaleActivity(result.activity,result.comparable_records):null;
 const displayedCandidates=result?candidatesInZip(result.candidates,selectedZip):[];
 // Keep reviewed cards mounted when narrowing ZIPs, preserving user-entered
 // session checks until a new search/market replaces the result.
 const selected=new Set(displayedCandidates);
 const orderedCandidates=result?[...displayedCandidates,...result.candidates.filter(candidate=>!selected.has(candidate))]:[];
 return <section className="facts-card" aria-labelledby="recorded-investors-title">
  <h3 id="recorded-investors-title">Find investors from recorded sales</h3>
  <p>Look for businesses currently listed as owners of similar sold properties. This uses public-record-derived data already cached by the scanner. No live API calls or credits.</p>
  {body?<p>Same market and property type · last 180 days · reported sale prices {money(body.buyer_price!*.65)}–{money(body.buyer_price!*1.35)}{body.sqft?" · size within 25%":" · size unknown (not filtered)"}.</p>:<p>A supported property type and calculated positive end-buyer price are needed to match records.</p>}
  <button className="wholesale-button" type="button" disabled={!body||current?.busy} onClick={()=>void find()}>{current?.busy?"Checking cached records…":"Find investors from sale records"}</button>
  {current?.error&&<p role="alert" className="wholesale-warning">{current.error}</p>}
  {result&&<div aria-live="polite">
   <p><strong>{result.business_candidates} current business owner candidate{result.business_candidates===1?"":"s"}</strong> from {result.comparable_records} qualifying recent sale records ({result.records_reviewed} cached records reviewed). {result.cache_fetched_at?`Data cached ${new Date(result.cache_fetched_at).toLocaleDateString()}.`:"Cache date unavailable."} Up to 30 companies shown.</p>
   <p className="scanner-muted">Ranked by distinct similar sold properties, same ZIP matches, price similarity, and most recent sale. {result.buyer_verification} Some sales may be non-arm’s-length transfers. No individual owners or mailing addresses are shown.</p>
   <p><strong>Verified purchasers from this feed: unavailable.</strong> The current-owner field does not identify who purchased a property. Confirm the named grantee and type of transfer against official county records.</p>
   {showTechnical && (activity?<InvestorActivityMap activity={activity} selectedZip={selectedZip} onChooseZip={chooseZip}/>:<p className="scanner-muted">Geographic activity data is unavailable in this response. The sale records and business evidence below can still be reviewed.</p>)}
   <h4>{selectedZip?`Current business owners · ZIP ${selectedZip}`:"Current business owners to research"}</h4>
   {result.candidates.length===0&&<p>No eligible business owners found in the cached comparable records. This does not mean no investors buy in this market.</p>}
   {selectedZip&&displayedCandidates.length===0&&<p>No current business owner candidates in this ZIP among the returned shortlist.</p>}
   {orderedCandidates.map(candidate=><article className="facts-card investor-candidate" hidden={!selected.has(candidate)} key={`${current.run}:${candidate.business_name}:${key}`}>
    <h4>{candidate.business_name}</h4><p><strong>{candidate.matching_property_count} matching sale record{candidate.matching_property_count===1?"":"s"} with this current owner</strong>{body?.zip_code?` · ${candidate.same_zip_count} in subject ZIP`:""}{selectedZip?` · ${candidateZipCount(candidate,selectedZip)} in selected ZIP`:""}</p>
    <p>Reported sale range {money(candidate.min_sale_price)}–{money(candidate.max_sale_price)} · median {money(candidate.median_sale_price)} · most recent {candidate.most_recent_sale}.</p>
    <InvestorDeedReview candidate={candidate} canReview={market.canReviewDeeds===true}/>
    <p className="scanner-muted">Current listed business owner; verify named grantee in official transfer records before treating as the purchaser.</p>
    {market.onShortlist&&<button type="button" className="wholesale-button" disabled={market.shortlistBusy||market.savedBusinesses?.has(candidate.business_name)} onClick={()=>market.onShortlist?.(candidate.business_name)}>{market.savedBusinesses?.has(candidate.business_name)?"Saved to shortlist":"Save to deal shortlist"}</button>}
    {market.onChooseBusiness&&<button className="wholesale-button" type="button" onClick={()=>market.onChooseBusiness?.(candidate.business_name)}>Research and record this business</button>}
   </article>)}
   <p><a href="https://developers.rentcast.io/reference/property-data-schema" target="_blank" rel="noopener noreferrer">RentCast record fields and limitations ↗</a></p>
  </div>}
  {officialLucas?<p><a href="https://www.lucascountyohioauditor.gov/areis" target="_blank" rel="noopener noreferrer">Verify named buyers in Lucas County's official AREIS transfer records ↗</a></p>:<p>For confirmation, check the local county recorder or assessor's recorded deed/transfer history using the parcel number shown when available. County record access varies by market.</p>}
 </section>;
}
