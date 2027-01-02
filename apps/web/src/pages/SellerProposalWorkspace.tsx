import { useEffect, useRef, useState } from "react";
import { getContacts } from "../services/crmService";
import type { Contact } from "../types/crm";
import { Link } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import FormattedNumberInput from "../components/ui/FormattedNumberInput";
import { canManageAcquisition, crmPropertyPath, safeListingLink, usd } from "./wholesaleAnalysisModel";
import type { Deal } from "./wholesaleAnalysisModel";
import { applyProposalSuggestions, buildSellerProposal, contactRestricted, initialProposalContact, proposalEmail, proposalPhone, sellerProposalMailto, suggestedProposalTerms, validProposedPrice, sellerPriceReview } from "./sellerProposalModel";
import { api } from "../lib/api";
import SellerOfferDelivery from "./SellerOfferDelivery";
import type { ProposalSuggestions, SellerProposal } from "./sellerProposalModel";
import {privateDraftData,restorePrivateDraft,privateDraftSaveAllowed,samePrivateDraft,priceChanged,type PrivateDraftRecord} from "./privateSellerDraftModel";

type Props={row: Deal; suggestedPrice: number; editable: boolean; crmPropertyId?: string; onDraftReady?: (ready:boolean)=>void; onDeliveryStatus?: (status:string|null)=>void };
export default function SellerProposalWorkspace(props:Props){
  const {organizationId,session,role}=useAuth();
  return <SellerProposalEditor key={JSON.stringify([organizationId,session?.user.id,role,props.crmPropertyId,props.row.address])} {...props}/>;
}
function SellerProposalEditor({ row, suggestedPrice, editable, crmPropertyId, onDraftReady, onDeliveryStatus }: Props) {
  const { role, organizationId, organizations } = useAuth();
  const organizationName = organizations.find(membership => membership.organization_id === organizationId)?.organizations?.name?.trim();
  const permitted = editable && canManageAcquisition(role);
  const prefill = initialProposalContact(row.listing_contacts);
  const priceEdited = useRef(false);
  const [draft, setDraft] = useState<SellerProposal>(() => ({ property: row.address, sender: "", recipientName: prefill.name, price: validProposedPrice(suggestedPrice), timing: "", inspection: "", assignment: "", other: "", message: "" }));
  const [recipient, setRecipient] = useState(prefill.email);
  const [status, setStatus] = useState("");
  const [verified, setVerified] = useState(false);
  const [aiAvailable, setAiAvailable] = useState(false);
  const [aiBusy, setAiBusy] = useState(false);
  const [aiSuggestions, setAiSuggestions] = useState<ProposalSuggestions | null>(null);
  const [aiConsent, setAiConsent] = useState(false);
  // Unsent drafts are author-private. Loading does not restore consent, recheck
  // flags, send approval or an existing delivery ledger record.
  const privateEndpoint=permitted&&crmPropertyId?`/properties/${encodeURIComponent(crmPropertyId)}/seller-proposal-draft`:"";
  const [privateRecord,setPrivateRecord]=useState<PrivateDraftRecord|null>(null);
  const [privateReady,setPrivateReady]=useState(false);
  const [privateError,setPrivateError]=useState("");
  const [privateBusy,setPrivateBusy]=useState(false);
  const [openedVersion,setOpenedVersion]=useState<number|null>(null);
  const [retainContact,setRetainContact]=useState(false);
  const [privateFeedback,setPrivateFeedback]=useState("");
  const privateLock=useRef(false);
  const privateMounted=useRef(true);
  useEffect(()=>{privateMounted.current=true;return()=>{privateMounted.current=false;};},[]);
  const currentData=privateDraftData(draft,recipient);
  const changedFromSaved=privateRecord!==null&&!samePrivateDraft(currentData,privateRecord.draft_data);
  const canSavePrivate=privateReady&&(!privateRecord||openedVersion===privateRecord.version)
    &&privateDraftSaveAllowed(currentData,retainContact)&&!privateBusy
    &&(!privateRecord||changedFromSaved||priceChanged(privateRecord,suggestedPrice));
  async function refreshPrivate(){
    if(!privateEndpoint)return;
    setPrivateReady(false);setPrivateError("");
    try{
      const record=await api.get<PrivateDraftRecord|null>(privateEndpoint);
      if(privateMounted.current){setPrivateRecord(record);setOpenedVersion(null);setPrivateReady(true);}
    }catch(error){if(privateMounted.current)setPrivateError(error instanceof Error?error.message:"Private draft unavailable.");}
  }
  useEffect(()=>{if(privateEndpoint)void refreshPrivate();},[privateEndpoint]);
  function openPrivate(){
    if(!privateRecord)return;
    if(!window.confirm("Open the saved private draft and replace the current unsaved wording on this page?"))return;
    const restored=restorePrivateDraft(privateRecord,row.address);
    priceEdited.current=true;setDraft(restored.draft);setRecipient(restored.recipient);
    setVerified(false);setRetainContact(false);setAiConsent(false);setOpenedVersion(privateRecord.version);
    setPrivateFeedback("Saved wording opened. Verify the current listing, recipient and contact permission again.");
  }
  async function savePrivate(){
    if(!canSavePrivate||privateLock.current)return;
    privateLock.current=true;setPrivateBusy(true);setPrivateFeedback("");setPrivateError("");
    try{
      const record=await api.put<PrivateDraftRecord>(privateEndpoint,{expected_version:privateRecord?.version??0,
        draft:currentData,modeled_price_at_save:validProposedPrice(suggestedPrice),authorized_to_store_contact:retainContact});
      if(privateMounted.current){setPrivateRecord(record);setOpenedVersion(record.version);setRetainContact(false);setPrivateFeedback("Private draft saved. Nothing was sent.");}
    }catch(error){if(privateMounted.current)setPrivateError(error instanceof Error?error.message:"Could not save private draft. Nothing was sent.");}
    finally{privateLock.current=false;if(privateMounted.current)setPrivateBusy(false);}
  }
  async function discardPrivate(){
    if(!privateRecord||privateLock.current||!window.confirm("Discard the saved private proposal draft? This does not change delivery history or the current text on this page."))return;
    privateLock.current=true;setPrivateBusy(true);setPrivateError("");
    try{
      await api.delete(privateEndpoint+"?expected_version="+privateRecord.version);
      if(privateMounted.current){setPrivateRecord(null);setOpenedVersion(null);setPrivateFeedback("Saved private draft discarded. Email history is unchanged.");}
    }catch(error){if(privateMounted.current)setPrivateError(error instanceof Error?error.message:"Could not discard the saved draft.");}
    finally{privateLock.current=false;if(privateMounted.current)setPrivateBusy(false);}
  }
  const aiRequest = useRef<AbortController | null>(null);
  useEffect(() => {
    if (!priceEdited.current) setDraft(previous => ({ ...previous, price: validProposedPrice(suggestedPrice) }));
  }, [suggestedPrice]);
  useEffect(() => {
    setAiAvailable(false);
    setAiBusy(false);
    setAiConsent(false);
    setAiSuggestions(null);
    if (!permitted) return;
    let active = true;
    void api.get<{ enabled: boolean }>("/seller-proposal/ai-availability").then(result => { if (active) setAiAvailable(result.enabled === true); }, () => {});
    return () => { active = false; aiRequest.current?.abort(); };
  }, [permitted, organizationId]);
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
  const priceReview = sellerPriceReview(row.asking_price,suggestedPrice,draft.price);
  const draftReady=Boolean(permitted&&proposal&&draft.sender.trim()&&verified&&proposalEmail(recipient)&&!crmLoading&&!crm?.failed&&!emailRestricted);
  useEffect(()=>{onDraftReady?.(draftReady);if(!draftReady)onDeliveryStatus?.(null);},[draftReady,onDraftReady,onDeliveryStatus]);
  const mailto = verified && permitted && !crmLoading && !emailRestricted ? sellerProposalMailto(recipient, draft) : null;
  function update<K extends keyof SellerProposal>(key: K, value: SellerProposal[K]) {
    if (key === "price") priceEdited.current = true;
    if (key === "recipientName") {setVerified(false);setRetainContact(false);}
    setDraft(previous => ({ ...previous, [key]: value }));
    setStatus("");
  }
  function chooseContact(contact: NonNullable<Deal["listing_contacts"]>[number]) {
    setRecipient(contact.email ?? "");setRetainContact(false);
    update("recipientName", contact.name ?? "");
    setVerified(false);
  }
  function fillSuggestions(suggestions: ProposalSuggestions) {
    setDraft(previous => applyProposalSuggestions(previous, suggestions));
    setStatus("Suggested wording added to empty fields only. Review and edit before sharing.");
    setAiSuggestions(null);
  }
  async function requestAiDraft() {
    if (!permitted || !aiAvailable || !aiConsent || aiBusy) return;
    const controller = new AbortController();
    aiRequest.current = controller;
    setAiBusy(true);
    setAiConsent(false);
    setStatus("");
    setAiSuggestions(null);
    try {
      // No names, address, prices, draft text or contact information are transmitted.
      const result = await api.post<ProposalSuggestions>("/seller-proposal/ai-draft", { confirmed: true }, controller.signal);
      if (!controller.signal.aborted) setAiSuggestions(result);
    } catch {
      if (!controller.signal.aborted) setStatus("AI wording could not be generated. You can still use the free suggested wording below.");
    } finally {
      if (!controller.signal.aborted) setAiBusy(false);
    }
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
      <p>Listing representatives from the cached listing, if supplied. These are not verified owners. Verify contact details and current sale terms before outreach. Saved deal contacts may have separate consent or do-not-contact records; consult them before using any listing contact or manual recipient.</p>
      <label><input type="checkbox" checked={verified} onChange={event => setVerified(event.target.checked)} /> I have checked the current listing and recipient, am authorized to contact them, confirmed there is no do-not-contact restriction, and reviewed applicable disclosure requirements.</label>
      {crmPropertyId && <p><Link to={crmPropertyPath(crmPropertyId)}>Review saved deal contacts and consent</Link>{crmLoading ? " · Checking saved restrictions…" : crm?.failed ? " · Saved contact restrictions unavailable; confirm manually." : " · Saved contact restrictions checked for matching recipients."}</p>}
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
        <p>Nothing is sent until you explicitly review and confirm delivery. This is a draft for discussing the price and terms, not a binding offer or proof that you have funding. Review any applicable wholesaling disclosure requirements before contacting the seller.</p>
        <p className="scanner-muted">The proposed price starts with the modeled seller price, not an accepted offer. {prefill.name || prefill.email ? "A single listing representative was filled in from the cached listing; verify their identity and contact information." : "No single listing representative could be identified; choose or enter one if known."} You can edit every field.</p>
        <div className="facts-card" aria-label="Review your negotiating prices">
          <strong>Review your negotiating prices</strong>
          <dl><dt>Cached asking price</dt><dd>{usd(priceReview.asking)}</dd>
            <dt>Modeled seller price</dt><dd>{usd(priceReview.modeled)}</dd>
            <dt>Your draft price</dt><dd>{usd(priceReview.draft)}</dd></dl>
          {priceReview.targetReduction!==null&&<p>{priceReview.targetReduction>=0?usd(priceReview.targetReduction)+" below cached asking at modeled price.":usd(-priceReview.targetReduction)+" above cached asking at modeled price."}</p>}
          {priceReview.draftAboveTarget!==null&&priceReview.draftAboveTarget!==0&&<p className="wholesale-warning">{priceReview.draftAboveTarget>0?usd(priceReview.draftAboveTarget)+" above modeled price.":usd(-priceReview.draftAboveTarget)+" below modeled price."} Recalculate the buyer economics if you change the price.</p>}
          {priceReview.modeled===null&&<p className="wholesale-warning">No valid modeled price available. Complete underwriting before choosing a negotiation price.</p>}
          <ul><li>Verify the listing is still available, asking price and representative are current.</li><li>Check comparable sales, repairs, costs, title and allowable terms before committing.</li><li>Check buyer criteria and funding independently; review disclosure and assignment requirements.</li></ul>
          <p className="scanner-muted">These are draft-review cues only. No seller acceptance, buyer commitment or title/payoff verification is implied.</p>
        </div>
        <div className="wholesale-actions">
          <button type="button" className="wholesale-button" onClick={() => fillSuggestions(suggestedProposalTerms)}>Draft suggested terms and message (free)</button>
        </div>
        <p className="scanner-muted">Starts with editable, conditional wording. No deadlines, deposits, funding or binding terms are assumed.</p>
        {aiAvailable ? <div className="facts-card">
          <strong>Draft with AI</strong>
          <p>Generate optional terms and a message with AI. A separate AI request may use your provider allowance; no property address, names, price, existing draft text or contact information is sent.</p>
          <label><input type="checkbox" checked={aiConsent} onChange={event => setAiConsent(event.target.checked)} /> I want to use one AI request for suggested wording.</label>
          <button type="button" className="wholesale-button" disabled={!aiConsent || aiBusy} onClick={() => void requestAiDraft()}>{aiBusy ? "Drafting…" : "Generate AI wording"}</button>
          {aiSuggestions && <div>
            <p>Review these AI suggestions before applying them:</p>
            <dl>
              <dt>Closing timing</dt><dd>{aiSuggestions.timing}</dd>
              <dt>Inspection</dt><dd>{aiSuggestions.inspection}</dd>
              <dt>Assignment</dt><dd>{aiSuggestions.assignment}</dd>
              <dt>Additional terms</dt><dd>{aiSuggestions.other || "None"}</dd>
              <dt>Message</dt><dd>{aiSuggestions.message}</dd>
            </dl>
            <button type="button" className="wholesale-button" onClick={() => fillSuggestions(aiSuggestions)}>Apply to empty fields</button>
            <button type="button" className="wholesale-button" onClick={() => setAiSuggestions(null)}>Discard</button>
          </div>}
        </div> : <p className="scanner-muted">AI drafting is not enabled. The free suggested wording is available without using AI credits.</p>}
        <div className="wholesale-fields">
          <label className="wholesale-field"><span>Recipient email (optional for copy/download)</span><input type="email" maxLength={254} value={recipient} onChange={event => { setRecipient(event.target.value); setVerified(false);setRetainContact(false); }} /></label>
          <label className="wholesale-field"><span>Recipient / representative name</span><input maxLength={150} value={draft.recipientName} onChange={event => update("recipientName", event.target.value)} /></label>
          <label className="wholesale-field"><span>Your name or business</span><input maxLength={150} value={draft.sender} onChange={event => update("sender", event.target.value)} /></label>
          {organizationName && organizationName.length <= 150 && !draft.sender && <button type="button" className="wholesale-button" onClick={() => update("sender", organizationName)}>Use workspace name ({organizationName})</button>}
          <label className="wholesale-field"><span>Proposed purchase price ($)</span><FormattedNumberInput min={1} max={100000000} value={draft.price} onValueChange={value => update("price", value)} /></label>
          {validProposedPrice(suggestedPrice) !== null && <button type="button" className="wholesale-button" onClick={() => update("price", suggestedPrice)}>Use modeled seller price ({usd(suggestedPrice)})</button>}
          <label className="wholesale-field"><span>When you want to complete the purchase</span><input maxLength={180} value={draft.timing} onChange={event => update("timing", event.target.value)} placeholder="e.g. To be agreed" /></label>
          <label className="wholesale-field"><span>Inspection and other checks before purchase</span><input maxLength={500} value={draft.inspection} onChange={event => update("inspection", event.target.value)} /></label>
          <label className="wholesale-field"><span>Terms for transferring the contract (if applicable)</span><textarea rows={2} maxLength={500} value={draft.assignment} onChange={event => update("assignment", event.target.value)} /></label>
          <label className="wholesale-field"><span>Additional terms for discussion</span><textarea rows={3} maxLength={750} value={draft.other} onChange={event => update("other", event.target.value)} /></label>
          <label className="wholesale-field"><span>Personal message to the seller (optional)</span><textarea rows={4} maxLength={1000} value={draft.message ?? ""} onChange={event => update("message", event.target.value)} placeholder="Add or edit a message before sharing" /></label>
        </div>
        <section className="facts-card" aria-labelledby="private-draft-title">
          <h3 id="private-draft-title">Save and reopen your private proposal draft</h3>
          <p>Retain editable wording for yourself, not the team or a buyer report. Saving does not record consent or send anything. Existing email delivery history is separate.</p>
          {!crmPropertyId?<p>Save the property first. Unsaved wording may be lost if you leave this page before saving the deal.</p>:<>
            {!privateReady&&!privateError&&<p role="status">Checking for your saved draft…</p>}
            {privateRecord&&<><p>Saved revision {privateRecord.version} · {new Date(privateRecord.updated_at).toLocaleString()}{openedVersion===privateRecord.version&&changedFromSaved?" · New edits are not saved":""}</p>
              {priceChanged(privateRecord,suggestedPrice)&&<p className="wholesale-warning">The modeled seller price has changed or is unavailable since this private draft was saved. Recheck the offer price; nothing was automatically changed.</p>}
              <p>Saved proposed price {usd(privateRecord.draft_data.price)} · Current modeled price {usd(validProposedPrice(suggestedPrice))}.</p>
              <div className="wholesale-actions"><button type="button" className="wholesale-button" disabled={privateBusy} onClick={openPrivate}>Open saved draft</button>
                <button type="button" className="wholesale-button" disabled={privateBusy} onClick={()=>void discardPrivate()}>Discard saved draft</button></div>
              {openedVersion!==privateRecord.version&&<p>Open or discard the previous saved draft before replacing it.</p>}
            </>}
            {(recipient.trim()||draft.recipientName.trim())&&<label><input type="checkbox" checked={retainContact} onChange={e=>setRetainContact(e.target.checked)}/> I am authorized to retain this recipient information in my private draft. This is not permission to contact or send.</label>}
            {recipient.trim()&&!proposalEmail(recipient)&&<p>Enter one valid email address or leave it blank before saving the draft.</p>}
            <button type="button" className="wholesale-button" disabled={!canSavePrivate} onClick={()=>void savePrivate()}>{privateBusy?"Working…":"Save private draft"}</button>
            {privateError&&<p role="alert">{privateError} <button type="button" className="wholesale-button" disabled={privateBusy} onClick={()=>void refreshPrivate()}>Check saved draft again</button></p>}
            <p role="status">{privateFeedback}</p>
          </>}
        </section>
        {proposal ? <>
          <label className="wholesale-field"><span>Draft preview (review before sharing)</span><textarea value={proposal.text} readOnly rows={12} /></label>
          <div className="wholesale-actions">
            <button type="button" className="wholesale-button" onClick={() => void copy()}>Copy proposal</button>
            <button type="button" className="wholesale-button" onClick={download}>Download proposal</button>
            {emailRestricted && <p className="wholesale-warning">Saved deal contact restrictions prohibit email outreach to this recipient.</p>}
            {mailto && <a className="scanner-primary" href={mailto}>Open email draft</a>}
          </div>
          <p className="scanner-muted">To open your email app, verify the recipient and provide a valid single email address. Your email app will still require you to review and send the message yourself.</p>
          <SellerOfferDelivery onDeliveryStatus={onDeliveryStatus} key={crmPropertyId ?? "unsaved"} propertyId={crmPropertyId} proposal={proposal} recipient={recipient} recipientName={draft.recipientName} verified={verified && !crmLoading && !crm?.failed} contacts={contacts} restricted={emailRestricted} />
        </> : <p>Enter a positive proposed price to create a draft. The modeled price button is a starting assumption only, not an accepted seller price.</p>}
        <p role="status">{status}</p>
      </details>
    </>}
  </section>;
}
