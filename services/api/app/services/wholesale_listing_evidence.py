"""Extract bounded listing observations without inferring legal or ownership status."""

import json
import math
import os
import re
from datetime import date, datetime, timezone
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
    "auction starting bid": r"\b(?:starting|minimum|opening|initial|winning|reserve)\s+(?:auction\s+)?bid\b|\b(?:buyer[’']?s? premium|bidder registration|bid online|bidding ends|live bidding|online bidding|auctioneer)\b",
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
            "auction_screen": auction_screen(listing, transactions, price_warnings, remarks=remarks, price=price),
            "provider_listing_type": _text(listing.get("listingType")) or None,
            "remarks_available": bool(remarks), "price_history_available": bool(dated_prices),
            "listing_status": _text(listing.get("status")), "listing_source": _text(listing.get("listingSource")) or None}, anomalies


# Keep independent source-review observations in private runtime configuration,
# not the public repository. Exact property and price are required for a
# positive decision. Known auction evidence remains blocking until updated.
SALE_REVIEW_ENV = "WHOLESALE_SALE_METHOD_REVIEWS"
AVAILABILITY_REVIEW_ENV = "WHOLESALE_LISTING_AVAILABILITY_REVIEWS"

INACTIVE_LABELS = {"off market", "inactive", "withdrawn", "expired", "cancelled", "canceled", "sold", "closed",
                   "pending", "under contract", "contingent", "listing removed", "removed", "listing expired",
                   "listing withdrawn", "listing canceled", "listing cancelled", "sale pending"}
ACTIVE_EVENTS = {"active", "sale listing", "listed for sale", "back on market", "relisted", "price change",
                 "price changed"}

def _status(value):
    return " ".join(_text(value).lower().replace("_", " ").replace("-", " ").split())

def listing_availability(listing, key, split_key):
    """Independent removal evidence blocks stale active records until expressly re-reviewed."""
    review, invalid = configured_sale_review(key, split_key, env=AVAILABILITY_REVIEW_ENV,
                                             accepted={"unavailable"})
    if review:
        return {k: review[k] for k in ("status", "source", "observation", "checked_on") if k in review}
    if invalid:
        return {"status": "unverified", "source": None, "observation": "Independent availability review configuration unavailable."}
    for field in ("status", "listingStatus", "saleStatus"):
        value = _status(listing.get(field))
        if value in INACTIVE_LABELS:
            return {"status": "unavailable", "source": "listing status", "observation": f"Listing reports {value}; not an active sale opportunity."}
    history = listing.get("history")
    if isinstance(history, dict):
        dated = []
        for day, entry in islice(history.items(), 120):
            if not isinstance(entry, dict) or not isinstance(day, str):
                continue
            try:
                stamp = date.fromisoformat(day)
            except ValueError:
                continue
            if stamp > datetime.now(timezone.utc).date():
                continue
            values = {_status(entry.get("event")), _status(entry.get("status"))}
            if values & INACTIVE_LABELS:
                dated.append((stamp, True, sorted(values & INACTIVE_LABELS)[0]))
            elif values & ACTIVE_EVENTS:
                dated.append((stamp, False, "active listing"))
        if dated:
            stamp, inactive, event = max(dated)
            if inactive:
                return {"status": "unavailable", "source": "listing history",
                        "observation": f"Latest recorded sale-listing event: {event} ({stamp.isoformat()}). Confirm a relisting before pursuing."}
    return None


def configured_sale_review(key, split_key, *, env=SALE_REVIEW_ENV, accepted=None):
    raw = os.getenv(env, "")
    accepted = {"auction", "non_auction_reported", "unverified"} if accepted is None else accepted
    if not raw:
        return None, False
    try:
        data = json.loads(raw)
        if not isinstance(data, dict):
            return None, True
        review = data.get(key) or data.get(split_key)
        if review is None:
            return None, False
        if not isinstance(review, dict) or review.get("status") not in accepted:
            return None, True
        if not _text(review.get("source"), 500).startswith("https://") or not _text(review.get("observation"), 500):
            return None, True
        return review, False
    except (ValueError, TypeError, RecursionError):
        return None, True

def address_auction_key(value):
    text = re.sub(r"[^a-z0-9 ]", " ", _text(value, 500).casefold())
    text = re.sub(r"\bavenue\b", "ave", text)
    text = re.sub(r"\broad\b", "rd", text)
    text = re.sub(r"\bdrive\b", "dr", text)
    text = re.sub(r"\bstreet\b", "st", text)
    text = re.sub(r"\bohio\b", "oh", text)
    return " ".join(text.split())

