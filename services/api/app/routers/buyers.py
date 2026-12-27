from fastapi import APIRouter, HTTPException
from uuid import UUID
from app.infrastructure.database.buyer_preferences_repository import BuyerPreferencesRepository
from app.schemas.buyer_preferences import BuyerPreferenceInput, MatchSubject
from app.services.buyer.preferences_matching import match_preferences

from app.core.auth import require_permission
from app.services.buyer.models import BuyerMatchResult
from app.services.buyer_service import BuyerService

router = APIRouter(
    prefix="/buyers",
    tags=["Buyers"],
)


def buyer_directory_org():
    actor = require_permission("crm.manage")
    if not actor.organization_id:
        raise HTTPException(403, "An organization is required.")
    return actor.organization_id

@router.get("/preferences")
async def buyer_preferences():
    return BuyerPreferencesRepository.list(buyer_directory_org())

@router.post("/preferences", status_code=201)
async def create_buyer_preference(request: BuyerPreferenceInput):
    return BuyerPreferencesRepository.create(
        buyer_directory_org(), request.model_dump(exclude={"permission_confirmed"}, mode="json")
    )

@router.put("/preferences/{buyer_id}")
async def update_buyer_preference(buyer_id: UUID, request: BuyerPreferenceInput):
    row = BuyerPreferencesRepository.update(
        buyer_directory_org(), buyer_id, request.model_dump(exclude={"permission_confirmed"}, mode="json")
    )
    if not row:
        raise HTTPException(404, "Buyer preference was not found.")
    return row

@router.delete("/preferences/{buyer_id}", status_code=204)
async def delete_buyer_preference(buyer_id: UUID):
    if not BuyerPreferencesRepository.delete(buyer_directory_org(), buyer_id):
        raise HTTPException(404, "Buyer preference was not found.")

@router.post("/match")
async def match_entered_preferences(request: MatchSubject):
    rows = BuyerPreferencesRepository.list(buyer_directory_org(), active_only=True)
    return {"matches": match_preferences(rows, request),
            "basis": "Entered criteria only. Matching does not verify buyer interest, funds, or intent."}

@router.get("/{property_id}", response_model=BuyerMatchResult)
async def get_buyers(property_id: str):
    require_permission("analysis.read")
    result = BuyerService().find_buyers(property_id)

    if result is None:
        raise HTTPException(
            status_code=404,
            detail="Property not found.",
        )

    return result
