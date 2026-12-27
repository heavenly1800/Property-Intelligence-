"""Selected-listing facts from existing RentCast cache, never debt inference."""
from datetime import date
from math import isfinite

from uuid import UUID
from pydantic import BaseModel, ConfigDict
from app.schemas.wholesale_opportunity import City, State, ProviderPropertyType
from app.routers.wholesale_engine import property_identity, coordinates

class SellerEvidenceInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    city: City
    state: State
    property_type: ProviderPropertyType
    property_id: UUID

def text(value):
    return " ".join(value.strip().split()) if isinstance(value,str) else ""

from app.services.wholesale_listing_evidence import listing_representation

def listed_by(record):
    return listing_representation(record)

def valid_market(record, query):
    return (text(record.get("city")).casefold()==query.city.casefold() and text(record.get("state")).upper()==query.state
        and text(record.get("propertyType")).casefold()==query.property_type.casefold())

def selected_listing(records, query):
    matches=[]
    for row in records:
        if not isinstance(row,dict) or not valid_market(row,query):continue
        address=text(row.get("formattedAddress"))
        if not address:continue
        identity=property_identity(row,address,coordinates(row))
        if identity==str(query.property_id):matches.append(row)
    return matches[0] if len(matches)==1 else None

def sale_fact(record,today):
    value=record.get("lastSalePrice")
    if isinstance(value,bool) or not isinstance(value,(int,float)) or not isfinite(value) or value<=0:return None
    try: day=date.fromisoformat(text(record.get("lastSaleDate"))[:10])
    except ValueError:return None
    if day>today:return None
    return (day.isoformat(),float(value))

def seller_evidence(entries, query, *, today):
    listing_entry=entries.get("listings/sale") or {}
    property_entry=entries.get("properties") or {}
    listings=listing_entry.get("payload")
    properties=property_entry.get("payload")
    listing=selected_listing(listings,query) if isinstance(listings,list) else None
    representation=listed_by(listing) if listing else {"status":"unknown","basis":"Exact selected listing not found in current market cache."}
    observed=None
    county=None
    if listing:
        # Provider ID is required: never match a nearby sale or infer from address alone.
        provider_id=text(listing.get("id"))
        county=text(listing.get("county")) or None
        if provider_id and isinstance(properties,list):
            matches=[record for record in properties if isinstance(record,dict) and valid_market(record,query) and text(record.get("id")).casefold()==provider_id.casefold()]
            # Duplicate records must corroborate the fact; a missing or conflicting record invalidates it.
            facts={sale_fact(record,today) for record in matches}
            if len(facts)==1 and None not in facts:
                day,price=facts.pop()
                observed={"date":day,"price":price,"basis":"Latest reported sale in cached county-derived RentCast property record; may not be current owner's acquisition or arm's-length purchase."}
    return {"representation":representation,"latest_reported_sale":observed,"county":county,
            "listing_cache_fetched_at":listing_entry.get("fetched"),"property_cache_fetched_at":property_entry.get("fetched"),
            "current_owner_acquisition":None,"original_recorded_loan":None,"outstanding_payoff":None,
            "lien_status":"unknown","live_requests":0,
            "source":"RentCast cached listing and county-derived property records; not an independently verified deed, title or payoff."}
