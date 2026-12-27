"""Extract bounded listing observations without inferring legal or ownership status."""

import math
import re
from datetime import date
from itertools import islice

TRANSACTIONS = {
    "traditional": r"traditional(?: sale)?|standard sale|arm.?s.length",
    "reo": r"bank[ -]owned|real estate owned|reo",
    "foreclosure": r"completed foreclosure|foreclosed(?: property)?|foreclosure sale",
    "pre_foreclosure": r"pre[ -]?foreclosure",
    "sheriff": r"sheriff(?:['’]s)? sale",
    "tax": r"tax (?:deed )?sale",
    "auction": r"auction(?: sale)?",
    "short_sale": r"short[ -]sale",
    "fractional": r"fractional ownership|partial (?:ownership|interest)",
}
TRANSACTION_FIELDS = ("saleType", "transactionType", "listingType")
# RentCast listingType describes the listing. It does not establish current
# ownership, foreclosure stage, or contractual assignability.
PROVIDER_LISTING_TYPES = {
    "standard": "traditional",
    "foreclosure": "foreclosure_unspecified",
    "new construction": "new_construction",
    "short sale": "short_sale",
}
REMARK_FIELDS = ("description", "listingDescription", "remarks")
REMARK_LIMIT = 8_000
EXTENDED_EXPOSURE_DAYS = 90
TRANSACTION_TEXT = re.compile(
    "|".join(f"(?P<{kind}>\\b(?:{pattern})\\b)" for kind, pattern in TRANSACTIONS.items()), re.I
)
NEGATION = re.compile(r"\b(?:no|not|never|non|without)\s+(?:(?:an?|the|in|is|being|currently|sold|via)\s+){0,5}$", re.I)
UNCERTAINTY = re.compile(r"\b(?:possible|potential|prior|previous|may be|could be|scheduled for|avoid)\s+(?:an?\s+)?$", re.I)
NON_ASSIGNABLE = re.compile(
    r"\b(?:non[ -]assignable\b(?!\s+(?:loan|financing|lease)\b)|"
    r"no (?:contract )?assignments?\b(?!\s+(?:fees?|charges?)\b)|"
    r"assignment (?:is )?(?:prohibited|not (?:allowed|permitted))\b)", re.I
)
AMBIGUOUS_FORECLOSURE = r"\b(?:in foreclosure|foreclosure pending|subject to foreclosure)\b"
PRICE_PATTERNS = {
    "auction starting bid": r"\bstarting (?:auction )?bid\b",
    "down payment advertised": r"\b(?:asking price (?:is |represents )?(?:only (?:a )?)?(?:the )?down payment|down payment only|price shown (?:is |for )?(?:the )?down payment)\b",
    "monthly payment advertised": r"\b(?:asking price (?:is |represents )?(?:the )?monthly payment|price shown (?:is |for )?(?:the )?monthly payment|monthly payment only|\$[\d,.]+\s*/\s*mo(?:nth)?\b)",
    "partial ownership advertised": r"\b(?:fractional ownership|partial ownership|partial interest|\d+% ownership interest)\b",
    "land-only sale": r"\b(?:land only|vacant land|lot only)\b",
    "full purchase price unclear": r"\b(?:price (?:on request|to be determined)|contact (?:agent|seller) for (?:full )?price|not the (?:full )?purchase price)\b",
}
RESEARCH_PATTERNS = {
    "motivated_seller": r"\b(?:motivated seller|seller is motivated)\b",
    "offers_requested": r"\b(?:bring (?:all )?offers|seller (?:requests|will consider) offers|make an offer)\b",
    "back_on_market": r"\bback on (?:the )?market\b",
    "estate_sale": r"\b(?:estate sale|probate sale)\b",
    "vacancy": r"\b(?:property is vacant|vacant property|vacant and available)\b",
    "condition": r"\b(?:fire damage|condemned|tear down|needs (?:repairs|rehab|work)|fixer[ -]upper|as[ -]is)\b",
    "price_reduction_claim": r"\b(?:price reduced|reduced price|price reduction)\b",
}
OTHER_RISK = {"cash only": r"\bcash[ -]only\b", "fire damage": r"\bfire damage\b",
              "condemned": r"\bcondemned\b", "tear down": r"\btear[ -]down\b"}


def _text(value, limit=160):
    return value.strip()[:limit] if isinstance(value, str) else ""


def listing_representation(record):
    """Only explicit owner listing labels or supplied representative metadata."""
    source = _text(record.get("listingSource")).casefold()
    owner = source in {"fsbo", "for sale by owner", "owner listed", "owner-listed"}
    agent = any(isinstance(record.get(key), dict) and any(_text(record[key].get(field)) for field in ("name", "email", "phone")) for key in ("listingAgent", "listingOffice"))
    if owner and agent:
        return {"status":"unknown","basis":"Conflicting owner-listing label and representative metadata."}
    if owner:
        return {"status":"owner_listed","basis":"Explicit owner-listed source label in cached listing."}
    if agent:
        return {"status":"agent_represented","basis":"Listing agent or brokerage metadata supplied by source; verify actual representation."}
    return {"status":"unknown","basis":"Source does not identify owner listing or agent/brokerage representation."}


def _match_context(text, match):
    prefix = re.split(r"[.;!?:\n]|\bbut\b", text[max(0, match.start()-100):match.start()], flags=re.I)[-1]
    if NEGATION.search(prefix.rstrip("-") + " "):
        return "negated"
    if UNCERTAINTY.search(prefix):
        return "uncertain"
    return "explicit"


