export type SellerProposal = {
  property: string;
  sender: string;
  recipientName: string;
  price: number | null;
  timing: string;
  inspection: string;
  assignment: string;
  other: string;
  /** Optional editable seller-facing introduction; a fixed nonbinding disclaimer is always appended. */
  message?: string;
};

// Only a single ordinary email address. Reject header separators, control characters,
// URL metacharacters and multiple recipients; values are encoded below.
export function proposalEmail(value: string) {
  const email = value.trim();
  return email.length <= 254 && /^[A-Za-z0-9.!#$%&'*+/=^_`{|}~-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+$/.test(email) ? email : null;
}
export function proposalPhone(value: string) {
  const phone = value.trim();
  if (!/^\+?[0-9 ().-]+$/.test(phone)) return null;
  const digits = phone.replace(/[^0-9]/g, "");
  return digits.length >= 7 && digits.length <= 15 ? "tel:" + (phone.startsWith("+") ? "+" : "") + digits : null;
}
type ListingRepresentative = { name: string | null; email: string | null; role: string };
/** Only a single unambiguous cached representative is pre-filled. This is not verified contact evidence. */
export function initialProposalContact(contacts: ListingRepresentative[] | undefined) {
  const candidates = (contacts ?? []).filter(contact => contact.name?.trim() || proposalEmail(contact.email ?? ""));
  const unique = new Map(candidates.map(contact => [JSON.stringify([contact.name?.trim() ?? "", proposalEmail(contact.email ?? "")?.toLowerCase() ?? ""]), contact]));
  if (unique.size !== 1) return { name: "", email: "" };
  const contact = [...unique.values()][0];
  return { name: contact.name?.trim() ?? "", email: proposalEmail(contact.email ?? "") ?? "" };
}
export function validProposedPrice(value: number) {
  return Number.isFinite(value) && value > 0 && value <= 100000000 ? value : null;
}

export type ProposalSuggestions = Pick<SellerProposal, "timing" | "inspection" | "assignment" | "other"> & { message: string };
/** No-cost starter wording. No deadlines, deposits, price, funding or legal terms are assumed. */
export const suggestedProposalTerms: ProposalSuggestions = {
  timing: "Closing date to be mutually agreed after due diligence.",
  inspection: "Subject to a mutually agreed inspection and review of the property's condition, title, and relevant sale information.",
  assignment: "If an assignment is considered, discuss whether it is permitted and any required consent or disclosures; terms to be agreed in writing.",
  other: "",
  message: "I would appreciate the opportunity to discuss these preliminary terms and learn more about the seller's preferences. Please let me know if they are open to a conversation.",
};
/** Never replace the user's existing wording when filling in starter suggestions. */
export function applyProposalSuggestions(draft: SellerProposal, suggestions: ProposalSuggestions): SellerProposal {
  return {
    ...draft,
    timing: draft.timing.trim() ? draft.timing : suggestions.timing,
    inspection: draft.inspection.trim() ? draft.inspection : suggestions.inspection,
    assignment: draft.assignment.trim() ? draft.assignment : suggestions.assignment,
    other: draft.other.trim() ? draft.other : suggestions.other,
    message: draft.message?.trim() ? draft.message : suggestions.message,
  };
}
const money = (amount: number) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 2 }).format(amount);
export function buildSellerProposal(draft: SellerProposal) {
  if (typeof draft.price !== "number" || !Number.isFinite(draft.price) || draft.price <= 0 || draft.price > 100000000 || !draft.property.trim()) return null;
  const subject = "Nonbinding purchase proposal: " + draft.property.replace(/[\r\n]+/g, " ").trim();
  const terms = [
    "Proposed purchase price: " + money(draft.price),
    ...(draft.timing.trim() ? ["Proposed closing timing: " + draft.timing.trim()] : []),
    ...(draft.inspection.trim() ? ["Proposed inspection / due diligence: " + draft.inspection.trim()] : []),
    ...(draft.assignment.trim() ? ["Proposed assignment terms: " + draft.assignment.trim()] : []),
    ...(draft.other.trim() ? ["Additional terms for discussion: " + draft.other.trim()] : []),
  ];
  const body = [
    draft.recipientName.trim() ? "Hello " + draft.recipientName.trim() + "," : "Hello,",
    "",
    "I'm interested in discussing a potential purchase of " + draft.property.trim() + ". Here are preliminary terms for discussion:",
    ...(draft.message?.trim() ? ["", draft.message.trim()] : []),
    "", ...terms, "",
    "This is a nonbinding expression of interest only, not a purchase contract or commitment. All terms are subject to verification, due diligence, applicable disclosure requirements, negotiation, and a mutually agreed written purchase agreement. No party has an obligation to proceed.",
    "",
    "If the seller is open to discussing these terms, please let me know.",
    ...(draft.sender.trim() ? ["", "Thank you,", draft.sender.trim()] : ["", "Thank you."]),
  ].join("\n");
  return { subject, body, text: subject + "\n\n" + body };
}
export function sellerProposalMailto(recipient: string, draft: SellerProposal) {
  const address = proposalEmail(recipient);
  const proposal = buildSellerProposal(draft);
  if (!address || !proposal) return null;
  // Encode the complete address except at-sign, which separates local part and domain.
  return "mailto:" + encodeURIComponent(address).replace(/%40/g, "@") + "?subject=" + encodeURIComponent(proposal.subject) + "&body=" + encodeURIComponent(proposal.body);
}

type ConsentContact = { email?: string; phone?: string; do_not_contact?: boolean; email_consent_status?: string; sms_consent_status?: string; email_opted_out_at?: string; sms_opted_out_at?: string };
export function contactRestricted(contacts: ConsentContact[], channel: "email" | "phone", address: string) {
  const candidate = channel === "email" ? proposalEmail(address)?.toLowerCase() : proposalPhone(address);
  if (!candidate) return false;
  return contacts.some(contact => {
    const stored = channel === "email" ? proposalEmail(contact.email ?? "")?.toLowerCase() : proposalPhone(contact.phone ?? "");
    const status = channel === "email" ? contact.email_consent_status : contact.sms_consent_status;
    const match = channel === "phone" ? stored?.replace(/[^0-9]/g, "").replace(/^1(?=\d{10}$)/, "") === candidate.replace(/[^0-9]/g, "").replace(/^1(?=\d{10}$)/, "") : stored === candidate;
    return match && (contact.do_not_contact === true || status === "opted_out" || status === "prohibited" || Boolean(channel === "email" ? contact.email_opted_out_at : contact.sms_opted_out_at));
  });
}

/** Local comparison of the saved asking price, modeled seller target and draft.
 * Never produces a new modeled offer, acceptance probability or send approval. */
export function sellerPriceReview(asking:number|null|undefined,modeled:number|null|undefined,draft:number|null|undefined) {
 const valid=(n:number|null|undefined)=>typeof n==="number"?validProposedPrice(n):null;
 const ask=valid(asking),target=valid(modeled),price=valid(draft);
 const delta=(left:number,right:number)=>Math.round((left-right)*100)/100;
 return {asking:ask,modeled:target,draft:price,
  targetReduction:ask!==null&&target!==null?delta(ask,target):null,
  draftReduction:ask!==null&&price!==null?delta(ask,price):null,
  draftAboveTarget:price!==null&&target!==null?delta(price,target):null};
}
