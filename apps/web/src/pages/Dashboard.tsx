import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { savedOpportunitiesPath } from "./savedOpportunitiesModel";

import DashboardLayout from "../components/layout/DashboardLayout";
import PropertyCard from "../components/property/PropertyCard";

import { getProperties } from "../services/propertyService";
import {
  buildDashboardStats,
  type DashboardStats,
} from "../services/dashboardService";
import { getCrmDashboard } from "../services/crmService";
import type { CrmDashboard } from "../types/crm";
import { getNotifications, getUnreadCount } from "../services/notificationService";
import type { Notification } from "../types/notification";

export default function Dashboard() {
  const [stats, setStats] = useState<DashboardStats | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [crm,setCrm]=useState<CrmDashboard|null>(null);
  const [notifications,setNotifications]=useState<Notification[]>([]),[unread,setUnread]=useState(0);

  useEffect(() => {
    async function loadDashboard() {
      setLoading(true); setError("");
      try {
        const [properties,crmData,notices,count] = await Promise.all([getProperties(),getCrmDashboard(),getNotifications({unread_only:true,include_dismissed:false}),getUnreadCount()]); setCrm(crmData);setNotifications(notices);setUnread(count.unread_count);
        setStats(buildDashboardStats(properties.map(p=>({...p,...crmData.property_summaries[p.property_id],workflow_stage:crmData.property_summaries[p.property_id]?.current_stage??p.workflow_stage}))));
      } catch (error) {
        setError(error instanceof Error ? error.message : "Dashboard unavailable. Please retry.");
      } finally {
        setLoading(false);
      }
    }

    loadDashboard();
  }, [attempt]);

  return (
    <DashboardLayout>
      <section className="dashboard-hero">
        <div>
          <span className="pi-kicker">Your acquisition workspace</span>
          <h1>Opportunity command center</h1>
          <p>Discover markets, evaluate deals and keep your best opportunities moving.</p>
        </div>
        <div className="dashboard-hero-actions">
          <Link className="pi-action" to="/wholesale-scanner">Discover opportunities <span aria-hidden="true">→</span></Link>
          <Link className="pi-action secondary" to={savedOpportunitiesPath}>Saved analyses</Link>
        </div>
      </section>
      {loading && <p role="status">Loading dashboard…</p>}
      {error && !loading && <div className="dashboard-error" role="alert"><p>{error}</p>
        <button onClick={()=>setAttempt(a=>a+1)}>Retry dashboard</button></div>}
      {!loading && !error && stats && <>
        <section className="dashboard-section">
          <div className="dashboard-section-heading"><h2>Portfolio snapshot</h2><span>Current organization</span></div>
          <div className="dashboard-stats">
            <StatCard title="Properties" value={stats.totalProperties}/>
            <StatCard title="Average score" value={stats.averageOpportunityScore ?? "Not evaluated"}/>
            <StatCard title="Evaluated properties" value={stats.evaluatedProperties}/>
            <StatCard title="Needs research" value={stats.needsResearch} attention={stats.needsResearch>0}/>
          </div>
        </section>
        {crm && <section className="dashboard-section">
          <div className="dashboard-section-heading"><h2>Acquisition workflow</h2><Link to="/properties">View pipeline →</Link></div>
          <div className="dashboard-stats">
            <StatCard title="Overdue tasks" value={crm.overdue_tasks} attention={crm.overdue_tasks>0}/>
            <StatCard title="Due today" value={crm.due_today}/>
            <StatCard title="Due this week" value={crm.due_this_week}/>
            <StatCard title="Under contract" value={crm.under_contract}/>
            <StatCard title="Offers sent" value={crm.offers_sent}/>
            <StatCard title="Follow-ups needed" value={crm.follow_ups_needed}/>
          </div>
          <ul className="dashboard-stage-list">{Object.entries(crm.leads_by_stage).map(([stage,count])=><li key={stage}>{stage.toLowerCase().replaceAll("_"," ")}: {count}</li>)}</ul>
        </section>}
        <section className="dashboard-section">
          <div className="dashboard-section-heading"><h2>Notification risks</h2><Link to="/notifications">Review notifications →</Link></div>
          <div className="dashboard-stats">
            <StatCard title="Unread" value={unread}/>
            <StatCard title="Deadlines at risk" value={notifications.filter(n=>n.notification_type.includes("deadline")).length}/>
            <StatCard title="Expiring offers" value={notifications.filter(n=>n.notification_type==="offer_expiring").length}/>
            <StatCard title="Stale leads" value={notifications.filter(n=>n.notification_type==="stale_lead").length}/>
          </div>
          {notifications.slice(0,5).map(n=><p className="dashboard-note" key={n.notification_id}><strong>{n.severity.toUpperCase()}:</strong> {n.title} · {n.property_id}</p>)}
        </section>
        <section className="dashboard-section">
          <div className="dashboard-section-heading"><h2>Properties to review</h2><Link to="/properties">View all →</Link></div>
          {stats.topProperties.length === 0 ? <p>No properties available.</p> :
            stats.topProperties.map(property=><PropertyCard key={property.property_id} property={property}/>)}
        </section>
      </>}
    </DashboardLayout>
  );
}

type StatCardProps = { title: string; value: string | number; attention?: boolean };
function StatCard({ title, value, attention }: StatCardProps) {
  return <article className={`dashboard-stat${attention ? " attention" : ""}`}>
    <h3>{title}</h3><strong>{value}</strong>
  </article>;
}
