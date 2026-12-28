import type { Deal, RepairEstimateEvidence, UnderwritingDraft, UnderwritingResult } from "./wholesaleAnalysisModel.ts";
import { validIsoDay } from "./wholesaleCacheInventory.ts";

export const repairAmount = (value:unknown):number|null => typeof value==="number"&&Number.isFinite(value)&&value>=0?value:null;
const format = (value:number|null) => value===null?"Unknown":new Intl.NumberFormat("en-US",{style:"currency",currency:"USD",maximumFractionDigits:0}).format(value);
const fieldNames:Record<string,string>={description:"Description",listingDescription:"Listing description",remarks:"Remarks"};
const fieldLabel=(value:string)=>Object.hasOwn(fieldNames,value)?fieldNames[value]:"Source field not identified";
export const claimSourceLabel=(value:unknown)=>typeof value==="string"&&value.startsWith("listing ")?value==="listing area field"?"Listing area field":fieldLabel(value.slice(8)):"Source field not identified";
const geoLabels:Record<string,string>={
  "city and ZIP":"City and ZIP matched",
  "city and state":"City matched",
  "county and state":"County / regional match",
  "statewide":"Statewide rates; city rates not recorded",
  "national fallback; local rates unavailable":"National fallback; local rates unavailable",
};

/** Render cached facts and existing model evidence, never fill in a missing, unpriced
 * or unquantified scope from the amount or from marketing descriptions. */
export function repairEvidenceSummary(evidence:RepairEstimateEvidence|undefined,screenedAllowance:unknown) {
  const total=repairAmount(screenedAllowance);
  if(!evidence)return {coverage:"Repair evidence details unavailable",source:"Cost source not recorded",date:"Unknown",descriptionFields:[] as string[],pricedCount:null,pendingCount:null,requiresReview:true,total};
  const claims=Array.isArray(evidence.listing_repair_claims)?evidence.listing_repair_claims:undefined;
  const pending=Array.isArray(evidence.unpriced_or_unquantified_claims)?evidence.unpriced_or_unquantified_claims:undefined;
  const pricedCount=claims===undefined?null:claims.filter(item=>repairAmount(item.estimated_allowance)!==null).length;
  const pendingCount=pending===undefined?null:new Set(pending.map(item=>JSON.stringify([item.category,item.observation,item.reason]))).size;
  const descriptionFields=Array.isArray(evidence.description_fields)?[...new Set(evidence.description_fields.filter(field=>typeof field==="string"&&Object.hasOwn(fieldNames,field)).map(fieldLabel))]:[];
  const coverage=evidence.description_available===false?"No listing description supplied":
    evidence.description_available!==true?"Listing-description coverage unknown":
    claims===undefined||pending===undefined?"Listing description supplied; claim details unavailable":
    claims.length===0&&pending.length===0?"Listing description has no identified repair claims":
    `Listing-described work: ${pricedCount} priced claim${pricedCount===1?"":"s"}, ${pendingCount} scope/rate check${pendingCount===1?"":"s"}`;
  const match=evidence.rate_profile_match??"";
  const geography=Object.hasOwn(geoLabels,match)?geoLabels[match]:"Location match not recorded";
  const rateSource=typeof evidence.rate_source==="string"?evidence.rate_source:"";
  const sourceKind=rateSource.startsWith("saved organization labor-and-material allowances")?"Saved organization rates":
    rateSource.startsWith("versioned built-in labor-and-material seed allowances")?"Built-in planning rates (not local quotes)":"Rate origin not recorded";
  return {coverage,source:`${geography} · ${sourceKind}`,date:validIsoDay(evidence.effective_date)??"Unknown",descriptionFields,pricedCount,pendingCount,
    requiresReview:evidence.description_available!==true||!claims?.length||pendingCount!==0||claims.some(item=>repairAmount(item.estimated_allowance)===null||repairAmount(item.quantity)===null)||evidence.scope_verification_required===true,total};
}

