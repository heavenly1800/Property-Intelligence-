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

## Intentional paid refresh — separately gated feature

The separate owner-initiated refresh feature remains disabled until migration
029 and configuration are independently approved and applied. See
[WHOLESALE_LISTING_REFRESH.md](WHOLESALE_LISTING_REFRESH.md). Checking a
watchlist never invokes a paid path.
