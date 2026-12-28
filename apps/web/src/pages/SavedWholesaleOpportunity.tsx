import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import AcquisitionCrmSection from "../components/property-detail/AcquisitionCrmSection";
import { api, ApiError } from "../lib/api";
import { savedOpportunitiesPath } from "./savedOpportunitiesModel";
import { isScreenableSale, auctionStatus } from "./wholesaleAcquisitionModel";
import WholesalePropertyAnalysis from "./WholesalePropertyAnalysis";
import { canManageAcquisition, crmPropertyPath, scanAssumptions, scannerDefaults, usd } from "./wholesaleAnalysisModel";
import type { SavedOpportunity, WorkspaceNotes } from "./wholesaleAnalysisModel";

function notesFrom(record: SavedOpportunity): WorkspaceNotes {
  return { draft: record.current_underwriting.assumptions, checked: record.checklist, research: record.current_underwriting.research ?? {} };
}

export default function SavedWholesaleOpportunity({ propertyId }: { propertyId: string }) {
  const { role } = useAuth();
  const editable = canManageAcquisition(role);
  const [record, setRecord] = useState<SavedOpportunity | null>(null);
  const [notes, setNotes] = useState<WorkspaceNotes>({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [showCrm, setShowCrm] = useState(false);
  const endpoint = "/wholesale-scanner/opportunities/" + encodeURIComponent(propertyId);

  useEffect(() => {
    let active = true;
    void api.get<SavedOpportunity>(endpoint).then(
      response => { if (active) { setRecord(response); setNotes(notesFrom(response)); } },
      failure => { if (active) setError(failure instanceof Error ? failure.message : "Saved analysis could not be loaded."); },
    ).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [endpoint]);

  async function save() {
    if (!record || !notes.draft || saving) return;
    setSaving(true);
    setError("");
    setMessage("");
    const submitted = notes;
    try {
      const response = await api.put<SavedOpportunity>(endpoint, {
        expected_version: record.version, underwriting: submitted.draft, checklist: submitted.checked, research: submitted.research ?? {},
      });
      setRecord(response);
      setNotes(current => current === submitted ? notesFrom(response) : current);
      setMessage(`Estimates, checklist and research saved as revision ${response.version}.`);
    } catch (failure) {
      setError(failure instanceof ApiError && failure.status === 409
        ? "Revision conflict. Your changes are still a draft. Reopen the saved analysis to review the latest revision before saving again."
        : failure instanceof Error ? failure.message : "Underwriting could not be saved.");
    } finally {
      setSaving(false);
    }
  }

  if (!record) return <main className="acquisition-workspace wholesale-workspace">
    <Link to={savedOpportunitiesPath}>Saved Opportunities</Link><h1>Saved deal</h1>
    {loading ? <p role="status">Loading saved opportunity…</p> : <p role="alert">{error}</p>}
    <Link to={crmPropertyPath(propertyId)}>Open saved property</Link>
  </main>;

  const market = record.market_snapshot;
  const listingRow={...market.row,listing_last_seen_at:market.row.listing_last_seen_at??record.original_listing.listing_last_seen_at};
  if (!isScreenableSale(market.row)) return <main className="acquisition-workspace wholesale-workspace">
    <Link to={savedOpportunitiesPath}>Saved Opportunities</Link>
    <h1>Saved deal: check sale type</h1><p>{market.row.address}</p>
    <p role="alert">{auctionStatus(market.row) === "auction" ? "This auction or bid listing cannot qualify." : auctionStatus(market.row) === "unavailable" ? "The listing is no longer available for sale." : "The saved listing does not confirm whether this is a regular sale."} The original record and underwriting history are preserved, but are not presented as a qualifying deal.</p>
  </main>;
  const changed = JSON.stringify(notes.draft) !== JSON.stringify(record.current_underwriting.assumptions)
    || JSON.stringify(notes.checked) !== JSON.stringify(record.checklist)
    || JSON.stringify(notes.research ?? {}) !== JSON.stringify(record.current_underwriting.research ?? {});

  return <WholesalePropertyAnalysis row={listingRow} market={market} comps={market.comparables}
    assumptions={market.underwriting_inputs ?? scanAssumptions(scannerDefaults)} notes={notes}
    updateNotes={update => setNotes(update)} stored={record.current_underwriting} editable={editable} crmPropertyId={propertyId}
    actions={<>
      <div className="wholesale-actions">
        <Link to={savedOpportunitiesPath}>Saved Opportunities</Link>
        <Link to={crmPropertyPath(propertyId)}>Open saved property</Link>
        {editable && <button className="wholesale-button" type="button" disabled={saving || !changed} onClick={() => void save()}>
          {saving ? "Saving…" : "Save estimates and research"}
        </button>}
        {editable && <button className="wholesale-button" type="button" aria-expanded={showCrm} onClick={() => setShowCrm(!showCrm)}>
          {showCrm ? "Hide deal tracking" : "Track this deal"}
        </button>}
      </div>
      <p>Saved version {record.version} · Saved repair estimate {usd(record.current_underwriting.results.scenarios.central.rehab_cost)}.</p>
      {changed && <p role="status">You have unsaved changes to estimates, checklist or research.</p>}
      <details className="wholesale-details">
        <summary>Original listing and estimates</summary>
        <p>Original strategy {record.original_underwriting.assumptions.strategy?.mode === "listed_assignment"
          ? "listed-property assignment" : "investor-value assignment"}.</p>
        <p>{record.original_listing.source} · Imported {new Date(record.imported_at).toLocaleString()}</p>
        {record.original_listing.provider_property_id && <p>Source record {record.original_listing.provider_property_id}</p>}
        <p>Original middle resale estimate {usd(record.original_underwriting.assumptions.scenarios.central.resale_value)}.
          {" "}Original central rehab {usd(record.original_underwriting.results.scenarios.central.rehab_cost)}.</p>
        <p>Current estimates saved {new Date(record.updated_at).toLocaleString()}</p>
      </details>
      {message && <p role="status">{message}</p>}
      {error && <p role="alert" className="wholesale-warning">{error}</p>}
    </>}
    crmPanel={showCrm && editable ? <AcquisitionCrmSection propertyId={propertyId} /> : null}
  />;
}