def auction_screen(listing, transactions, price_warnings, *, remarks="", price=None):
    """Distinguish explicit evidence from a named-representative screening assumption."""
    key = address_auction_key(listing.get("formattedAddress"))
    combined = " ".join(_text(listing.get(field), 500) for field in ("addressLine1", "city", "state", "zipCode"))
    split_key = address_auction_key(combined)
    review, invalid_review = configured_sale_review(key, split_key)
    if review and review["status"] == "auction":
        return {k: review[k] for k in ("status", "source", "observation")}
    suspicious = [item for item in transactions if item["kind"] in {"auction", "sheriff", "tax"}
                  and item["certainty"] != "negated"]
    # Catch structured variants beyond the exact transaction vocabulary and
    # price cues that may lack an explicit 'auction' word.
    source_terms = " ".join(_text(listing.get(field)) for field in (*TRANSACTION_FIELDS, "priceType", "listingSource"))
    if suspicious or "auction starting bid" in price_warnings or re.search(
        r"\b(?:auction|bidding|minimum bid|starting bid|opening bid|sheriff.?s? sale|tax (?:deed )?sale)\b", source_terms, re.I
    ) or re.search(r"\b(?:minimum|starting|opening|reserve)\s+bid\b|\b(?:bidding (?:starts|opens|closes|ends)|bidder registration|buyer[’']?s? premium)\b", remarks, re.I):
        return {"status": "auction", "source": "listing terms", "observation": "Auction or bidding terms reported or suspected; not an ordinary asking price."}
    availability = listing_availability(listing, key, split_key)
    if availability:
        return availability
    if invalid_review:
        return {"status": "unverified", "source": None, "observation": "Independent verification configuration unavailable."}
    today = datetime.now(timezone.utc).date()
    if review:
        if review["status"] == "unverified":
            return {k: review[k] for k in ("status", "source", "observation")}
        try:
            checked = date.fromisoformat(review.get("checked_on", ""))
            expires = date.fromisoformat(review.get("expires_on", ""))
            if (review["status"] == "non_auction_reported" and _positive(review.get("price")) == price and
                checked <= today <= expires and (expires - checked).days <= 7):
                return {k: review[k] for k in ("status", "source", "observation", "checked_on", "expires_on")}
        except (ValueError, TypeError):
            pass
        return {"status": "unverified", "source": review["source"], "observation": "Independent sale-term review expired or the asking price changed."}

    # Explicit non-auction evidence remains distinct from a provisional assumption.
    if listing.get("isAuction") is False or any(
        (item["kind"] == "auction" and item["certainty"] == "negated") or
        (item["kind"] == "traditional" and item["certainty"] in {"reported", "explicit"}
         and item["source"] in {"source field", "listing remarks"})
        for item in transactions
    ):
        return {"status": "non_auction_reported", "source": "explicit listing terms",
                "observation": "Source explicitly reports non-auction or traditional sale terms; verify current price and written contract."}
    # Names are attributed listing metadata, not independent ownership or sale-method proof.
    names = [
        _text(listing[key].get("name")) for key in ("listingAgent", "listingOffice", "listingOwner")
        if isinstance(listing.get(key), dict)
    ] + [_text(listing.get("ownerName"))]
    placeholder = re.compile(r"^(?:unknown|n/?a|none|null|not available|unavailable|agent|listing agent|owner|broker|brokerage|test|tbd|undisclosed|private|redacted)$", re.I)
    suspicious_name = re.compile(r"\b(?:auction\w*|foreclos\w*|sheriff|tax sale|bidder|trustee sale)\b", re.I)
    restrictive_kinds = {"auction", "foreclosure", "pre_foreclosure", "foreclosure_unspecified", "reo", "sheriff", "tax", "short_sale", "fractional", "non_assignable"}
    blocked = any(item["kind"] in restrictive_kinds and item["certainty"] != "negated" for item in transactions)
    blocked = blocked or bool(price_warnings) or bool(re.search(r"\b(?:foreclos\w*|bank[ -]owned|reo|short[ -]sale|trustee.?s? sale)\b", source_terms, re.I))
    blocked = blocked or any(_match_context(remarks, match) != "negated" for match in re.finditer(r"\b(?:foreclos\w*|bank[ -]owned|reo|short[ -]sale|trustee.?s? sale)\b", remarks, re.I))
    valid_names = [name for name in names if re.search(r"[^\W\d_]", name) and len(name) >= 3 and not placeholder.fullmatch(name)]
    if valid_names and not blocked and not any(suspicious_name.search(name) for name in valid_names):
        return {"status": "likely_non_auction", "source": "named listing contact",
                "observation": "A named agent, brokerage or owner is supplied with no reported auction or foreclosure indicators. Assumed conventional for screening only; confirm current sale terms and full purchase price."}
    return {"status": "unverified", "source": None, "observation": "No explicit non-auction sale terms in the available listing data."}
