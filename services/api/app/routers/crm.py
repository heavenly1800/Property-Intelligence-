from datetime import datetime,timezone,timedelta
from fastapi import APIRouter,HTTPException
from app.core.auth import require_permission,has_permission
from app.infrastructure.database.crm_repository import CrmRepository
from app.infrastructure.database.property_repository import PropertyRepository
from app.schemas.crm import WORKFLOW_STAGES,ContactInput,ContactPatch,DeadlineInput,DeadlinePatch,NoteInput,NotePatch,SentOfferInput,SentOfferPatch,StageChange,TaskInput,TaskPatch
from app.services.crm_service import CrmService
from app.services.pipeline_task_service import create_pipeline_task
from app.schemas.pipeline_task import PipelineTaskInput
from app.services.crm_pipeline_summary import summarize_follow_ups, task_due

router=APIRouter(tags=["Acquisition CRM"])

def required(value,message="CRM record was not found."):
 if not value: raise HTTPException(404,message)
 return value

@router.get("/properties/{property_id}/contacts")
async def contacts(property_id:str): return CrmRepository.list("contacts",property_id)
@router.post("/properties/{property_id}/contacts")
async def create_contact(property_id:str,request:ContactInput): return CrmService.create("contacts",property_id,request.model_dump())
@router.patch("/properties/{property_id}/contacts/{contact_id}")
async def update_contact(property_id:str,contact_id:str,request:ContactPatch): return required(CrmService.update("contacts",property_id,contact_id,request.model_dump(exclude_unset=True)))
@router.delete("/properties/{property_id}/contacts/{contact_id}")
async def delete_contact(property_id:str,contact_id:str): CrmRepository.delete("contacts",property_id,contact_id); return {"deleted":True}
@router.post("/properties/{property_id}/contacts/{contact_id}/primary")
async def primary_contact(property_id:str,contact_id:str): return required(CrmService.set_primary(property_id,contact_id))

@router.get("/properties/{property_id}/tasks")
async def tasks(property_id:str):
 now=datetime.now(timezone.utc); return [{**x,"is_overdue":CrmService.is_overdue(x,now)} for x in CrmRepository.list("tasks",property_id)]
@router.post("/properties/{property_id}/tasks")
async def create_task(property_id:str,request:TaskInput): return CrmService.create("tasks",property_id,request.model_dump())
@router.post("/properties/{property_id}/pipeline/tasks")
async def pipeline_task(property_id: str, request: PipelineTaskInput):
    return create_pipeline_task(property_id, request)

@router.patch("/properties/{property_id}/tasks/{task_id}")
async def update_task(property_id:str,task_id:str,request:TaskPatch): return required(CrmService.update("tasks",property_id,task_id,request.model_dump(exclude_unset=True)))
@router.delete("/properties/{property_id}/tasks/{task_id}")
async def delete_task(property_id:str,task_id:str): CrmRepository.delete("tasks",property_id,task_id); return {"deleted":True}
@router.post("/properties/{property_id}/tasks/{task_id}/complete")
async def complete_task(property_id:str,task_id:str): return required(CrmService.complete_task(property_id,task_id))
@router.post("/properties/{property_id}/tasks/{task_id}/reopen")
async def reopen_task(property_id:str,task_id:str): return required(CrmService.complete_task(property_id,task_id,False))

def require_note_property(property_id: str, permission: str) -> None:
    actor = require_permission(permission)
    property_row = PropertyRepository.get(property_id)
    if not property_row or property_row.get("organization_id") != actor.organization_id:
        raise HTTPException(404, "Property was not found.")


@router.get("/properties/{property_id}/notes")
async def notes(property_id: str):
    require_note_property(property_id, "crm.read")
    return CrmRepository.list("notes", property_id)


@router.post("/properties/{property_id}/notes")
async def create_note(property_id: str, request: NoteInput):
    require_note_property(property_id, "crm.manage")
    return CrmService.create("notes", property_id, request.model_dump())
@router.patch("/properties/{property_id}/notes/{note_id}")
async def update_note(property_id:str,note_id:str,request:NotePatch): return required(CrmService.update("notes",property_id,note_id,request.model_dump(exclude_unset=True)))
@router.delete("/properties/{property_id}/notes/{note_id}")
async def delete_note(property_id:str,note_id:str): CrmRepository.delete("notes",property_id,note_id); return {"deleted":True}
@router.post("/properties/{property_id}/notes/{note_id}/pin")
async def pin_note(property_id:str,note_id:str): return required(CrmService.pin_note(property_id,note_id))

