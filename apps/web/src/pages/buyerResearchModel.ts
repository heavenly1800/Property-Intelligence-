/** Public business research only. Never generates outreach or infers buyer intent. */
const types: Record<string, {key: string; label: string}> = {
  "singlefamily": {key:"single_family", label:"single-family residential"},
  "singlefamilyresidential": {key:"single_family", label:"single-family residential"},
  "singlefamilyhome": {key:"single_family", label:"single-family residential"},
  "condo": {key:"condo", label:"condominium"},
  "condominium": {key:"condo", label:"condominium"},
  "townhouse": {key:"townhouse", label:"townhouse"},
  "multifamily": {key:"multifamily", label:"multifamily"},
  "manufactured": {key:"manufactured", label:"manufactured housing"},
  "manufacturedhome": {key:"manufactured", label:"manufactured housing"},
  "mobilehome": {key:"manufactured", label:"manufactured housing"},
  "land": {key:"land", label:"vacant land"},
  "vacantland": {key:"land", label:"vacant land"},
  "commercial": {key:"commercial", label:"commercial real estate"},
  "mixeduse": {key:"mixed_use", label:"mixed-use real estate"},
};
export type ResearchMarket = {city?:string|null; state?:string|null; propertyType?:string|null; buyerPrice?:number|null};
export const researchPropertyType = (type?:string|null) => types[(typeof type==="string"?type:"").toLowerCase().replace(/[^a-z]/g,"")] ?? null;
export function researchMarket(market: ResearchMarket) {
  const city = typeof market.city==="string"?market.city.trim():"", state = typeof market.state==="string"?market.state.trim().toUpperCase():"";
  // Reject unexpected inputs (street numbers, URLs, contact strings).
  if (!/^[\p{L} .'-]{1,100}$/u.test(city) || !/^[A-Z]{2}$/.test(state)) return null;
  return {city,state};
}
export function businessResearchLinks(market:ResearchMarket) {
  const validated=researchMarket(market);
  if(!validated) return [];
  const location=validated.city+", "+validated.state;
  const category=researchPropertyType(market.propertyType)?.label ?? "real estate";
  return [
    {label:"Investment companies", query:location+" "+category+" property acquisition investment companies"},
    {label:"Companies with acquisition criteria", query:location+" "+category+" investment company acquisition criteria buy box"},
    {label:"Local investor associations",query:location+" real estate investment association business member directory"},
  ].map(({label,query})=>({label,query,url:"https://www.google.com/search?"+new URLSearchParams({q:query})}));
}
export function publicBusinessSource(value:string):string|null {
  try {
    const url=new URL(value.trim());
    // Do not store tracking/session parameters, credentials, literal IPs or internal hosts.
    if(url.protocol!=="https:" || url.username || url.password || !/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(url.hostname)
      || /\.(local|internal|localhost|test|invalid|example)$/i.test(url.hostname)) return null;
    url.search="";url.hash="";
    return url.toString().length<=350?url.toString():null;
  } catch { return null; }
}
export function buyerResearchDraft(name:string,source:string) {
  const company=name.trim(),url=publicBusinessSource(source);
  return company.length>0&&company.length<=150&&url?{name:company,source:url}:null;
}
export function privateMatchDraft(market:ResearchMarket) {
  const validated=researchMarket(market);
  if(!validated)return null;
  const price=typeof market.buyerPrice==="number"&&Number.isFinite(market.buyerPrice)&&market.buyerPrice>0?String(market.buyerPrice):"";
  return {...validated,property_type:researchPropertyType(market.propertyType)?.key??"",buyer_price:price,strategy:""};
}

export const publicDirectoryLinks = [
 {label:"National REIA local association finder",url:"https://nationalreia.org/find-a-reia/"},
 {label:"SBA state business registration lookup",url:"https://www.sba.gov/counseling/launch-your-business/state-registration-lookup/"},
] as const;
