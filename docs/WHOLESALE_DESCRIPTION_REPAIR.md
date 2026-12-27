# Description-informed repair screening

Automatic repair budgeting considers the description, listingDescription and remarks fields when provided by the cached property-data source. Many records do not include descriptions. It does not call a listing website, AI model, Exa, or the live property provider for additional text or images.

- Explicit actionable claims about specific repair components are recorded with the originating listing field, a short matched phrase, reported quantity and unit when applicable, and the estimate basis. A missing quantity receives only the rate catalog's minimum-job allowance, not a fabricated whole-project quote.
- A claim such as “paint and carpet stretching needed” does not become a carpet replacement claim. Without a matching stretching rate, it is unpriced and requires a quote. A statement that the roof was recently replaced does not add roof replacement. Speculative, negated and optional work is not treated as required work.
- The default hypothetical cosmetic-refresh planning allowance based on reported size and bathrooms is retained because marketing claims are not inspections. Claimed additional work is added only where not already covered by that allowance; even “renovated” does not prove that a repair can be removed. The named claim estimate is separately displayed, so a user who independently verifies condition and scope can adjust the editable rehab assumption.
- Serious unquantified or unsupported work is flagged for verification/controller review, not priced as a cosmetic project or declared finished. Hidden conditions, permits, contractor quotes and physical inspection remain necessary.

## Rate source

The scan loads existing organization-scoped repair-rate profiles and items once using the authenticated request database client. A matching valid city/ZIP, city/state, county/state or statewide profile takes priority, with its stored effective date/source note. These are saved labor-and-material allowances, not a verified live contractor database. A national profile is explicitly labeled national fallback; local rates unavailable. If a complete matching stored catalog is unavailable, the built-in July 2026 migration 012 seed allowances are used: San Bernardino County (California) where applicable, otherwise national estimates. No new rates are invented for other cities. Manual repair budget mode is unchanged.

The automatic total is the planning allowance plus additional modeled claim-specific work and repair-specific contingency, rounded safely for the existing solver. The buyer project contingency separately applies to the entered buyer expense assumptions, including the repair allowance (which may already include repair-specific contingency).

The server returns an opaque repair catalog revision in the scan's underwriting inputs. New automatic-repair saves revalidate the current catalog before reconstructing the original market snapshot; if rates changed or the scan used an older version, the user must rescan the existing cache. No live credits need to be used for that rescan.

## Independent-source research

The Exa pilot now requests cached highlights with the same single bounded owner-authorized lite search. Short repair-related excerpts are returned only when the full street, locality and ZIP match the source title and highlight; they can be stale, incomplete or unavailable. No extra contents requests or image retrieval. Such claims remain unverified and should not override the budget or verify condition automatically. Returned image links are neither a license nor evidence of provenance; obtain permission to use the actual listing images (or use owner-provided images) before uploading or authorizing analysis.
