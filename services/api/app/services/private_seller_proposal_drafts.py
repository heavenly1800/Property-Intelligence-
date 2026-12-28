"""Private, editable nonbinding drafts; no email or provider side effects."""
import re
from typing import Annotated
from fastapi import HTTPException
from postgrest.exceptions import APIError
from pydantic import BaseModel, ConfigDict, Field, StringConstraints, StrictBool, model_validator
from app.infrastructure.database.supabase import request_supabase, service_supabase
from app.services.wholesale_opportunity_service import get_opportunity

Price=Annotated[float,Field(gt=0,le=100_000_000,allow_inf_nan=False)]
Version=Annotated[int,Field(ge=0,lt=2_147_483_647,strict=True)]
Name=Annotated[str,StringConstraints(max_length=150)]
Email=Annotated[str,StringConstraints(strip_whitespace=True,max_length=254)]
class DraftData(BaseModel):
    model_config=ConfigDict(extra="forbid")
    sender:Name=""
    recipient_name:Name=""
    recipient_email:Email=""
    price:Price|None=None
    timing:Annotated[str,StringConstraints(max_length=180)]=""
    inspection:Annotated[str,StringConstraints(max_length=500)]=""
    assignment:Annotated[str,StringConstraints(max_length=500)]=""
    other:Annotated[str,StringConstraints(max_length=750)]=""
    message:Annotated[str,StringConstraints(max_length=1000)]=""

    @model_validator(mode="after")
    def validate_recipient(self):
        if self.recipient_email and not re.fullmatch(r"[A-Za-z0-9.!#$%&'*+/=^_`{|}~-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+",self.recipient_email):
            raise ValueError("Use a single ordinary email address or leave it empty.")
        if any(c.isspace() for c in self.recipient_email):raise ValueError("Use a single ordinary email address.")
        return self

class SaveDraft(BaseModel):
    model_config=ConfigDict(extra="forbid")
    expected_version:Version
    draft:DraftData
    modeled_price_at_save:Price|None=None
    authorized_to_store_contact:StrictBool=False

    @model_validator(mode="after")
    def require_contact_authorization(self):
        if (self.draft.recipient_name.strip() or self.draft.recipient_email.strip()) and not self.authorized_to_store_contact:
            raise ValueError("Confirm you are authorized to store the recipient information.")
        return self

def persistence_error(exc):
    if getattr(exc,"code",None) in {"PGRST205","PGRST202","42P01","42883"}:
        return HTTPException(503,"Private proposal draft storage is not installed yet. Your current draft is not saved.")
    if getattr(exc,"code",None)=="42501":return HTTPException(403,"Private proposal draft permission denied.")
    return HTTPException(503,"Private proposal draft storage unavailable. Nothing was sent.")

def read_draft(actor,property_id):
    get_opportunity(actor.organization_id,property_id)
    try:
        rows=request_supabase().table("seller_proposal_drafts").select("draft_id,property_id,draft_data,modeled_price_at_save,version,updated_at").eq("organization_id",actor.organization_id).eq("property_id",property_id).eq("author_id",actor.user_id).limit(1).execute().data
    except APIError as exc:raise persistence_error(exc) from None
    return rows[0] if rows else None

def mutate_draft(actor,property_id,action,version,data=None,modeled_price=None):
    # Explicit membership check also runs transactionally inside the RPC.
    get_opportunity(actor.organization_id,property_id)
    try:
        rows=service_supabase.rpc("mutate_seller_proposal_draft",{
            "p_organization_id":actor.organization_id,"p_actor_id":actor.user_id,"p_property_id":property_id,
            "p_action":action,"p_expected_version":version,"p_data":data or {},"p_modeled_price":modeled_price,
        }).execute().data
    except APIError as exc:raise persistence_error(exc) from None
    if not rows:raise HTTPException(409,"This draft changed in another tab or was removed. Reopen it before saving.")
    row=rows[0]
    # Return only the author-specific draft facts; not identity columns.
    return {key:row[key] for key in ("draft_id","property_id","draft_data","modeled_price_at_save","version","updated_at")}
