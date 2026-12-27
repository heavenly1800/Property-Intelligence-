# Intentional listing-page refresh

Remain off until migration 029 is independently approved and verified.
`PI_WHOLESALE_LISTING_REFRESH=1` is an additional backend feature flag, off
by default. The scanner live checkbox stays disabled for cached markets.
Only an authenticated organization owner with the existing unlimited
personal allowance (`remaining=-1`) can request refresh. The partner's
one-use allowance is never consumed, restored or increased.

The owner saves a watchlist, checks cached changes to record the current baseline, checks refresh eligibility (free) and deliberately
confirms exactly one RentCast active-listing page request, matching the exact
canonical city/state/type and prior cache version. The seven-day cooldown,
shared 45-request cap and global live-enabled setting apply. Sold-comparison
pages are never refreshed. If the cached page changes since the recorded baseline, the UI requires another free cache check before refreshing. Navigation, watchlist checks, opening criteria and
canceling confirmation cause no provider request.

Migration 029 adds service-role-only RPCs, protected version-specific claims
and an immutable prior-page archive. Existing first-search INSERT and SELECT
privileges stay intact; direct service-role cache updates are revoked.
Reservation locks the same budget row as the existing initial-search RPC,
rechecks membership, personal unlimited approval, exact query, exact previous
timestamp, minimum age, global policy and duplicate claim within one
transaction. A successful claim consumes one shared reservation and returns
a UUID; no network before the reservation is confirmed. The one GET rejects
redirects, uses a bounded response, and rejects malformed payloads. A valid
empty page is possible and not proof of a sale. Completion locks the claim
and original cached row, archives the precise prior page, conditionally
promotes the new page, and marks completion in one transaction. Any failure
keeps the original page and retained reservation; if completion response is
lost, the app reports uncertainty and advises checking the stored page, not
retrying. No automatic refunds, repeat reservations, deletion or renewal.
Operational recovery would require separately reviewed and authorized action.

The current 45-request shared cap is not a newly recurring credit budget.
Watchlist comparisons remain based on source snapshot evidence (missing from a
page is not sold). Repeated cache checks are free and the user may check the
new page after an intentional refresh. Existing underwriting snapshot
validation can require a free cached rescan before saving an older analysis.

## Release dependencies
- Review migration 029 and wait for its disposable PostgreSQL CI rehearsal
  and two-session duplicate/shared-cap concurrency checks to pass. No hosted
  database migration, real provider request, deployment or charge is needed
  for development tests.
- Independently approve applying migration 029 to the private staging
  database, including cache-update privilege tightening. Verify existing
  cached search and initial-search behavior.
- Deploy API/frontend with the extra flag off and verify read-only operation.
  Separate owner approval and verified provider quota/terms are required
  before enabling paid refresh. Never perform a paid smoke test automatically.
  The owner can choose the first actual paid refresh with the deliberate UI.
