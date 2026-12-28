import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../lib/api";
import { getTasks, setTaskComplete, changeStage } from "../services/crmService";
import type { FollowUpTask } from "../types/crm";
import { workflowStageLabels, workflowStages, type Property, type WorkflowStage } from "../types/property";
import { canManagePipeline, dueLabel, eligibleTaskMembers, localDateTimeToIso, memberLabel, pipelineGroups, followUpView } from "./acquisitionPipelineModel";
import type { Member } from "../services/organizationService";
import "./AcquisitionPipeline.css";

function TaskPanel({row,editable,members,userId,onChanged}:{row:Property;editable:boolean;members:Member[];userId?:string;onChanged:()=>void}) {
 const [tasks,setTasks]=useState<FollowUpTask[]>([]),[loading,setLoading]=useState(true),[error,setError]=useState(""),[busy,setBusy]=useState(false);
 const [title,setTitle]=useState(""),[due,setDue]=useState(""),[reminder,setReminder]=useState(""),[assignee,setAssignee]=useState("");
 const refresh=async()=>{setTasks(await getTasks(row.property_id));};
 useEffect(()=>{let active=true;setLoading(true);getTasks(row.property_id).then(data=>{if(active){setTasks(data);setLoading(false);}},e=>{if(active){setError(e instanceof Error?e.message:"Tasks unavailable");setLoading(false);}});return()=>{active=false;};},[row.property_id]);
 const mutate=async(fn:()=>Promise<unknown>)=>{setBusy(true);setError("");try{await fn();await refresh();onChanged();}catch(e){setError(e instanceof Error?e.message:"Task update failed. Refresh before retrying.");}finally{setBusy(false);}};
 const dueAt=localDateTimeToIso(due),reminderAt=localDateTimeToIso(reminder);
 const valid=!!title.trim()&&!!dueAt&&(!reminder||(!!reminderAt&&reminderAt<dueAt));
 return <section aria-label="Follow-up tasks" className="pipeline-task-panel">
  <h4>Follow-up tasks</h4>
  {loading?<p role="status">Loading tasks…</p>:tasks.length===0?<p>No tasks recorded for this deal.</p>:<ul className="pipeline-tasks">{tasks.map(t=><li key={t.task_id}><div><strong>{t.title}</strong><p>{dueLabel(t.due_at)} · {t.status==="completed"?"Completed":t.is_overdue?"Overdue":t.status}</p>{t.reminder_at&&<small>In-app reminder: {dueLabel(t.reminder_at)}</small>}{t.assigned_to&&<small>Assigned: {members.find(m=>m.user_id===t.assigned_to)?memberLabel(members.find(m=>m.user_id===t.assigned_to)!,userId):"Previously assigned team member"}</small>}</div>
   {editable&&t.status!=="cancelled"&&<button className="wholesale-button" type="button" disabled={busy} onClick={()=>void mutate(()=>setTaskComplete(row.property_id,t.task_id,t.status!=="completed"))}>{t.status==="completed"?"Reopen":"Complete"}</button>}</li>)}</ul>}
  {editable&&<form onSubmit={e=>{e.preventDefault();if(!valid||busy)return;void mutate(async()=>{await api.post<FollowUpTask>(`/properties/${encodeURIComponent(row.property_id)}/pipeline/tasks`,{title:title.trim(),due_at:dueAt,reminder_at:reminderAt??null,assigned_to:assignee||null});setTitle("");setDue("");setReminder("");setAssignee("");});}}>
   <label className="wholesale-field">Next action<input required maxLength={200} value={title} onChange={e=>setTitle(e.target.value)} placeholder="e.g. Check offer terms"/></label>
   <label className="wholesale-field">Due date and time<input required type="datetime-local" value={due} onChange={e=>setDue(e.target.value)}/></label>
   <label className="wholesale-field">Optional in-app reminder<input type="datetime-local" value={reminder} onChange={e=>setReminder(e.target.value)}/></label>
   <label className="wholesale-field">Assign to<select value={assignee} onChange={e=>setAssignee(e.target.value)}><option value="">Unassigned</option>{eligibleTaskMembers(members).map(m=><option key={m.membership_id} value={m.user_id}>{memberLabel(m,userId)}</option>)}</select></label>
   <p className="scanner-muted">Task dates use your device time zone. Reminders appear in the workspace notification scan; nothing is sent to sellers or team members.</p>
   {reminder&&!valid&&<p className="scanner-muted">Reminder must precede the due date.</p>}
   <button type="submit" className="scanner-primary" disabled={!valid||busy}>Add follow-up</button>
  </form>}
  {error&&<p role="alert" className="scanner-error">{error}</p>}
 </section>;
}
function PipelineCard({row,role,editable,members,userId,onChanged,now}:{row:Property;role:string|null;editable:boolean;members:Member[];userId?:string;onChanged:()=>void;now:Date}) {
 const current=row.workflow_stage??"NEW_LEAD";
 const followUp=followUpView(row,role,now);
 const [destination,setDestination]=useState<WorkflowStage>(current),[reason,setReason]=useState(""),[busy,setBusy]=useState(false),[open,setOpen]=useState(false),[message,setMessage]=useState("");
 useEffect(()=>{setDestination(current);},[current]);
 return <article className="command-card pipeline-card">
  <span className="scanner-classification">{workflowStageLabels[current]}</span>
  <h3><Link to={`/properties/${encodeURIComponent(row.property_id)}`}>{row.address||"Property"}</Link></h3><p className="scanner-muted">{[row.city,row.state].filter(Boolean).join(", ")}{row.property_type?` · ${row.property_type}`:""}</p>
  <div className="pipeline-next-action">
   <p className={`pipeline-status ${followUp.status==="overdue"?"pipeline-overdue":"scanner-muted"}`}><strong>{followUp.label}</strong>{followUp.due?` · ${followUp.due}`:""}</p>
   <small>{followUp.kind}</small><p className="pipeline-action-text">{followUp.action}</p>
   {followUp.count!==null&&<small>{followUp.count} open {followUp.count===1?"task":"tasks"}{followUp.undated?` · ${followUp.undated} need ${followUp.undated===1?"a date":"dates"}`:""}</small>}
  </div>
  {editable&&<details><summary>Move deal</summary><form onSubmit={e=>{e.preventDefault();if(busy||destination===current)return;setBusy(true);setMessage("");void changeStage(row.property_id,destination,reason.trim()||"Stage manually recorded from deal board").then(()=>{setMessage("Stage recorded.");setReason("");onChanged();},e=>setMessage(e instanceof Error?e.message:"Stage update failed.")).finally(()=>setBusy(false));}}>
    <label className="wholesale-field">Record new stage<select value={destination} onChange={e=>setDestination(e.target.value as WorkflowStage)}>{workflowStages.map(stage=><option key={stage} value={stage}>{workflowStageLabels[stage]}</option>)}</select></label>
    <label className="wholesale-field">Reason or update (optional)<input maxLength={500} value={reason} onChange={e=>setReason(e.target.value)}/></label>
    <p className="scanner-muted">Record what has actually happened. Moving a deal does not send an offer, contact a seller, or sign a contract.</p>
    <button className="wholesale-button" disabled={busy||destination===current}>Save stage</button>{message&&<p role="status">{message}</p>}
  </form></details>}
  <details open={open} onToggle={e=>setOpen(e.currentTarget.open)}><summary>{open?"Hide follow-ups":editable?(followUp.count===0?"Set follow-up":"Manage follow-ups"):"View follow-ups"}</summary>{open&&<TaskPanel row={row} editable={editable} members={members} userId={userId} onChanged={onChanged}/>}</details>
 </article>;
}
export default function AcquisitionPipeline({properties,role,members,userId,showInactive,onChanged,now=new Date()}:{properties:Property[];role:string|null;members:Member[];userId?:string;showInactive:boolean;onChanged:()=>void;now?:Date}) {
 const groups=pipelineGroups(properties,now);
 return <div className="pipeline-board" aria-label="Acquisition pipeline">{groups.filter(g=>g.key!=="inactive"||showInactive||g.properties.length>0).map(group=><section className="pipeline-column" key={group.key} aria-labelledby={`pipeline-${group.key}`}><div className="pipeline-column-heading"><h2 id={`pipeline-${group.key}`}>{group.label}</h2><span>{group.properties.length}</span></div>
   {group.properties.length?group.properties.map(row=><PipelineCard key={row.property_id} row={row} role={role} editable={canManagePipeline(role)} members={members} userId={userId} onChanged={onChanged} now={now}/>):<p className="pipeline-empty">No deals in this stage.</p>}
 </section>)}</div>;
}
