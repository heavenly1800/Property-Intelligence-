"""Explicit, single-recipient, nonbinding seller proposal delivery pilot.

Uses an immutable service-role-only ledger and signed Resend delivery events.
The existing generic communications provider remains disabled and unchanged.
"""
import base64
import hashlib
import hmac
import json
import re
import time
from datetime import datetime, timezone
from uuid import UUID

import httpx
from fastapi import APIRouter, HTTPException, Request, Response
from pydantic import BaseModel, ConfigDict, Field, StrictBool, field_validator

from app.core.auth import require_permission
from app.core.settings import get_settings
from app.core.resilience import rate_limiter
from app.infrastructure.database.supabase import service_supabase
from app.infrastructure.database.property_repository import PropertyRepository
from app.infrastructure.database.crm_repository import CrmRepository

router = APIRouter(tags=["Seller proposal email"])
TABLE = "seller_offer_emails"
DISCLAIMER = "This is a nonbinding expression of interest only, not a purchase contract or commitment. All terms are subject to verification, due diligence, applicable disclosure requirements, negotiation, and a mutually agreed written purchase agreement. No party has an obligation to proceed."
EMAIL = re.compile(r"[A-Za-z0-9.!#$%&'*+/=^_`{|}~-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+\Z")
EVENT_MAP = {"email.sent": "accepted", "email.delayed": "delayed", "email.delivery_delayed": "delayed", "email.delivered": "delivered", "email.bounced": "bounced", "email.failed": "failed", "email.suppressed": "suppressed", "email.complained": "complained"}
# Only advance status; an accepted event arriving late cannot replace delivered.
PREDECESSORS = {"accepted": {"submitting", "unknown"}, "delayed": {"submitting", "unknown", "accepted"}, "delivered": {"submitting", "unknown", "accepted", "delayed"}, "bounced": {"submitting", "unknown", "accepted", "delayed"}, "failed": {"submitting", "unknown", "accepted", "delayed"}, "suppressed": {"submitting", "unknown", "accepted", "delayed"}, "complained": {"submitting", "unknown", "accepted", "delayed", "delivered"}}


def now():
    return datetime.now(timezone.utc).isoformat()


def uuid_text(value):
    try:
        return str(UUID(str(value)))
    except (ValueError, TypeError, AttributeError):
        return None


def email_address(value):
    value = str(value or "").strip()
    return value if len(value) <= 254 and EMAIL.fullmatch(value) else None


def sender_configuration(s, organization_id):
    allowed_org = uuid_text(s.SELLER_OFFER_SENDER_ORGANIZATION)
    sender = email_address(s.SELLER_OFFER_FROM)
    reply = email_address(s.SELLER_OFFER_REPLY_TO)
    if not s.PI_SELLER_OFFER_EMAIL or not allowed_org or allowed_org != uuid_text(organization_id) or not sender or not reply:
        return None
    # The test sender can only email the account owner and must never be used for seller outreach.
    if sender.lower().endswith("@resend.dev"):
        return None
    return sender, reply


def signing_key(secret):
    if not isinstance(secret, str) or not secret.startswith("whsec_"):
        return None
    try:
        key = base64.b64decode(secret[6:], validate=True)
        return key if len(key) >= 16 else None
    except (ValueError, TypeError):
        return None


def send_enabled(s, organization_id):
    return bool(sender_configuration(s, organization_id) and s.SELLER_OFFER_SEND_ENABLED and s.SELLER_OFFER_RESEND_API_KEY.strip() and signing_key(s.SELLER_OFFER_RESEND_WEBHOOK_SECRET))


def permission_prefix(address):
    return f"Verified email: {address.casefold()} — "


