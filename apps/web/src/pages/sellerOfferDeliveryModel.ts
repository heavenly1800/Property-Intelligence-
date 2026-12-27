import type { Contact } from "../types/crm";
import { proposalEmail, contactRestricted } from "./sellerProposalModel.ts";

export type DeliveryConfig = { draft_available: boolean; send_available: boolean; sender?: string; reply_to?: string; blocked_reason?: string };
export type DeliveryRecord = { offer_email_id: string; recipient: string; sender: string; reply_to: string; subject: string; body: string; content_hash: string; status: string; status_detail?: string; created_at: string; attempted_at?: string; last_event_at?: string };
export function deliveryLabel(status: string) {
  const labels: Record<string, string> = { draft: "Saved draft — not sent", submitting: "Submitting — do not resend", accepted: "Accepted by email provider — delivery pending", delayed: "Delivery delayed", delivered: "Delivered to recipient's mail server", bounced: "Bounced", failed: "Rejected or failed", suppressed: "Suppressed by provider", complained: "Recipient reported spam", unknown: "Delivery uncertain — do not resend" };
  return labels[status] ?? "Status unavailable — do not resend";
}
export function verifiedEmailContact(contacts: Contact[], recipient: string) {
  const address = proposalEmail(recipient)?.toLowerCase();
  const matches = contacts.filter(c => proposalEmail(c.email ?? "")?.toLowerCase() === address);
  if (!address || matches.length !== 1 || contactRestricted(contacts, "email", recipient)) return null;
  const c = matches[0];
  return c.email_consent_status === "consented" && c.email_consent_source?.startsWith(`Verified email: ${address} — `) && c.email_consent_at ? c : null;
}

