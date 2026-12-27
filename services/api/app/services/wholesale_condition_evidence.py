"""Conservative cached listing-claim condition tags. Never infer physical condition."""
import re
from app.services.wholesale_screening_rehab import repair_claims

FIELDS = ("description", "listingDescription", "remarks")
PATTERNS = {
    "repair": r"\b(?:fixer[ -]upper|needs (?:substantial |major |extensive )?(?:repairs?|rehab(?:ilitation)?|work|renovation)|requires (?:substantial |major |extensive )?(?:repairs?|rehab(?:ilitation)?|renovation)|fire damage|water damage|structural damage|condemned|tear[ -]down|handyman special)\b",
    "renovated": r"\b(?:fully renovated|recently renovated|completely remodeled|fully remodeled|newly renovated|newly remodeled|move[ -]in ready|turnkey condition|updated throughout|recently updated throughout)\b",
}
HEDGE = re.compile(r"\b(?:no|not|never|without|possible|potential|possibly|may|might|could|would|if|planned|plans?|proposed|before|after|future|prior|previous|formerly|nearby|neighboring|imagine|can be)\b", re.I)
# Conservative exclusions: a claim in the same short clause as uncertainty, negation,
# hypothetical renovation or references to other property is not positive evidence.
def listing_condition_evidence(listing):
    claims = []
    for field in FIELDS:
        value = listing.get(field)
        if not isinstance(value, str):
            continue
        for clause in re.split(r"[.;!?\n]+", value[:8000]):
            if HEDGE.search(clause):
                continue
            for kind, pattern in PATTERNS.items():
                for match in re.finditer(pattern, clause, re.I):
                    claim = {"kind": kind, "source": f"listing {field}", "observation": match.group()[:100]}
                    if claim not in claims:
                        claims.append(claim)
                    if len(claims) >= 12:
                        break
                if len(claims) >= 12:
                    break
            if len(claims) >= 12:
                break
        if len(claims) >= 12:
            break
    # Component-level actionable claims now also count as a listing-described
    # repair indicator. This does not price them, verify condition, or turn
    # seller marketing or optional redesign into a required repair.
    specific, unpriced, _ = repair_claims(listing, {})
    for item in [*specific, *unpriced]:
        claim = {"kind":"repair", "source":item["source"], "observation":item["observation"]}
        if claim not in claims and len(claims) < 12:
            claims.append(claim)
    kinds = {claim["kind"] for claim in claims}
    status = "mixed" if len(kinds) == 2 else next(iter(kinds), "unknown")
    return {"status": status, "claims": claims, "basis": "listing_claims_only"}
