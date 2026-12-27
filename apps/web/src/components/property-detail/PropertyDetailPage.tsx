import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";

import { useProperty } from "../../context/useProperty";
import { useWorkflow } from "../../features/workflow/useWorkflow";
import BuyerMatchesCard from "./BuyerMatchesCard";
import DealMetrics from "./DealMetrics";
import DecisionPanel from "./DecisionPanel";
import OverviewTab from "./OverviewTab";
import PropertyWorkspaceHeader from "./PropertyWorkspaceHeader";
import ResearchStatusCard from "./ResearchStatusCard";
import OfferCalculatorSection from "./OfferCalculatorSection";
import FinancingSection from "./FinancingSection";
import AcquisitionCrmSection from "./AcquisitionCrmSection";
import SentOfferRecorder from "./SentOfferRecorder";
import PropertyNotifications from "./PropertyNotifications";
import CommunicationsSection from "./CommunicationsSection";
import { savedAnalysisPath } from "../../pages/wholesaleAnalysisModel";
import "./PropertyDetailPage.css";

type Tab = "Overview" | "Acquisition" | "Research" | "Buyers" | "Offers" | "Financing" | "Timeline" | "Notes" | "Documents" | "AI";
const tabs: Tab[] = ["Overview", "Acquisition", "Research", "Buyers", "Offers", "Financing", "Timeline", "Notes", "Documents", "AI"];

export default function PropertyDetailPage() {
  const { property, loading, refresh } = useProperty();
  const [params] = useSearchParams();
  const [tab, setTab] = useState<Tab>(() => params.get("tab") === "Acquisition" ? "Acquisition" : "Overview");
  const { workflow, decision, research, researchError, buyers, buyerResult, buyerStatus, buyerError, isExecuting, isResearching, isFindingBuyers, executeNextAction, runResearch, findBuyers, refreshWorkflowActivity } = useWorkflow({ property, refreshProperty: refresh });

  if (loading) return <div className="workspace-loading">Loading property workspace…</div>;
  if (!property) return <div className="workspace-loading">Property not found.</div>;
  const currentProperty = property;

  function renderTab() {
    if (tab === "Overview") return <OverviewTab property={currentProperty} buyers={buyers} buyerResult={buyerResult} buyerStatus={buyerStatus} buyerError={buyerError} research={research} researchError={researchError} researching={isResearching} loadingBuyers={isFindingBuyers} onRunResearch={runResearch} onFindBuyers={findBuyers} onRefreshProperty={refresh} onGenerateOffer={() => setTab("Offers")} />;
    if (tab === "Acquisition") return <><PropertyNotifications propertyId={currentProperty.property_id} /><AcquisitionCrmSection propertyId={currentProperty.property_id} onStageChange={refresh} /><CommunicationsSection propertyId={currentProperty.property_id} address={currentProperty.address} /></>;
    if (tab === "Research") return <ResearchStatusCard research={research} property={currentProperty} loading={isResearching} error={researchError} />;
    if (tab === "Buyers") return <BuyerMatchesCard buyers={buyers} result={buyerResult} status={buyerStatus} error={buyerError} />;
    if (tab === "Offers") return <><OfferCalculatorSection propertyId={currentProperty.property_id} onActivityChange={refreshWorkflowActivity} /><SentOfferRecorder propertyId={currentProperty.property_id} onActivityChange={refreshWorkflowActivity} /></>;
    if (tab === "Financing") return <FinancingSection propertyId={currentProperty.property_id} />;
    return <section className="command-card empty-workspace"><p className="eyebrow">{tab}</p><h2>{tab} workspace</h2><p>This workspace is ready for your team’s {tab.toLowerCase()} activity.</p></section>;
  }

  return (
    <main className="acquisition-workspace">
      <PropertyWorkspaceHeader property={currentProperty} />
      {currentProperty.listing_source === "RentCast wholesale scanner" &&
        <p><Link to={savedAnalysisPath(currentProperty.property_id)}>Open saved deal estimates</Link></p>}
      <div className="workspace-grid">
        <div className="workspace-primary">
          {workflow && decision && <DecisionPanel decision={decision} workflow={workflow} loading={isExecuting} onAction={() => workflow.nextAction === "offer" ? setTab("Offers") : void executeNextAction()} />}
          <DealMetrics property={currentProperty} />
          <section className="tabbed-workspace">
            <div className="tab-list" role="tablist">{tabs.map((name) => <button key={name} role="tab" aria-selected={tab === name} className={tab === name ? "active" : ""} onClick={() => setTab(name)}>{name === "Acquisition" ? "Track deal" : name === "Financing" ? "Loans & costs" : name}</button>)}</div>
            <div className="tab-content">{renderTab()}</div>
          </section>
        </div>
        <aside className="workspace-sidebar">
          <section className="command-card ai-summary"><p className="eyebrow">AI summary</p><h2>Deal summary</h2><p>{decision?.reasons[0] ?? "Check this property to see a deal summary."}</p><p className="next-action">Next: {decision?.nextAction ?? property.next_action ?? "Review property details"}</p></section>
          <section className="command-card facts-card"><p className="eyebrow">At a glance</p><h2>Property facts</h2><dl><div><dt>Owner</dt><dd>{property.owner_name ?? "Not checked yet"}</dd></div><div><dt>Size</dt><dd>{property.square_feet ? `${property.square_feet.toLocaleString()} sq ft` : "—"}</dd></div><div><dt>Zoning</dt><dd>{property.zoning ?? "Not checked yet"}</dd></div><div><dt>Strategy</dt><dd>{property.strategy ?? "Under review"}</dd></div></dl></section>
          <ResearchStatusCard research={research} property={currentProperty} loading={isResearching} error={researchError} compact />
        </aside>
      </div>
    </main>
  );
}
