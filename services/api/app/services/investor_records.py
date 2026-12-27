"""Find business candidates in already cached, county-derived property records.

RentCast supplies last sale and current owner, not the grantee for that sale.
Never infer a confirmed transaction purchaser or disclose individual owner data.
"""
from collections import defaultdict
from datetime import date
from math import floor, isfinite
import re
from statistics import median
from typing import Annotated

from pydantic import BaseModel, ConfigDict, Field, StringConstraints

from app.schemas.wholesale_opportunity import City, State, ProviderPropertyType

SOURCE = "RentCast property records (county-derived sales and current owner)"
SCHEMA_URL = "https://developers.rentcast.io/reference/property-data-schema"
# A fixed 0.05-degree grid is intentionally much coarser than parcel precision.
# Suppress sparse cells altogether: the API never returns property coordinates.
CELL_DEGREES = .05
MIN_CELL_RECORDS = 3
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


def county_key(value):
    return text(value).casefold().removesuffix(" county").strip()


def parcel_key(value):
    return re.sub(r"[^a-z0-9]", "", text(value).casefold())


def zip_code_for(record):
    value = text(record.get("zipCode"))
    return value if re.fullmatch(r"\d{5}", value) else None


def activity_cell(record):
    """Return coarse US geographic grid indices, never exact coordinates."""
    coordinates = (record.get("latitude"), record.get("longitude"))
    if any(isinstance(v, bool) or not isinstance(v, (float, int)) or not -180 <= v <= 180 for v in coordinates):
        return None
    lat, lon = coordinates
    # Continental US, Alaska (including Aleutians), Hawaii, and US territories.
    # Missing/default coordinates and impossible locations are not plotted.
    if not 13 <= lat <= 72 or not (-180 <= lon <= -60 or 140 <= lon <= 180):
        return None
    return floor(lat / CELL_DEGREES), floor(lon / CELL_DEGREES)


