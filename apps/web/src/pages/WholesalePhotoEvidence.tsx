import { useCallback, useEffect, useState } from "react";
import PropertyMediaGallery from "../components/property-detail/PropertyMediaGallery";
import { useAuth } from "../context/AuthContext";
import { getPropertyConditionSummary } from "../services/propertyMediaService";
import type { PropertyConditionSummary } from "../types/propertyMedia";
import { photoRepairRange, type PhotoRepairRange } from "./wholesalePhotoEvidenceModel";
import "./WholesalePhotoEvidence.css";

const money = (value: number | null | undefined) => typeof value==="number"&&Number.isFinite(value)?value.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 }):"Unknown";

export default function WholesalePhotoEvidence({ propertyId, editable, applyEstimate, currentRepairEstimate }: {
  propertyId: string;
  editable: boolean;
  applyEstimate: (range: PhotoRepairRange) => void;
  currentRepairEstimate?: number | null;
}) {
  const { organizationId, role } = useAuth();
  const canApply = editable && ["owner", "admin", "acquisitions_manager"].includes(role ?? "");
  const scope = `${organizationId ?? ""}:${propertyId}`;
  const [summary, setSummary] = useState<PropertyConditionSummary | null>(null);
  const [loadedScope, setLoadedScope] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [galleryBusy, setGalleryBusy] = useState(false);
  const [applied, setApplied] = useState(false);

  const refresh = useCallback(() => {
    let active = true;
    setLoading(true); setError(""); setApplied(false);
    void getPropertyConditionSummary(propertyId).then(
      value => { if (active) { setSummary(value); setLoadedScope(scope); } },
      failure => { if (active) { setSummary(null); setLoadedScope(scope); setError(failure instanceof Error ? failure.message : "Condition summary unavailable."); } },
    ).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [propertyId, scope]);
  useEffect(() => {
    setGalleryBusy(false);
    let cancel = refresh();
    const update = () => { cancel(); cancel = refresh(); };
    window.addEventListener("condition-analysis-updated", update);
    return () => { cancel(); window.removeEventListener("condition-analysis-updated", update); };
  }, [refresh]);

  const busy = loading || loadedScope !== scope || galleryBusy;
  const visibleSummary = loadedScope === scope ? summary : null;
  const range = photoRepairRange(visibleSummary);
  return <section className="command-card wholesale-photo-evidence" id="property-photo-evidence" aria-label="Photo evidence and repair estimate">
    <h2>Estimate repair costs from photos</h2>
    <p>Add property photos you took or have permission to reuse. AI identifies visible repairs, then the price estimate uses a matched or fallback material and labor allowance when available. It cannot see hidden damage or replace a professional inspection.</p>
    <details open>
      <summary>{editable ? "Add and analyze property photos" : "View property photos"}</summary>
      <PropertyMediaGallery key={scope} propertyId={propertyId} editable={editable} compact onConditionBusyChange={setGalleryBusy} />
    </details>
    <section className="photo-estimate-review" aria-busy={busy}>
      <h3>3. Review and use the repair estimate</h3>
      {typeof currentRepairEstimate === "number" && Number.isFinite(currentRepairEstimate) && <p>Current modeled repair budget: <strong>{money(currentRepairEstimate)}</strong></p>}
      {busy ? <p role="status">Updating photo evidence…</p> : error ? <p role="alert" className="wholesale-warning">{error}</p> : !range || !visibleSummary ?
        <p>Analyze a photo to see repair estimates here. Until you apply an estimate, the current repair budget stays unchanged.</p> : <>
          <p>Based on {visibleSummary.analyzed_photo_count} analyzed photo{visibleSummary.analyzed_photo_count === 1 ? "" : "s"} · {visibleSummary.regional_profile_name || "Cost profile not recorded"}{visibleSummary.cost_assumption_effective_date ? ` · Cost data dated ${visibleSummary.cost_assumption_effective_date}` : " · Cost data date unknown"}.</p>
          <p className="scanner-muted">Cost profile match: {visibleSummary.profile_match_reason||"Not recorded"}. Stored AI observations and combined cost assumptions, not a contractor quote or inspection.</p>
          <div className="photo-estimate-amount"><span>Estimated cost of visible repairs</span><strong>{money(range.central)}</strong><small>Range: {money(range.low)}–{money(range.high)}</small></div>
          <p className="scanner-muted">Visible condition: {visibleSummary.overall_visible_condition?.replaceAll("_", " ") || "unknown"}. Only the analyzed images were examined; unseen rooms, repairs and inspection findings may raise costs.</p>
          {!!visibleSummary.visible_repair_items?.length && <details><summary>What repairs are included?</summary><ul>{visibleSummary.visible_repair_items.map((item, index) => <li key={index}>{item.description} ({item.area}) — {money(item.estimated_cost_low)}–{money(item.estimated_cost_high)}</li>)}</ul>
            <p>{Number.isFinite(visibleSummary.contingency_low)&&Number.isFinite(visibleSummary.contingency_high)?<>Repair contingency: {money(visibleSummary.contingency_low)}–{money(visibleSummary.contingency_high)}, included in the range above.</>:"Repair contingency amount not recorded; confirm the reserve before relying on this range."}</p></details>}
          {!!visibleSummary.major_observed_issues?.length && <details><summary>Visible issues from stored analysis</summary><ul>{visibleSummary.major_observed_issues.map((issue, index) => <li key={index}>{issue.description} — {issue.visible_evidence}</li>)}</ul></details>}
          {!!visibleSummary.required_inspection_items?.length && <details><summary>Things an inspection should check</summary><ul>{visibleSummary.required_inspection_items.map((item, i) => <li key={i}>{item.description}: {item.reason}</li>)}</ul></details>}
          {!!visibleSummary.cost_limitations?.length && <details><summary>Limits of the local cost estimate</summary><ul>{visibleSummary.cost_limitations.map((item, i) => <li key={i}>{item}</li>)}</ul></details>}
          {canApply && <button className="scanner-primary" type="button" onClick={() => {
            if (!window.confirm(`Replace the current repair budget with the photo-based range ${money(range.low)}–${money(range.high)} (best estimate ${money(range.central)})? This replaces active manual/itemized repair amounts, but only covers visible repairs. Review the updated profit and save when ready.`)) return;
            applyEstimate(range); setApplied(true);
          }}>Use this repair estimate</button>}
          {applied && <p role="status">Photo-based repair budget applied to the draft. Your profit estimates will recalculate; save the changes when ready.</p>}
        </>}
    </section>
  </section>;
}
