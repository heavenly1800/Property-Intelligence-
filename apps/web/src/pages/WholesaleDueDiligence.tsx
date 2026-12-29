import { useState } from "react";
import { createNote, getNotes } from "../services/crmService";
import { safeListingLink } from "./wholesaleAnalysisModel";
import type { Deal } from "./wholesaleAnalysisModel";
import { assessAcquisition, emptyResearchEntry, RESEARCH_NOTE_PREFIX, researchNote,
  researchReadiness, researchStates, researchTopics, diligenceChecklist, diligenceItems, diligenceHasConflict, diligenceNeedsRecheck, effectiveDiligenceChecks, currentResearchComplete, editResearchEntry, researchReviewDate, researchReviewDetail, researchEntryStarted } from "./wholesaleAcquisitionModel";
import type { Exclusion, ResearchDraft, ResearchEntry, ResearchTopic, DiligenceItem } from "./wholesaleAcquisitionModel";

export default function WholesaleDueDiligence({ row, exclusions, draft, setDraft, checked, setCheck, propertyId, editable }: {
  row: Deal; exclusions?: Exclusion[]; draft: ResearchDraft; setDraft: (draft: ResearchDraft) => void;
  checked: readonly string[]; setCheck: (item: DiligenceItem, checked: boolean) => void;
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
  const effectiveChecked=effectiveDiligenceChecks(draft,checked);
  const listing = safeListingLink(row.listing_source_url);
  const sourceSearch = row.county && row.state
    ? "https://www.google.com/search?" + new URLSearchParams({ q: `${row.county} County ${row.state} official parcel assessor` })
    : null;

  function update(topic: ResearchTopic, patch: Partial<ResearchEntry>) {
    setDraft({ ...draft, [topic]: editResearchEntry(draft[topic],patch) });
  }

  function researchFields(topic: ResearchTopic) {
    const entry = draft[topic] ?? emptyResearchEntry;
    return <fieldset key={topic} className="facts-card" disabled={!editable}>
      <legend>{topic}</legend>
      <label className="wholesale-field"><span>Finding</span>
        <input value={entry.finding} maxLength={300} onChange={event => update(topic, { finding: event.target.value })} />
      </label>
      <label className="wholesale-field"><span>Source URL or reference</span>
        <input value={entry.reference} maxLength={250} onChange={event => update(topic, { reference: event.target.value })} />
      </label>
      <label className="wholesale-field"><span>Date you checked this source</span>
        <input type="date" max={new Date().toISOString().slice(0,10)} value={entry.reviewed_on??""}
          onChange={event=>{const date=event.target.value; if(!date||researchReviewDate(date))update(topic,{reviewed_on:date||null});}} />
      </label>
      <label className="wholesale-field"><span>Verification status</span>
        <select value={entry.status} onChange={event => update(topic, { status: event.target.value as ResearchEntry["status"] })}>
          {researchStates.map(status => <option key={status}>{status}</option>)}
        </select>
      </label>
      {entry.status === "Verified by user" ? <p className={currentResearchComplete(topic,entry)?"scanner-muted":"wholesale-warning"}>{researchReviewDetail(topic,entry)}</p>
        : <small>Record the actual finding, source and check date, then select Verified by user after reviewing them. Changing any of those fields requires a new review.</small>}
    </fieldset>;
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
      setMessage("Research saved to the deal notes.");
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
    <details id="deal-sale-checks" className="wholesale-details"><summary>Check the listing, full price and sale type</summary>
      <p>Mark these as verified only after checking the current source yourself. The model never confirms the seller's terms.</p>
      <div className="wholesale-fields">{(["Listing identity and status","Full purchase price","Transaction type"] as const).map(topic=>researchFields(topic))}</div>
    </details>
    <section className="diligence-checklist" aria-labelledby="diligence-checks">
      <h3 id="diligence-checks">Verification checklist</h3>
      <p>Check an item yourself after confirming it, or record your verified findings, source and check date to check it automatically. Entering a note alone does not verify it.</p>
      <p className="scanner-muted">{propertyId ? "Save estimates and research together to keep these verification fields and checklist. Older research notes remain available below; verify and re-enter older findings once if needed."
        : "Save this deal to keep the checklist and research findings together."}</p>
      <ul className="wholesale-checklist diligence-checklist-items">{diligenceItems.map(item => {
        const topics = diligenceChecklist[item] as readonly ResearchTopic[];
        const automatic = topics.every(topic => currentResearchComplete(topic,draft[topic]));
        const started = topics.some(topic => researchEntryStarted(draft[topic]));
        const conflict = diligenceHasConflict(draft, item);
        const recheck=diligenceNeedsRecheck(draft,item);
        return <li key={item}>
          <label className="diligence-check">
            <input type="checkbox" checked={effectiveChecked.includes(item)} disabled={!editable || automatic || conflict || recheck}
              onChange={event => setCheck(item, event.target.checked)} /> <span>{item}</span>
          </label>
          <small>{conflict ? "Conflicting evidence — resolve before checking" : recheck ? "Previous verification needs a dated recheck" : automatic ? "Checked from your verified findings" : effectiveChecked.includes(item)
            ? "Checked by you" : started ? "Research recorded — verification incomplete" : "Not checked"}</small>
          {item=== "Verify listing availability" ? <p><a href="#deal-sale-checks">See listing checks above</a></p> : (editable || started) && <details className="diligence-evidence">
            <summary>{editable ? "Record or update research" : "Review research"}</summary>
            <div className="wholesale-fields">{topics.filter(topic=>topic!=="Listing identity and status").map(topic => researchFields(topic))}</div>
          </details>}
        </li>;
      })}</ul>
    </section>
    {editable && <details className="wholesale-details">
      <summary>Additional research findings</summary>
      <div className="wholesale-fields">{researchTopics.filter(topic => !["Full purchase price","Transaction type"].includes(topic) && !diligenceItems.some(item =>
        (diligenceChecklist[item] as readonly ResearchTopic[]).includes(topic))).map(topic => researchFields(topic))}</div>
    </details>}
    {editable && <>
      {note.length > 4000 && <p role="alert">Shorten findings to fit the 4,000-character deal note limit.</p>}
      {propertyId && <button type="button" className="wholesale-button" disabled={busy || !note || note.length > 4000 || savedText === note}
        onClick={() => void save()}>Copy research to deal notes (optional)</button>}
    </>}
    {propertyId && <div>
      <button type="button" className="wholesale-button" disabled={busy} onClick={() => void loadHistory()}>Load saved research notes</button>
      {history?.length === 0 && <p>No saved research notes.</p>}
      {history?.map((entry, index) => <p key={index} style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{entry}</p>)}
    </div>}
    {message && <p role="status">{message}</p>}
    {error && <p role="alert">{error}</p>}
  </section>;
}