def verified_contact(property_id, contact_id, recipient, organization_id):
    prop = PropertyRepository.get(property_id)
    if not prop or prop.get("organization_id") != organization_id:
        raise HTTPException(404, "Saved deal not found in this workspace.")
    contact = CrmRepository.get("contacts", property_id, contact_id)
    if not contact or contact.get("organization_id") != organization_id or contact.get("property_id") != property_id:
        raise HTTPException(404, "Seller contact not found on this saved deal.")
    actual_email = email_address(contact.get("email"))
    if not actual_email or actual_email.casefold() != recipient.casefold():
        raise HTTPException(409, "The recipient must match the saved seller contact email.")
    if (contact.get("email_consent_status") != "consented" or not str(contact.get("email_consent_source") or "").startswith(permission_prefix(actual_email))
            or not contact.get("email_consent_at") or contact.get("do_not_contact") or contact.get("email_opted_out_at")):
        raise HTTPException(409, "Record verified permission to email this contact, including source and date, before sending.")
    return actual_email


def property_access(property_id, organization_id):
    prop = PropertyRepository.get(property_id)
    if not prop or prop.get("organization_id") != organization_id:
        raise HTTPException(404, "Saved deal not found in this workspace.")
    return prop


def scoped(organization_id, property_id):
    return service_supabase.table(TABLE).select("*").eq("organization_id", organization_id).eq("property_id", property_id)


def get_email(organization_id, property_id, offer_email_id):
    rows = scoped(organization_id, property_id).eq("offer_email_id", offer_email_id).limit(1).execute().data
    return rows[0] if rows else None


def public_record(row):
    # No provider keys, internal provider IDs, or private audit user identifiers in the UI.
    fields = ("offer_email_id", "recipient", "sender", "reply_to", "subject", "body", "content_hash", "status", "created_at", "attempted_at", "accepted_at", "last_event_at", "status_detail")
    return {k: row.get(k) for k in fields}


def content_hash(data):
    return hashlib.sha256(json.dumps(data, ensure_ascii=False, sort_keys=True, separators=(",", ":")).encode()).hexdigest()


class ProposalDraft(BaseModel):
    model_config = ConfigDict(extra="forbid")
    contact_id: UUID
    recipient: str = Field(min_length=3, max_length=254)
    subject: str = Field(min_length=1, max_length=300)
    body: str = Field(min_length=1, max_length=10000)
    reviewed_contact: StrictBool

    @field_validator("recipient")
    @classmethod
    def valid_email(cls, value):
        result = email_address(value)
        if not result:
            raise ValueError("Use one valid email address.")
        return result

    @field_validator("subject")
    @classmethod
    def subject_nonbinding(cls, value):
        if not value.startswith("Nonbinding purchase proposal: ") or any(ord(c) < 32 or ord(c) == 127 for c in value):
            raise ValueError("Use the nonbinding proposal subject without line breaks.")
        return value

    @field_validator("body")
    @classmethod
    def body_nonbinding(cls, value):
        if DISCLAIMER not in value or any(ord(c) < 32 and c not in "\n\t\r" for c in value):
            raise ValueError("The proposal must include the fixed nonbinding disclaimer.")
        return value


class PermissionRecord(BaseModel):
    model_config = ConfigDict(extra="forbid")
    recipient: str = Field(min_length=3, max_length=254)
    name: str = Field(min_length=1, max_length=150)
    source: str = Field(min_length=3, max_length=500)
    confirmed_permission: StrictBool


