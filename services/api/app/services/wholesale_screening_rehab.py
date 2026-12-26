"""Versioned, offline rehab allowances for initial single-family screening.

The unit rates are midpoints of the editable 2026-07-01 underwriting seed
in migration 012; they are not live quotes or evidence of actual condition.
The assumed scope is a hypothetical cosmetic refresh, not a photo inspection.
"""

from math import ceil

VERSION = "screening-cosmetic-2026.1"
DISCLAIMER = (
    "Hypothetical paint, flooring, kitchen and bath refresh allowance; actual condition, "
    "structural/mechanical work and permits unknown. Rates are editable 2026-07-01 "
    "underwriting assumptions, not live bids. Verify scope before relying on profit."
)


def estimate_screening_rehab(sqft, bathrooms, state, county):
    high_desert = state.upper() == "CA" and county.strip().lower().removesuffix(" county") == "san bernardino"
    # Paint and flooring quantity assume the reported floor area. The kitchen
    # allowances model 12 linear ft cabinets, 25 sq ft counters, 3 appliances.
    # Two fixtures per reported bath are a scenario, rather than observed damage.
    if high_desert:
        paint, floor, cabinets, counters, appliances, fixtures, cleaning, contingency = (
            3.75, 9.25, 567.5, 105, 1325, 1250, 900, .15
        )
        profile = "San Bernardino County underwriting assumptions"
    else:
        paint, floor, cabinets, counters, appliances, fixtures, cleaning, contingency = (
            3.25, 8, 500, 92.5, 1150, 1075, 750, .12
        )
        profile = "National underwriting fallback (local rates unavailable)"
    baths = max(1, min(20, bathrooms if bathrooms is not None else 1))
    central = (
        sqft * (paint + floor) + 12 * cabinets + 25 * counters
        + 3 * appliances + baths * 2 * fixtures + cleaning
    ) * (1 + contingency)
    # Keep the amount valid for the existing underwriting model. Never
    # silently imply that a missing scope means zero rehab.
    amount = ceil(min(99_975_000, central) / 500) * 500
    return amount, {
        "version": VERSION, "profile": profile, "effective_date": "2026-07-01",
        "basis": DISCLAIMER, "bathroom_count_assumed": bathrooms is None,
    }
