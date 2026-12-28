import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import DashboardLayout from "../components/layout/DashboardLayout";
import PropertyForm from "../components/property/PropertyForm";
import PropertyList from "../components/property/PropertyList";
import { useAuth } from "../context/AuthContext";
import { getProperties } from "../services/propertyService";
import { getMembers, type Member } from "../services/organizationService";
import { getCrmDashboard } from "../services/crmService";
import type { Property, WorkflowStage } from "../types/property";
import { workflowStageLabels, workflowStages } from "../types/property";
import AcquisitionPipeline from "./AcquisitionPipeline";
import { canManagePipeline, eligibleTaskMembers, memberLabel, followUpFilterLabels, filterPipelineFollowUps, matchesDealAssignment, sortPipeline, followUpStatus, type FollowUpFilter } from "./acquisitionPipelineModel";

export default function Properties() {
  const {organizationId,role,session}=useAuth();
  const [properties,setProperties]=useState<Property[]>([]),[members,setMembers]=useState<Member[]>([]);
  const [search,setSearch]=useState(""),[stage,setStage]=useState<WorkflowStage|"ALL">("ALL");
  const [followUp,setFollowUp]=useState<FollowUpFilter>("all"),[assigned,setAssigned]=useState("all"),[showArchived,setShowArchived]=useState(false),[view,setView]=useState<"board"|"list">("board");
  const [loading,setLoading]=useState(true),[error,setError]=useState("");
  const scope=JSON.stringify([organizationId,session?.user.id,role]);
  const [loadedScope,setLoadedScope]=useState<string|null>(null);
  useEffect(()=>{setAssigned("all");setFollowUp("all");},[scope]);
  const currentOrganizationLoaded=loadedScope===scope;
  const [now,setNow]=useState(()=>new Date());
  useEffect(()=>{const interval=setInterval(()=>setNow(new Date()),60_000);return()=>clearInterval(interval);},[]);
  const [revision,setRevision]=useState(0);
  const refresh=useCallback(()=>setRevision(r=>r+1),[]);
  useEffect(()=>{
    let active=true;setLoading(true);setError("");
    Promise.all([getProperties(),getCrmDashboard()]).then(([items,crm])=>{
      if(active){setLoadedScope(scope);setProperties(items.map(p=>({...p,...crm.property_summaries[p.property_id],crm_assigned_to:crm.property_summaries[p.property_id]?.assigned_to??p.crm_assigned_to,workflow_stage:crm.property_summaries[p.property_id]?.current_stage??p.workflow_stage??"NEW_LEAD"})));setLoading(false);setNow(new Date());}
    },e=>{if(active){setError(e instanceof Error?e.message:"Deals could not be loaded.");setLoading(false);}});
    return()=>{active=false;};
  },[scope,revision]);
  useEffect(()=>{
    let active=true;setMembers([]);
    if(organizationId&&canManagePipeline(role)) getMembers(organizationId).then(items=>{if(active)setMembers(items);},()=>{});
    return()=>{active=false;};
  },[organizationId,role]);
  const baseProperties=(currentOrganizationLoaded?properties:[]).filter(p=>`${p.address} ${p.city??""} ${p.property_type??""}`.toLowerCase().includes(search.trim().toLowerCase()))
    .filter(p=>stage==="ALL"||p.workflow_stage===stage)
    .filter(p=>matchesDealAssignment(p,assigned,session?.user.id))
    .filter(p=>showArchived||stage==="ARCHIVED"||p.workflow_stage!=="ARCHIVED");
  const filteredProperties=sortPipeline(filterPipelineFollowUps(baseProperties,followUp,now),now);
  const quickFilters=["all","overdue","today","soon","undated","none"] as const;
  const scopedMembers=members.filter(member=>member.organization_id===organizationId);
  return <DashboardLayout>
    <main className="acquisition-workspace wholesale-workspace professional-scanner pipeline-workspace">
      <header className="workspace-header"><div><p className="scanner-kicker">Acquisition pipeline</p><h1>Track deals</h1><p>See where each deal stands and what needs doing next.</p></div><div className="scanner-card-actions"><Link className="scanner-primary" to="/wholesale-scanner">Find properties</Link>{canManagePipeline(role)&&<Link className="wholesale-button" to="/intake">Add property</Link>}</div></header>
      <section className="command-card" aria-label="Deal filters">
        <div role="group" aria-label="Pipeline view" className="scanner-card-actions"><button className={view==="board"?"scanner-primary":"wholesale-button"} aria-pressed={view==="board"} onClick={()=>setView("board")}>Pipeline board</button><button className={view==="list"?"scanner-primary":"wholesale-button"} aria-pressed={view==="list"} onClick={()=>setView("list")}>Property list</button></div>
        <div className="pipeline-tools"><label className="wholesale-field">Search properties<input type="search" placeholder="Address, city or type" value={search} onChange={e=>setSearch(e.target.value)}/></label>
        <label className="wholesale-field">Deal stage<select aria-label="Deal stage" value={stage} onChange={e=>setStage(e.target.value as WorkflowStage|"ALL")}><option value="ALL">All stages</option>{workflowStages.map(x=><option key={x} value={x}>{workflowStageLabels[x]}</option>)}</select></label>
        <label className="wholesale-field">Deal assignment<select value={assigned} onChange={e=>setAssigned(e.target.value)}><option value="all">Any assignment</option><option value="me">Assigned to me</option><option value="unassigned">Unassigned</option><option value="other">Assigned to another teammate</option>{canManagePipeline(role)&&eligibleTaskMembers(scopedMembers).filter(m=>m.user_id!==session?.user.id).map(m=><option value={m.user_id} key={m.membership_id}>{memberLabel(m,session?.user.id)}</option>)}</select></label>
        <label className="wholesale-field">Follow-up status<select value={followUp} onChange={e=>setFollowUp(e.target.value as FollowUpFilter)}>{Object.entries(followUpFilterLabels).map(([value,label])=><option key={value} value={value}>{label}</option>)}</select></label><label><input type="checkbox" checked={showArchived} onChange={e=>setShowArchived(e.target.checked)}/> Include archived</label></div>
        {!loading&&currentOrganizationLoaded&&!error&&<div className="pipeline-quick-filters" role="group" aria-label="Follow-up quick filters">{quickFilters.map(key=><button type="button" key={key} aria-pressed={followUp===key} className={followUp===key?"scanner-primary":"wholesale-button"} onClick={()=>setFollowUp(key)}>{followUpFilterLabels[key]} · {filterPipelineFollowUps(baseProperties,key,now).length}</button>)}</div>}
        <p className="scanner-muted">Dates use your device time zone. Overdue and due-today deals come first; suggested actions have not been scheduled or completed.</p>
      </section>
      {(loading||!currentOrganizationLoaded)&&!error&&<p role="status">Loading deals…</p>}
      {error&&<div role="alert" className="scanner-error">{error} <button className="wholesale-button" onClick={refresh}>Retry</button></div>}
      {!loading&&currentOrganizationLoaded&&!error&&<p className="scanner-muted" role="status">{filteredProperties.length} deals shown · {filteredProperties.filter(p=>followUpStatus(p,now)==="overdue").length} overdue deals</p>}
      {!loading&&currentOrganizationLoaded&&!error&&filteredProperties.length===0&&<p>No deals match these filters. Choose All follow-ups or change a filter to see more.</p>}
      {!loading&&currentOrganizationLoaded&&!error&&view==="board"&&filteredProperties.length>0&&<AcquisitionPipeline properties={filteredProperties} role={role} members={scopedMembers} userId={session?.user.id} showInactive={showArchived} onChanged={refresh} now={now}/>}
      {!loading&&currentOrganizationLoaded&&!error&&view==="list"&&<>{canManagePipeline(role)&&<details className="command-card"><summary>Manually add a property</summary><PropertyForm/></details>}<div className="pipeline-legacy-list"><PropertyList properties={filteredProperties}/></div></>}
    </main>
  </DashboardLayout>;
}
