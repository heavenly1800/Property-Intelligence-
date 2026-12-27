# Market watchlists — first cache-only phase

The saved-market watchlist is separate from recent searches. Up to ten explicit
criteria sets (city, state, property type, asking-price range, optional profit
goal) are stored in the current browser under the signed-in account + organization
key. No account-wide sync, hosted watchlist records, push alerts or background
jobs are included. If browser storage is unavailable, the panel clearly says its
state is temporary. Listing snapshots are bounded to the existing 500-record
query; the stored observations have only a stable property ID, formatted
listing address, reported price, listed/last-seen dates and conservative source
status. No agent contacts, owner details or credentials are returned or stored.

The protected `GET /wholesale-scanner/watchlist-snapshot` uses the same feature
switch and analysis permissions/partner allowance eligibility as cached market
searches. It reads only the exact existing listing page (using actual cached
city spelling; state and property type must match), and never calls the generic
live fetch or reservation code. It can report a listing page even if the
sale-record page is absent; it does not run underwriting or infer sale terms.
An incomplete/failed cache read preserves the user's prior checkpoint.

A first check sets a baseline. Subsequent reads compare only a strictly newer
cache fetch timestamp. Stable IDs are matched against all observed records
before applying the watchlist price range, so entering/leaving the price range
is a price change, not a fabricated appearance or disappearance. Labels are
**new to cached page**, **reported price changed**, **possible relisting**
(source-listed date advanced), **reappeared on cached page** (previously
observed but absent from an intermediate page), and **removed from cached
snapshot**. These are source-page observations, not reliable live listing
events. Being absent does not prove that a property sold or was withdrawn.
Malformed/conflicting records suppress disappearance notices and the one-page
500-record limit is disclosed. A watchlist price range is not verified full
asking price or profit eligibility. The optional profit goal is retained for
reopening the scanner but does not alter source-page comparisons. A seven-day
staleness caution describes both cache age and source last-seen dates, not
actual availability. The previously approved live-search controls are unchanged.

## Intentional paid refresh — proposed later, not implemented

The current provider cache and request-claim table are keyed by exact query,
and the existing SQL reservation RPC refuses an already-cached or already-
claimed query. A refresh cannot safely reuse that RPC by deleting claims or
rewriting cache rows. Until a separately approved, reviewed migration and
provider-credit confirmation, watchlists only compare whatever already exists.
Repeated checks of an unchanged cached page cannot discover new market activity.

A later refresh needs immutable, timestamped per-market snapshots with explicit
query versions; preserve all past cache rows and keep the existing scanner and
save-opportunity references stable. A read-only preflight should report exact
city/state/property type, current listing/sale-record age, maximum credits
(one for listing-only refresh; up to two if comparable data is also requested),
global remaining cap and personal remaining live-search allowance. Never
refresh implicitly through checking a watchlist, navigation, autofill, a
background schedule, or an unknown cache status. Do not offer it to an
ineligible account, or treat a cache read as a refresh.

The paid endpoint would need authenticated scope/permission checks, an explicit
user-confirmed request bound to the exact market/type, known snapshot version
and cost, and an idempotency key. In one database transaction, validate the
feature flag, global remaining allowance, personal allowance, exact expected
snapshot version, and concurrency lock per exact query; reserve the requested
credits and consume any restricted personal allowance atomically. Existing
budget policy and the partner's one-use allowance still apply; no bypass,
reassignment, or implicit renewal. An in-flight or already-completed duplicate
must reuse the same result or safely refuse before credits are claimed. Never
send external provider requests until reservation is confirmed. Store each
successful response with immutable provenance and only promote the new
checkpoint once its payload is validated. If a request fails, retain the
reserved credits per existing policy; show the failure and do not retry
automatically. If only one page succeeds, label the partial result and do not
pretend comparables or fresh deal estimates are complete.

Release only after staging database migration approval and tests for concurrent
requests, duplicate idempotency keys, stale preflight, authorization changes,
personal allowance exhaustion, global cap exhaustion, partial provider
failures, rejected malformed snapshots, and zero network traffic when checking
a watchlist or declining confirmation. Actual refresh cost and provider terms
must be verified and explicitly approved before enabling any paid request.
