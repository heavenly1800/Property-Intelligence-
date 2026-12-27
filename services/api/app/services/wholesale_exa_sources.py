"""Owner-only, bounded Exa link discovery. No scraped contents or sale decisions."""
import json
import os
from datetime import datetime, timezone
from urllib.parse import urlsplit
from urllib.request import Request, build_opener, HTTPRedirectHandler
from urllib.error import HTTPError
from uuid import UUID

from fastapi import HTTPException
from pydantic import BaseModel, ConfigDict, StrictBool

from app.infrastructure.database.supabase import service_supabase
from app.routers import wholesale_engine
from app.schemas.wholesale_opportunity import City, State, ProviderPropertyType
from app.services.wholesale_opportunity_service import market_cache

CAP = 500
MAX_RESPONSE_BYTES = 256_000

class ExaSourceInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    city: City
    state: State
    property_type: ProviderPropertyType = "Single Family"
    scanner_id: UUID
    authorize: StrictBool = False

class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None

def key():
    value = os.getenv("EXA_API_KEY", "").strip()
    if not value or not value.isascii() or any(c.isspace() for c in value):
        return None
    return value

def budget_status(client=service_supabase):
    # No provider request, including for the disabled or missing-key state.
    if os.getenv("PI_EXA_SOURCE_RESEARCH") != "1" or not key():
        return {"enabled": False, "cap": CAP, "remaining": None}
    month = datetime.now(timezone.utc).date().replace(day=1).isoformat()
    try:
        rows = client.table("wholesale_exa_monthly_budget").select("used").eq("month_start", month).execute().data
        if not isinstance(rows, list) or len(rows) > 1:
            raise ValueError("Invalid allowance")
        used = rows[0]["used"] if rows else 0
        if type(used) is not int or not 0 <= used <= CAP:
            raise ValueError("Invalid allowance")
    except Exception:
        raise HTTPException(503, "Independent source allowance unavailable. No request sent.") from None
    return {"enabled": True, "cap": CAP, "remaining": CAP-used}

def safe_result_url(value):
    if not isinstance(value, str) or len(value) > 2048 or any(c.isspace() for c in value):
        return None
    try:
        parsed = urlsplit(value)
        if parsed.scheme != "https" or not parsed.hostname or parsed.username or parsed.password:
            return None
    except ValueError:
        return None
    return value

def source_links(payload):
    if not isinstance(payload, dict) or not isinstance(payload.get("results"), list):
        raise ValueError("Malformed result")
    links = []
    seen = set()
    for result in payload["results"][:8]:
        if not isinstance(result, dict):
            continue
        url = safe_result_url(result.get("url"))
        if url is None or url in seen:
            continue
        seen.add(url)
        title = result.get("title")
        title = " ".join(title.split())[:220] if isinstance(title, str) else ""
        links.append({"url":url,"title":title or urlsplit(url).hostname})
    return links

def find_sources(data, client=service_supabase):
    if not data.authorize:
        raise HTTPException(403, "Explicit independent-source search authorization required.")
    status = budget_status(client)
    if not status["enabled"]:
        raise HTTPException(503, "Independent search is not connected or enabled.")
    if status["remaining"] <= 0:
        raise HTTPException(429, "Independent source search allowance exhausted.")
    # Resolve a known public listing address from the existing exact market
    # cache; never accept an arbitrary search prompt or send CRM/user details.
    try:
        entry = market_cache(data.city, data.state, property_type=data.property_type,
                             include_payload=True, client=client).get("listings/sale", {})
        listings = entry.get("payload")
    except Exception:
        raise HTTPException(503, "Cached listings unavailable. No request sent.") from None
    if not isinstance(listings, list):
        raise HTTPException(409, "Run the cached market search first. No request sent.")
    matches = [raw for raw in listings if isinstance(raw, dict) and
               wholesale_engine.property_identity(raw, wholesale_engine.record_text(raw.get("formattedAddress")),
                                                   wholesale_engine.coordinates(raw)) == str(data.scanner_id)]
    if len(matches) != 1:
        raise HTTPException(404, "The listing was not uniquely found in this cached market.")
    address = wholesale_engine.record_text(matches[0].get("formattedAddress"))
    if not address or len(address) > 240 or any(ord(c) < 32 for c in address):
        raise HTTPException(422, "The listing address is not suitable for source research.")
    # Check key again immediately before reservation, never enable paid
    # retries, no contents retrieval, no arbitrary query or provider URL.
    api_key = key()
    if not api_key:
        raise HTTPException(503, "Independent search key unavailable.")
    try:
        reserved = client.rpc("reserve_wholesale_exa_search", {}).execute().data
    except Exception:
        raise HTTPException(503, "Independent reservation failed. No request sent.") from None
    if type(reserved) is not int or not 1 <= reserved <= CAP:
        raise HTTPException(429, "Independent source search allowance unavailable or exhausted.")
    query = f'Current real estate listing for "{address}" sale terms asking price auction starting bid broker official notice'
    request = Request("https://api.exa.ai/search",
        data=json.dumps({"query":query, "type":"lite", "numResults":8, "userLocation":"US"}).encode(),
        headers={"x-api-key":api_key,"Content-Type":"application/json","Accept":"application/json"},method="POST")
    try:
        with build_opener(NoRedirect()).open(request, timeout=15) as response:
            raw = response.read(MAX_RESPONSE_BYTES+1)
        if len(raw) > MAX_RESPONSE_BYTES:
            raise ValueError("Oversized result")
        links = source_links(json.loads(raw))
    except HTTPError as exc:
        if exc.code in (402, 429):
            raise HTTPException(429, "Independent provider quota unavailable. Reservation retained; no retry.") from None
        raise HTTPException(502, "Independent source search failed. Reservation retained; no retry.") from None
    except Exception:
        raise HTTPException(502, "Independent source search failed. Reservation retained; no retry.") from None
    # Links are ephemeral research suggestions, not evidence; never write the
    # provider output to database, never change sale status or asking price.
    return {"sources":links,"verified":False,"remaining":CAP-reserved,"cap":CAP}
