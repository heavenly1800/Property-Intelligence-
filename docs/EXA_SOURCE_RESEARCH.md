# Independent sale-term source research (private pilot)

Property Intelligence already screens cached RentCast listings for financially
promising candidates. A missing auction/sale-method field cannot be treated as
proof that a listing is a regular sale. The Exa pilot is for finding links
that may help the owner investigate one of the priority pending listings.

## Scope and limits

- Owner role with validated organization only; a reviewer cannot use Exa or
  expand the existing RentCast allowance.
- User explicitly authorizes one search from a known cached listing; the
  backend constructs the query from the public listing address, not arbitrary
  prompts, CRM notes, names, or financial assumptions.
- One Lite request with at most eight results, including cached highlights.
  Lite serves cached contents only; no live fetch, separate contents request,
  full text, summaries, images, scraping, AI inference, or retries. An exact
  full address (including available unit and ZIP) must match the title and
  the same excerpt before a single short repair-related quote may be shown.
  Quotes are unverified, potentially stale claims, not repair estimates. At the published $4/1,000
  Lite-search price, 500 requests have an estimated search cost of $2. Check
  provider pricing before enabling. Use a dedicated free Starter key without
  a payment method and confirm permitted private pilot usage. Do not upgrade
  or enable automatic billing without authorization.
- Atomic database reservation, global 500/UTC month hard cap, separate from
  RentCast. On uncertainty, disabled feature, missing migration/key, or reservation
  failure, no outbound request. Requests are retained on provider failure.
- No Exa output is stored by the application in PostgreSQL or CRM; source
  links and limited quotes are transient UI results. Do not store/reuse source content contrary
  to license or terms.
- The title/URL and cached quote are only research leads, not a certification. Do not use it as
  proof of regular sale, current price, identity, assignability or active
  status. No automatic eligibility, price, repair or condition changes. Known/suspected auctions
  stay excluded. An authorized reviewer needs explicit, current sale terms
  from a permitted original source and the exact matching price.

## Deployment (staging only)

1. Review the additive migration 028 and test its privilege and cap checks.
2. Apply 028 to the private staging database after approval.
3. Deploy matching tested API and frontend staging commits. The feature can
   remain disabled safely without the migration or a key.
4. The account owner creates a dedicated Exa Starter key in their own account
   (verify current entitlements and terms). In Render staging enter it as the
   secret `EXA_API_KEY`, never commit it or put it in frontend settings. Enable
   `PI_EXA_SOURCE_RESEARCH=1` only after confirming the free account has no
   payment method/auto-upgrade or renewal.
5. On staging, check owner-only status and one explicitly authorized cached
   listing lookup. Confirm one Exa reservation, no RentCast reservation, and
   unchanged auction eligibility; test denial for a viewer. Disable via
   `PI_EXA_SOURCE_RESEARCH=0` if necessary.

Sources: [Exa Search API](https://exa.ai/docs/search/quickstart),
[Exa Contents API](https://exa.ai/docs/contents/quickstart),
[pricing](https://exa.ai/pricing/).

## Longer-term licensed MLS integration

Once the prototype and workflows are validated, seek commercial analytics
rights to specific listing data, beginning with a target market. Confirm
coverage and actual sale-condition, remarks, current price, status, agent
and photo entitlements. Request RESO Web API credentials or an approved
aggregator connection; match exact MLS identity, address/unit and current
price/status; record provenance and expiry; conflict and unavailable evidence
must remain unverified. Maintain independent authorization/cost limits. Do
not ingest consumer IDX websites as a substitute for a data license.

[RESO Web API](https://www.reso.org/reso-web-api/) and
[MLS Now data-use rules](https://support.mlsnow.com/hc/en-us/articles/47636580516251-MLS-Now-Rules-Section-7-Data-Use-Authorized-Access).
