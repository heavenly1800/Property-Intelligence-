import { useState } from "react";
import { createNote, getNotes } from "../services/crmService";
import { safeListingLink } from "./wholesaleAnalysisModel";
import type { Deal } from "./wholesaleAnalysisModel";
import { assessAcquisition, emptyResearchEntry, RESEARCH_NOTE_PREFIX, researchNote,
  researchReadiness, researchStates, researchTopics } from "./wholesaleAcquisitionModel";
import type { Exclusion, ResearchDraft, ResearchEntry, ResearchTopic } from "./wholesaleAcquisitionModel";

export default function WholesaleDueDiligence({ row, exclusions, draft, setDraft, propertyId, editable }: {
  row: Deal; exclusions?: Exclusion[]; draft: ResearchDraft; setDraft: (draft: ResearchDraft) => void;
  propertyId?: string; editable: boolean;
}) {
  const [history, setHistory] = useState<string[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [savedText, setSavedText] = useState("");
  const assessment = assessAcquisition(row, exclusions);
  const evidence = row.acquisition_evidence;
  const note = researchNote(draft);
  const listing = safeListingLink(row.listing_source_url);
  const sourceSearch = row.county && row.state
    ? "https://www.google.com/search?" + new URLSearchParams({ q: `${row.county} County ${row.state} official parcel assessor` })
    : null;

  function update(topic: ResearchTopic, patch: Partial<ResearchEntry>) {
    setDraft({ ...draft, [topic]: { ...(draft[topic] ?? emptyResearchEntry), ...patch } });
  }

  async function loadHistory() {
    if (!propertyId || busy) return;
    setBusy(true);
    setError("");
    try {
      const rows = await getNotes(propertyId);
      setHistory(rows.filter(item => item.body.startsWith(RESEARCH_NOTE_PREFIX)).map(item => item.body));
    } catch {
      setError("Could not load saved research notes.");
    } finally {
      setBusy(false);
    }
  }

  async function save() {
    if (!propertyId || busy || !note || note.length > 4000 || note === savedText) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      await createNote(propertyId, { body: note, note_type: "general" });
      setSavedText(note);
      setHistory(current => current && [note, ...current]);
      setMessage("Research saved as a CRM note.");
    } catch {
      setError("Could not save the research note. Check the record before retrying.");
    } finally {
      setBusy(false);
    }
  }

  return <section className="command-card" aria-labelledby="acquisition-research">
    <h2 id="acquisition-research">Acquisition research and due diligence</h2>
    <p><strong>{researchReadiness(assessment, draft)}</strong> · {assessment.eligibility}</p>
    <p>{assessment.financial}. {assessment.nextAction}</p>
    {assessment.reasons.map(reason => <p key={reason}>{reason}</p>)}
    <details className="wholesale-details">
      <summary>Listing observations and source links</summary>
      <p>Reported status: {evidence?.listing_status || "Unavailable"}. Source: {evidence?.listing_source || "Not identified in the listing payload"}.</p>
      <p>Listing remarks {evidence?.remarks_available ? "available" : "unavailable"}. Usable price history {evidence?.price_history_available ? "available" : "unavailable"}.</p>
      {evidence?.transactions.map((item, index) =>
        <p key={index}>{item.source} · {item.certainty} · {item.observation}</p>)}
      {evidence?.price_warnings.map(warning => <p className="wholesale-warning" key={warning}>{warning}</p>)}
      {evidence?.indicators.map((item, index) =>
        <p key={index}>{item.kind === "condition" || item.kind === "vacancy" ? "Condition or occupancy observation" : "Research indicator"} · {item.source} · {item.observation}</p>)}
      <p>Listing observations warrant research. Verify the seller’s motivation and authority independently.</p>
      <div className="wholesale-actions">
        {listing && <a href={listing} target="_blank" rel="noreferrer">Open listing source</a>}
        {sourceSearch && <a href={sourceSearch} target="_blank" rel="noreferrer">Search for official county assessor resources</a>}
      </div>
    </details>
    {editable && <details className="wholesale-details">
      <summary>Record verification findings</summary>
      <p>{propertyId ? "Edits stay in this draft until you explicitly save a CRM note."
        : "Edits are temporary in this market session. Include the findings in a CRM note when saving the opportunity."}</p>
      <div className="wholesale-fields">{researchTopics.map(topic => {
        const entry = draft[topic] ?? emptyResearchEntry;
        return <fieldset key={topic} className="facts-card">
          <legend>{topic}</legend>
          <label className="wholesale-field"><span>Verification status</span>
            <select value={entry.status} onChange={event => update(topic, { status: event.target.value as ResearchEntry["status"] })}>
              {researchStates.map(status => <option key={status}>{status}</option>)}
            </select>
          </label>
          <label className="wholesale-field"><span>Finding</span>
            <input value={entry.finding} maxLength={300} onChange={event => update(topic, { finding: event.target.value })} />
          </label>
          <label className="wholesale-field"><span>Source URL or reference</span>
            <input value={entry.reference} maxLength={250} onChange={event => update(topic, { reference: event.target.value })} />
          </label>
        </fieldset>;
      })}</div>
      {note.length > 4000 && <p role="alert">Shorten findings to fit the 4,000-character CRM note limit.</p>}
      {propertyId && <button type="button" className="wholesale-button" disabled={busy || !note || note.length > 4000 || savedText === note}
        onClick={() => void save()}>Save research as CRM note</button>}
    </details>}
    {propertyId && <div>
      <button type="button" className="wholesale-button" disabled={busy} onClick={() => void loadHistory()}>Load saved research notes</button>
      {history?.length === 0 && <p>No saved research notes.</p>}
      {history?.map((entry, index) => <p key={index} style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{entry}</p>)}
    </div>}
    {message && <p role="status">{message}</p>}
    {error && <p role="alert">{error}</p>}
  </section>;
}
