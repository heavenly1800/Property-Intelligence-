/** Cache-only aggregate activity. A current business owner is not a deed grantee. */
export type SaleEvidence = {
  sale_date:string; sale_price:number; square_feet:number|null;
  zip_code:string|null; county:string|null; assessor_parcel_id:string|null;
  transaction_kind?:"reported_sale"; deed_type?:null; grantee_status?:"not_provided";
};
export type InvestorCandidate = {
  business_name:string; matching_property_count:number; same_zip_count:number;
  most_recent_sale:string; median_sale_price:number; min_sale_price:number; max_sale_price:number;
  evidence:SaleEvidence[]; zip_matches?:Record<string,number>; purchaser_status?:"current_owner_only";
};
type ZipActivity = {
  zip_code:string; sale_records:number; business_owner_records:number; distinct_current_business_owners:number;
};
type Cell = {north_index:number; east_index:number; sale_records:number; business_owner_records:number; area_zip_codes:string[]};
export type SaleActivity = {
  zip_activity:ZipActivity[]; unknown_zip_records:number; map_cells:Cell[];
  cell_degrees:number; minimum_records_per_cell:number; mapped_records:number;
  missing_or_conflicting_coordinates:number; sparse_cell_records:number;
  subject_zip:string|null; grantee_evidence_available:false; deed_type_available:false;
};
const validCount = (n:unknown):n is number => Number.isSafeInteger(n) && Number(n)>=0;
const validZip = (zip:unknown):zip is string => typeof zip==="string" && /^\d{5}$/.test(zip);

/** Fail closed for the optional aggregate feature if an older or invalid API response arrives. */
export function validateSaleActivity(value:unknown, expected:number):SaleActivity|null {
  if(!value || typeof value!=="object" || !validCount(expected)) return null;
  const a=value as SaleActivity;
  if(a.grantee_evidence_available!==false || a.deed_type_available!==false || a.cell_degrees!==.05
    || a.minimum_records_per_cell!==3 || !Array.isArray(a.zip_activity) || !Array.isArray(a.map_cells)
    || (a.subject_zip!==null && !validZip(a.subject_zip))) return null;
  if([a.unknown_zip_records,a.mapped_records,a.missing_or_conflicting_coordinates,a.sparse_cell_records].some(n=>!validCount(n)))return null;
  const zips=new Set<string>(), cells=new Set<string>();
  for(const z of a.zip_activity){
    if(!z || !validZip(z.zip_code) || zips.has(z.zip_code) || !validCount(z.sale_records) || z.sale_records<1
      || !validCount(z.business_owner_records) || z.business_owner_records>z.sale_records
      || !validCount(z.distinct_current_business_owners) || z.distinct_current_business_owners>z.business_owner_records)return null;
    zips.add(z.zip_code);
  }
  for(const c of a.map_cells){
    if(!c || !Number.isSafeInteger(c.north_index) || c.north_index<260 || c.north_index>1440
      || !Number.isSafeInteger(c.east_index) || c.east_index < -3600 || c.east_index > 3600
      || cells.has(c.north_index+":"+c.east_index)
      || !validCount(c.sale_records) || c.sale_records<3 || !validCount(c.business_owner_records)
      || c.business_owner_records>c.sale_records || !Array.isArray(c.area_zip_codes)
      || c.area_zip_codes.length>Math.floor(c.sale_records/3)
      || new Set(c.area_zip_codes).size!==c.area_zip_codes.length || c.area_zip_codes.some(zip=>!validZip(zip)||!zips.has(zip)))return null;
    cells.add(c.north_index+":"+c.east_index);
  }
  if(a.zip_activity.reduce((sum,z)=>sum+z.sale_records,0)+a.unknown_zip_records!==expected
    || a.map_cells.reduce((sum,c)=>sum+c.sale_records,0)!==a.mapped_records
    || a.mapped_records+a.missing_or_conflicting_coordinates+a.sparse_cell_records!==expected)return null;
  return a;
}

