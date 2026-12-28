import { useEffect, useRef, useState } from "react";
import { api } from "../lib/api";
import type { Contact } from "../types/crm";
import { proposalEmail } from "./sellerProposalModel";

import { deliveryLabel, verifiedEmailContact, type DeliveryConfig, type DeliveryRecord } from "./sellerOfferDeliveryModel";

export default function SellerOfferDelivery({ propertyId, proposal, recipient, recipientName, verified, contacts, restricted, onDeliveryStatus }: {
  propertyId?: string; proposal: { subject: string; body: string }; recipient: string; recipientName: string;
  verified: boolean; contacts: Contact[]; restricted: boolean; onDeliveryStatus?: (status:string|null)=>void;
}) {
  const [cfg, setCfg] = useState<DeliveryConfig | null>(null);
  const [history, setHistory] = useState<DeliveryRecord[]>([]);
  const [review, setReview] = useState<DeliveryRecord | null>(null);
  const [checked, setChecked] = useState(false);
  const [permission, setPermission] = useState(false);
  const [source, setSource] = useState("");
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState("");
  const inFlight = useRef(false);
  const root = propertyId ? `/properties/${encodeURIComponent(propertyId)}/seller-offer-emails` : "";
  const scope = `${propertyId ?? ""}:${recipient}:${proposal.subject}:${proposal.body}:${verified}`;
  const [reviewScope, setReviewScope] = useState("");
  async function refresh() {
    if (!root) return;
    const records = await api.get<DeliveryRecord[]>(root);
    setHistory(records);
    return records;
  }
  useEffect(() => {
    let active = true;
    setCfg(null); setHistory([]); setReview(null); setChecked(false); setFeedback("");
    if (!propertyId) return;
    void api.get<DeliveryConfig>("/seller-offer-email/configuration").then(async config => {
      if (!active) return;
      setCfg(config);
      if (config.draft_available) {
        const rows = await api.get<DeliveryRecord[]>(root);
        if (active) setHistory(rows);
      }
    }).catch(() => { if (active) setFeedback("Direct sending unavailable. Your existing email draft still works."); });
    return () => { active = false; };
  }, [propertyId, root]);
  useEffect(() => { setChecked(false); setPermission(false); setSource(""); }, [scope]);
  const currentReview = reviewScope === scope ? review : null;
  const reviewStatus=currentReview?.status??null;
  useEffect(()=>{onDeliveryStatus?.(reviewStatus);return()=>onDeliveryStatus?.(null);},[reviewStatus,onDeliveryStatus]);
  const knownContact = verifiedEmailContact(contacts, recipient);
  const validRecipient = Boolean(proposalEmail(recipient));
  const canRecord = Boolean(knownContact || (permission && source.trim().length >= 3 && recipientName.trim()));
  const canPrepare = !!cfg?.draft_available && verified && validRecipient && !restricted && canRecord && !busy;
  function selectReview(row: DeliveryRecord) { setReview(row); setReviewScope(scope); setChecked(false); setFeedback(""); }
  async function prepare() {
    if (!canPrepare || inFlight.current || !root) return;
    inFlight.current = true; setBusy(true); setFeedback("");
    try {
      const contact = knownContact ? { contact_id: knownContact.contact_id } : await api.post<{contact_id: string}>(`${root}/record-recipient`, { recipient, name: recipientName, source, confirmed_permission: true });
      const saved = await api.post<DeliveryRecord>(`${root}/draft`, { contact_id: contact.contact_id, recipient, subject: proposal.subject, body: proposal.body, reviewed_contact: true });
      selectReview(saved); setHistory(old => [saved, ...old.filter(x => x.offer_email_id !== saved.offer_email_id)]);
      setFeedback("Proposal saved for review. Nothing was sent.");
    } catch (e) { setFeedback(e instanceof Error ? e.message : "Could not prepare delivery. Nothing was sent."); }
    finally { inFlight.current = false; setBusy(false); }
  }
  async function send() {
    if (!root || !cfg?.send_available || !currentReview || currentReview.status !== "draft" || !checked || busy || inFlight.current) return;
    inFlight.current = true; setBusy(true); setChecked(false); setFeedback("");
    const snapshot = currentReview;
    try {
      const result = await api.post<DeliveryRecord>(`${root}/${encodeURIComponent(snapshot.offer_email_id)}/send`, { confirm_send: true, recipient: snapshot.recipient, content_hash: snapshot.content_hash });
      selectReview(result); setHistory(old => [result, ...old.filter(x => x.offer_email_id !== result.offer_email_id)]);
      setFeedback(deliveryLabel(result.status));
    } catch (e) {
      // Never retry from this button when transport outcome is uncertain.
      setReview(null); setReviewScope("");
      setFeedback((e instanceof Error ? e.message : "Unable to confirm status.") + " Check delivery history before attempting anything else.");
      try { await refresh(); } catch { /* no automatic send or retry */ }
    } finally { inFlight.current = false; setBusy(false); }
  }
  return <section id="seller-offer-delivery" className="facts-card" aria-label="Review and send to seller">
    <h3>Review &amp; send to seller</h3>
    <p>Send the nonbinding proposal as an email, not a signed purchase contract. Each message requires your review and confirmation.</p>
    {!propertyId ? <p>Save this deal first to keep a delivery record and verified contact.</p> : !cfg?.draft_available ? <p>{cfg?.blocked_reason || "Direct email sending is not connected yet. You can use Open email draft above."}</p> : <>
      <p>Sending from <strong>{cfg.sender}</strong> · replies to {cfg.reply_to}</p>
      {!cfg.send_available && <p className="wholesale-warning">Direct delivery is disabled. You can save the proposal for review, but nothing will leave this website.</p>}
      {!knownContact && <div>
        <p>Record permission from the seller or their representative to receive this email. A listing contact alone is not permission.</p>
        <label className="wholesale-field"><span>Where and how did they give permission?</span><textarea value={source} maxLength={500} rows={2} onChange={e => setSource(e.target.value)} placeholder="e.g. Agent requested the proposal by phone" /></label>
        <label><input type="checkbox" checked={permission} onChange={e => setPermission(e.target.checked)}/> I have verified their identity and they agreed to receive this proposal by email.</label>
      </div>}
      <button className="wholesale-button" type="button" onClick={() => void prepare()} disabled={!canPrepare}>{busy ? "Working…" : "Prepare email for review"}</button>
      {restricted && <p className="wholesale-warning">This contact has an opt-out or do-not-contact restriction.</p>}
      {currentReview && <div className="wholesale-details">
        <h4>{deliveryLabel(currentReview.status)}</h4>
        <p><strong>To:</strong> {currentReview.recipient}<br/><strong>From:</strong> {currentReview.sender}<br/><strong>Reply to:</strong> {currentReview.reply_to}<br/><strong>Subject:</strong> {currentReview.subject}</p>
        <label className="wholesale-field"><span>Exact message to be sent</span><textarea readOnly rows={9} value={currentReview.body}/></label>
        {currentReview.status === "draft" && <>
          <label><input type="checkbox" checked={checked} disabled={!cfg.send_available || busy} onChange={e => setChecked(e.target.checked)}/> I rechecked the current listing and permission, reviewed this exact message and recipient, and want to send it now.</label>
          <button className="scanner-primary" type="button" disabled={!cfg.send_available || !checked || busy} onClick={() => void send()}>Send this proposal to seller</button>
        </>}
        {currentReview.status_detail && <p>{currentReview.status_detail}</p>}
      </div>}
      <details className="wholesale-details"><summary>Delivery history ({history.length})</summary>
        <button className="wholesale-button" type="button" disabled={busy} onClick={() => void refresh().catch(e => setFeedback(e instanceof Error ? e.message : "Delivery history unavailable."))}>Refresh status</button>
        <p>Delivered means the receiving mail server accepted the message. It does not prove it was read, signed, or accepted by the seller.</p>
        {history.length === 0 && <p>No proposal emails recorded yet.</p>}
        {history.map(item => <div className="facts-card" key={item.offer_email_id}><strong>{deliveryLabel(item.status)}</strong><p>{item.recipient} · {new Date(item.created_at).toLocaleString()}</p>{item.status_detail && <p>{item.status_detail}</p>}<button type="button" className="wholesale-button" onClick={() => selectReview(item)} disabled={busy}>Review saved proposal</button></div>)}
      </details>
    </>}
    {feedback && <p role="status">{feedback}</p>}
  </section>;
}
