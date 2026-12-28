from fastapi import APIRouter, HTTPException, Query, Request
from app.core.auth import require_permission
from app.routers.wholesale_scanner_router import local_only
from app.services.private_seller_proposal_drafts import SaveDraft, read_draft, mutate_draft

router=APIRouter(prefix="/properties",tags=["private-seller-proposal-draft"])
def manager(request):
    local_only(request)
    actor=require_permission("crm.manage")
    if not actor.organization_id:raise HTTPException(403,"Select an organization.")
    return actor

@router.get("/{property_id}/seller-proposal-draft")
def read(property_id:str,request:Request):
    return read_draft(manager(request),property_id)

@router.put("/{property_id}/seller-proposal-draft")
def save(property_id:str,data:SaveDraft,request:Request):
    return mutate_draft(manager(request),property_id,"save",data.expected_version,data.draft.model_dump(mode="json"),data.modeled_price_at_save)

@router.delete("/{property_id}/seller-proposal-draft")
def discard(property_id:str,request:Request,expected_version:int=Query(ge=1,lt=2_147_483_647)):
    mutate_draft(manager(request),property_id,"discard",expected_version)
    return {"discarded":True}
