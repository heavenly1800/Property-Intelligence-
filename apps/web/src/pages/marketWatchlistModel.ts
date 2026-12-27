import type { RecentSearch } from "./wholesaleSearchHistory";
import { rememberSearch } from "./wholesaleSearchHistory.ts";

const MAX_WATCHLISTS = 10;
const MAX_ROWS = 500;
const MAX_CHANGES = 100;
const MAX_ABSENT = 500;
export const staleAfterDays = 7;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const day = /^\d{4}-\d{2}-\d{2}$/;
const types = ["Single Family","Condo","Townhouse","Manufactured","Multi-Family","Apartment","Land"];
export type WatchRow = { id: string; address: string; price: number | null; listed_on: string | null;
  last_seen_on: string | null; source_status: "active" | "not confirmed active"; availability_review?: "unavailable" | "needs check" };
export type WatchSnapshot = { city: string; state: string; property_type: string; fetched_at: string;
  rows: WatchRow[]; source_row_count: number; skipped_rows: number; page_limit_reached: boolean; sales_cached: boolean };
export type Change = { kind: "new" | "price" | "possible_relist" | "reappeared" | "removed"; id: string;
  address: string; previousPrice: number | null; currentPrice: number | null };
export type Watchlist = { criteria: RecentSearch; snapshot: WatchSnapshot | null; absent: string[];
  changes: Change[]; changeCount: number; previousFetchedAt: string | null; lastCheckedAt: string | null;
  message: string; };
type StorageLike = Pick<Storage,"getItem"|"setItem">;
const time = (s: unknown): s is string => typeof s === "string" && /^\d{4}-\d{2}-\d{2}T/.test(s) && Number.isFinite(Date.parse(s));
const price = (v: unknown): v is number | null => v === null || typeof v === "number" && Number.isFinite(v) && v > 0 && v <= 100_000_000;
const dateOrNull = (v: unknown): v is string | null => v === null || typeof v === "string" && day.test(v) && Number.isFinite(Date.parse(v));
const id = (v: unknown): v is string => typeof v === "string" && uuid.test(v);
const label = (v: unknown): v is string => typeof v === "string" && v.trim().length > 0 && v.length <= 300;
const count = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= MAX_ROWS;
export const watchlistKey = (user?: string | null, org?: string | null) =>
  user && org ? "pi:saved-market-watchlists:v1:" + JSON.stringify([user,org]) : null;
export const watchlistId = (c: RecentSearch) => JSON.stringify([c.city.trim().toLowerCase(),c.state.trim().toUpperCase(),c.propertyType,c.minimum,c.maximum,c.target ?? null]);
export function newWatchlist(criteria: RecentSearch): Watchlist | null {
  const valid = rememberSearch([],criteria)[0];
  return valid ? {criteria:valid,snapshot:null,absent:[],changes:[],changeCount:0,previousFetchedAt:null,lastCheckedAt:null,message:"Not checked yet."} : null;
}
export function saveWatchlist(existing: Watchlist[], criteria: RecentSearch): Watchlist[] {
  const fresh = newWatchlist(criteria);
  if (!fresh || existing.length >= MAX_WATCHLISTS || existing.some(w=>watchlistId(w.criteria)===watchlistId(fresh.criteria))) return existing;
  return [fresh,...existing];
}
export const watchlistLimit = MAX_WATCHLISTS;

