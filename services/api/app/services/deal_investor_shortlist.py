"""Manager-only shortlist; rediscover from existing cached/authorized sources, never network-fetch."""
from datetime import datetime, timezone
from typing import Annotated, Literal
from uuid import UUID
from pydantic import BaseModel, ConfigDict, Field, StringConstraints, model_validator
from fastapi import HTTPException
from postgrest.exceptions import APIError
from app.infrastructure.database.supabase import request_supabase, service_supabase
from app.infrastructure.database.buyer_preferences_repository import BuyerPreferencesRepository
from app.schemas.buyer_preferences import MatchSubject, Strategy
from app.services.buyer.preferences_matching import match_preferences
from app.services.investor_records import InvestorRecordInput, search_investor_records
from app.services.wholesale_opportunity_service import get_opportunity, market_cache

Price=Annotated[float,Field(gt=0,le=1_000_000_000,allow_inf_nan=False)]
Text=Annotated[str,StringConstraints(strip_whitespace=True,min_length=1,max_length=150)]
Version=Annotated[int,Field(ge=1,lt=2_147_483_647,strict=True)]
PropertyMap={"Single Family":"single_family","Condo":"condo","Townhouse":"townhouse","Manufactured":"manufactured","Multi-Family":"multifamily","Land":"land"}
class AddCandidate(BaseModel):
    model_config=ConfigDict(extra="forbid")
    source_kind: Literal["private_directory","cached_sale_records"]
    buyer_id: UUID|None=None
    business_name: Text|None=None
    buyer_price: Price
    strategy: Strategy|None=None
    @model_validator(mode="after")
    def check_source(self):
        if self.source_kind=="private_directory":
            if self.buyer_id is None or self.business_name is not None or self.strategy is None:raise ValueError("Choose a private buyer and strategy.")
        elif self.business_name is None or self.buyer_id is not None or self.strategy is not None:raise ValueError("Choose a cached business candidate.")
        return self

class UpdateCandidate(BaseModel):
    model_config=ConfigDict(extra="forbid")
    expected_version: Version
    stage: Literal["research","record_verified","criteria_confirmed"]
    verification_reference: Annotated[str,StringConstraints(strip_whitespace=True,max_length=250)]=""
    verification_note: Annotated[str,StringConstraints(strip_whitespace=True,max_length=300)]=""
    @model_validator(mode="after")
    def check_evidence(self):
        if self.stage!="research" and (not self.verification_reference or not self.verification_note):
            raise ValueError("Enter an independent source and finding before marking reviewed.")
        return self

def unavailable(exc):
    if getattr(exc,"code",None) in {"PGRST205","PGRST202","42P01","42883"}:
        return HTTPException(503,"Private shortlist is not installed in this environment.")
    if getattr(exc,"code",None)=="42501":return HTTPException(403,"Shortlist permission denied.")
    if getattr(exc,"code",None)=="23514":return HTTPException(409,"Shortlist limit reached or invalid candidate.")
    return HTTPException(503,"Private shortlist unavailable. No provider request was made.")

def list_candidates(org,property_id):
    # Explicit organization predicate, authenticated request client and DB RLS.
    get_opportunity(org,property_id)
    try:
        rows=request_supabase().table("deal_investor_shortlist").select("*").eq("organization_id",org).eq("property_id",property_id).order("created_at").limit(30).execute().data
    except APIError as exc:raise unavailable(exc) from None
    # Resolve current private display names only from the manager-only directory.
    if any(row.get("buyer_id") for row in rows):
        directory={str(row["buyer_id"]):row for row in BuyerPreferencesRepository.list(org)}
    else:directory={}
    return [{**row,"display_name":(directory.get(str(row.get("buyer_id"))) or {}).get("buyer_name") or row.get("business_name") or "Private buyer unavailable",
             "directory_current":bool((directory.get(str(row.get("buyer_id"))) or {}).get("active")) if row.get("buyer_id") else None,
             "directory_updated_at":(directory.get(str(row.get("buyer_id"))) or {}).get("updated_at")} for row in rows]

def reconstruct(org,property_id,data):
    saved=get_opportunity(org,property_id)
    market=saved["market_snapshot"];row=market["row"]
    city=market.get("city") or row.get("city");state=market.get("state") or row.get("state")
    property_type=(market.get("underwriting_inputs") or {}).get("property_type") or row.get("property_type")
    base={"source_kind":data.source_kind,"modeled_buyer_price":data.buyer_price}
    if not city or not state:raise HTTPException(422,"Saved market location is unavailable.")
    if data.source_kind=="private_directory":
        if property_type not in PropertyMap:raise HTTPException(422,"This property type cannot be matched to the private directory.")
        subject=MatchSubject(city=city,state=state,property_type=PropertyMap[property_type],strategy=data.strategy,buyer_price=data.buyer_price)
        matches=match_preferences(BuyerPreferencesRepository.list(org,active_only=True),subject)
        candidate=next((item for item in matches if str(item["buyer_id"])==str(data.buyer_id)),None)
        if not candidate:raise HTTPException(409,"Buyer preferences changed or no longer match. Run the private match again.")
        return {**base,"buyer_id":str(data.buyer_id),"source_at":candidate["updated_at"],"reason":" ".join(candidate["reasons"])[:500],"strategy":data.strategy}
    try:
        q=InvestorRecordInput(city=city,state=state,property_type=property_type,buyer_price=data.buyer_price,
                             sqft=row.get("sqft") if isinstance(row.get("sqft"),(int,float)) and row["sqft"]>0 else None,
                             zip_code=row.get("zip_code") if isinstance(row.get("zip_code"),str) and len(row["zip_code"])==5 and row["zip_code"].isdigit() else None)
        entry=market_cache(q.city,q.state,property_type=q.property_type,include_payload=True,client=service_supabase).get("properties")
        if not entry or not isinstance(entry.get("payload"),list):raise HTTPException(409,"Cached sales unavailable. No live search was made.")
        result=search_investor_records(entry["payload"],q,today=datetime.now(timezone.utc).date(),fetched=entry.get("fetched"))
    except HTTPException:raise
    except Exception:raise HTTPException(503,"Could not verify the cached candidate. No live request was made.") from None
    candidate=next((c for c in result["candidates"] if c["business_name"]==data.business_name),None)
    if not candidate:raise HTTPException(409,"Cached candidate no longer matches. Run the cached investor search again.")
    return {**base,"business_name":candidate["business_name"],"source_at":result.get("cache_fetched_at"),
            "reason":f'{candidate["matching_property_count"]} similar sale records with this current business owner; latest reported sale {candidate["most_recent_sale"]}. Actual purchaser and intent unverified.'}

def mutate(actor,property_id,action,candidate_id=None,version=None,values=None):
    try:
        rows=service_supabase.rpc("mutate_deal_investor_shortlist",{
            "p_organization_id":actor.organization_id,"p_actor_id":actor.user_id,"p_property_id":property_id,
            "p_action":action,"p_candidate_id":str(candidate_id) if candidate_id else None,"p_expected_version":version,"p_values":values or {},
        }).execute().data
    except APIError as exc:raise unavailable(exc) from None
    if not rows:raise HTTPException(409,"Candidate already saved, removed or updated. Reload shortlist.")
    # Return only the updated ID/revision; clients reload the RLS-protected list.
    return {"candidate_id":rows[0]["candidate_id"],"version":rows[0]["version"]}
