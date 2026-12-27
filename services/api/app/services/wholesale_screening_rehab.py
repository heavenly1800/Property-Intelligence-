"""Description-informed, offline underwriting allowances (not repair quotes).

Use limited claims from already provided listing text. The screening budget
retains a cosmetic-refresh planning floor because a listing is not an inspection;
never treat an omitted repair or a seller's renovation claim as zero cost.
"""
import hashlib
import json
import math
import re
from dataclasses import dataclass
from datetime import date
from math import ceil

VERSION = "screening-listing-scope-2026.2"
SEED_DATE = "2026-07-01"
NATIONAL_PROFILE = "National underwriting fallback (local rates unavailable)"
REGIONAL_PROFILE = "San Bernardino County underwriting assumptions"

# Exact migration 012 labor + material allowance ranges and minimums, not
# independently collected prices. A stored organization catalog takes priority
# where its geographic match and rates are valid.
@dataclass(frozen=True)
class Rate:
    unit: str
    low: float
    high: float
    min_low: float
    min_high: float

    @property
    def midpoint(self):
        return (self.low + self.high) / 2

    @property
    def minimum(self):
        return (self.min_low + self.min_high) / 2

    def allowance(self, quantity=None):
        return self.minimum if quantity is None else max(self.minimum, quantity * self.midpoint)


# category, unit, national (low, high, min low, min high), High Desert rates
SEED_ITEMS = (
    ("interior paint", "square foot", (2,4.5,750,1800), (2.25,5.25,850,2100)),
    ("exterior paint", "square foot", (2.5,6,1200,3000), (3,7.25,1500,3600)),
    ("flooring", "square foot", (4,12,900,2500), (4.5,14,1100,3000)),
    ("drywall", "square foot", (3,8,500,1500), (3.5,9.5,600,1800)),
    ("cabinets", "linear foot", (250,750,1500,5000), (285,850,1800,6000)),
    ("countertops", "square foot", (45,140,1000,3500), (50,160,1200,4200)),
    ("appliances", "per item", (500,1800,500,1800), (550,2100,550,2100)),
    ("bathroom fixtures", "per item", (350,1800,500,2200), (400,2100,600,2700)),
    ("windows", "per item", (650,1800,650,1800), (750,2200,750,2200)),
    ("exterior doors", "per item", (900,2600,900,2600), (1050,3100,1050,3100)),
    ("interior doors", "per item", (300,900,300,900), (350,1050,350,1050)),
    ("roofing surface", "square foot", (6,14,1800,5000), (7,16,2200,6000)),
    ("siding", "square foot", (7,18,1200,3500), (8,21,1500,4200)),
    ("landscaping", "lump sum", (500,3500,500,3500), (600,4200,600,4200)),
    ("debris removal", "lump sum", (400,2200,400,2200), (500,2800,500,2800)),
    ("cleaning", "per unit/apartment", (300,1200,300,1200), (350,1450,350,1450)),
    ("electrical visible repairs", "per item", (250,1200,350,1500), (300,1450,450,1800)),
    ("plumbing fixture repairs", "per item", (250,1200,350,1500), (300,1450,450,1800)),
    ("HVAC visible service/replacement allowance", "per item", (350,9500,500,9500), (450,11000,650,11000)),
)
BASE_CATEGORIES = frozenset(("interior paint","flooring","cabinets","countertops","appliances","bathroom fixtures","cleaning"))
RATE_NAMES = {name.casefold(): name for name, *_ in SEED_ITEMS}
RATE_UNITS = {name: unit for name, unit, *_ in SEED_ITEMS}

PROFILE_FIELDS = "profile_id,profile_name,state,county,city,zip_code,effective_date,is_default,source_notes"
ITEM_FIELDS = ("profile_id,category,unit_type,cost_low_per_unit,cost_high_per_unit,"
               "minimum_job_cost_low,minimum_job_cost_high,contingency_percentage,effective_date")


def load_screening_catalog():
    """One scoped, read-only catalog load per scan/save, not per listing.
    Never fall back to a privileged service database if there is no request
    context; old or offline installations can still use documented seed rates.
    """
    try:
        from app.infrastructure.database.supabase import request_supabase
        client = request_supabase()
        profiles = client.table("repair_cost_profiles").select(PROFILE_FIELDS).limit(101).execute().data
        if not isinstance(profiles, list) or len(profiles) > 100:
            return None
        ids = [row.get("profile_id") for row in profiles if isinstance(row, dict) and isinstance(row.get("profile_id"), str)]
        if not ids or len(ids) != len(profiles):
            return None
        items = client.table("repair_cost_items").select(ITEM_FIELDS).in_("profile_id", ids).limit(2001).execute().data
        if not isinstance(items, list) or len(items) > 2000:
            return None
        return {"profiles": profiles, "items": items}
    except Exception:
        # The scanner remains usable, and the explanation explicitly says seed
        # allowances were substituted rather than pretending live/local rates.
        return None


