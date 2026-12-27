import { useCallback, useEffect, useState } from "react";
import PropertyMediaGallery from "../components/property-detail/PropertyMediaGallery";
import { getPropertyConditionSummary } from "../services/propertyMediaService";
import type { PropertyConditionSummary } from "../types/propertyMedia";
import { photoRepairRange, type PhotoRepairRange } from "./wholesalePhotoEvidenceModel";

const money = (value: number) => value.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });

export default function WholesalePhotoEvidence({ propertyId, editable, applyEstimate }: {
  propertyId: string;
  editable: boolean;
  applyEstimate: (range: PhotoRepairRange) => void;
}) {
  const [summary, setSummary] = useState<PropertyConditionSummary | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [applied, setApplied] = useState(false);
  const [open, setOpen] = useState(true);

  const refresh = useCallback(() => {
    let active = true;
    setLoading(true); setError("");
    void getPropertyConditionSummary(propertyId).then(
      value => { if (active) { setSummary(value); setApplied(false); } },
      failure => { if (active) { setSummary(null); setError(failure instanceof Error ? failure.message : "Condition summary unavailable."); } },
    ).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [propertyId]);
  useEffect(() => {
    let cancel = refresh();
    const update = () => { cancel(); cancel = refresh(); };
    window.addEventListener("condition-analysis-updated", update);
    return () => { cancel(); window.removeEventListener("condition-analysis-updated", update); };
  }, [refresh]);

  const range = photoRepairRange(summary);
  return <section className="facts-card wholesale-details" aria-label="Photo evidence and rehab estimate">
    <h2>Property photos and repair estimates</h2>
    <p>Private gallery: use your own property photos or photos you have permission to reuse. These are workspace uploads, not automatically sourced listing photos. The estimate combines visible repair scope and regional labor/material assumptions, not a physical inspection or contractor quote.</p>
    {!loading && !error && summary && summary.analyzed_photo_count > 0 && <div className="facts-card">
      <h3>What AI saw in the photos</h3>
      <p>Visible condition: <strong>{summary.overall_visible_condition?.replaceAll("_", " ") || "unknown"}</strong> · {summary.analyzed_photo_count} analyzed photo{summary.analyzed_photo_count === 1 ? "" : "s"}</p>
      <p className="scanner-muted">Only the submitted photos were examined. This is not the listing's condition claim or whole-property condition assessment; no new analysis runs when opening this page.</p>
      {!!summary.major_observed_issues?.length && <details><summary>Visible issues from stored analysis</summary><ul>{summary.major_observed_issues.map((issue, index) => <li key={index}>{issue.description} — {issue.visible_evidence}</li>)}</ul></details>}
    </div>}
    {loading ? <p role="status">Loading saved condition evidence…</p> : error ? <p role="alert" className="wholesale-warning">{error}</p> : !range || !summary ?
      <p>No completed photo analysis with a usable repair range. The existing screening or manually entered allowance remains in effect.</p> : <>
        <div className="wholesale-breakdown">
          <section className="facts-card"><h3>Estimated visible repair costs</h3><p>{money(range.low)}–{money(range.high)}</p>
            <small>{summary.analyzed_photo_count} analyzed photo{summary.analyzed_photo_count === 1 ? "" : "s"} · {summary.regional_profile_name || "Regional fallback"}</small></section>
          <section className="facts-card"><h3>Middle estimate</h3><p>{money(range.central)}</p>
            <small>Photo evidence only · {Math.round((summary.analysis_confidence || 0) * 100)}% reported confidence</small></section>
        </div>
        <p>Conservative {money(range.high)} · central {money(range.central)} · optimistic {money(range.low)}. Unseen repairs and inspections may substantially increase costs.</p>
        {summary.required_inspection_items?.length > 0 && <details><summary>Things an inspection should check</summary><ul>{summary.required_inspection_items.map((item, i) => <li key={i}>{item.description}: {item.reason}</li>)}</ul></details>}
        {summary.cost_limitations?.length > 0 && <details><summary>Limits of the local cost estimate</summary><ul>{summary.cost_limitations.map((item, i) => <li key={i}>{item}</li>)}</ul></details>}
        {editable && <button className="wholesale-button" type="button" onClick={() => { applyEstimate(range); setApplied(true); }}>Use visible repair range in underwriting</button>}
        {applied && <p role="status">The photo-based repair estimate was applied. Check your updated profit and save the deal if ready.</p>}
      </>}
    <details open={open} onToggle={e => setOpen(e.currentTarget.open)}>
      <summary>{editable ? "Upload and analyze photos" : "View property photos"}</summary>
      {open && <PropertyMediaGallery propertyId={propertyId} editable={editable} />}
    </details>
  </section>;
}
