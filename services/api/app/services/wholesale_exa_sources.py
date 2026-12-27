"""Owner-only, bounded Exa cached source discovery. No live crawling or sale decisions."""
import json
import os
import re
from datetime import date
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

# Exact street, unit (when supplied), city, state and ZIP tokens must
# co-occur in the title and the same cached excerpt. False negatives are
# preferable to attributing repairs from an adjacent or comparable property.
SUFFIXES = {"street":"st","avenue":"ave","road":"rd","drive":"dr","boulevard":"blvd",
            "lane":"ln","court":"ct","place":"pl","circle":"cir","terrace":"ter",
            "highway":"hwy","parkway":"pkwy","apartment":"unit","apt":"unit",
            "north":"n","south":"s","east":"e","west":"w"}
REPAIR = re.compile(r"\b(?:repair(?:s|ed|ing)?|rehab(?:ilitation)?|renovat(?:e|ed|ion|ions)|"
                    r"fixer|fix[ -]?up|needs? work|as[ -]is|roof(?:ing)?|foundation|structural|"
                    r"plumbing|electrical|hvac|heating|water damage|fire damage|mold|"
                    r"termite(?:s)?|septic|drywall|flooring|windows?|kitchen|bathroom|"
                    r"updated|upgraded|condition|water heater)\b", re.I)
OTHER_PROPERTY = re.compile(r"\b(?:nearby|comparable|similar homes?|other homes?|neighboring|"
                            r"other listings?|homes? for sale nearby)\b", re.I)
STREET_ADDRESS = re.compile(r"\b\d{1,8}[a-z]?\s+(?:[a-z0-9]+\s+){1,7}(?:st|ave|rd|dr|blvd|ln|ct|pl|cir|ter|hwy|pkwy)\b")

def address_tokens(value):
    # '#' is a unit marker, not interchangeable with its absence.
    return [SUFFIXES.get(word, word) for word in re.findall(r"[a-z0-9]+", value.casefold().replace("#", " unit "))]

def full_address_tokens(address):
    tokens = address_tokens(address)
    if len(tokens) < 5 or not re.fullmatch(r"\d{1,8}[a-z]?", tokens[0]):
        return None
    # Formatted provider address must contain the full locality and 5-digit ZIP.
    if not re.fullmatch(r"\d{5}", tokens[-1]) or not re.fullmatch(r"[a-z]{2}", tokens[-2]):
        return None
    return tokens

def contains_address(text, expected):
    tokens = address_tokens(text)
    return any(tokens[i:i+len(expected)] == expected for i in range(len(tokens)-len(expected)+1))

def other_street(text, expected):
    # More than one distinct street address means the excerpt may describe
    # another property. Ignore all such ambiguous passages.
    normalized = " ".join(address_tokens(text))
    target = " ".join(expected)
    return any(match.group() not in target for match in STREET_ADDRESS.finditer(normalized))

def short_repair_excerpt(highlight, title, expected):
    if not isinstance(highlight, str) or len(highlight) > 8000:
        return None
    plain = " ".join(highlight.split())
    if not contains_address(title, expected) or not contains_address(plain, expected):
        return None
    if OTHER_PROPERTY.search(plain) or other_street(plain, expected):
        return None
    # Do not create synthesized claims, stitch passages, or cut negation.
    # Return one complete short sentence or the complete short highlight.
    if REPAIR.search(plain) and len(plain) <= 220 and len(plain.split()) <= 25:
        return plain
    for sentence in re.split(r"(?<=[.!?])\s+", plain):
        if REPAIR.search(sentence) and len(sentence) <= 220 and len(sentence.split()) <= 25:
            return sentence
    return None

def publication_date(value):
    if not isinstance(value, str):
        return None
    try:
        return date.fromisoformat(value[:10]).isoformat()
    except ValueError:
        return None

def source_links(payload, address=None):
    if not isinstance(payload, dict) or not isinstance(payload.get("results"), list):
        raise ValueError("Malformed result")
    links = []
    seen = set()
    expected = full_address_tokens(address) if isinstance(address, str) else None
    for result in payload["results"][:8]:
        if not isinstance(result, dict):
            continue
        url = safe_result_url(result.get("url"))
        if url is None or url in seen:
            continue
        seen.add(url)
        title = result.get("title")
        title = " ".join(title.split())[:220] if isinstance(title, str) else ""
        source = {"url":url,"title":title or urlsplit(url).hostname}
        snippets = result.get("highlights")
        if expected and isinstance(snippets, list) and not other_street(title, expected):
            # One short attributed quote per source. All content is cached and
            # unverified, regardless of publishedDate. Ignore images/text.
            for snippet in snippets[:8]:
                excerpt = short_repair_excerpt(snippet, title, expected)
                if excerpt:
                    source["repair_highlight"] = {"quote":excerpt,
                        "published_date":publication_date(result.get("publishedDate")),
                        "status":"cached_unverified"}
                    break
        links.append(source)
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
    # retries, no separate contents retrieval, no arbitrary query or provider URL.
    api_key = key()
    if not api_key:
        raise HTTPException(503, "Independent search key unavailable.")
    try:
        reserved = client.rpc("reserve_wholesale_exa_search", {}).execute().data
    except Exception:
        raise HTTPException(503, "Independent reservation failed. No request sent.") from None
    if type(reserved) is not int or not 1 <= reserved <= CAP:
        raise HTTPException(429, "Independent source search allowance unavailable or exhausted.")
    query = f'Current real estate listing for "{address}" current listing status active off market listing removed sold pending sale terms asking price auction starting bid broker official notice listing description property condition repair roof foundation HVAC'
    request = Request("https://api.exa.ai/search",
        data=json.dumps({"query":query, "type":"lite", "numResults":8, "userLocation":"US", "contents":{"highlights":{"maxCharacters":1200}}}).encode(),
        headers={"x-api-key":api_key,"Content-Type":"application/json","Accept":"application/json"},method="POST")
    try:
        with build_opener(NoRedirect()).open(request, timeout=15) as response:
            raw = response.read(MAX_RESPONSE_BYTES+1)
        if len(raw) > MAX_RESPONSE_BYTES:
            raise ValueError("Oversized result")
        links = source_links(json.loads(raw), address)
    except HTTPError as exc:
        if exc.code in (402, 429):
            raise HTTPException(429, "Independent provider quota unavailable. Reservation retained; no retry.") from None
        raise HTTPException(502, "Independent source search failed. Reservation retained; no retry.") from None
    except Exception:
        raise HTTPException(502, "Independent source search failed. Reservation retained; no retry.") from None
    # Links and bounded cached quotes are ephemeral claims, not evidence; never write the
    # provider output to database, never change sale status or asking price.
    return {"sources":links,"verified":False,"remaining":CAP-reserved,"cap":CAP}
