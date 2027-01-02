import { useEffect, useState } from "react";
import DailyDealShortlist from "./DailyDealShortlist";
import { useWholesaleMarket } from "../context/WholesaleMarketSession";
import { Link } from "react-router-dom";
import { marketDiscoveryPath } from "./marketDiscoveryModel";
import { savedOpportunitiesPath } from "./savedOpportunitiesModel";
import { visibleDashboardMetrics, visibleStageCounts, type DashboardMetric } from "./dashboardDisplayModel";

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
  const [market] = useWholesaleMarket();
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
          <span className="pi-kicker">Your real estate workspace</span>
          <h1>Find and manage deals</h1>
          <p>Start by finding a city and searching for properties. Check how much you and the buyer could earn, then save the deals you want to work on.</p>
        </div>
        <div className="dashboard-hero-actions">
          <Link className="pi-action" to={marketDiscoveryPath}>Find cities <span aria-hidden="true">→</span></Link>
          <Link className="pi-action secondary" to="/wholesale-scanner">Search properties</Link>
          <Link className="pi-action secondary" to={savedOpportunitiesPath}>Saved deals</Link>
        </div>
      </section>
      <DailyDealShortlist result={market.result} assumptions={market.lastAssumptions} minimum={market.lastMinimumPrice} maximum={market.lastAssumptions.max_price} exclusions={market.exclusions} dashboard />
      {loading && <p role="status">Loading dashboard…</p>}
      {error && !loading && <div className="dashboard-error" role="alert"><p>{error}</p>
        <button onClick={()=>setAttempt(a=>a+1)}>Retry dashboard</button></div>}
      {!loading && !error && stats && <>
        <section className="dashboard-section">
          <div className="dashboard-section-heading"><h2>Your properties</h2><span>Current organization</span></div>
          <DashboardMetrics emptyMessage="No properties tracked yet." metrics={[
            { title: "Properties", value: stats.totalProperties },
            { title: "Average score", value: stats.averageOpportunityScore ?? "Not evaluated" },
            { title: "Properties reviewed", value: stats.evaluatedProperties },
            { title: "Needs research", value: stats.needsResearch, attention: stats.needsResearch > 0 },
          ]}/>
        </section>
        {crm && <section className="dashboard-section">
          <div className="dashboard-section-heading"><h2>Deals in progress</h2><Link to="/properties">Track deals →</Link></div>
          <DashboardMetrics emptyMessage="No deals in progress yet." metrics={[
            { title: "Overdue tasks", value: crm.overdue_tasks, attention: crm.overdue_tasks > 0 },
            { title: "Due today", value: crm.due_today },
            { title: "Due this week", value: crm.due_this_week },
            { title: "Under contract", value: crm.under_contract },
            { title: "Offers sent", value: crm.offers_sent },
            { title: "Follow-ups needed", value: crm.follow_ups_needed },
          ]}/>
          {visibleStageCounts(crm.leads_by_stage).length > 0 && <ul className="dashboard-stage-list">{visibleStageCounts(crm.leads_by_stage).map(([stage,count])=><li key={stage}>{stage.toLowerCase().replaceAll("_"," ")}: {count}</li>)}</ul>}
        </section>}
        <section className="dashboard-section">
          <div className="dashboard-section-heading"><h2>Things to check</h2><Link to="/notifications">See alerts →</Link></div>
          <DashboardMetrics emptyMessage="No unread alerts." metrics={[
            { title: "Unread", value: unread },
            { title: "Deadlines at risk", value: notifications.filter(n=>n.notification_type.includes("deadline")).length },
            { title: "Expiring offers", value: notifications.filter(n=>n.notification_type==="offer_expiring").length },
            { title: "Deals needing follow-up", value: notifications.filter(n=>n.notification_type==="stale_lead").length },
          ]}/>
          {notifications.slice(0,5).map(n=><p className="dashboard-note" key={n.notification_id}><strong>{n.severity.toUpperCase()}:</strong> {n.title} · {n.property_id}</p>)}
        </section>
        <section className="dashboard-section">
          <div className="dashboard-section-heading"><h2>Properties to review</h2><Link to="/properties">View all →</Link></div>
          {stats.topProperties.length === 0 ? <p>No properties available.</p> :
            stats.topProperties.map(property=><PropertyCard key={property.property_id} property={property} hideZeroValues/>)}
        </section>
      </>}
    </DashboardLayout>
  );
}

function DashboardMetrics({ metrics, emptyMessage }: { metrics: DashboardMetric[]; emptyMessage: string }) {
  const visible = visibleDashboardMetrics(metrics);
  if (!visible.length) return <p>{emptyMessage}</p>;
  return <div className="dashboard-stats">{visible.map(metric => <StatCard key={metric.title} {...metric}/>)}</div>;
}

function StatCard({ title, value, attention }: DashboardMetric) {
  return <article className={`dashboard-stat${attention ? " attention" : ""}`}>
    <h3>{title}</h3><strong>{value}</strong>
  </article>;
}
