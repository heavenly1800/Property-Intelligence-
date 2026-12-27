from fastapi import HTTPException
from app.core.auth import require_permission
from app.infrastructure.database.property_repository import PropertyRepository
from app.infrastructure.database.supabase import service_supabase
from app.services.crm_service import CrmService

ELIGIBLE_ROLES = {"owner", "admin", "acquisitions_manager"}

def create_pipeline_task(property_id, request):
    actor = require_permission("crm.manage")
    if not actor.organization_id:
        raise HTTPException(403, "A selected organization is required.")
    prop = PropertyRepository.get(property_id)
    if not prop or prop.get("organization_id") != actor.organization_id:
        raise HTTPException(404, "Property was not found.")
    assigned = str(request.assigned_to) if request.assigned_to else None
    if assigned:
        rows = (service_supabase.table("organization_members").select("user_id,role,status")
                .eq("organization_id",actor.organization_id).eq("user_id",assigned).eq("status","active").execute().data)
        if len(rows) != 1 or rows[0].get("role") not in ELIGIBLE_ROLES or rows[0].get("status") != "active" or rows[0].get("user_id") != assigned:
            raise HTTPException(422, "Select an active team member who can manage acquisition tasks.")
    data = request.model_dump(mode="json")
    return CrmService.create("tasks", property_id, {**data, "task_type":"follow_up", "priority":"normal", "status":"open"})