@router.get("/properties/{property_id}/workflow")
async def workflow(property_id:str): return required(CrmService.workflow(property_id),"Property was not found.")
@router.post("/properties/{property_id}/workflow/stage")
async def change_stage(property_id:str,request:StageChange):
 actor = require_permission("crm.manage")
 return required(CrmService.change_stage(property_id,request.to_stage,request.reason,actor.user_id),"Property was not found.")
@router.get("/properties/{property_id}/workflow/history")
async def workflow_history(property_id:str): return CrmRepository.history(property_id)
@router.get("/properties/{property_id}/activity")
async def activity(property_id:str): return CrmRepository.activities(property_id)

@router.get("/properties/{property_id}/deadlines")
async def deadlines(property_id:str): return CrmRepository.list("deadlines",property_id)
@router.post("/properties/{property_id}/deadlines")
async def create_deadline(property_id:str,request:DeadlineInput): return CrmService.create("deadlines",property_id,request.model_dump())
@router.patch("/properties/{property_id}/deadlines/{deadline_id}")
async def update_deadline(property_id:str,deadline_id:str,request:DeadlinePatch): return required(CrmService.update("deadlines",property_id,deadline_id,request.model_dump(exclude_unset=True)))
@router.delete("/properties/{property_id}/deadlines/{deadline_id}")
async def delete_deadline(property_id:str,deadline_id:str): CrmRepository.delete("deadlines",property_id,deadline_id); return {"deleted":True}

@router.get("/properties/{property_id}/sent-offers")
async def sent_offers(property_id:str): return CrmRepository.list("sent_offers",property_id)
@router.post("/properties/{property_id}/sent-offers")
async def create_sent_offer(property_id:str,request:SentOfferInput): return CrmService.record_sent_offer(property_id,request.model_dump())
@router.patch("/properties/{property_id}/sent-offers/{sent_offer_id}")
async def update_sent_offer(property_id:str,sent_offer_id:str,request:SentOfferPatch): return required(CrmService.update("sent_offers",property_id,sent_offer_id,request.model_dump(exclude_unset=True)))

@router.get("/crm/dashboard")
async def crm_dashboard():
 actor=require_permission("crm.read")
 if not actor.organization_id:raise HTTPException(403,"A selected organization is required.")
 # Repositories use the request-scoped RLS client. Keep explicit tenant and
 # property checks at aggregation as defense against mixed rows or future reuse.
 properties=[p for p in PropertyRepository.get_all() if p.get("organization_id")==actor.organization_id]
 ids={p["property_id"] for p in properties}
 def belonging(rows):return [r for r in rows if r.get("organization_id")==actor.organization_id and r.get("property_id") in ids]
 tasks=belonging(CrmRepository.all("tasks")); contacts=belonging(CrmRepository.all("contacts"))
 now=datetime.now(timezone.utc); today=now.date(); week=today+timedelta(days=7)
 open_tasks=[x for x in tasks if x.get("status") not in ("completed","cancelled")]
 due_dates=[date for task in open_tasks if (date:=task_due(task.get("due_at"))) is not None]
 stages={stage:sum(1 for p in properties if (p.get("workflow_stage") or "NEW_LEAD")==stage) for stage in WORKFLOW_STAGES}
 summaries={}
 include_title=has_permission("crm.manage")
 for prop in properties:
  pid=prop["property_id"]
  property_tasks=[x for x in open_tasks if x["property_id"]==pid]
  primary=next((x for x in contacts if x["property_id"]==pid and x.get("is_primary")),None)
  summaries[pid]={"current_stage":prop.get("workflow_stage") or "NEW_LEAD","assigned_to":prop.get("crm_assigned_to"),**summarize_follow_ups(property_tasks,now,include_title),"primary_seller_name":" ".join(filter(None,[(primary or {}).get("first_name"),(primary or {}).get("last_name")])) or (primary or {}).get("company_name")}
 return {"leads_by_stage":stages,"overdue_tasks":sum(d<now for d in due_dates),"due_today":sum(d.date()==today for d in due_dates),"due_this_week":sum(today<=d.date()<=week for d in due_dates),"under_contract":stages["UNDER_CONTRACT"],"offers_sent":stages["OFFER_SENT"],"follow_ups_needed":len(open_tasks),"property_summaries":summaries}
