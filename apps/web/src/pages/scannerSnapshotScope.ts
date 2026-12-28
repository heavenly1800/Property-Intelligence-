import { scanAssumptions, type ScannerAssumptions, type ScanResult } from "./wholesaleAnalysisModel.ts";
import { validSearchBounds, validSearchLocation } from "./wholesaleSearchHistory.ts";

const normalized = (value: string | undefined) => (value ?? "").trim().toLowerCase();
const sameNumber = (a: number | undefined,b: number | undefined) => a===b || (typeof a==="number"&&typeof b==="number"&&Math.abs(a-b)<1e-9);

/** Distinguish the last evaluated inventory from edits preparing another scan.
 * Narrowing already-screened asking prices is a local filter, but increasing
 * the ceiling cannot recover properties never returned by the prior scan. */
export function scannerSnapshotScope(result:ScanResult,applied:ScannerAssumptions,draft:ScannerAssumptions,draftCity:string,draftState:string,draftMin:number,appliedMin:number) {
  const propertyType=result.property_type??applied.property_type??"Single Family";
  const sameMarket=validSearchLocation(draftCity,draftState)&&normalized(result.city)===normalized(draftCity)&&normalized(result.state)===normalized(draftState);
  const sameType=propertyType===(draft.property_type??"Single Family");
  const sameScope=sameMarket&&sameType;
  const validBounds=validSearchBounds(draftMin,draft.max_price);
  const localBounds=sameScope&&validBounds;
  const next=scanAssumptions(draft);
  const keys=["holding","buy_rate","resale_rate","investor_margin","own_cost","target_fee","buyer_contingency_rate"] as const;
  const sameStrategy=(next.strategy?.mode??"investor_value")===(applied.strategy?.mode??"investor_value")&&
    (next.strategy?.mode!=="listed_assignment"||
      next.strategy.buyer_discount_unit===applied.strategy?.buyer_discount_unit&&sameNumber(next.strategy.buyer_discount,applied.strategy?.buyer_discount)&&
      sameNumber(next.strategy.max_seller_discount_rate,applied.strategy?.max_seller_discount_rate));
  const costsChanged=!sameStrategy||Boolean(next.auto_repair)!==Boolean(applied.auto_repair)||
    (!next.auto_repair&&!sameNumber(next.repair,applied.repair))||keys.some(key=>!sameNumber(next[key]??0,applied[key]??0));
  return {
    city:result.city??"",state:result.state??"",propertyType,sameScope,validBounds,costsChanged,
    expandedBudget:localBounds&&draft.max_price>applied.max_price,
    minimum:localBounds?draftMin:appliedMin,
    maximum:localBounds?Math.min(draft.max_price,applied.max_price):applied.max_price,
    appliedMaximum:applied.max_price,target:applied.target_fee,
  };
}
