from uuid import UUID
from fastapi import APIRouter, HTTPException, Query, Request
from app.core.auth import require_permission
from app.routers.wholesale_scanner_router import local_only
from app.services.deal_investor_shortlist import AddCandidate, UpdateCandidate, list_candidates, reconstruct, mutate

router=APIRouter(prefix="/wholesale-scanner/opportunities",tags=["private-investor-shortlist"])
def manager(request):
    local_only(request)
    actor=require_permission("crm.manage")
    if not actor.organization_id:raise HTTPException(403,"Select an organization.")
    return actor

@router.get("/{property_id}/investor-shortlist")
def listing(property_id:str,request:Request):
    actor=manager(request)
    return list_candidates(actor.organization_id,property_id)

@router.post("/{property_id}/investor-shortlist",status_code=201)
def add(property_id:str,data:AddCandidate,request:Request):
    actor=manager(request)
    values=reconstruct(actor.organization_id,property_id,data)
    return mutate(actor,property_id,"add",values=values)

@router.patch("/{property_id}/investor-shortlist/{candidate_id}")
def update(property_id:str,candidate_id:UUID,data:UpdateCandidate,request:Request):
    actor=manager(request)
    return mutate(actor,property_id,"update",candidate_id,data.expected_version,data.model_dump(exclude={"expected_version"}))

@router.delete("/{property_id}/investor-shortlist/{candidate_id}")
def delete(property_id:str,candidate_id:UUID,request:Request,expected_version:int=Query(ge=1,lt=2_147_483_647)):
    actor=manager(request)
    return mutate(actor,property_id,"delete",candidate_id,expected_version)