def summarize_activity(accepted, locations, zip_locations, subject_zip):
    zip_counts = defaultdict(lambda: {"sale_records": 0, "business_owner_records": 0, "businesses": set()})
    cells = defaultdict(lambda: {"sale_records": 0, "business_owner_records": 0, "zip_counts": defaultdict(int)})
    not_located, zip_unknown = 0, 0
    for identity, name in accepted:
        zips = zip_locations[identity]
        zipcode = next(iter(zips)) if len(zips) == 1 else None
        if zipcode:
            area = zip_counts[zipcode]
            area["sale_records"] += 1
            if name:
                area["business_owner_records"] += 1
                area["businesses"].add(name_key(name))
        else:
            zip_unknown += 1
        choices = locations[identity]
        cell = next(iter(choices)) if len(choices) == 1 else None
        if cell is None:
            not_located += 1
            continue
        cells[cell]["sale_records"] += 1
        if name:
            cells[cell]["business_owner_records"] += 1
        if zipcode:
            cells[cell]["zip_counts"][zipcode] += 1

    mapped = []
    sparse = 0
    for (north_index, east_index), value in sorted(cells.items()):
        if value["sale_records"] < MIN_CELL_RECORDS:
            sparse += value["sale_records"]
            continue
        # Show only ZIP labels supported by at least three sales in this cell.
        # Never expose per-ZIP counts for small subgroups inside an area.
        mapped.append({"north_index": north_index, "east_index": east_index,
                       "sale_records": value["sale_records"],
                       "business_owner_records": value["business_owner_records"],
                       "area_zip_codes": sorted(zipcode for zipcode, count in value["zip_counts"].items()
                                                 if count >= MIN_CELL_RECORDS)})

    zip_activity = [{"zip_code": zipcode, "sale_records": value["sale_records"],
                     "business_owner_records": value["business_owner_records"],
                     "distinct_current_business_owners": len(value["businesses"])}
                    for zipcode, value in zip_counts.items()]
    zip_activity.sort(key=lambda z: (-int(z["zip_code"] == subject_zip), -z["sale_records"], z["zip_code"]))
    return {
        "zip_activity": zip_activity,
        "unknown_zip_records": zip_unknown,
        "map_cells": mapped,
        "cell_degrees": CELL_DEGREES,
        "minimum_records_per_cell": MIN_CELL_RECORDS,
        "mapped_records": sum(c["sale_records"] for c in mapped),
        "missing_or_conflicting_coordinates": not_located,
        "sparse_cell_records": sparse,
        "subject_zip": subject_zip,
        # The documented RentCast /properties sale history has no named
        # transaction grantee or deed instrument, even if a third-party object
        # includes an undocumented key with that name. Do not claim a verified sale.
        "grantee_evidence_available": False,
        "deed_type_available": False,
    }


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
        normalized_county, normalized_parcel = county_key(county), parcel_key(parcel)
        identity = (f"{normalized_county}:{normalized_parcel}" if normalized_parcel and normalized_county
                    else text(record.get("id")) or text(record.get("formattedAddress")))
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
    duplicates, locations, zip_locations = defaultdict(set), defaultdict(set), defaultdict(set)
    for identity, record, day, price, size, name in base:
        duplicates[identity].add((name_key(name) if name else None, day, price))
        locations[identity].add(activity_cell(record))
        zip_locations[identity].add(zip_code_for(record))
    groups = defaultdict(list)
    accepted = []
    qualifying = 0
    for identity, record, day, price, size, name in base:
        if identity in seen or len(duplicates[identity]) != 1 or len(grouped_sales[(day, price)]) >= 3: continue
        seen.add(identity)
        qualifying += 1
        accepted.append((identity, name))
        if not name: continue
        zips = zip_locations[identity]
        zip_code = next(iter(zips)) if len(zips) == 1 else None
        county = text(record.get("county"))
        county = county if len(county) <= 100 and re.fullmatch(r"[\w .'-]+",county) else None
        parcel = text(record.get("assessorID"))
        parcel = parcel if 1 <= len(parcel) <= 50 and re.fullmatch(r"[A-Za-z0-9 .-]+", parcel) else None
        # Output only business name and transaction facts, not property addresses,
        # owner contact info, or source IDs that may contain an address.
        groups[name_key(name)].append({"business_name":name,"sale_date":day.isoformat(),"sale_price":price,"square_feet":size,"zip_code":zip_code,"county":county,"assessor_parcel_id":parcel,"transaction_kind":"reported_sale","deed_type":None,"grantee_status":"not_provided"})
    candidates = []
    for rows in groups.values():
        rows.sort(key=lambda r: (r["sale_date"], -abs(r["sale_price"]-query.buyer_price)),reverse=True)
        same_zip = sum(bool(query.zip_code and r["zip_code"]==query.zip_code) for r in rows)
        price_mid = median(r["sale_price"] for r in rows)
        zip_matches = defaultdict(int)
        for row in rows:
            if row["zip_code"]:
                zip_matches[row["zip_code"]] += 1
        candidates.append({"zip_matches":dict(sorted(zip_matches.items())),"purchaser_status":"current_owner_only","business_name":rows[0]["business_name"],"matching_property_count":len(rows),"same_zip_count":same_zip,"most_recent_sale":rows[0]["sale_date"],"median_sale_price":price_mid,"min_sale_price":min(r["sale_price"] for r in rows),"max_sale_price":max(r["sale_price"] for r in rows),"evidence":[{k:v for k,v in row.items() if k!="business_name"} for row in rows[:8]]})
    candidates.sort(key=lambda r:(-r["matching_property_count"],-r["same_zip_count"],abs(r["median_sale_price"]-query.buyer_price),-date.fromisoformat(r["most_recent_sale"]).toordinal(),r["business_name"].casefold()))
    return {"source":SOURCE,"source_url":SCHEMA_URL,"cache_fetched_at":fetched,"records_reviewed":len(records),"comparable_records":qualifying,"business_candidates":len(candidates),"candidates":candidates[:30],"price_range":{"low":round(low,2),"high":round(high,2)},"size_filter_applied":query.sqft is not None,"lookback_days":180,"live_requests":0,"activity":summarize_activity(accepted, locations, zip_locations, query.zip_code),"buyer_verification":"Recent sale plus current business owner is a lead, not a verified deed grantee or evidence of current buying intent. Verify with county deed/transfer records."}