@router.post("/properties/{property_id}/seller-offer-emails/record-recipient")
def record_recipient(property_id: str, data: PermissionRecord, response: Response):
    ctx = require_permission("communications.send")
    if not sender_configuration(get_settings(), ctx.organization_id):
        raise HTTPException(503, "Direct proposal email is not configured.")
    property_access(property_id, ctx.organization_id)
    address = email_address(data.recipient)
    if not address or not data.confirmed_permission or not data.name.strip() or len(data.source.strip()) < 3:
        raise HTTPException(400, "Enter the verified recipient and record their permission to receive this email.")
    rate_limiter.check(f"proposal-email-contact:{ctx.organization_id}:{ctx.user_id}", 10, 600)
    matches = [c for c in CrmRepository.list("contacts", property_id) if c.get("organization_id") == ctx.organization_id and (email_address(c.get("email")) or "").casefold() == address.casefold()]
    if len(matches) > 1:
        raise HTTPException(409, "Multiple contacts share this email; resolve them in the saved deal before sending.")
    if matches and (matches[0].get("do_not_contact") or matches[0].get("email_opted_out_at") or matches[0].get("email_consent_status") in ("opted_out", "prohibited")):
        raise HTTPException(409, "This contact has an opt-out or do-not-contact restriction. Nothing was changed.")
    # Retain any opt-out recorded anywhere in the workspace, not just this deal.
    prior = service_supabase.table("property_contacts").select("do_not_contact,email_consent_status,email_opted_out_at").eq("organization_id", ctx.organization_id).ilike("email", address.replace("%", r"\%").replace("_", r"\_")).execute().data
    if any(c.get("do_not_contact") or c.get("email_opted_out_at") or c.get("email_consent_status") in ("opted_out", "prohibited") for c in prior):
        raise HTTPException(409, "A workspace contact has an opt-out or do-not-contact restriction. Nothing was changed.")
    evidence = {"email_consent_status": "consented", "email_consent_source": permission_prefix(address) + data.source.strip(), "email_consent_at": now()}
    if matches:
        existing = matches[0]
        rows = service_supabase.table("property_contacts").update({**evidence, "updated_at": now()}).eq("organization_id", ctx.organization_id).eq("property_id", property_id).eq("contact_id", existing["contact_id"]).eq("email", existing["email"]).eq("email_consent_status", existing["email_consent_status"]).eq("do_not_contact", False).is_("email_opted_out_at", "null").execute().data
        row = rows[0] if rows else None
    else:
        row = CrmRepository.create("contacts", property_id, {"first_name": data.name.strip(), "email": address, **evidence})
    if not row:
        raise HTTPException(503, "Unable to record verified recipient.")
    response.headers["Cache-Control"] = "private, no-store"
    return {"contact_id": row["contact_id"], "email": row["email"]}


class SendReview(BaseModel):
    model_config = ConfigDict(extra="forbid")
    confirm_send: StrictBool
    content_hash: str = Field(pattern=r"^[a-f0-9]{64}$")
    recipient: str = Field(min_length=3, max_length=254)


@router.get("/seller-offer-email/configuration")
def configuration(response: Response):
    ctx = require_permission("communications.send")
    s = get_settings()
    sender = sender_configuration(s, ctx.organization_id)
    response.headers["Cache-Control"] = "private, no-store"
    return {"draft_available": bool(sender), "send_available": send_enabled(s, ctx.organization_id), "sender": sender[0] if sender else None, "reply_to": sender[1] if sender else None,
            "blocked_reason": None if send_enabled(s, ctx.organization_id) else "Direct sending is not connected for this workspace. You can still open an email draft in your own email app."}


@router.get("/properties/{property_id}/seller-offer-emails")
def history(property_id: str, response: Response):
    ctx = require_permission("communications.send")
    property_access(property_id, ctx.organization_id)
    response.headers["Cache-Control"] = "private, no-store"
    s = get_settings()
    if not s.PI_SELLER_OFFER_EMAIL or uuid_text(s.SELLER_OFFER_SENDER_ORGANIZATION) != uuid_text(ctx.organization_id):
        return []
    return [public_record(r) for r in scoped(ctx.organization_id, property_id).order("created_at", desc=True).limit(50).execute().data]


