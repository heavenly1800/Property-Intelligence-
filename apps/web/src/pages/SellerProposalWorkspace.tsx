import { useEffect, useState } from "react";
import { getContacts } from "../services/crmService";
import type { Contact } from "../types/crm";
import { Link } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import FormattedNumberInput from "../components/ui/FormattedNumberInput";
import { canManageAcquisition, crmPropertyPath, safeListingLink, usd } from "./wholesaleAnalysisModel";
import type { Deal } from "./wholesaleAnalysisModel";
import { buildSellerProposal, contactRestricted, proposalEmail, proposalPhone, sellerProposalMailto } from "./sellerProposalModel";
import type { SellerProposal } from "./sellerProposalModel";

export default function SellerProposalWorkspace({ row, suggestedPrice, editable, crmPropertyId }: { row: Deal; suggestedPrice: number; editable: boolean; crmPropertyId?: string }) {
  const { role } = useAuth();
  const permitted = editable && canManageAcquisition(role);
  const [draft, setDraft] = useState<SellerProposal>({ property: row.address, sender: "", recipientName: "", price: null, timing: "", inspection: "", assignment: "", other: "" });
  const [recipient, setRecipient] = useState("");
  const [status, setStatus] = useState("");
  const [verified, setVerified] = useState(false);
  const [crm, setCrm] = useState<{ id: string; contacts: Contact[]; failed: boolean } | null>(null);
  useEffect(() => {
    if (!permitted || !crmPropertyId) return;
    let active = true;
    void getContacts(crmPropertyId).then(contacts => { if (active) setCrm({ id: crmPropertyId, contacts, failed: false }); }, () => { if (active) setCrm({ id: crmPropertyId, contacts: [], failed: true }); });
    return () => { active = false; };
  }, [permitted, crmPropertyId]);
  const crmLoading = Boolean(crmPropertyId && crm?.id !== crmPropertyId);
  const contacts = crm?.id === crmPropertyId ? crm?.contacts ?? [] : [];
  const emailRestricted = contactRestricted(contacts, "email", recipient);
  const source = safeListingLink(row.listing_source_url);
  const link = source ?? safeListingLink(row.listing_search_url);
  const proposal = buildSellerProposal(draft);
  const mailto = verified && permitted && !crmLoading && !emailRestricted ? sellerProposalMailto(recipient, draft) : null;
  function update<K extends keyof SellerProposal>(key: K, value: SellerProposal[K]) {
    setDraft(previous => ({ ...previous, [key]: value }));
    setStatus("");
  }
  function chooseContact(contact: NonNullable<Deal["listing_contacts"]>[number]) {
    setRecipient(contact.email ?? "");
    update("recipientName", contact.name ?? "");
    setVerified(false);
  }
  async function copy() {
    if (!proposal || !permitted) return;
    try {
      await navigator.clipboard.writeText(proposal.text);
      setStatus("Proposal copied. Review before sharing.");
    } catch {
      setStatus("Copy unavailable. Select and copy the proposal preview below.");
    }
  }
  function download() {
    if (!proposal || !permitted) return;
    const url = URL.createObjectURL(new Blob([proposal.text], { type: "text/plain;charset=utf-8" }));
    const anchor = document.createElement("a");
    anchor.href = url; anchor.download = "nonbinding-purchase-proposal.txt";
    document.body.appendChild(anchor); anchor.click(); anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    setStatus("Proposal downloaded. Review before sharing.");
  }
  return <section className="command-card" aria-labelledby="listing-contacts">
    <h2 id="listing-contacts">Contact seller and prepare an offer</h2>
    {link && <p><a href={link} target="_blank" rel="noreferrer">{source ? "Open original listing" : "Look up listing"}</a></p>}
    {!permitted ? <p>Outreach drafting and contact actions are limited to acquisition managers, admins, and owners.</p> : <>
      <p>Listing representatives from the cached listing, if supplied. These are not verified owners. Verify contact details and current sale terms before outreach. Saved CRM contacts may have separate consent or do-not-contact records; consult them before using any listing contact or manual recipient.</p>
      <label><input type="checkbox" checked={verified} onChange={event => setVerified(event.target.checked)} /> I have checked the current listing and recipient, am authorized to contact them, confirmed there is no do-not-contact restriction, and reviewed applicable disclosure requirements.</label>
      {crmPropertyId && <p><Link to={crmPropertyPath(crmPropertyId)}>Review saved CRM contacts and consent</Link>{crmLoading ? " · Checking saved restrictions…" : crm?.failed ? " · Saved contact restrictions unavailable; confirm manually." : " · Saved contact restrictions checked for matching recipients."}</p>}
      {row.listing_contacts?.length ? row.listing_contacts.map((contact, index) => {
        const tel = contact.phone ? proposalPhone(contact.phone) : null;
        const phoneRestricted = Boolean(contact.phone && contactRestricted(contacts, "phone", contact.phone));
        return <div className="facts-card" key={index}>
          <strong>{contact.role}{contact.name ? " · " + contact.name : ""}</strong>
          {contact.phone && <p>Phone: {tel && verified && !crmLoading && !phoneRestricted ? <a href={tel}>{contact.phone}</a> : contact.phone}</p>}
          {phoneRestricted && <p className="wholesale-warning">Saved contact restrictions prohibit calling this number.</p>}
          {contact.email && <p>Email: {contact.email}</p>}
          {contact.email && proposalEmail(contact.email) && <button className="wholesale-button" type="button" onClick={() => chooseContact(contact)}>Use this contact in draft</button>}
        </div>;
      }) : <p>No listing contact was supplied. Look up the current representative on the listing, then enter an email manually.</p>}
      <details className="wholesale-details" open>
        <summary>Draft a proposed offer (not binding)</summary>
        <p>Nothing is sent or signed here. This is a draft for discussing the price and terms, not a binding offer or proof that you have funding. Review any applicable wholesaling disclosure requirements before contacting the seller.</p>
        <div className="wholesale-fields">
          <label className="wholesale-field"><span>Recipient email (optional for copy/download)</span><input type="email" maxLength={254} value={recipient} onChange={event => { setRecipient(event.target.value); setVerified(false); }} /></label>
          <label className="wholesale-field"><span>Recipient / representative name</span><input maxLength={150} value={draft.recipientName} onChange={event => update("recipientName", event.target.value)} /></label>
          <label className="wholesale-field"><span>Your name or business</span><input maxLength={150} value={draft.sender} onChange={event => update("sender", event.target.value)} /></label>
          <label className="wholesale-field"><span>Proposed purchase price ($)</span><FormattedNumberInput min={1} max={100000000} value={draft.price} onValueChange={value => update("price", value)} /></label>
          {Number.isFinite(suggestedPrice) && suggestedPrice > 0 && <button type="button" className="wholesale-button" onClick={() => update("price", suggestedPrice)}>Use modeled seller price ({usd(suggestedPrice)})</button>}
          <label className="wholesale-field"><span>When you want to complete the purchase</span><input maxLength={180} value={draft.timing} onChange={event => update("timing", event.target.value)} placeholder="e.g. To be agreed" /></label>
          <label className="wholesale-field"><span>Inspection and other checks before purchase</span><input maxLength={500} value={draft.inspection} onChange={event => update("inspection", event.target.value)} /></label>
          <label className="wholesale-field"><span>Terms for transferring the contract (if applicable)</span><textarea rows={2} maxLength={500} value={draft.assignment} onChange={event => update("assignment", event.target.value)} /></label>
          <label className="wholesale-field"><span>Additional terms for discussion</span><textarea rows={3} maxLength={750} value={draft.other} onChange={event => update("other", event.target.value)} /></label>
        </div>
        {proposal ? <>
          <label className="wholesale-field"><span>Draft preview (review before sharing)</span><textarea value={proposal.text} readOnly rows={12} /></label>
          <div className="wholesale-actions">
            <button type="button" className="wholesale-button" onClick={() => void copy()}>Copy proposal</button>
            <button type="button" className="wholesale-button" onClick={download}>Download proposal</button>
            {emailRestricted && <p className="wholesale-warning">Saved CRM contact restrictions prohibit email outreach to this recipient.</p>}
            {mailto && <a className="scanner-primary" href={mailto}>Open email draft</a>}
          </div>
          <p className="scanner-muted">To open your email app, verify the recipient and provide a valid single email address. Your email app will still require you to review and send the message yourself.</p>
        </> : <p>Enter a positive proposed price to create a draft. The modeled price button is a starting assumption only, not an accepted seller price.</p>}
        <p role="status">{status}</p>
      </details>
    </>}
  </section>;
}