/** Plot fixed-size area cells, not parcel pins. Hide extreme spans instead of implying a useful neighborhood map. */
export function activityGrid(activity:SaleActivity) {
  const cells=activity.map_cells;
  if(!cells.length)return null;
  const north=Math.max(...cells.map(cell=>cell.north_index)), south=Math.min(...cells.map(cell=>cell.north_index));
  const east=Math.max(...cells.map(cell=>cell.east_index)), west=Math.min(...cells.map(cell=>cell.east_index));
  const rows=north-south+1, cols=east-west+1;
  if(rows>20 || cols>20)return null;
  const maximum=Math.max(...cells.map(cell=>cell.sale_records));
  return {rows,cols,cells:cells.map(cell=>({...cell,row:north-cell.north_index,col:cell.east_index-west,
    intensity:cell.sale_records/maximum}))};
}

export function candidateZipCount(candidate:InvestorCandidate, zip:string):number {
  const fromAll=candidate.zip_matches?.[zip];
  if(validCount(fromAll) && fromAll<=candidate.matching_property_count)return fromAll;
  // Older APIs returned just a sample of evidence. Don't claim ZIP coverage
  // from sample counts when the server cannot supply counts for every record.
  return 0;
}
export function candidatesInZip(candidates:InvestorCandidate[],zip:string) {
  if(!validZip(zip))return candidates;
  return candidates.filter(candidate=>candidateZipCount(candidate,zip)>0)
    .sort((a,b)=>candidateZipCount(b,zip)-candidateZipCount(a,zip));
}

/** User-entered checks are not verified by the application and never become an automatic claimed purchaser. */
export type DeedReviewDraft = {source:string; instrument:string; parcelMatched:boolean; dateMatched:boolean; priceMatched:boolean; namedBusinessMatched:boolean; saleTransferMatched:boolean};
export type DeedReview = {evidence_key:string; county:string; instrument:string; source:string};
export const emptyDeedReview = ():DeedReviewDraft => ({source:"",instrument:"",parcelMatched:false,dateMatched:false,priceMatched:false,namedBusinessMatched:false,saleTransferMatched:false});
const countyKey=(value:string)=>value.trim().toLowerCase().replace(/ county$/,"").trim();
const parcelKey=(value:string)=>value.trim().toLowerCase().replace(/[^a-z0-9]/g,"");
export function evidenceKey(sale:SaleEvidence):string|null {
  if(typeof sale.county!=="string" || !countyKey(sale.county) || typeof sale.assessor_parcel_id!=="string" || !parcelKey(sale.assessor_parcel_id)
    || !/^\d{4}-\d{2}-\d{2}$/.test(sale.sale_date) || !Number.isFinite(sale.sale_price) || sale.sale_price<=0)return null;
  return JSON.stringify([countyKey(sale.county),parcelKey(sale.assessor_parcel_id),sale.sale_date,sale.sale_price]);
}
function cleanEvidenceUrl(source:string):string|null {
  try {
    const url=new URL(source.trim());
    if(url.protocol!=="https:" || url.username || url.password || url.port || source.length>350
      || !/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(url.hostname) || /\.(local|internal|localhost|test|invalid|example)$/i.test(url.hostname))return null;
    // Never retain credentials, session tokens, tracking or search parameters.
    url.search="";url.hash="";
    return url.toString();
  } catch {return null;}
}
export function recordDeedReview(sale:SaleEvidence,draft:DeedReviewDraft):DeedReview|null {
  const key=evidenceKey(sale), source=cleanEvidenceUrl(draft.source), instrument=draft.instrument.trim();
  if(!key || !sale.county || !source || !/^[a-z0-9][a-z0-9 .\/-]{0,79}$/i.test(instrument)
    || ![draft.parcelMatched,draft.dateMatched,draft.priceMatched,draft.namedBusinessMatched,draft.saleTransferMatched].every(v=>v===true))return null;
  return {evidence_key:key,county:countyKey(sale.county),instrument,source};
}
export function checkedTransferCount(evidence:SaleEvidence[],reviews:Record<string,DeedReview>):number {
  const keys=new Set(evidence.map(evidenceKey).filter(Boolean));
  // Multiple parcels listed under the same deed instrument are one transfer.
  return new Set(Object.values(reviews).filter(review=>keys.has(review.evidence_key))
    .map(review=>JSON.stringify([review.county,review.instrument.replace(/[^a-z0-9]/gi,"").toLowerCase()]))).size;
}