def catalog_revision(catalog):
    """Server-generated snapshot identifier, independent of provider credits."""
    values = {"version": VERSION}
    if isinstance(catalog, dict):
        for key in ("profiles", "items"):
            values[key] = sorted(json.dumps(row, sort_keys=True, separators=(",", ":"), default=str)
                                 for row in catalog.get(key, []))
    return hashlib.sha256(json.dumps(values, sort_keys=True, separators=(",", ":")).encode()).hexdigest()


def normalized(value):
    return value.strip().casefold().removesuffix(" county") if isinstance(value, str) else ""


def amount(value):
    if isinstance(value, bool):
        return None
    try:
        number = float(value)
    except (ValueError, TypeError, OverflowError):
        return None
    return number if math.isfinite(number) and 0 <= number <= 100_000_000 else None


def effective_day(value):
    try:
        return date.fromisoformat(value) if isinstance(value, str) else None
    except ValueError:
        return None


def match_level(profile, location):
    state, county, city, zip_code = (normalized(location.get(k)) for k in ("state","county","city","zip_code"))
    ps, pc, pcity, pzip = (normalized(profile.get(k)) for k in ("state","county","city","zip_code"))
    if ps and ps == state:
        if pcity and pcity == city and pzip and pzip == zip_code: return 4, "city and ZIP"
        if pcity and pcity == city and not pzip: return 3, "city and state"
        if pc and pc == county: return 2, "county and state"
        if not pc and not pcity and not pzip: return 1, "statewide"
    if profile.get("is_default") is True and not any((ps,pc,pcity,pzip)):
        return 0, "national fallback; local rates unavailable"
    return -1, ""


def _stored_rates(catalog, location, today):
    if not isinstance(catalog, dict):
        return None
    candidates = []
    for profile in catalog.get("profiles", []):
        if not isinstance(profile, dict): continue
        level, match = match_level(profile, location)
        effective = effective_day(profile.get("effective_date"))
        name, profile_id = profile.get("profile_name"), profile.get("profile_id")
        if level >= 0 and effective and effective <= today and isinstance(name,str) and name.strip() and isinstance(profile_id,str):
            notes = profile.get("source_notes")
            source_notes = " ".join(notes.split())[:240] if isinstance(notes, str) else ""
            candidates.append((level, effective, profile_id, match, name.strip()[:150], source_notes))
    items_by_profile = {}
    for item in catalog.get("items", []):
        if isinstance(item, dict) and isinstance(item.get("profile_id"), str):
            items_by_profile.setdefault(item["profile_id"], []).append(item)
    for level, effective, profile_id, match, name, source_notes in sorted(candidates, reverse=True):
        rates, contingency, latest_item_date = {}, None, effective
        for item in items_by_profile.get(profile_id, []):
            item_date = effective_day(item.get("effective_date"))
            if not item_date or item_date > today: continue
            category = item.get("category")
            if not isinstance(category, str): continue
            if category.casefold() == "general contingency" and item.get("unit_type") == "percentage contingency":
                value = amount(item.get("contingency_percentage"))
                if value is not None and value <= 100:
                    contingency = value / 100
                    latest_item_date = max(latest_item_date, item_date)
                continue
            name_key = RATE_NAMES.get(category.casefold())
            if name_key is None or item.get("unit_type") != RATE_UNITS[name_key]:
                continue
            values = tuple(amount(item.get(k)) for k in ("cost_low_per_unit","cost_high_per_unit","minimum_job_cost_low","minimum_job_cost_high"))
            if None not in values and values[0] <= values[1] and values[2] <= values[3]:
                rates[name_key] = Rate(item["unit_type"], *values)
                latest_item_date = max(latest_item_date, item_date)
        if BASE_CATEGORIES.issubset(rates) and contingency is not None:
            profile_name = name + (" (national fallback; local rates unavailable)" if level == 0 else "")
            note = f"; stored source note (unverified): {source_notes}" if source_notes else ""
            return rates, contingency, profile_name, latest_item_date.isoformat(), match, "saved organization labor-and-material allowances" + note
    return None