def _observations(remarks, patterns):
    for kind, pattern in patterns.items():
        for match in re.finditer(pattern, remarks, re.I):
            if _match_context(remarks, match) == "explicit":
                yield kind, match.group()
                break


def _positive(value):
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return None
    try:
        return value if math.isfinite(value) and value > 0 else None
    except OverflowError:
        return None


def listing_evidence(listing, *, price, market_value, days_on_market):
    remarks = ". ".join(filter(None, (_text(listing.get(field), REMARK_LIMIT) for field in REMARK_FIELDS)))[:REMARK_LIMIT]
    transactions = []

    def add(kind, source, observation, certainty):
        signal = {"kind": kind, "source": source, "observation": observation, "certainty": certainty}
        if signal not in transactions:
            transactions.append(signal)

    for field in TRANSACTION_FIELDS:
        value = _text(listing.get(field)).replace("_", " ")
        if field == "listingType":
            provider_kind = PROVIDER_LISTING_TYPES.get(value.casefold())
            if provider_kind:
                add(provider_kind, "RentCast listingType", f"{field}: {_text(listing.get(field))}", "reported")
            continue
        for kind, pattern in TRANSACTIONS.items():
            if re.fullmatch(pattern, value, re.I):
                add(kind, "source field", f"{field}: {value}", "reported")
                break
    for field, kind in (("isREO", "reo"), ("isBankOwned", "reo"), ("isAuction", "auction"),
                        ("isPreForeclosure", "pre_foreclosure"), ("isForeclosed", "foreclosure")):
        value = listing.get(field)
        if type(value) is bool:
            add(kind, "source field", f"{field}: {str(value).lower()}", "reported" if value else "negated")

    for match in TRANSACTION_TEXT.finditer(remarks):
        certainty = _match_context(remarks, match)
        if match.lastgroup == "auction" and certainty == "explicit" and match.group().casefold() == "auction":
            surrounding = remarks[max(0, match.start()-32):match.end()+32]
            if not re.search(r"\b(?:at auction|auction only|auction starting bid|auction terms|auction date|online auction)\b",
                             surrounding, re.I):
                certainty = "uncertain"
        add(match.lastgroup, "listing remarks", match.group(), certainty)
        if len(transactions) >= 20:
            break
    for match in NON_ASSIGNABLE.finditer(remarks):
        if _match_context(remarks, match) != "negated":
            add("non_assignable", "listing remarks", match.group(), _match_context(remarks, match))
            break
    if listing.get("assignable") is False:
        add("non_assignable", "source field", "assignable: false", "reported")
    if listing.get("assignable") is True:
        add("assignable", "source field", "assignable: true", "reported")
    for match in re.finditer(AMBIGUOUS_FORECLOSURE, remarks, re.I):
        context = _match_context(remarks, match)
        add("foreclosure_unspecified", "listing remarks", match.group(),
            "negated" if context == "negated" else "uncertain")
        if len(transactions) >= 24:
            break

    anomalies = [f"listing text: {name}" for name, _ in _observations(remarks, {**PRICE_PATTERNS, **OTHER_RISK})]
    if any(signal["kind"] == "auction" and signal["certainty"] in ("explicit", "uncertain") for signal in transactions):
        anomalies.append("listing text: auction")
    price_warnings = [name for name, _ in _observations(remarks, PRICE_PATTERNS)]
    if price < 20_000 or (market_value is not None and price < .25 * market_value):
        price_warnings.insert(0, "extreme asking price; verify full purchase price")
        anomalies.insert(0, "extreme asking price; verify full purchase price")

    indicators = [{"kind": kind, "source": "listing remarks", "observation": observation}
                  for kind, observation in _observations(remarks, RESEARCH_PATTERNS)]
    if days_on_market is not None and days_on_market >= EXTENDED_EXPOSURE_DAYS:
        indicators.append({"kind": "market_exposure", "source": "days on market",
                           "observation": f"{days_on_market:g} days on market"})
    history = listing.get("history")
    dated_prices = []
    if isinstance(history, dict):
        for day, entry in islice(history.items(), 120):
            if not isinstance(entry, dict) or not isinstance(day, str) or not re.fullmatch(r"\d{4}-\d{2}-\d{2}", day):
                continue
            try:
                date.fromisoformat(day)
            except ValueError:
                continue
            previous = _positive(entry.get("price"))
            if previous and entry.get("event") in ("Sale Listing", "Price Change"):
                dated_prices.append((day, previous))
    ordered = sorted(dated_prices, reverse=True)
    if ordered:
        if ordered[0][1] == price:
            ordered = ordered[1:]
        day, previous = ordered[0] if ordered else ("", price)
        if previous > price:
            indicators.append({"kind": "price_reduction", "source": "listing price history",
                               "observation": f"Listed at ${previous:,.2f} on {day}; current ask ${price:,.2f}"})
    return {"transactions": transactions, "price_warnings": price_warnings, "indicators": indicators,
            "provider_listing_type": _text(listing.get("listingType")) or None,
            "remarks_available": bool(remarks), "price_history_available": bool(dated_prices),
            "listing_status": _text(listing.get("status")), "listing_source": _text(listing.get("listingSource")) or None}, anomalies
