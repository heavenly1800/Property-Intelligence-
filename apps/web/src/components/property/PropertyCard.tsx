import { Link } from "react-router-dom";
import { useEffect, useState } from "react";
import type { Property } from "../../types/property";
import { workflowStageLabels } from "../../types/property";
import { listPropertyMedia } from "../../services/propertyMediaService";
import { useAuth } from "../../context/AuthContext";

type Props = {
  property: Property;
  hideZeroValues?: boolean;
};

export default function PropertyCard({
  property,
  hideZeroValues = false,
}: Props) {
  const { organizationId } = useAuth();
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
      style={{
        textDecoration: "none",
        color: "inherit",
      }}
    >
      <div
        style={{
          background: "#fff",
          borderRadius: 12,
          padding: 20,
          marginBottom: 20,
          boxShadow: "0 2px 8px rgba(0,0,0,.08)",
        }}
      >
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
          Opportunity Evaluation
        </h3>

        {(!hideZeroValues || property.opportunity_score !== 0) && <h1>
          {property.opportunity_score ?? "Not evaluated"}
        </h1>}

        <p>
          Strategy:
          {" "}
          {property.strategy ?? "Use Deal Strategy analysis"}
        </p>

        {(!hideZeroValues || property.confidence !== 0) && <p>Evidence confidence: {property.confidence == null ? "Insufficient data" : `${property.confidence}%`}</p>}

        <p>
          Next Action:
          {" "}
          {property.next_action ?? "Analyze"}
        </p>
        <p><strong>Stage:</strong> {workflowStageLabels[property.workflow_stage ?? "NEW_LEAD"]}</p>
        <p><strong>Primary seller:</strong> {property.primary_seller_name ?? "Not added"}</p>
        <p><strong>Next follow-up:</strong> {property.next_follow_up ? new Date(property.next_follow_up).toLocaleString() : "Not scheduled"} {property.has_overdue && <span style={{color:"#b42318",fontWeight:700}}>· OVERDUE</span>}</p>
      </div>
    </Link>
  );
}