def select_screening_rates(location, catalog=None, today=None):
    today = today or date.today()
    stored = _stored_rates(catalog, location, today)
    high_desert = normalized(location.get("state")) == "ca" and normalized(location.get("county")) == "san bernardino"
    if stored is not None and not (high_desert and stored[4].startswith("national fallback")):
        return stored
    rates = {name: Rate(unit, *(regional if high_desert else national)) for name, unit, national, regional in SEED_ITEMS}
    return (rates, .15 if high_desert else .12, REGIONAL_PROFILE if high_desert else NATIONAL_PROFILE,
            SEED_DATE, "county and state" if high_desert else "national fallback; local rates unavailable",
            "versioned built-in labor-and-material seed allowances; saved local catalog unavailable or incomplete")


# Require an actionable claim rather than a mere mention of a fixture or
# "new roof" marketing. Claims in negated, speculative, earlier, nearby, or
# optional design clauses are not considered confirmed repair scope.
FIELDS = ("description", "listingDescription", "remarks")
HEDGE = re.compile(r"\b(?:no|not|never|without|possible|potential|possibly|may|might|could|would|if|planned|plans?|proposed|before|after|future|prior|previous|formerly|nearby|neighboring|imagine|optional|opportunity to|can be)\b", re.I)
COMPLETED = re.compile(r"\b(?:recently|already|just)\s+(?:replaced|installed|repaired|renovated|remodeled|updated|completed|done|stretched)\b|\b(?:was|were|has been|have been)\s+(?:replaced|installed|repaired|renovated|remodeled|updated|completed|done|stretched)\b", re.I)
WORK = r"(?:repairs?|replacement|replacing|repairing|repainting|painting|updating|refinishing|renewal|service|servicing|work)"
ACTION = r"(?:needs?|requires?|must\s+(?:replace|repair)|replace|repair|fix)"
QUANTITY = r"(?:(?P<count>[1-9]\d{0,3})\s*(?P<unit>sq\.?\s*ft\.?|square\s+(?:feet|foot)|linear\s+(?:feet|foot)|items?)?\s+(?:of\s+)?)?"
CAT_TERMS = {
    "exterior paint": r"(?:exterior\s+(?:paint|painting))",
    "interior paint": r"(?:(?:interior\s+)?(?:paint|painting))",
    "flooring": r"(?:flooring|floor\s+coverings?|carpet(?:ing)?|hardwood\s+floors?)",
    "drywall": r"(?:drywall|sheetrock)",
    "cabinets": r"(?:(?:kitchen\s+)?cabinets?)",
    "countertops": r"(?:countertops?|counter\s+tops?)",
    "appliances": r"(?:appliances?)",
    "bathroom fixtures": r"(?:bath(?:room)?\s+fixtures?|toilets?|bathtubs?|vanities?)",
    "windows": r"(?:windows?)",
    "exterior doors": r"(?:exterior\s+doors?|entry\s+doors?)",
    "interior doors": r"(?:interior\s+doors?)",
    "roofing surface": r"(?:roof(?:ing)?|shingles?)",
    "siding": r"(?:siding)",
    "landscaping": r"(?:landscaping|yard\s+work)",
    "debris removal": r"(?:debris\s+removal|junk\s+removal|clean\s*out)",
    "electrical visible repairs": r"(?:electrical\s+(?:fixtures?|outlets?|switches?)|outlets?|switches?)",
    "plumbing fixture repairs": r"(?:plumbing\s+fixtures?|faucets?|sinks?)",
    "HVAC visible service/replacement allowance": r"(?:HVAC|air\s+conditioning|air\s+conditioner|furnace|heating\s+system)",
}
PATTERNS = {
    category: re.compile(
        rf"\b(?:{ACTION}\s+(?:a\s+|the\s+)?(?:new\s+|fresh\s+)?{QUANTITY}(?:(?:damaged|broken|worn)\s+)?{term}(?:\s+{WORK})?|{term}\s+(?:needs?|requires?)\s+(?:to\s+be\s+)?{WORK}|{term}\s+(?:(?:is|are)\s+)?(?:needed|required)|(?:damaged|broken|worn|leaking|peeling)\s+{term})\b",
        re.I,
    ) for category,term in CAT_TERMS.items()
}
STRETCH = re.compile(r"\b(?:carpet\s+(?:re[- ]?)?stretch(?:ing|ed)|(?:re[- ]?)?stretch\s+(?:the\s+)?carpet|carpet\s+needs?\s+(?:to\s+be\s+)?(?:re[- ]?)?stretch(?:ing|ed))\b",re.I)
MAJOR_UNKNOWN = re.compile(r"\b(?:fire damage|water damage|structural damage|foundation (?:damage|failure|repair|issues?)|mold remediation|asbestos|lead (?:paint|remediation)|condemned|tear[ -]down|full[ -]gut rehab|gut renovation|major\s+(?:electrical|plumbing)\s+(?:repairs?|work|replacement)|sewer\s+(?:repair|replacement)|(?:needs?|requires?)\s+(?:substantial|major|extensive)\s+(?:repairs?|work|rehab|renovation))\b",re.I)


