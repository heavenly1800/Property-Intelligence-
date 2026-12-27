"""Explicit owner-only refresh of one exact stored active-listing page."""
import json
import os
from datetime import datetime, timedelta, timezone
from typing import Literal
from urllib.parse import urlencode
from urllib.request import Request
from uuid import UUID
from fastapi import HTTPException
from pydantic import AwareDatetime, BaseModel, ConfigDict, field_validator
from app.routers import wholesale_rentcast
from app.schemas.wholesale_opportunity import City, State, ProviderPropertyType
from app.services.wholesale_cache_inventory import cache_inventory, cached_market
from app.services.wholesale_opportunity_service import market_requests
from app.services.wholesale_watchlist_snapshot import snapshot_time

MIN_REFRESH_AGE=timedelta(days=7)
MAX_BYTES=20*1024*1024
MAX_ROWS=500

class ListingRefreshInput(BaseModel):
    model_config=ConfigDict(extra="forbid")
    city: City
    state: State
    property_type: ProviderPropertyType="Single Family"
    previous_fetched: AwareDatetime
    confirm_one_request: Literal[True]

    @field_validator("confirm_one_request",mode="before")
    @classmethod
    def explicit_confirmation(cls,value):
        if value is not True: raise ValueError("A deliberate one-request confirmation is required")
        return value

def enabled():
    return os.getenv("PI_WHOLESALE_LISTING_REFRESH")=="1"

def provider_key():
    key=os.getenv("RENTCAST_API_KEY","").strip()
    return key if key and key.isascii() and not any(c.isspace() for c in key) else None

def listing_query(city,state,property_type):
    endpoint,params=market_requests(city,state,property_type)[0]
    return endpoint+"?"+urlencode(sorted(params.items()))

def preview(database,city,state,property_type,budget,allowance,*,now=None):
    now=now or datetime.now(timezone.utc)
    markets=[item for item in cache_inventory(database) if item["listing_cached"]]
    match=next((item for item in markets if item["city"]==city.strip() and item["state"]==state.upper()
                and item["property_type"]==property_type),None)
    if match is None: match=cached_market(markets,city,state,property_type)
    if not match: raise HTTPException(409,"No existing listing page for this exact market and property type. No refresh available.")
    fetched=snapshot_time(match["listing_fetched"])
    due=datetime.fromisoformat(fetched)+MIN_REFRESH_AGE
    query=listing_query(match["city"],match["state"],property_type)
    # Metadata-only read; missing migration fails closed.
    claims=(database.table("wholesale_listing_refresh_claims").select("claim_id")
            .eq("query",query).eq("previous_fetched",fetched).execute().data)
    if not isinstance(claims,list) or len(claims)>1: raise RuntimeError("Invalid refresh metadata")
    reason=None
    if not enabled(): reason="Paid listing refresh is not enabled."
    elif allowance!=-1: reason="Refresh requires the owner's approved unlimited personal allowance."
    elif not budget["live_enabled"] or budget["remaining"]<1: reason="Live provider requests are disabled or the shared allowance is exhausted."
    elif not provider_key(): reason="The provider connection is unavailable."
    elif claims: reason="A refresh was already reserved for this cached version. Automatic retry is blocked."
    elif due>now: reason="The cached page must be at least seven days old."
    return {"eligible":reason is None,"reason":reason,"city":match["city"],"state":match["state"],"property_type":property_type,
            "previous_fetched":fetched,"next_eligible_at":due.isoformat(),"remaining":budget["remaining"],"request_cost":1,"sales_cached":match["sales_cached"]}

def validate_payload(value,city,state,property_type):
    if not isinstance(value,list) or len(value)>MAX_ROWS: raise ValueError("Invalid listing page")
    for item in value:
        if not isinstance(item,dict): raise ValueError("Invalid listing record")
        address,status=item.get("formattedAddress"),item.get("status")
        if not isinstance(address,str) or not 1<=len(address.strip())<=300 or not isinstance(status,str) or not 1<=len(status.strip())<=80:
            raise ValueError("Missing listing identity or source status")
        for field,expected in (("city",city),("state",state),("propertyType",property_type)):
            reported=item.get(field)
            if reported is not None and (not isinstance(reported,str) or reported.strip().casefold()!=expected.casefold()):
                raise ValueError("Listing record not in requested market or type")
    return value

def _reject_constant(value): raise ValueError("Nonfinite JSON number")

def refresh(database,ctx,data,status):
    if not enabled() or ctx.role!="owner" or not ctx.organization_id or not data.confirm_one_request:
        raise HTTPException(403,"Explicit owner refresh approval required. No request sent.")
    previous=data.previous_fetched.astimezone(timezone.utc).isoformat()
    if (data.city!=status["city"] or data.state!=status["state"] or data.property_type!=status["property_type"]
        or previous!=status["previous_fetched"]):
        raise HTTPException(409,"The cached version changed. Check refresh eligibility again. No request sent.")
    if not status["eligible"]: raise HTTPException(409,(status["reason"] or "Refresh unavailable.")+" No request sent.")
    key=provider_key()
    if not key: raise HTTPException(503,"Provider connection unavailable. No request sent.")
    query=listing_query(data.city,data.state,data.property_type)
    request=Request("https://api.rentcast.io/v1/"+query,headers={"X-Api-Key":key,"Accept":"application/json"},method="GET")
    try:
        claimed=database.rpc("reserve_wholesale_listing_refresh",{"p_query":query,"p_previous_fetched":previous,
            "p_organization_id":ctx.organization_id,"p_actor_user_id":ctx.user_id}).execute().data
        if claimed is not None and (not isinstance(claimed,str) or str(UUID(claimed))!=claimed.lower()):
            raise ValueError("Invalid reservation")
    except Exception:
        raise HTTPException(503,"Reservation unavailable or uncertain. No provider request sent; do not retry without checking eligibility.") from None
    if claimed is None: raise HTTPException(409,"Refresh reservation denied or already claimed. No request sent; check eligibility again.")
    try:
        # One GET only, redirects rejected, no retries.
        with wholesale_rentcast.build_opener(wholesale_rentcast.NoRedirect()).open(request,timeout=30) as response:
            raw=response.read(MAX_BYTES+1)
        if len(raw)>MAX_BYTES: raise ValueError("Listing page too large")
        payload=validate_payload(json.loads(raw,parse_constant=_reject_constant),data.city,data.state,data.property_type)
    except Exception:
        raise HTTPException(502,"Listing refresh failed after reservation. Previous cache kept; one request reserved; no automatic retry.") from None
    try:
        completed=database.rpc("complete_wholesale_listing_refresh",{"p_claim_id":claimed,"p_payload":payload}).execute().data
        new_fetched=snapshot_time(completed)
        if datetime.fromisoformat(new_fetched)<=data.previous_fetched: raise ValueError("Invalid completion timestamp")
    except Exception:
        # Lost completion response is ambiguous; never retry or assume rollback.
        raise HTTPException(503,"Provider request reserved; cache save could not be confirmed. Check the stored page. No automatic retry.") from None
    return {"city":data.city,"state":data.state,"property_type":data.property_type,
            "previous_fetched":previous,"fetched_at":new_fetched,"listing_count":len(payload),"requests_reserved":1}
