import type { Property } from "../../types/property";
import { workflowStageLabels } from "../../types/property";

type PropertyWorkspaceHeaderProps = { property: Property };

export default function PropertyWorkspaceHeader({ property }: PropertyWorkspaceHeaderProps) {
  const stage = workflowStageLabels[property.workflow_stage ?? "NEW_LEAD"];
  return (
    <header className="workspace-header">
      <div>
        <p className="eyebrow">Acquisition command center</p>
        <h1>{property.address}</h1>
        <div className="property-meta">
          <span>{property.county ?? "County unavailable"}</span>
          <span>APN {property.apn ?? "—"}</span>
          <span>{property.property_type ?? "Property type unavailable"}</span>
          <span>{property.acres ?? "—"} acres</span>
        </div>
      </div>
      <div className="header-badges">
        <span className="score-badge">{property.opportunity_score == null ? "Not evaluated" : `Score ${property.opportunity_score}`}</span>
        <span className="stage-badge">CRM: {stage}</span>
      </div>
    </header>
  );
}