def _claimed_quantity(category, match, rate):
    count = match.groupdict().get("count")
    unit = (match.groupdict().get("unit") or "").casefold().replace(".","")
    if not count or not rate:
        return None
    if rate.unit == "per item" and unit in ("","item","items"):
        return int(count)
    if rate.unit == "square foot" and (unit.startswith("sq") or unit.startswith("square")):
        return int(count)
    if rate.unit == "linear foot" and unit.startswith("linear"):
        return int(count)
    return None


def repair_claims(listing, rates):
    """Deduplicate bounded actionable phrases across cached source fields."""
    claims, unknown, present = {}, [], []
    for field in FIELDS:
        text = listing.get(field)
        if not isinstance(text,str) or not text.strip():
            continue
        present.append(field)
        for clause in re.split(r"[.;!?\n]+|,\s+|\b(?:but|however)\b", text[:8000], flags=re.I):
            if HEDGE.search(clause) or COMPLETED.search(clause):
                continue
            stretch = STRETCH.search(clause)
            if stretch and not re.search(r"\b(?:needs?|requires?|needed|required|must|to be)\b", clause, re.I):
                stretch = None
            if stretch:
                unknown.append({"category":"carpet stretching","source":f"listing {field}","observation":stretch.group()[:100],
                                "reason":"A stretching claim is not carpet replacement; no matching rate in the repair catalog. Get a quote."})
            major = MAJOR_UNKNOWN.search(clause)
            if major:
                unknown.append({"category":"major/hidden scope","source":f"listing {field}","observation":major.group()[:100],
                                "reason":"Extent, inspection and required specialist work unknown; not priced as a cosmetic repair."})
            for category,pattern in PATTERNS.items():
                match = pattern.search(clause)
                if not match: continue
                # Do not turn explicit carpet stretching or exterior painting
                # into a separate floor replacement or interior painting.
                if category == "flooring" and stretch and not re.search(r"\b(?:replace|replacement|new flooring|new carpet)\b",clause,re.I):
                    continue
                if category == "interior paint" and re.search(r"\bexterior\s+(?:paint|painting)\b",clause,re.I):
                    continue
                rate = rates.get(category)
                quantity = _claimed_quantity(category, match, rate)
                current = claims.get(category)
                candidate = {"category":category,"source":f"listing {field}","observation":match.group()[:100],
                             "quantity":quantity,"quantity_unit":rate.unit if quantity is not None and rate else None}
                # Keep the largest explicit reported quantity, not repeated sums.
                if current is None or (quantity is not None and (current["quantity"] is None or quantity > current["quantity"])):
                    claims[category] = candidate
    unique_unknown = list({(item["category"],item["observation"].casefold()):item for item in unknown}.values())[:12]
    return list(claims.values()), unique_unknown, present


def money(value):
    return f"${value:,.0f}"


