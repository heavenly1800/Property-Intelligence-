import type { RecentSearch } from "./wholesaleSearchHistory";
export type RefreshStatus={eligible:boolean;reason:string|null;city:string;state:string;property_type:RecentSearch["propertyType"];
  previous_fetched:string;next_eligible_at:string;remaining:number;request_cost:1;sales_cached:boolean};
export function validRefreshStatus(value:unknown,criteria:RecentSearch):value is RefreshStatus {
  if(!value||typeof value!=="object")return false;
  const v=value as Partial<RefreshStatus>;
  return typeof v.eligible==="boolean"&&(v.reason===null||typeof v.reason==="string")&&
    typeof v.city==="string"&&v.city.trim().toLowerCase()===criteria.city.trim().toLowerCase()&&
    v.state===criteria.state.toUpperCase()&&v.property_type===criteria.propertyType&&
    typeof v.previous_fetched==="string"&&Number.isFinite(Date.parse(v.previous_fetched))&&
    typeof v.next_eligible_at==="string"&&Number.isFinite(Date.parse(v.next_eligible_at))&&
    typeof v.remaining==="number"&&Number.isInteger(v.remaining)&&v.remaining>=0&&v.remaining<=45&&
    v.request_cost===1&&typeof v.sales_cached==="boolean"&&(!v.eligible||v.remaining>=1&&v.reason===null);
}
export function refreshRequest(status:RefreshStatus,confirmed:boolean){
  if(!confirmed||!status.eligible||status.request_cost!==1||status.remaining<1)return null;
  return {city:status.city,state:status.state,property_type:status.property_type,
    previous_fetched:status.previous_fetched,confirm_one_request:true as const};
}
