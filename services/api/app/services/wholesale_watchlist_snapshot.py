"""Bounded, read-only observation of cached listing snapshots; never calls providers."""
from datetime import date, datetime, timezone
from urllib.parse import urlencode

from fastapi import HTTPException

from app.routers.wholesale_engine import coordinates, property_identity, record_text
from app.routers.wholesale_valuation_v4 import finite_number
from app.services.wholesale_cache_inventory import cache_inventory, cached_market
from app.services.wholesale_opportunity_service import market_requests
from app.services.wholesale_listing_evidence import address_auction_key, listing_availability

MAX_ROWS = 500


def source_day(value):
    """A source-reported calendar date, not a verified listing event."""
    if not isinstance(value, str) or len(value) > 60:
        return None
    try:
        if len(value) == 10:
            return date.fromisoformat(value).isoformat()
        return datetime.fromisoformat(value.replace("Z", "+00:00")).date().isoformat()
    except ValueError:
        return None


def snapshot_time(value):
    if not isinstance(value, str):
        raise ValueError("Invalid fetched timestamp")
    result = datetime.fromisoformat(value.replace("Z", "+00:00"))
    if result.tzinfo is None:
        raise ValueError("Invalid fetched timestamp")
    return result.astimezone(timezone.utc).isoformat()


def summarize_snapshot(payload, fetched, city, state, property_type, sales_cached):
    if not isinstance(payload, list) or len(payload) > MAX_ROWS:
        raise ValueError("Invalid cached listing page")
    unique = {}
    ambiguous = set()
    skipped = 0
    for item in payload:
        if not isinstance(item, dict):
            skipped += 1
            continue
        address = record_text(item.get("formattedAddress"))
        reported_type = record_text(item.get("propertyType"))
        if (not address or len(address) > 300 or
                (reported_type and reported_type.casefold() != property_type.casefold())):
            skipped += 1
            continue
        identity = property_identity(item, address, coordinates(item))
        price = finite_number(item.get("price"))
        row = {
            "id": identity, "address": address,
            "price": price if price is not None and 0 < price <= 100_000_000 else None,
            "listed_on": source_day(item.get("listedDate")),
            "last_seen_on": source_day(item.get("lastSeenDate")),
            # A stored row can be present even if its source status is unknown/inactive.
            "source_status": "active" if record_text(item.get("status")).casefold() == "active" else "not confirmed active",
        }
        key = address_auction_key(address)
        split = address_auction_key(" ".join(record_text(item.get(field)) for field in ("addressLine1","city","state","zipCode")))
        availability = listing_availability(item,key,split)
        if availability:
            row["availability_review"] = "unavailable" if availability["status"] == "unavailable" else "needs check"
        if identity in ambiguous:
            skipped += 1
            continue
        if identity in unique:
            # Identical repeated rows count once; disagreement is not a fact.
            if unique[identity] != row:
                del unique[identity]
                ambiguous.add(identity)
                skipped += 2
            continue
        unique[identity] = row
    return {
        "city": city, "state": state, "property_type": property_type,
        "fetched_at": snapshot_time(fetched),
        "rows": sorted(unique.values(), key=lambda item: item["id"]),
        "source_row_count": len(payload), "skipped_rows": skipped,
        "page_limit_reached": len(payload) == MAX_ROWS,
        "sales_cached": sales_cached,
    }


def read_snapshot(database, city, state, property_type):
    # Exact city/state/type inventory, with canonical cached spelling. Only the
    # listing page is needed to observe source fields; sale-record absence is
    # explicitly surfaced, not interpreted as a lack of comparable properties.
    markets = [item for item in cache_inventory(database) if item["listing_cached"]]
    # Preserve the exact previously selected listing query when its canonical
    # spelling is supplied, even if another case variant has sale records.
    match = next((item for item in markets if item["city"] == city.strip() and
                  item["state"] == state.strip().upper() and item["property_type"] == property_type), None)
    if match is None:
        match = cached_market(markets, city, state, property_type)
    if match is None:
        raise HTTPException(409, "No cached listing page for this exact city, state and property type. No live request was made.")
    endpoint, params = market_requests(match["city"], match["state"], property_type)[0]
    query = endpoint + "?" + urlencode(sorted(params.items()))
    rows = (database.table("wholesale_rentcast_cache").select("fetched,payload")
            .eq("query", query).execute().data)
    if not isinstance(rows, list) or len(rows) != 1:
        raise HTTPException(409, "Cached listing page changed or is unavailable. Check again; no live request was made.")
    return summarize_snapshot(rows[0].get("payload"), rows[0].get("fetched"),
                              match["city"], match["state"], property_type, match["sales_cached"])