def estimate_screening_rehab(sqft, bathrooms, state, county, *, listing=None, catalog=None, today=None):
    listing = listing if isinstance(listing,dict) else {}
    location = {"state":state,"county":county,"city":listing.get("city"),"zip_code":listing.get("zipCode")}
    rates, contingency, profile, effective, match, rate_source = select_screening_rates(location,catalog,today)
    try:
        reported_sqft = float(sqft)
    except (ValueError, TypeError, OverflowError):
        reported_sqft = 0
    valid_area = math.isfinite(reported_sqft) and 0 < reported_sqft <= 1_000_000
    safe_sqft = max(1, min(1_000_000, reported_sqft if math.isfinite(reported_sqft) else 1_000_000))
    baths = max(1, min(20, amount(bathrooms) if amount(bathrooms) is not None else 1))
    # These are explicitly hypothetical refresh quantities, not listed defects.
    base_quantities = {"interior paint":safe_sqft, "flooring":safe_sqft, "cabinets":12, "countertops":25,
                       "appliances":3, "bathroom fixtures":baths*2, "cleaning":1}
    base = {category:rates[category].allowance(quantity) for category,quantity in base_quantities.items()}
    claims, unknown, description_fields = repair_claims(listing,rates)
    if not valid_area:
        unknown.append({"category":"reported area","source":"listing area field","observation":"Area missing or outside supported screening bounds",
                        "reason":"Actual area requires verification; do not rely on a cosmetic estimate."})
    described_total, additional = 0.0, 0.0
    for claim in claims:
        category, quantity = claim["category"], claim["quantity"]
        rate = rates.get(category)
        if rate is None:
            unknown.append({**claim,"reason":"No matching valid rate in the selected catalog; quote required."})
            claim.update(estimated_allowance=None, basis="Unpriced; no matching rate", additional_allowance=0)
            continue
        allowance = rate.allowance(quantity)
        described_total += allowance
        # Claims already covered by the protective planning floor are not
        # added again. A greater reported scope adds only its excess.
        extra = max(0, allowance - base.get(category,0))
        additional += extra
        basis = (f"Listed quantity {quantity:g} {rate.unit} × {money(rate.midpoint)} per unit, subject to minimum job allowance"
                 if quantity is not None else f"Minimum-job allowance only ({money(rate.min_low)}–{money(rate.min_high)}); extent not stated")
        claim.update(estimated_allowance=round(allowance,2),basis=basis,additional_allowance=round(extra,2),
                     unit_rate_low=rate.low,unit_rate_high=rate.high)
        if quantity is None:
            unknown.append({**claim,"reason":"Quantity/extent not supplied; the minimum allowance is not a completed scope estimate."})

    baseline = sum(base.values())
    subtotal = baseline + additional
    reserve = subtotal * contingency
    central = subtotal + reserve
    # Leave conservative stress-band headroom in the existing solver.
    amount_capped = ceil(min(99_975_000, central) / 500) * 500
    sentences = []
    if not description_fields:
        sentences.append("No listing description or remarks supplied; repair condition is unknown.")
    elif not claims and not unknown:
        sentences.append("Listing text was available, but no specific actionable repair claims were identified. That does not establish good condition.")
    else:
        sentences.append("Listing-described work is an unverified seller/agent claim, not an inspection.")
    for claim in claims:
        if claim["estimated_allowance"] is None:
            sentences.append(f"{claim['observation']} — no matching rate; quote needed.")
        else:
            suffix = "already covered by the planning allowance" if claim["additional_allowance"] == 0 else f"adds {money(claim['additional_allowance'])} beyond the planning allowance"
            sentences.append(f"{claim['observation']} — {claim['category']} {money(claim['estimated_allowance'])} ({claim['basis']}; {suffix}).")
    for item in unknown:
        if item["category"] in ("carpet stretching","major/hidden scope"):
            sentences.append(f"{item['observation']} — {item['reason']}")
    if claims or unknown:
        sentences.append(f"Priced description claims total {money(described_total)} before repair contingency; that is not a complete rehab estimate.")
    sentences.append(f"Protective cosmetic-refresh planning allowance {money(baseline)} for paint, flooring, kitchen, bath and cleaning, based on reported size/baths. The floor is retained until scope is independently verified; listed renovation claims do not prove other work can be removed.")
    if additional:
        sentences.append(f"Additional stated work allowance {money(additional)} (no double-counting of categories already covered).")
    sentences.append(f"Repair contingency {contingency*100:g}% ({money(reserve)}); rounded screening allowance {money(amount_capped)}.")
    if central > amount_capped:
        sentences.append("Model amount is capped; a full contractor budget is required.")
    sentences.append(f"Rates: {profile}; {match}; effective {effective}; {rate_source}. Editable assumptions, not live bids or independently verified quotes. Hidden structural/mechanical work, permits and unphotographed work remain unknown.")
    return amount_capped, {
        "version": VERSION, "profile": profile, "effective_date": effective,
        "basis":" ".join(sentences), "bathroom_count_assumed":bathrooms is None,
        "description_available":bool(description_fields),"description_fields":description_fields,
        "rate_profile_match":match,"rate_source":rate_source,
        "listing_repair_claims":claims,"unpriced_or_unquantified_claims":unknown[:20],
        "description_priced_allowance":round(described_total,2),"planning_allowance":round(baseline,2),
        "additional_allowance":round(additional,2),"repair_contingency_rate":contingency,
        "repair_contingency_cost":round(reserve,2),"scope_verification_required":any(item["category"] not in BASE_CATEGORIES for item in unknown) or central > amount_capped,
    }
