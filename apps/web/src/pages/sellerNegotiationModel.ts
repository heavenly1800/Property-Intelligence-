export type SellerProceedsInputs = {
  sellerPrice: number | null | undefined;
  commissionPercent: string;
  sellerClosingCosts: string;
  mortgagePayoff: string;
  otherLienPayoff: string;
};
function enteredAmount(value:string, maximum:number) {
  if(value.trim()==="")return null;
  const n=Number(value);
  return Number.isFinite(n)&&n>=0&&n<=maximum?n:null;
}
export function calculateSellerProceeds(input:SellerProceedsInputs) {
  const sellerPrice=input.sellerPrice;
  const validPrice=typeof sellerPrice==="number"&&Number.isFinite(sellerPrice)&&sellerPrice>0&&sellerPrice<=1e9?sellerPrice:null;
  const commission=enteredAmount(input.commissionPercent,100);
  const costs=enteredAmount(input.sellerClosingCosts,1e9);
  const mortgage=enteredAmount(input.mortgagePayoff,1e9);
  const liens=enteredAmount(input.otherLienPayoff,1e9);
  const commissionDollars=commission!==null&&validPrice!==null?validPrice*commission/100:null;
  const beforePayoffs=validPrice!==null&&commissionDollars!==null&&costs!==null?validPrice-commissionDollars-costs:null;
  // Unknown debt is never treated as zero. An actual closing statement may
  // differ due to prorations, penalties, interest, taxes, and other charges.
  const net=beforePayoffs!==null&&mortgage!==null&&liens!==null?beforePayoffs-mortgage-liens:null;
  return {sellerPrice:validPrice,commissionDollars,beforePayoffs,net};
}

/** Illustrative amortization only: not a current servicer payoff or debt lookup. */
export function hypotheticalRemainingPrincipal(principal:string, ratePercent:string, termMonths:string, paymentsMade:string) {
  const amount=enteredAmount(principal,1e9), rate=enteredAmount(ratePercent,50), term=enteredAmount(termMonths,600), paid=enteredAmount(paymentsMade,600);
  if(amount===null||amount<=0||rate===null||term===null||term<1||!Number.isInteger(term)||paid===null||!Number.isInteger(paid)||paid>term)return null;
  const monthlyRate=rate/1200;
  const payment=monthlyRate===0?amount/term:amount*monthlyRate/(-Math.expm1(-term*Math.log1p(monthlyRate)));
  const remaining=paid===term?0:monthlyRate===0?amount*(term-paid)/term:payment*(-Math.expm1(-(term-paid)*Math.log1p(monthlyRate)))/monthlyRate;
  if(!Number.isFinite(remaining)||!Number.isFinite(payment))return null;
  return {monthlyPrincipalAndInterest:payment,remainingPrincipal:Math.max(0,remaining)};
}
export function recorderResearchLink(county?:string|null,state?:string|null) {
  const countyName=county?.trim()??"", stateCode=state?.trim().toUpperCase()??"";
  if(!/^[\p{L} .'-]{1,100}$/u.test(countyName)||!(/^[A-Z]{2}$/.test(stateCode)))return null;
  const countyLabel = countyName.replace(/ County$/i, "");
  if (stateCode === "OH" && countyLabel.toLowerCase() === "lucas") return "https://www.lucascountyohioauditor.gov/areis";
  return "https://www.google.com/search?"+new URLSearchParams({q:countyLabel+" County "+stateCode+" official recorder register of deeds recorded property deeds liens"});
}
export type SellerEvidence = {
  representation:{status:"owner_listed"|"agent_represented"|"unknown";basis:string};
  latest_reported_sale:{date:string;price:number;basis:string}|null;
  county:string|null;
  listing_cache_fetched_at:string|null;
  property_cache_fetched_at:string|null;
  current_owner_acquisition:null;
  original_recorded_loan:null;
  outstanding_payoff:null;
  lien_status:"unknown";
  live_requests:0;
  source:string;
};
export const sellerRepresentationLabels={owner_listed:"Owner-listed (source-reported)",agent_represented:"Agent/broker represented (source-reported)",unknown:"Unknown"};
