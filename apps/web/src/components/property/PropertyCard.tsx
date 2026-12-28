import { Link } from "react-router-dom";
import { useEffect, useState } from "react";
import type { Property } from "../../types/property";
import { workflowStageLabels } from "../../types/property";
import { listPropertyMedia } from "../../services/propertyMediaService";
import { useAuth } from "../../context/AuthContext";
import { followUpView } from "../../pages/acquisitionPipelineModel";
import "./PropertyCard.css";

type Props = {
  property: Property;
  hideZeroValues?: boolean;
};

export default function PropertyCard({
  property,
  hideZeroValues = false,
}: Props) {
  const { organizationId, role } = useAuth();
  const followUp = followUpView(property, role);
  const scope = `${organizationId ?? ""}:${property.property_id}`;
  const [primaryImage, setPrimaryImage] = useState<{ scope: string; url: string }>();
  useEffect(() => {
    let active = true;
    setPrimaryImage(undefined);
    if (organizationId) {
      void listPropertyMedia(property.property_id).then((media) => {
        const url = media.find((item) => item.is_primary)?.image_url;
        if (active && url) setPrimaryImage({ scope, url });
      }).catch(() => undefined);
    }
    return () => { active = false; };
  }, [organizationId, property.property_id, scope]);
  return (
    <Link
      to={`/properties/${property.property_id}`}
      className="property-summary-link"
    >
      <article className="property-summary-card">
        {primaryImage?.scope === scope && <img src={primaryImage.url} referrerPolicy="no-referrer" loading="lazy" alt={`${property.address} primary`} style={{ width: "100%", height: 150, objectFit: "cover", borderRadius: 8, marginBottom: 14 }} />}
        <h2>{property.address}</h2>

        <p>
          {property.city}
        </p>

        <strong>
          {property.property_type}
        </strong>

        <hr />

        <h3>
          Deal score
        </h3>

        {(!hideZeroValues || property.opportunity_score !== 0) && <p className="property-summary-score">
          {property.opportunity_score ?? "Not evaluated"}
        </p>}

        <p>
          Strategy:
          {" "}
          {property.strategy ?? "Check deal options"}
        </p>

        {(!hideZeroValues || property.confidence !== 0) && <p>Confidence in available data: {property.confidence == null ? "Insufficient data" : `${property.confidence}%`}</p>}

        <p>
          Next step:
          {" "}
          {property.open_task_count!==undefined||property.next_follow_up||property.has_overdue?followUp.action:property.next_action ?? "Review the saved deal"}
        </p>
        <p><strong>Stage:</strong> {workflowStageLabels[property.workflow_stage ?? "NEW_LEAD"]}</p>
        <p><strong>Primary seller:</strong> {property.primary_seller_name ?? "Not added"}</p>
        <p><strong>Follow-up:</strong> <span className={followUp.status==="overdue"?"property-summary-overdue":undefined}>{followUp.label}</span>{followUp.due?` · ${followUp.due}`:""}{followUp.count!==null?` · ${followUp.count} open tasks`:""}</p>
      </article>
    </Link>
  );
}
