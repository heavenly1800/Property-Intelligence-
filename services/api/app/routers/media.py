from fastapi import APIRouter, File, HTTPException, Query, Request, Response, UploadFile
from pydantic import BaseModel, ConfigDict, Field

from app.infrastructure.database.property_media_repository import PropertyMediaRepository
from app.services.property_media_service import PropertyMediaService
from app.infrastructure.database.property_media_analysis_repository import PropertyMediaAnalysisRepository
from app.services.vision_analysis_service import PropertyConditionAnalysisService
from app.core.resilience import protected_operation_async
from app.core.settings import get_settings

router = APIRouter(prefix="/properties/{property_id}/media", tags=["Property Media"])


class MediaUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")
    caption: str | None = Field(default=None, max_length=500)
    room_category: str | None = Field(default=None, max_length=100)
    source_url: str | None = Field(default=None, max_length=2048)
    sort_order: int | None = Field(default=None, ge=0)


@router.get("")
async def list_media(property_id: str, response: Response):
    response.headers["Cache-Control"] = "private, no-store"
    return PropertyMediaService.list(property_id)


@router.post("")
async def upload_media(property_id: str, response: Response, file: UploadFile = File(...)):
    response.headers["Cache-Control"] = "private, no-store"
    return await PropertyMediaService.upload(property_id, file)


@router.patch("/{media_id}")
async def update_media(property_id: str, media_id: str, data: MediaUpdate, response: Response):
    response.headers["Cache-Control"] = "private, no-store"
    return PropertyMediaService.update(property_id, media_id, data.model_dump(exclude_unset=True))


@router.delete("/{media_id}", status_code=204)
async def delete_media(property_id: str, media_id: str):
    PropertyMediaService.delete(property_id, media_id)
    # Removed photos must not contribute to a stale repair estimate. Rebuild
    # from the remaining stored analyses only; this never calls a vision API.
    PropertyMediaAnalysisRepository.delete_summary(property_id)
    await PropertyConditionAnalysisService.aggregate(property_id)


@router.post("/{media_id}/primary")
async def primary_media(property_id: str, media_id: str, response: Response):
    response.headers["Cache-Control"] = "private, no-store"
    return PropertyMediaService.set_primary(property_id, media_id)


@router.get("/{media_id}/image-url")
async def get_media_image_url(property_id: str, media_id: str, response: Response):
    response.headers["Cache-Control"] = "private, no-store"
    media = PropertyMediaService.get(property_id, media_id)
    image = PropertyMediaService.response(media)
    if not image["image_url"]:
        raise HTTPException(404, "Stored photo could not be opened.")
    return {"image_url": image["image_url"], "image_url_expires_in": image["image_url_expires_in"]}


@router.get("/analysis-capability")
async def get_analysis_capability(property_id: str, response: Response):
    """Return configuration readiness only; never contact the provider or expose its key."""
    response.headers["Cache-Control"] = "private, no-store"
    PropertyMediaRepository.require_property(property_id, "analysis.manage")
    settings = get_settings()
    return {"enabled": bool(settings.AI_ANALYSIS_ENABLED and settings.OPENAI_API_KEY),
            "max_batch_size": settings.PHOTO_ANALYSIS_MAX_BATCH_SIZE}


@router.post("/{media_id}/analyze")
async def analyze_media(property_id: str, media_id: str, request: Request, reanalyze: bool = Query(False)):
    # Only explicit authorized POSTs can invoke analysis, and authorization is
    # checked even when the caller supplies a cached Idempotency-Key.
    ctx = PropertyMediaRepository.require_property(property_id, "analysis.manage")
    if not PropertyMediaRepository.get(property_id, media_id):
        raise HTTPException(404, "Photo was not found for this property.")
    return await protected_operation_async(
        request, "ai-photo-analysis",
        {"organization_id": ctx.organization_id, "property_id": property_id, "media_id": media_id, "reanalyze": reanalyze},
        lambda: PropertyConditionAnalysisService.analyze_media(property_id, media_id, reanalyze),
    )


@router.post("/analyze-all")
async def analyze_all_media(property_id: str, request: Request, reanalyze: bool = Query(False)):
    ctx = PropertyMediaRepository.require_property(property_id, "analysis.manage")
    return await protected_operation_async(
        request, "ai-photo-analysis",
        {"organization_id": ctx.organization_id, "property_id": property_id, "reanalyze_all": reanalyze},
        lambda: PropertyConditionAnalysisService.analyze_all(property_id, reanalyze),
    )


@router.get("/{media_id}/analysis")
async def get_media_analysis(property_id: str, media_id: str, response: Response):
    response.headers["Cache-Control"] = "private, no-store"
    PropertyMediaService.get(property_id, media_id, "analysis.read")
    analysis = PropertyMediaAnalysisRepository.get(media_id)
    if not analysis:
        raise HTTPException(404, "This photo has not been analyzed.")
    return analysis


@router.get("/analysis-summary")
async def get_analysis_summary(property_id: str, response: Response):
    response.headers["Cache-Control"] = "private, no-store"
    PropertyMediaRepository.require_property(property_id, "analysis.read")
    return PropertyMediaAnalysisRepository.get_summary(property_id)
