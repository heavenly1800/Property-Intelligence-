import { useState } from "react";
import { api } from "../../lib/api";
import { researchMarket, type ResearchMarket } from "../../pages/buyerResearchModel";
import type { ProviderPropertyType } from "../../pages/wholesaleAnalysisModel";

const propertyTypes: ProviderPropertyType[] = ["Single Family", "Condo", "Townhouse", "Manufactured", "Multi-Family", "Apartment", "Land"];
const money = (value:number) => new Intl.NumberFormat("en-US",{style:"currency",currency:"USD",maximumFractionDigits:0}).format(value);
type Evidence = {sale_date:string; sale_price:number; square_feet:number|null; zip_code:string|null; county:string|null; assessor_parcel_id:string|null};
type Candidate = {business_name:string; matching_property_count:number; same_zip_count:number; most_recent_sale:string; median_sale_price:number; min_sale_price:number; max_sale_price:number; evidence:Evidence[]};
type Result = {source:string; source_url:string; cache_fetched_at:string|null; records_reviewed:number; comparable_records:number; business_candidates:number; candidates:Candidate[]; price_range:{low:number;high:number}; size_filter_applied:boolean; lookback_days:number; live_requests:number; buyer_verification:string};
export type InvestorRecordMarket = ResearchMarket & {sqft?:number|null; zipCode?:string|null; county?:string|null; scanType?:ProviderPropertyType};

export default function InvestorRecordsPanel(market: InvestorRecordMarket & {onChooseBusiness?:(name:string)=>void}) {
 const validated = researchMarket(market), propertyType = market.scanType ?? propertyTypes.find(type=>type===market.propertyType);
 const validPrice = typeof market.buyerPrice === "number" && Number.isFinite(market.buyerPrice) && market.buyerPrice > 0;
 const body = validated && propertyType && validPrice ? {...validated,property_type:propertyType,buyer_price:market.buyerPrice,sqft:typeof market.sqft==="number"&&market.sqft>0?market.sqft:null,zip_code:market.zipCode&&/^\d{5}$/.test(market.zipCode)?market.zipCode:null}:null;
 const key = JSON.stringify(body);
 const [search,setSearch] = useState<{key:string; busy:boolean; result?:Result; error?:string}|null>(null);
 const current = search?.key===key?search:null;
 const officialLucas = market.state?.toUpperCase()==="OH" && (market.county?.toLowerCase().replace(/ county$/,"")==="lucas" || (!market.county && market.city?.toLowerCase()==="toledo"));
 async function find(){if(!body||current?.busy)return;setSearch({key,busy:true});try{const result=await api.post<Result>("/wholesale-scanner/investor-records",body);setSearch(old=>old?.key===key?{key,busy:false,result}:old);}catch(error){setSearch(old=>old?.key===key?{key,busy:false,error:error instanceof Error?error.message:"Cached sale records unavailable."}:old);}}
 const result=current?.result;
 return <section className="facts-card" aria-labelledby="recorded-investors-title">
  <h3 id="recorded-investors-title">Find investors from recorded sales</h3>
  <p>Look for business entities currently owning recently sold comparable properties in this market. This searches the public-record-derived sale data already cached by the scanner. No live API calls or credits.</p>
  {body?<p>Same market and property type · last 180 days · purchase prices {money(body.buyer_price!*.65)}–{money(body.buyer_price!*1.35)}{body.sqft?" · size within 25%":" · size unknown (not filtered)"}.</p>:<p>A supported property type and calculated positive end-buyer price are needed to match records.</p>}
  <button className="wholesale-button" type="button" disabled={!body||current?.busy} onClick={()=>void find()}>{current?.busy?"Checking cached records…":"Find investors from sale records"}</button>
  {current?.error&&<p role="alert" className="wholesale-warning">{current.error}</p>}
  {result&&<div aria-live="polite">
   <p><strong>{result.business_candidates} business candidate{result.business_candidates===1?"":"s"}</strong> from {result.comparable_records} qualifying recent sale records ({result.records_reviewed} cached records reviewed). {result.cache_fetched_at?`Data cached ${new Date(result.cache_fetched_at).toLocaleDateString()}.`:"Cache date unavailable."} Up to 30 companies shown.</p>
   <p className="scanner-muted">Ranked by distinct similar sold properties, same ZIP matches, price similarity, and most recent sale. {result.buyer_verification} Some sales may be non-arm’s-length transfers. No individual owners or mailing addresses are shown.</p>
   {result.candidates.length===0&&<p>No eligible business owners found in the cached comparable records. This does not mean no investors buy in this market.</p>}
   {result.candidates.map(candidate=><article className="facts-card" key={candidate.business_name}>
    <h4>{candidate.business_name}</h4><p><strong>{candidate.matching_property_count} matching sold propert{candidate.matching_property_count===1?"y":"ies"}</strong>{body?.zip_code?` · ${candidate.same_zip_count} in subject ZIP`:""}</p>
    <p>Reported sale range {money(candidate.min_sale_price)}–{money(candidate.max_sale_price)} · median {money(candidate.median_sale_price)} · most recent {candidate.most_recent_sale}.</p>
    <details><summary>View comparable sale evidence</summary><ul>{candidate.evidence.map((sale,index)=><li key={index}>{sale.sale_date}: {money(sale.sale_price)}{sale.square_feet?` · ${sale.square_feet.toLocaleString()} sq ft`:""}{sale.zip_code?` · ZIP ${sale.zip_code}`:""}{sale.county?` · ${sale.county.replace(/ County$/i, "")} County`:""}{sale.assessor_parcel_id?` · Parcel ${sale.assessor_parcel_id}`:""}</li>)}</ul></details>
    <p className="scanner-muted">Current listed business owner; verify named grantee in official transfer records before treating as the purchaser.</p>
    {market.onChooseBusiness&&<button className="wholesale-button" type="button" onClick={()=>market.onChooseBusiness?.(candidate.business_name)}>Research and record this business</button>}
   </article>)}
   <p><a href="https://developers.rentcast.io/reference/property-data-schema" target="_blank" rel="noopener noreferrer">RentCast record fields and limitations ↗</a></p>
  </div>}
  {officialLucas?<p><a href="https://www.lucascountyohioauditor.gov/areis" target="_blank" rel="noopener noreferrer">Verify named buyers in Lucas County's official AREIS transfer records ↗</a></p>:<p>For confirmation, check the local county recorder or assessor's recorded deed/transfer history using the parcel number shown when available. County record access varies by market.</p>}
 </section>;
}
