"""Find business candidates in already cached, county-derived property records.

RentCast supplies last sale and current owner, not the grantee for that sale.
Never infer a confirmed transaction purchaser or disclose individual owner data.
"""
from collections import defaultdict
from datetime import date
from math import isfinite
import re
from statistics import median
from typing import Annotated

from pydantic import BaseModel, ConfigDict, Field, StringConstraints

from app.schemas.wholesale_opportunity import City, State, ProviderPropertyType

SOURCE = "RentCast property records (county-derived sales and current owner)"
SCHEMA_URL = "https://developers.rentcast.io/reference/property-data-schema"
BUSINESS_SUFFIX = re.compile(r"(?:\bL\.?L\.?C\.?|\bL\.?L\.?P\.?|\bL\.?P\.?|\bINC\.?|\bINCORPORATED|\bCORP\.?|\bCORPORATION|\bLTD\.?|\bLIMITED)\s*$", re.I)
NON_INVESTOR = re.compile(r"\b(bank|federal|government|county|municipal|city of|state of|housing authority|school district|trust|trustee|credit union|mortgage)\b", re.I)

class InvestorRecordInput(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)
    city: City
    state: State
    property_type: ProviderPropertyType
    buyer_price: Annotated[float, Field(gt=0, le=100_000_000)]
    sqft: Annotated[float, Field(gt=0, le=10_000_000)] | None = None
    zip_code: Annotated[str, StringConstraints(pattern=r"^\d{5}$")] | None = None


def text(v):
    return " ".join(v.strip().split()) if isinstance(v, str) else ""


def number(v):
    if isinstance(v, bool) or not isinstance(v, (int, float)): return None
    return float(v) if isfinite(v) and v > 0 else None


def parsed_date(v):
    try: return date.fromisoformat(text(v)[:10])
    except ValueError: return None


def business_name(record):
    owner = record.get("owner")
    if not isinstance(owner, dict) or owner.get("type") != "Organization": return None
    names = owner.get("names")
    if not isinstance(names, list) or len(names) != 1: return None
    name = text(names[0])
    # Require explicit business legal form as well as organization's type. Never
    # surface trusts, personal owners, owner mailing addresses or joint owners.
    if not 3 <= len(name) <= 150 or not BUSINESS_SUFFIX.search(name) or NON_INVESTOR.search(name): return None
    if not re.fullmatch(r"[\w .,'&()/-]+", name, re.UNICODE): return None
    return name


def name_key(name):
    return re.sub(r"[^\w]", "", name.casefold())


def search_investor_records(records, query: InvestorRecordInput, *, today: date, fetched=None):
    """Strict matching on record market, type, positive priced sale, date, size.
    Deduplicate by source property ID; exclude ambiguous repeating bundle prices.
    Names never enter the result unless explicitly typed business organizations.
    """
    low, high = query.buyer_price * .65, query.buyer_price * 1.35
    base = []
    seen = set()
    grouped_sales = defaultdict(set)
    for record in records:
        if not isinstance(record, dict): continue
        parcel = text(record.get("assessorID"))
        county = text(record.get("county"))
        identity = (f"{county.casefold()}:{parcel.casefold()}" if parcel and county else text(record.get("id")) or text(record.get("formattedAddress")))
        day = parsed_date(record.get("lastSaleDate"))
        price = number(record.get("lastSalePrice"))
        if not identity or not day or not price or not 0 <= (today-day).days <= 180: continue
        if text(record.get("city")).casefold() != query.city.casefold() or text(record.get("state")).upper() != query.state: continue
        if text(record.get("propertyType")).casefold() != query.property_type.casefold(): continue
        grouped_sales[(day, price)].add(identity.casefold())
        if not low <= price <= high: continue
        size = number(record.get("squareFootage"))
        if query.sqft and (size is None or not .75 <= size/query.sqft <= 1.25): continue
        # Conflicting owner records for the same property are not double counted.
        name = business_name(record)
        base.append((identity.casefold(), record, day, price, size, name))
    duplicates = defaultdict(set)
    for identity, record, day, price, size, name in base:
        duplicates[identity].add((name_key(name) if name else None, day, price))
    groups = defaultdict(list)
    qualifying = 0
    for identity, record, day, price, size, name in base:
        if identity in seen or len(duplicates[identity]) != 1 or len(grouped_sales[(day, price)]) >= 3: continue
        seen.add(identity)
        qualifying += 1
        if not name: continue
        zip_code = text(record.get("zipCode"))
        zip_code = zip_code if re.fullmatch(r"\d{5}", zip_code) else None
        county = text(record.get("county"))
        county = county if len(county) <= 100 and re.fullmatch(r"[\w .'-]+",county) else None
        parcel = text(record.get("assessorID"))
        parcel = parcel if 1 <= len(parcel) <= 50 and re.fullmatch(r"[A-Za-z0-9 .-]+", parcel) else None
        # Output only business name and transaction facts, not property addresses,
        # owner contact info, or source IDs that may contain an address.
        groups[name_key(name)].append({"business_name":name,"sale_date":day.isoformat(),"sale_price":price,"square_feet":size,"zip_code":zip_code,"county":county,"assessor_parcel_id":parcel})
    candidates = []
    for rows in groups.values():
        rows.sort(key=lambda r: (r["sale_date"], -abs(r["sale_price"]-query.buyer_price)),reverse=True)
        same_zip = sum(bool(query.zip_code and r["zip_code"]==query.zip_code) for r in rows)
        price_mid = median(r["sale_price"] for r in rows)
        candidates.append({"business_name":rows[0]["business_name"],"matching_property_count":len(rows),"same_zip_count":same_zip,"most_recent_sale":rows[0]["sale_date"],"median_sale_price":price_mid,"min_sale_price":min(r["sale_price"] for r in rows),"max_sale_price":max(r["sale_price"] for r in rows),"evidence":[{k:v for k,v in row.items() if k!="business_name"} for row in rows[:8]]})
    candidates.sort(key=lambda r:(-r["matching_property_count"],-r["same_zip_count"],abs(r["median_sale_price"]-query.buyer_price),-date.fromisoformat(r["most_recent_sale"]).toordinal(),r["business_name"].casefold()))
    return {"source":SOURCE,"source_url":SCHEMA_URL,"cache_fetched_at":fetched,"records_reviewed":len(records),"comparable_records":qualifying,"business_candidates":len(candidates),"candidates":candidates[:30],"price_range":{"low":round(low,2),"high":round(high,2)},"size_filter_applied":query.sqft is not None,"lookback_days":180,"live_requests":0,"buyer_verification":"Recent sale plus current business owner is a lead, not a verified deed grantee or evidence of current buying intent. Verify with county deed/transfer records."}
