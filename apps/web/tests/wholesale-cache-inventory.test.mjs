import test from "node:test";
import assert from "node:assert/strict";
import { completeCache, validCacheInventory, findCachedMarket, liveCacheAllowed, cacheDate } from "../src/pages/wholesaleCacheInventory.ts";
import { readFileSync } from "node:fs";
const complete={city:"Akron",state:"OH",property_type:"Single Family",listing_cached:true,sales_cached:true,listing_fetched:"2026-12-20T12:00:00Z",sales_fetched:"2026-12-20T12:00:00Z"};
const partial={...complete,property_type:"Condo",sales_cached:false,sales_fetched:null};
test("valid inventory accepts empty stored list, rejects missing/malformed status and preserves dates",()=>{
  assert.equal(validCacheInventory({markets:[]}),true);
  assert.equal(validCacheInventory({markets:[complete,partial]}),true);
  assert.equal(validCacheInventory({markets:[{...complete,listing_cached:"true"}]}),false);
  assert.equal(validCacheInventory({markets:[{...complete,property_type:"Other"}]}),false);
  assert.equal(validCacheInventory({markets:[{...complete,sales_cached:false,listing_cached:false}]}),false);
  assert.equal(validCacheInventory(null),false);
  assert.equal(cacheDate(complete.listing_fetched),"2026-12-20");
  assert.equal(cacheDate("bad"),"date unknown");
});
test("exact state and property type, case-insensitive city; no fictitious merged complete records",()=>{
  const rows=[complete,partial,{...complete,city:"AKRON",sales_cached:false}];
  assert.equal(findCachedMarket(rows," akron ","oh","Single Family"),complete);
  assert.equal(findCachedMarket(rows,"Akron","OH","Condo"),partial);
  assert.equal(findCachedMarket(rows,"Akron","CA","Single Family"),null);
  assert.equal(findCachedMarket(rows,"Akron","OH","Land"),null);
  assert.equal(completeCache(findCachedMarket(rows,"AKRON","OH","Single Family")),true);
  assert.equal(completeCache(partial),false);
});
test("live search enabled only after successful inventory check for uncached exact market",()=>{
  assert.equal(liveCacheAllowed(null,null,true),false);
  assert.equal(liveCacheAllowed([],null,false),false);
  assert.equal(liveCacheAllowed([complete],complete,true),false);
  assert.equal(liveCacheAllowed([partial],partial,true),false);
  assert.equal(liveCacheAllowed([],null,true),true);
});
test("actual scanner has a read-only dropdown, disables live on unknown cache, refreshes after live and canonicalizes cached spelling",()=>{
  const scanner=readFileSync(new URL("../src/pages/WholesaleScanner.tsx",import.meta.url),"utf8");
  assert.match(scanner,/api.get<unknown>\("\/wholesale-scanner\/cached-markets"\)/);
  assert.match(scanner,/personalRemaining !== 0 && cacheAllowsLive/);
  assert.match(scanner,/city: cachedMarket\?\.city \?\? city\.trim\(\)/);
  assert.match(scanner,/if \(liveMode\) \{ refreshCacheInventory\(\); await checkBudget\(\); \}/);
  assert.match(scanner,/Partial cache — live search blocked/);
  assert.match(scanner,/setAllowLive\(false\); setError\(""\); setFormRevision/);
});

test("listing recency is informational and unknown or old records need checking", async()=>{
  const {listingFreshness}=await import("../src/pages/wholesaleCacheInventory.ts");
  const now=Date.parse("2026-12-27T12:00:00Z");
  assert.equal(listingFreshness("2026-12-19T12:00:00Z",now).stale,true);
  assert.equal(listingFreshness("2026-12-25T12:00:00Z",now).stale,false);
  assert.equal(listingFreshness(null,now).stale,true);
  assert.equal(listingFreshness("2027-01-01",now).stale,true);
});
