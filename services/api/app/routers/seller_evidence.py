"""Read-only selected property context from the existing scanner cache."""
from datetime import datetime,timezone
from fastapi import APIRouter,HTTPException,Request
from app.core.auth import require_permission
from app.infrastructure.database.supabase import service_supabase
from app.routers.wholesale_scanner_router import local_only,live_allowance
from app.services.wholesale_opportunity_service import market_cache
from app.services.seller_negotiation_evidence import SellerEvidenceInput,seller_evidence

router=APIRouter(prefix="/wholesale-scanner",tags=["seller-evidence"])

@router.post("/seller-evidence")
def selected_seller_evidence(data:SellerEvidenceInput,request:Request):
    local_only(request)
    ctx=require_permission("analysis.read")
    if ctx.role=="viewer":
        try:
            if live_allowance(ctx.user_id) is None:raise HTTPException(403,"Market analysis is not enabled for your account.")
        except HTTPException:raise
        except Exception:raise HTTPException(503,"Personal search allowance unavailable.") from None
    else:require_permission("analysis.manage")
    try:
        entries=market_cache(data.city,data.state,property_type=data.property_type,include_payload=True,client=service_supabase)
    except Exception:
        raise HTTPException(503,"Cached seller evidence unavailable. No live request was made.") from None
    return seller_evidence(entries,data,today=datetime.now(timezone.utc).date())
