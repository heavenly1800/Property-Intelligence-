# Property Intelligence: discovery and underwriting next phase

## Outcome

Find opportunities without requiring a buyer to guess a rehabilitation budget or target assignment income before searching. Keep the evidence, risk and assumptions behind every result visible. The existing private staging release process, authorization and provider budget remain unchanged.

## 1. Discovery usability and preliminary economics

- Editable number inputs should stay blank while being edited, format thousands separators, retain decimal precision and enforce existing bounds.
- The minimum net-income target should be optional. Zero is the break-even calculation baseline, not a promised profit. Sort by conservative net-income potential at the preferred maximum seller discount (explicit hypothetical, not a prediction of acceptance) by default; central potential, risk-adjusted score and comp quality remain available. Losses, uncertain estimates and disqualifying transaction restrictions remain visible.
- Default to the automatically calculated property-specific screening allowance based on known floor area, bathroom count and the existing versioned national/high-desert underwriting rates. It is a hypothetical cosmetic scope, not a condition assessment, bid, or live local cost estimate. Keep the manual allowance in advanced settings; carry the exact allowance into the property detail and saved underwriting.
- Show comparable observations, dates, distances, price per square foot, inclusion/weight, excluded sales and unresolved condition. Existing comparable analysis is retained.
- Surface listing agent/brokerage contacts from authorized cached listing fields when present. A representative is not necessarily the property owner. Do not infer contact details or automatically email/call anyone.
- No additional provider or AI calls for these steps.

## 2. Evidence-based property condition and renovation

The application already includes protected photo/media analysis, a regional repair catalog, user-adjustable scope and an underwriting engine. Connect these to the discovery/property workspace rather than creating a second system.
- Allow authenticated authorized users to upload their own photos or use licensed listing photos; retain source, property ID and timestamp.
- Run image assessment only on explicit authorization, using the existing protected AI operation and an allowance/cost preview. Prevent repeated calls for unchanged media.
- Combine observable defects, listing remarks (when lawfully available), property facts and editable regional material/labor rates. Keep estimated quantities and confidence, photo attribution, cost ranges and contingency separate from unsupported conditions. Missing/hidden areas remain unknown; no inference of structural safety from a photo.
- Reprice as-is offer, resale estimate, investor exit and assignment income using the selected repair range. Make evidence and changes auditable and preserve prior saved analyses. Never present unverified resale proxies as confirmed ARV.

## 3. Listing hub and asset type coverage

- Build a private listing workspace, not an actual MLS. Support licensed listing feeds and user-authorized imports with provenance, dates, deduplication, and source links. Existing RentCast license/terms and any new data agreement determine display/retention rights.
- RentCast's documented residential coverage is strong, but it does not cover office/retail/industrial and other nonresidential commercial properties; land coverage varies and its documented listing schema does not include photos or narrative descriptions. A separate licensed commercial/mixed-use source and appropriate listing-photo rights are prerequisites, not features to claim as working without evidence.
- Expand residential types and vacant land in distinct provider queries with per-search request authorization and cache keys. Land requires parcel acreage/lot-size comparables, zoning/utilities/access and development constraints; never apply house rehab assumptions to vacant land. Commercial/mixed-use underwriting requires income/expense, occupancy, use, lease and cap-rate evidence. Distinct empty states for unsupported data.

## 4. Strategy-specific scores and pipeline

- Wholesale: net assignment spread after expenses, buyer margin, seller offer/negotiation range, transaction eligibility and evidence confidence.
- Flip and sell: net sale proceeds less acquisition, rehab, financing, holding and selling costs; downside return/time.
- Buy and hold: total cash required, operating income, debt service, reserves and long-term return.
- Buy, lightly renovate and rent: acquisition + light rehab, stabilization timeline, comparable rent estimates, vacancy, capex and ongoing cash flow.
- Use separate formulas and transparent confidence/readiness, not a fake all-purpose score. Lack of necessary evidence means unscored, not zero-risk.
- Buyer/investor workspace: authorized or opt-in contacts, buy boxes, capital/financing assumptions, price, location, property and strategy criteria; match each deal to those criteria. Track interest/consent and do not contact people automatically.
- Before implementing outreach or contract workflows, verify state-specific wholesale, licensing, disclosure, privacy and solicitation requirements.

## Sources and delivery guardrails

- [RentCast property listings schema](https://developers.rentcast.io/reference/property-listings-schema)
- [RentCast property record coverage](https://developers.rentcast.io/reference/property-data)
- [RentCast comparable/sale valuation](https://developers.rentcast.io/reference/property-valuation)
- [National Association of Realtors: MLS and online listings](https://www.nar.realtor/mls-online-listings)
- [Seed underwriting rate assumptions](../database/migrations/012_add_regional_repair_cost_engine.sql)

Keep all changes in an isolated feature branch and test against synthetic/cache fixtures. No live searches, paid upgrades, unsanctioned source scraping, widened preview visibility, or production deploys. Release to staging only after owner approval and required CI checks.