@router.post("/properties/{property_id}/seller-offer-emails/draft")
def create_draft(property_id: str, draft: ProposalDraft, response: Response):
    ctx = require_permission("communications.send")
    s = get_settings(); sender = sender_configuration(s, ctx.organization_id)
    if not sender:
        raise HTTPException(503, "Direct proposal email is not configured.")
    if not draft.reviewed_contact:
        raise HTTPException(400, "Confirm the listing and the recipient before preparing delivery.")
    address = verified_contact(property_id, str(draft.contact_id), draft.recipient, ctx.organization_id)
    payload = {"contact_id": str(draft.contact_id), "recipient": address, "sender": sender[0], "reply_to": sender[1], "subject": draft.subject, "body": draft.body}
    fingerprint = content_hash(payload)
    response.headers["Cache-Control"] = "private, no-store"
    # Identical immutable drafts are reused even if submitted repeatedly by a new tab.
    rows = scoped(ctx.organization_id, property_id).eq("content_hash", fingerprint).limit(1).execute().data
    if rows:
        return public_record(rows[0])
    rate_limiter.check(f"proposal-email-draft:{ctx.organization_id}:{ctx.user_id}", 20, 600)
    try:
        saved = service_supabase.table(TABLE).insert({**payload, "organization_id": ctx.organization_id, "property_id": property_id, "created_by": ctx.user_id, "content_hash": fingerprint}).execute().data[0]
    except Exception:
        rows = scoped(ctx.organization_id, property_id).eq("content_hash", fingerprint).limit(1).execute().data
        if not rows:
            raise HTTPException(503, "Unable to save the email draft. Nothing was sent.") from None
        saved = rows[0]
    return public_record(saved)


def submit_to_provider(row, s):
    """No retry, no attachments, no tracking pixel or additional recipients."""
    with httpx.Client(timeout=15, follow_redirects=False) as client:
        result = client.post("https://api.resend.com/emails", headers={"Authorization": f"Bearer {s.SELLER_OFFER_RESEND_API_KEY}", "Idempotency-Key": f"seller-proposal/{row['offer_email_id']}"}, json={"from": row["sender"], "to": [row["recipient"]], "reply_to": row["reply_to"], "subject": row["subject"], "text": row["body"], "tags": [{"name": "pi_offer_email", "value": row["offer_email_id"]}]})
    if 200 <= result.status_code < 300:
        provider_id = uuid_text(result.json().get("id"))
        if provider_id:
            return {"status": "accepted", "provider_message_id": provider_id, "accepted_at": now(), "status_detail": "Email provider accepted the message; delivery is not yet confirmed."}
    if 400 <= result.status_code < 500 and result.status_code != 409:
        return {"status": "failed", "status_detail": "The email provider rejected this request. Check sender configuration or recipient before preparing a new proposal."}
    return {"status": "unknown", "status_detail": "Submission outcome is uncertain. Do not resend; check provider records first."}


@router.post("/properties/{property_id}/seller-offer-emails/{offer_email_id}/send")
def send_email(property_id: str, offer_email_id: UUID, review: SendReview, response: Response):
    ctx = require_permission("communications.send")
    s = get_settings()
    if not review.confirm_send:
        raise HTTPException(400, "Explicit send confirmation is required.")
    if not send_enabled(s, ctx.organization_id):
        raise HTTPException(503, "Live email sending is disabled.")
    property_access(property_id, ctx.organization_id)
    message_id = str(offer_email_id)
    row = get_email(ctx.organization_id, property_id, message_id)
    if not row:
        raise HTTPException(404, "Proposal email not found.")
    if row["content_hash"] != review.content_hash or row["recipient"] != review.recipient:
        raise HTTPException(409, "The reviewed proposal does not match the stored recipient and contents.")
    response.headers["Cache-Control"] = "private, no-store"
    if row["status"] != "draft":
        return public_record(row)  # repeated submission can never send twice
    verified_contact(property_id, row["contact_id"], row["recipient"], ctx.organization_id)
    sender = sender_configuration(s, ctx.organization_id)
    if (row["sender"], row["reply_to"]) != sender:
        raise HTTPException(409, "The approved sender changed; prepare a new draft.")
    rate_limiter.check(f"proposal-email-send:{ctx.organization_id}", 5, 60)
    claimed = service_supabase.rpc("claim_seller_offer_email", {"p_org": ctx.organization_id, "p_property": property_id, "p_id": message_id, "p_sender": sender[0], "p_reply": sender[1], "p_hash": review.content_hash}).execute().data
    if not claimed:
        current = get_email(ctx.organization_id, property_id, message_id)
        if current and current["status"] != "draft":
            return public_record(current)
        raise HTTPException(409, "Send blocked: verify email permission and opt-outs, or wait for the five-attempt daily limit to reset.")
    try:
        result = submit_to_provider(claimed[0], s)
    except Exception:
        result = {"status": "unknown", "status_detail": "Submission outcome is uncertain. Do not resend; check provider records first."}
    # Webhook delivery may have arrived already. Never overwrite newer evidence.
    try:
        rows = service_supabase.table(TABLE).update(result).eq("offer_email_id", message_id).eq("organization_id", ctx.organization_id).eq("property_id", property_id).eq("status", "submitting").execute().data
    except Exception:
        raise HTTPException(503, "Send result could not be recorded. Do not resend; check provider records.") from None
    current = rows[0] if rows else get_email(ctx.organization_id, property_id, message_id)
    if not current:
        raise HTTPException(503, "Send result could not be recorded. Do not resend; check provider records.")
    return public_record(current)


