import { useEffect, useRef, useState } from "react";
import { useAuth } from "../context/AuthContext";
import { api } from "../lib/api";
import { usd } from "./wholesaleAnalysisModel";
import { browserHistoryStorage } from "./wholesaleSearchHistory";
import type { RecentSearch } from "./wholesaleSearchHistory";
import { compareWatchlist, newWatchlist, readWatchlists, saveWatchlist, staleDate, staleAfterDays,
  watchlistId, watchlistKey, watchlistLimit, withinBudget, writeWatchlists, validSnapshot } from "./marketWatchlistModel";
import type { Change, Watchlist } from "./marketWatchlistModel";
import ListingRefresh from "./ListingRefresh";

const changeLabels: Record<Change["kind"], string> = {
  new: "New to cached page", price: "Reported price changed", possible_relist: "Possible relisting (source listed date changed)",
  reappeared: "Reappeared on cached page (possible relisting)", removed: "Removed from cached snapshot",
};
function criteriaLabel(c: RecentSearch) {
  return `${c.city}, ${c.state} · ${c.propertyType} · ${c.minimum>0?usd(c.minimum)+"–":"Up to "}${usd(c.maximum)}${c.target!==undefined?" · Profit goal "+(c.target>0?usd(c.target):"any positive"):""}`;
}
function dateLabel(date: string | null) {
  return date ? new Date(date).toLocaleString() : "Not checked";
}
function WatchlistCard({ watch, disabled, running, load, check, onAttemptComplete }: {
  watch: Watchlist; disabled: boolean; running: boolean; load:()=>void; check:()=>void; onAttemptComplete:()=>void;
}) {
  const s=watch.snapshot;
  const relevant=s?.rows.filter(r=>withinBudget(r.price,watch.criteria))??[];
  const oldCount=relevant.filter(r=>staleDate(r.last_seen_on)==="stale").length;
  const unknownCount=relevant.filter(r=>staleDate(r.last_seen_on)==="unknown").length;
  const unconfirmedCount=relevant.filter(r=>r.source_status!=="active").length;
  const unavailable=relevant.filter(row=>row.availability_review==="unavailable");
  const needsCheck=relevant.filter(row=>row.availability_review==="needs check").length;
  return <article className="scanner-card">
    <h3>{criteriaLabel(watch.criteria)}</h3>
    <p className="scanner-muted" role="status">{watch.message}</p>
    <div className="scanner-card-actions">
      <button type="button" className="wholesale-button" disabled={disabled} onClick={load}>Load search criteria</button>
      <button type="button" className="wholesale-button" disabled={disabled} onClick={check}>{running?"Checking cache…":"Check cached changes"}</button>
    </div>
    {s ? <ListingRefresh criteria={watch.criteria} snapshotCity={s.city} snapshotFetchedAt={s.fetched_at} disabled={disabled} onAttemptComplete={onAttemptComplete}/> : <p className="scanner-muted">Check cached changes first to save a baseline before any intentional refresh.</p>}
    {s && <>
      <p><strong>Cached page:</strong> {dateLabel(s.fetched_at)} · {staleDate(s.fetched_at)==="stale"?"Stale (older than "+staleAfterDays+" days)":staleDate(s.fetched_at)==="unknown"?"Freshness unknown":"Recently fetched, not live verified"}.</p>
      <p>{s.source_row_count} source records · {relevant.length} observed prices in your range · {oldCount} last-seen dates older than {staleAfterDays} days · {unknownCount} unknown last-seen dates. {unconfirmedCount} do not have an active status reported in this page; none are live-verified.</p>
      {unavailable.length>0&&<details><summary>{unavailable.length} confirmed unavailable listings in this range</summary><ul>{unavailable.map(row=><li key={row.id}>{row.address}</li>)}</ul><p>Independent review or source history says these are unavailable. Do not pursue without confirming a relisting.</p></details>}
      {needsCheck>0&&<p className="wholesale-warning">{needsCheck} listing availability reviews need checking.</p>}
      {!s.sales_cached && <p className="scanner-muted">Sale-comparison page missing; listing changes can be reviewed, but this is not a deal or profit analysis.</p>}
      {s.page_limit_reached && <p className="scanner-muted">The cached page reached its 500-record limit. A property may move out of the page without being removed from the market.</p>}
      {s.skipped_rows>0 && <p className="scanner-muted">{s.skipped_rows} source records were unusable or conflicting; coverage is incomplete.</p>}
      {watch.previousFetchedAt && <details>
        <summary>{watch.changeCount} observed changes in last newer page comparison</summary>
        <p className="scanner-muted">Compared with {dateLabel(watch.previousFetchedAt)}. These are differences between source pages, not verified listing events. Missing from the page does not mean sold, withdrawn or unavailable. Prices are source-reported, not verified sale terms.</p>
        {watch.changeCount===0 ? <p>No qualifying changes between these pages.</p> : <ul>{watch.changes.map((change,i)=><li key={change.id+change.kind+i}>
          <strong>{changeLabels[change.kind]}</strong>: {change.address}{change.kind==="price" ? <> · {usd(change.previousPrice)} → {usd(change.currentPrice)}</> :
            change.kind==="removed" ? <> · last reported {usd(change.previousPrice)}</> : <> · reported {usd(change.currentPrice)}</>}
        </li>)}</ul>}
        {watch.changeCount>watch.changes.length && <p>Showing the first {watch.changes.length} changes.</p>}
      </details>}
      <p className="scanner-muted">Last cache check: {dateLabel(watch.lastCheckedAt)}</p>
    </>}
  </article>;
}
function WatchlistScope({ storageKey, current, disabled, load, onAttemptComplete }: {storageKey:string;current:RecentSearch;disabled:boolean;load:(c:RecentSearch)=>void;onAttemptComplete:()=>void}) {
  const [watchlists,setWatchlists]=useState(()=>readWatchlists(browserHistoryStorage(),storageKey));
  const [busy,setBusy]=useState<string|null>(null);
  const [feedback,setFeedback]=useState("");
  const [storageFailed,setStorageFailed]=useState(false);
  const mounted=useRef(true);
  useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;}},[]);
  useEffect(()=>{setStorageFailed(!writeWatchlists(browserHistoryStorage(),storageKey,watchlists));},[storageKey,watchlists]);
  const currentWatch=newWatchlist(current);
  const isSaved=currentWatch!==null&&watchlists.some(w=>watchlistId(w.criteria)===watchlistId(currentWatch.criteria));
  async function check(watch:Watchlist) {
    if (busy||disabled) return;
    const key=watchlistId(watch.criteria);
    const {city,state,propertyType}=watch.criteria;
    setBusy(key);setFeedback("");
    try {
      const values=new URLSearchParams({city:watch.snapshot?.city??city,state,property_type:propertyType});
      // This endpoint only reads the existing listing page. It has no
      // allow_live flag, paid provider call, or budget-claim path.
      const response=await api.get<unknown>("/wholesale-scanner/watchlist-snapshot?"+values.toString());
      if (!mounted.current) return;
      if (!validSnapshot(response,watch.criteria)) throw new Error("Cached snapshot did not match this saved market. Previous checkpoint kept.");
      const updated=compareWatchlist(watch,response);
      setWatchlists(items=>items.map(item=>watchlistId(item.criteria)===key?updated:item));
      setFeedback(updated.message);
    } catch (failure) {
      if (mounted.current) setFeedback(failure instanceof Error?failure.message:"Unable to check the stored page. Previous checkpoint kept.");
    } finally { if (mounted.current) setBusy(null); }
  }
  return <details className="wholesale-details">
    <summary>Saved market watchlists ({watchlists.length})</summary>
    <p>Save a market and asking-price range, then compare newer stored listing pages without using credits. Saved criteria stay in this browser for your account and workspace. Profit goals are saved for reopening the scanner; watchlist differences are price observations, not profit predictions.</p>
    <button type="button" className="wholesale-button" disabled={disabled||busy!==null||!currentWatch||isSaved||watchlists.length>=watchlistLimit}
      onClick={()=>{setWatchlists(items=>saveWatchlist(items,current));setFeedback("Watchlist saved. Check cached changes when ready.");}}>
      {isSaved?"Already saved":currentWatch?"Save watchlist for "+criteriaLabel(currentWatch.criteria):"Enter a city, state and maximum price to save a watchlist"}
    </button>
    {watchlists.length>=watchlistLimit&&<p className="scanner-muted">This browser can store up to {watchlistLimit} watchlists in this workspace.</p>}
    {storageFailed&&<p role="alert">Browser storage is unavailable or full. Changes are temporary until storage is available.</p>}
    {feedback&&<p role="status">{feedback}</p>}
    {watchlists.map(w=><WatchlistCard key={watchlistId(w.criteria)} watch={w} disabled={disabled||busy!==null} running={busy===watchlistId(w.criteria)}
      load={()=>load(w.criteria)} check={()=>void check(w)} onAttemptComplete={onAttemptComplete}/>)}
    <p className="scanner-muted">No automatic searches or fresh data purchases occur. Comparing the same stored page cannot detect market changes. Where separately enabled, an eligible owner can deliberately refresh one listing page above.</p>
  </details>;
}
export default function MarketWatchlists(props:{current:RecentSearch;disabled:boolean;load:(c:RecentSearch)=>void;onAttemptComplete:()=>void}) {
  const {session,organizationId}=useAuth();
  const key=watchlistKey(session?.user.id,organizationId);
  return key?<WatchlistScope key={key} storageKey={key} {...props}/>:null;
}
