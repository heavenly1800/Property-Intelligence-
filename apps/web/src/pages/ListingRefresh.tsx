import {useRef,useState} from "react";
import {useAuth} from "../context/AuthContext";
import {api} from "../lib/api";
import {refreshRequest,validRefreshStatus} from "./listingRefreshModel";
import type {RefreshStatus} from "./listingRefreshModel";
import type {RecentSearch} from "./wholesaleSearchHistory";

/** A separate paid action, never invoked through viewing or checking a watchlist. */
export default function ListingRefresh({criteria,snapshotCity,snapshotFetchedAt,disabled,onAttemptComplete}:{
  criteria:RecentSearch;snapshotCity:string;snapshotFetchedAt:string;disabled:boolean;onAttemptComplete:()=>void;
}){
  const {role}=useAuth();
  const [status,setStatus]=useState<RefreshStatus|null>(null);
  const [busy,setBusy]=useState(false);
  const [feedback,setFeedback]=useState("");
  const lock=useRef(false);
  if(role!=="owner")return null;
  async function preview(){
    if(lock.current||disabled)return;
    lock.current=true;setBusy(true);setStatus(null);setFeedback("");
    try{
      const query=new URLSearchParams({city:snapshotCity??criteria.city,state:criteria.state,property_type:criteria.propertyType});
      const value=await api.get<unknown>("/wholesale-scanner/listing-refresh-status?"+query.toString());
      if(!validRefreshStatus(value,criteria))throw new Error("Could not verify refresh eligibility. No paid request was sent.");
      setStatus(value);
    }catch(error){setFeedback(error instanceof Error?error.message:"Unable to check refresh eligibility.");}
    finally{lock.current=false;setBusy(false);}
  }
  const baselineMatches=status!==null&&Date.parse(status.previous_fetched)===Date.parse(snapshotFetchedAt)&&status.city===snapshotCity;
  async function confirmRefresh(){
    if(lock.current||disabled||!status?.eligible||!baselineMatches)return;
    const confirmed=window.confirm("Spend exactly ONE RentCast active-listing page request for "+status.city+", "+status.state+
      " ("+status.property_type+")? This will not refresh sold comparables. The request remains reserved if it fails, and there is no automatic retry.");
    const body=refreshRequest(status,confirmed);
    if(!body)return;
    lock.current=true;setBusy(true);setStatus(null);setFeedback("");
    try{
      const value=await api.post<{listing_count:number;requests_reserved:number;fetched_at:string}>("/wholesale-scanner/listing-refresh",body);
      if(value.requests_reserved!==1||!Number.isInteger(value.listing_count)||value.listing_count<0||value.listing_count>500||
        !Number.isFinite(Date.parse(value.fetched_at)))throw new Error("Refresh result could not be confirmed. Check the cached page.");
      setFeedback("Listing page refreshed ("+value.listing_count+" source records). One request reserved. Use Check cached changes to compare; sold comparables were not refreshed.");
    }catch(error){setFeedback(error instanceof Error?error.message:"Refresh could not be confirmed. Check the cached page; no automatic retry.");}
    finally{lock.current=false;setBusy(false);onAttemptComplete();}
  }
  return <details className="wholesale-details">
    <summary>Intentional listing refresh (optional, uses a credit)</summary>
    <p>Cached checks are free. This separate option can replace an existing listing page only when it is at least seven days old and your owner allowance permits it. The previous page is archived; sold records are not refreshed. Nothing runs automatically.</p>
    <button type="button" className="wholesale-button" disabled={disabled||busy} onClick={()=>void preview()}>{busy?"Checking or refreshing…":"Check refresh eligibility (free)"}</button>
    {status&&<div>
      <p>Exact market: {status.city}, {status.state} · {status.property_type}. Stored page: {new Date(status.previous_fetched).toLocaleString()}. Shared remaining requests: {status.remaining}.</p>
      {status.eligible&&baselineMatches?<button type="button" className="wholesale-button" disabled={disabled||busy} onClick={()=>void confirmRefresh()}>Refresh active listings (1 request)</button>:<p role="status">{status.eligible&&!baselineMatches?"The cached page changed since your checkpoint. Use Check cached changes first, then check refresh eligibility again.":status.reason??"Refresh unavailable."}</p>}
      {!status.sales_cached&&<p>Sale-comparison page is missing. This refresh will not add it.</p>}
    </div>}
    {feedback&&<p role="status">{feedback}</p>}
  </details>;
}