def valid_signature(secret, headers, raw, clock=None):
    key = signing_key(secret)
    if not key:
        return False
    try:
        event_id, timestamp, signatures = (headers.get(k, "") for k in ("svix-id", "svix-timestamp", "svix-signature"))
        ts = int(timestamp)
        if not event_id or abs((time.time() if clock is None else clock) - ts) > 300 or len(signatures) > 2048:
            return False
        digest = base64.b64encode(hmac.new(key, f"{event_id}.{timestamp}.".encode() + raw, hashlib.sha256).digest()).decode()
        return any(hmac.compare_digest(part[3:], digest) for part in signatures.split() if part.startswith("v1,"))
    except (ValueError, TypeError):
        return False


@router.post("/seller-offer-email/resend-events", include_in_schema=False)
async def delivery_event(request: Request):
    s = get_settings()
    if not s.PI_SELLER_OFFER_EMAIL or not signing_key(s.SELLER_OFFER_RESEND_WEBHOOK_SECRET):
        raise HTTPException(404, "Not found.")
    raw = await request.body()
    if len(raw) > 65536 or not valid_signature(s.SELLER_OFFER_RESEND_WEBHOOK_SECRET, request.headers, raw):
        raise HTTPException(401, "Invalid delivery event.")
    try:
        event = json.loads(raw); state = EVENT_MAP.get(event.get("type")); data = event.get("data", {}); tags = data.get("tags", {})
        offer_id = uuid_text(tags.get("pi_offer_email")); provider_id = uuid_text(data.get("email_id")); org = uuid_text(s.SELLER_OFFER_SENDER_ORGANIZATION)
        event_time = datetime.fromisoformat(event["created_at"].replace("Z", "+00:00"))
        if event_time.tzinfo is None:
            return {"ok": True}
    except (ValueError, TypeError, AttributeError, KeyError):
        return {"ok": True}
    if not (state and offer_id and provider_id and org):
        return {"ok": True}
    rows = service_supabase.table(TABLE).select("*").eq("organization_id", org).eq("offer_email_id", offer_id).limit(1).execute().data
    if not rows:
        return {"ok": True}
    row = rows[0]
    if row.get("provider_message_id") not in (None, provider_id) or data.get("to") != [row["recipient"]] or data.get("subject") != row["subject"] or state not in PREDECESSORS or row["status"] not in PREDECESSORS[state]:
        return {"ok": True}
    prior = row.get("last_event_at")
    if prior and event_time < datetime.fromisoformat(prior.replace("Z", "+00:00")):
        return {"ok": True}
    update = {"status": state, "provider_message_id": provider_id, "last_event_at": event_time.isoformat(), "status_detail": None}
    if state == "accepted" and not row.get("accepted_at"):
        update["accepted_at"] = event_time.isoformat()
    query = service_supabase.table(TABLE).update(update).eq("organization_id", org).eq("offer_email_id", offer_id).eq("status", row["status"])
    query = query.eq("last_event_at", prior) if prior else query.is_("last_event_at", "null")
    query.execute()
    return {"ok": True}
