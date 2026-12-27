"""Read-only market cache metadata; never expose listing payloads or account details."""
from datetime import datetime
from urllib.parse import parse_qs, urlencode
from app.schemas.wholesale_opportunity import ProviderPropertyType
from app.services.wholesale_opportunity_service import market_requests
from typing import get_args

# Current shared provider cap is 45 requests. Fail closed rather than treat a
# truncated inventory as proof that a market has never been cached.
MAX_CACHE_ROWS = 500


def cache_inventory(database):
    rows = (database.table("wholesale_rentcast_cache").select("query,fetched")
            .order("query").limit(MAX_CACHE_ROWS + 1).execute().data)
    if not isinstance(rows, list) or len(rows) > MAX_CACHE_ROWS:
        raise RuntimeError("Cache inventory incomplete")
    return describe_cache(rows)


def describe_cache(rows):
    markets = {}
    for row in rows:
        query = row.get("query")
        if not isinstance(query, str):
            raise ValueError("Invalid cache metadata")
        endpoint, marker, encoded = query.partition("?")
        if not marker or endpoint not in {"listings/sale", "properties"}:
            continue
        try:
            params = parse_qs(encoded, strict_parsing=True, keep_blank_values=True)
            city, state, kind = [params[key][0] for key in ("city", "state", "propertyType")]
        except (KeyError, ValueError, IndexError):
            continue
        if not city.strip() or len(city) > 100 or len(state) != 2 or not state.isascii() or not state.isalpha() or kind not in get_args(ProviderPropertyType):
            continue
        # Accept only the same exact request shape the scanner uses; a cached
        # ZIP, alternate sale date range, or page should not masquerade as this market.
        expected = {name + "?" + urlencode(sorted(values.items())) for name, values in market_requests(city, state, kind)}
        if query not in expected:
            continue
        entry = markets.setdefault((city, state, kind), {
            "city": city, "state": state, "property_type": kind,
            "listing_cached": False, "sales_cached": False,
            "listing_fetched": None, "sales_fetched": None,
        })
        prefix = "listing" if endpoint == "listings/sale" else "sales"
        fetched = row.get("fetched")
        # DB column is a timestamp; don't return arbitrary cache text.
        try:
            timestamp = datetime.fromisoformat(fetched.replace("Z", "+00:00")) if isinstance(fetched, str) else None
            fetched = timestamp.isoformat() if timestamp and timestamp.tzinfo else None
        except ValueError:
            fetched = None
        entry[prefix + "_cached"] = True
        entry[prefix + "_fetched"] = fetched
    return sorted(markets.values(), key=lambda item: (item["state"], item["city"].casefold(), item["property_type"], item["city"]))


def cached_market(markets, city, state, property_type):
    matches = [item for item in markets if item["city"].casefold() == city.strip().casefold()
               and item["state"] == state.strip().upper() and item["property_type"] == property_type]
    # Do not merge differently cased records into a fictional complete pair.
    # Select an actual complete snapshot first, then an exact spelling.
    return next(iter(sorted(matches, key=lambda item: (
        not (item["listing_cached"] and item["sales_cached"]), item["city"] != city.strip(), item["city"]
    ))), None)
