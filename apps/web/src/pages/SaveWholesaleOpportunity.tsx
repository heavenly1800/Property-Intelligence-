import { useId, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { api } from "../lib/api";
import { crmPropertyPath, initialMatchedDraft, savedAnalysisPath } from "./wholesaleAnalysisModel";
import type { Deal, SaveOutcome, ScannerAssumptions, ScanResult, WorkspaceNotes } from "./wholesaleAnalysisModel";
import { researchNote } from "./wholesaleAcquisitionModel";

export default function SaveWholesaleOpportunity({ row, market, assumptions, notes, saved, onSaved, continueOnSave = false }: {
  row: Deal;
  market: ScanResult;
  assumptions: ScannerAssumptions;
  notes?: WorkspaceNotes;
  saved?: SaveOutcome;
  continueOnSave?: boolean;
  onSaved: (result: SaveOutcome) => void;
}) {
  const navigate = useNavigate();
  const latestNotes=useRef(notes);
  latestNotes.current=notes;
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState("");
  const [includeResearch, setIncludeResearch] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const panel = useId();
  const available = row.property_id && market.city && market.state;
  const findings = researchNote(notes?.research ?? {});
  const combinedNote = [includeResearch ? findings : "", note.trim()].filter(Boolean).join("\n\n");
  const noteTooLong = combinedNote.length > 4000;
  if (!available) return null;

  if (saved) return <div id={`save-deal-for-photos-${row.property_id}`} className="wholesale-save-result">
    <span role="status">{saved.created ? "Saved to your deals" : "Already in your deals"}</span>
    <Link to={saved.has_analysis ? savedAnalysisPath(saved.property_id) : crmPropertyPath(saved.property_id)}>
      {saved.has_analysis ? "Open saved analysis" : "Open existing saved deal"}
    </Link>
    {notes?.draft && (!saved.created || notes.draft !== saved.submittedDraft) &&
      <p>Open the saved deal to save changes to your estimates.</p>}
  </div>;

  async function save() {
    if (busy || noteTooLong) return;
    setBusy(true);
    setError("");
    try {
      const submittedDraft = notes?.draft ?? initialMatchedDraft(row, assumptions);
      const outcome = await api.post<SaveOutcome>("/wholesale-scanner/opportunities", {
        scanner_id: row.property_id, city: market.city, state: market.state,
        screened_at: market.screened_at, assumptions,
        underwriting: submittedDraft, checklist: notes?.checked ?? [], research: notes?.research ?? {}, note: combinedNote,
      });
      onSaved({ ...outcome, submittedDraft });
      setOpen(false);
      if (continueOnSave && outcome.created && outcome.has_analysis && latestNotes.current === notes) navigate(savedAnalysisPath(outcome.property_id));
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Could not save this opportunity.");
    } finally {
      setBusy(false);
    }
  }

  return <div id={`save-deal-for-photos-${row.property_id}`} className="wholesale-save">
    <button className="wholesale-button" type="button" aria-expanded={open} aria-controls={panel}
      onClick={() => setOpen(!open)} disabled={busy}>Save deal and continue</button>
    {open && <form id={panel} onSubmit={event => { event.preventDefault(); void save(); }}>
      <label className="wholesale-field"><span>Deal note (optional)</span>
        <textarea value={note} maxLength={4000} disabled={busy} onChange={event => setNote(event.target.value)} rows={3} />
      </label>
      {findings && <label><input type="checkbox" checked={includeResearch} disabled={busy}
        onChange={event => setIncludeResearch(event.target.checked)} /> Also copy research findings into a deal note (optional)</label>}
      {noteTooLong && <p role="alert">The combined note must be 4,000 characters or less.</p>}
      <div className="wholesale-actions">
        <button className="wholesale-button" type="submit" disabled={busy || noteTooLong}>{busy ? "Saving…" : continueOnSave ? "Save and open deal" : "Confirm save"}</button>
        <button className="wholesale-button" type="button" disabled={busy} onClick={() => setOpen(false)}>Cancel</button>
      </div>
      {error && <p role="alert" className="wholesale-warning">{error}</p>}
    </form>}
  </div>;
}