function validRow(value: unknown): value is WatchRow {
  if (!value || typeof value !== "object") return false;
  const r=value as Partial<WatchRow>;
  return id(r.id)&&label(r.address)&&price(r.price)&&dateOrNull(r.listed_on)&&dateOrNull(r.last_seen_on)&&
    (r.source_status==="active"||r.source_status==="not confirmed active")&&
    (r.availability_review===undefined||r.availability_review==="unavailable"||r.availability_review==="needs check");
}
export function validSnapshot(value: unknown, criteria: RecentSearch): value is WatchSnapshot {
  if (!value || typeof value !== "object") return false;
  const s=value as Partial<WatchSnapshot>;
  return typeof s.city==="string"&&s.city.trim().toLowerCase()===criteria.city.trim().toLowerCase()&&
    s.state===criteria.state.toUpperCase()&&s.property_type===criteria.propertyType&&types.includes(s.property_type)&&time(s.fetched_at)&&
    Array.isArray(s.rows)&&s.rows.length<=MAX_ROWS&&s.rows.every(validRow)&&new Set(s.rows.map(r=>r.id)).size===s.rows.length&&
    count(s.source_row_count)&&s.source_row_count>=s.rows.length&&count(s.skipped_rows)&&s.skipped_rows<=s.source_row_count&&
    typeof s.page_limit_reached==="boolean"&&typeof s.sales_cached==="boolean";
}
function validChange(value: unknown): value is Change {
  if (!value || typeof value !== "object") return false;
  const c=value as Partial<Change>;
  return id(c.id)&&label(c.address)&&price(c.previousPrice)&&price(c.currentPrice)&&
    ["new","price","possible_relist","reappeared","removed"].includes(c.kind??"");
}
export function readWatchlists(storage: StorageLike | null, key: string | null): Watchlist[] {
  if (!storage||!key) return [];
  try {
    const raw: unknown=JSON.parse(storage.getItem(key)??"[]");
    if (!Array.isArray(raw)) return [];
    const rows: Watchlist[]=[];
    const seen=new Set<string>();
    for (const value of raw.slice(0,MAX_WATCHLISTS)) {
      if (!value||typeof value!=="object") continue;
      const initial=newWatchlist(value.criteria);
      if (!initial) continue;
      const k=watchlistId(initial.criteria);
      if (seen.has(k)) continue;
      seen.add(k);
      if (validSnapshot(value.snapshot,initial.criteria)) {
        initial.snapshot=value.snapshot;
        initial.absent=Array.isArray(value.absent)?[...new Set<string>(value.absent.filter(id))].slice(0,MAX_ABSENT):[];
        initial.changes=Array.isArray(value.changes)?value.changes.filter(validChange).slice(0,MAX_CHANGES):[];
        initial.changeCount=typeof value.changeCount==="number"&&Number.isInteger(value.changeCount)&&value.changeCount>=initial.changes.length&&value.changeCount<=MAX_ROWS*3 ? value.changeCount:initial.changes.length;
        initial.previousFetchedAt=time(value.previousFetchedAt)?value.previousFetchedAt:null;
        initial.lastCheckedAt=time(value.lastCheckedAt)?value.lastCheckedAt:null;
        initial.message=typeof value.message==="string"?value.message.slice(0,250):"Stored checkpoint.";
      }
      rows.push(initial);
    }
    return rows;
  } catch { return []; }
}
export function writeWatchlists(storage: StorageLike | null,key: string | null,watchlists: Watchlist[]) {
  if (!storage||!key) return false;
  try { storage.setItem(key,JSON.stringify(watchlists.slice(0,MAX_WATCHLISTS)));return true; }
  catch { return false; }
}
export const withinBudget=(p:number|null,c:RecentSearch)=>p!==null&&p>=c.minimum&&p<=c.maximum;
export function staleDate(value:string|null,now=Date.now()) {
  if (!value||!Number.isFinite(Date.parse(value))) return "unknown";
  const age=now-Date.parse(value);
  return age< -5*60*1000 ? "unknown" : age>staleAfterDays*86400000 ? "stale" : "recent";
}
/** Improve only from a strictly newer cache timestamp, not repeated reads of
 * the same stored page. Compare all observed IDs before applying price criteria. */
export function compareWatchlist(w: Watchlist, next: WatchSnapshot, now = Date.now()): Watchlist {
  if (!validSnapshot(next,w.criteria)||Date.parse(next.fetched_at)>now+5*60*1000)
    throw new Error("Snapshot invalid or outside this watchlist. Previous checkpoint kept.");
  const checkedAt=new Date(now).toISOString();
  if (!w.snapshot) return {...w,snapshot:next,lastCheckedAt:checkedAt,message:"Baseline saved. A newer cached page is needed to identify changes."};
  if (next.city!==w.snapshot.city) throw new Error("Cached city spelling changed to a different query. Previous checkpoint kept; no changes inferred.");
  const a=Date.parse(w.snapshot.fetched_at),b=Date.parse(next.fetched_at);
  if (b<a) throw new Error("An older cached page was returned. Previous checkpoint kept.");
  if (b===a) {
    // Independent availability reviews can change without a paid cache refresh.
    // Update only that separate signal; never infer a property or price change.
    const reviews=new Map(next.rows.map(r=>[r.id,r.availability_review]));
    return {...w,snapshot:{...w.snapshot,rows:w.snapshot.rows.map(row=>reviews.has(row.id)?{...row,availability_review:reviews.get(row.id)}:row)},lastCheckedAt:checkedAt,message:"Same cached page. Independent availability checks updated; no newer listing data to compare."};
  }
  const previous=new Map(w.snapshot.rows.map(r=>[r.id,r]));
  const current=new Map(next.rows.map(r=>[r.id,r]));
  const absent=new Set(w.absent);
  const changes: Change[]=[];
  const add=(kind:Change["kind"],before:WatchRow|undefined,after:WatchRow|undefined)=>{
    const r=after??before!;
    changes.push({kind,id:r.id,address:r.address,previousPrice:before?.price??null,currentPrice:after?.price??null});
  };
  for (const row of next.rows) {
    const before=previous.get(row.id);
    const hadBeenAbsent=absent.delete(row.id);
    const relevant=withinBudget(row.price,w.criteria)||withinBudget(before?.price??null,w.criteria);
    if (!relevant) continue;
    if (!before) add(hadBeenAbsent?"reappeared":"new",undefined,row);
    else {
      if (row.price!==null&&before.price!==null&&row.price!==before.price) add("price",before,row);
      if (row.listed_on&&before.listed_on&&row.listed_on>before.listed_on) add("possible_relist",before,row);
    }
  }
  // Missing/ambiguous identities in the newer page could be the old property:
  // do not infer disappearance when known record parsing failed.
  if (next.skipped_rows!==0) {
    for (const row of w.snapshot.rows) if (!current.has(row.id)) absent.delete(row.id);
  } else {
    for (const row of w.snapshot.rows) if (!current.has(row.id)) {
      absent.add(row.id);
      if (withinBudget(row.price,w.criteria)) add("removed",row,undefined);
    }
  }
  return {...w,snapshot:next,lastCheckedAt:checkedAt,previousFetchedAt:w.snapshot.fetched_at,
    absent:[...absent].slice(-MAX_ABSENT),changes:changes.slice(0,MAX_CHANGES),changeCount:changes.length,
    message:next.skipped_rows?"Newer page compared; missing-record notices withheld because some rows were unusable.":"Newer cached page compared."};
}