export function repairBreakdown(evidence:RepairEstimateEvidence,screenedAllowance:unknown) {
  const base=repairAmount(evidence.planning_allowance),extra=repairAmount(evidence.additional_allowance),reserve=repairAmount(evidence.repair_contingency_cost),total=repairAmount(screenedAllowance);
  const subtotal=base!==null&&extra!==null&&reserve!==null?base+extra+reserve:null;
  // Backend rounds up to the nearest $500, but clips extreme unsupported estimates.
  // Do not silently force a total to reconcile or invent a missing line item.
  const delta=subtotal!==null&&total!==null?total-subtotal:null;
  return {base,extra,reserve,total,listedClaimTotal:repairAmount(evidence.description_priced_allowance),
    reserveRate:repairAmount(evidence.repair_contingency_rate)!==null&&evidence.repair_contingency_rate!<=1?evidence.repair_contingency_rate!:null,
    rounding:delta!==null&&delta>=-.02&&delta<500.02?Math.max(0,delta):null,
    inconsistent:delta!==null&&(delta<-.02||delta>=500.02)};
}

export function repairClaimPresentation(item:NonNullable<RepairEstimateEvidence["listing_repair_claims"]>[number]){
  const estimate=repairAmount(item.estimated_allowance),quantity=repairAmount(item.quantity),extra=repairAmount(item.additional_allowance);
  const unit=typeof item.quantity_unit==="string"&&item.quantity_unit.trim()?item.quantity_unit:null;
  const low=repairAmount(item.unit_rate_low),high=repairAmount(item.unit_rate_high);
  const quantityUnit=unit==="per item"?(quantity===1?"item":"items"):unit==="square foot"?(quantity===1?"square foot":"square feet"):unit==="linear foot"?(quantity===1?"linear foot":"linear feet"):unit;
  const rateUnit=unit==="per item"?"item":unit??"catalog unit (specific unit not recorded)";
  return {
    source:claimSourceLabel(item.source),estimate:estimate===null?"Quote needed; no matching price":format(estimate),
    quantity:quantity!==null&&unit?`Reported quantity: ${quantity.toLocaleString("en-US")} ${quantityUnit}`:
      quantity!==null?"Reported quantity has no unit; verify extent":estimate===null?"Quantity/extent not established":"Minimum-job allowance only; extent not stated",
    added:estimate===null?"Not priced; do not treat as zero cost":extra===null?"Incremental amount not recorded":extra===0?"Already included in general budget":`${format(extra)} added beyond general budget`,
    unitRate:low!==null&&high!==null&&low<=high?`${format(low)}–${format(high)} combined labor/material per ${rateUnit}`:null,
  };
}

/** Central is the shown middle scenario. Saved overrides intentionally do not
 * encode whether they came from photos or typed input, so keep origin unknown. */
export function activeRepairBudget(row:Deal,draft:UnderwritingDraft,result:UnderwritingResult|null){
  const central=result?.scenarios?.central;
  const basis=central?.rehab_basis;
  const amount=repairAmount(central?.rehab_cost);
  const original=repairAmount(row.rehab_assumption??row.rehab_scenarios?.central);
  const originalMatch=basis==="bundled_assumption"&&amount!==null&&amount===original&&amount===draft.rehab_allowance&&!!row.rehab_estimate_evidence;
  let label="Current repair calculation unavailable",detail="The original screening evidence, if available, is shown separately.";
  if(basis==="manual_override"){label="Entered or applied repair amount";detail="The active amount overrides the earlier budget. A saved override alone does not establish whether it came from photos or typed input; review that evidence separately.";}
  else if(basis==="itemized_scope"){label="Itemized repair list";detail="The active amount comes from the saved repair scope. Recorded sources and amounts are assumptions unless independently checked.";}
  else if(basis==="bundled_assumption"){label=originalMatch?"Matches original screening allowance":"General repair budget";
    detail=originalMatch?"The modeled amount matches the original estimate; that does not verify the property condition or the costs.":"Uses the current general repair budget. It may differ from the original listing-based estimate.";}
  return {amount,original,originalMatch,label,detail,basis,
    otherScenarioBasis:!!central&&Object.values(result?.scenarios??{}).some(scenario=>scenario.rehab_basis!==basis)};
}
