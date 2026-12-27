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
import { canManagePipeline } from "./acquisitionPipelineModel";

export default function Properties() {
  const {organizationId,role,session}=useAuth();
  const [properties,setProperties]=useState<Property[]>([]),[members,setMembers]=useState<Member[]>([]);
  const [search,setSearch]=useState(""),[stage,setStage]=useState<WorkflowStage|"ALL">("ALL");
  const [overdue,setOverdue]=useState(false),[assigned,setAssigned]=useState(""),[showArchived,setShowArchived]=useState(false),[view,setView]=useState<"board"|"list">("board");
  const [loading,setLoading]=useState(true),[error,setError]=useState("");
  const [loadedOrganization,setLoadedOrganization]=useState<string|null>(null);
  const currentOrganizationLoaded=loadedOrganization===organizationId;
  const [revision,setRevision]=useState(0);
  const refresh=useCallback(()=>setRevision(r=>r+1),[]);
  useEffect(()=>{
    let active=true;setLoading(true);setError("");
    Promise.all([getProperties(),getCrmDashboard()]).then(([items,crm])=>{
      if(active){setLoadedOrganization(organizationId);setProperties(items.map(p=>({...p,...crm.property_summaries[p.property_id],workflow_stage:crm.property_summaries[p.property_id]?.current_stage??p.workflow_stage??"NEW_LEAD"})));setLoading(false);}
    },e=>{if(active){setError(e instanceof Error?e.message:"Deals could not be loaded.");setLoading(false);}});
    return()=>{active=false;};
  },[organizationId,revision]);
  useEffect(()=>{
    let active=true;setMembers([]);
    if(organizationId&&canManagePipeline(role)) getMembers(organizationId).then(items=>{if(active)setMembers(items);},()=>{});
    return()=>{active=false;};
  },[organizationId,role]);
  const filteredProperties=properties.filter(p=>`${p.address} ${p.city??""} ${p.property_type??""}`.toLowerCase().includes(search.toLowerCase()))
    .filter(p=>stage==="ALL"||p.workflow_stage===stage).filter(p=>!overdue||p.has_overdue)
    .filter(p=>!assigned||p.crm_assigned_to?.toLowerCase().includes(assigned.toLowerCase()))
    .filter(p=>showArchived||stage==="ARCHIVED"||p.workflow_stage!=="ARCHIVED");
  return <DashboardLayout>
    <main className="acquisition-workspace wholesale-workspace professional-scanner pipeline-workspace">
      <header className="workspace-header"><div><p className="scanner-kicker">Acquisition pipeline</p><h1>Track deals</h1><p>See where each deal stands and what needs doing next.</p></div><div className="scanner-card-actions"><Link className="scanner-primary" to="/wholesale-scanner">Find properties</Link>{canManagePipeline(role)&&<Link className="wholesale-button" to="/intake">Add property</Link>}</div></header>
      <section className="command-card" aria-label="Deal filters">
        <div role="group" aria-label="Pipeline view" className="scanner-card-actions"><button className={view==="board"?"scanner-primary":"wholesale-button"} aria-pressed={view==="board"} onClick={()=>setView("board")}>Pipeline board</button><button className={view==="list"?"scanner-primary":"wholesale-button"} aria-pressed={view==="list"} onClick={()=>setView("list")}>Property list</button></div>
        <div className="pipeline-tools"><label className="wholesale-field">Search properties<input type="search" placeholder="Address, city or type" value={search} onChange={e=>setSearch(e.target.value)}/></label>
        <label className="wholesale-field">Deal stage<select aria-label="Deal stage" value={stage} onChange={e=>setStage(e.target.value as WorkflowStage|"ALL")}><option value="ALL">All stages</option>{workflowStages.map(x=><option key={x} value={x}>{workflowStageLabels[x]}</option>)}</select></label>
        <label className="wholesale-field">Person responsible<input value={assigned} placeholder="Existing deal assignment" onChange={e=>setAssigned(e.target.value)}/></label>
        <label><input type="checkbox" checked={overdue} onChange={e=>setOverdue(e.target.checked)}/> Overdue follow-up</label><label><input type="checkbox" checked={showArchived} onChange={e=>setShowArchived(e.target.checked)}/> Include archived</label></div>
      </section>
      {(loading||!currentOrganizationLoaded)&&!error&&<p role="status">Loading deals…</p>}
      {error&&<div role="alert" className="scanner-error">{error} <button className="wholesale-button" onClick={refresh}>Retry</button></div>}
      {!loading&&currentOrganizationLoaded&&!error&&<p className="scanner-muted" role="status">{filteredProperties.length} deals shown · {filteredProperties.filter(p=>p.has_overdue).length} overdue follow-ups</p>}
      {!loading&&currentOrganizationLoaded&&!error&&view==="board"&&<AcquisitionPipeline properties={filteredProperties} role={role} members={members.filter(member=>member.organization_id===organizationId)} userId={session?.user.id} showInactive={showArchived} onChanged={refresh}/>}
      {!loading&&currentOrganizationLoaded&&!error&&view==="list"&&<>{canManagePipeline(role)&&<details className="command-card"><summary>Manually add a property</summary><PropertyForm/></details>}<div className="pipeline-legacy-list"><PropertyList properties={filteredProperties}/></div></>}
    </main>
  </DashboardLayout>;
}
