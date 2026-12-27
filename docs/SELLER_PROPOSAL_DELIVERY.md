# Private seller proposal email pilot

This is a nonbinding expression of interest, **not a purchase contract or e-signature system**. The existing copy, download and Open email draft actions remain available without a provider. A property must first be saved. The sender must record verified recipient permission and source (tied to the address), prepare an immutable email, review the exact subject/body/address, and explicitly click Send. No scheduled, bulk, or automatic sends. No automatic resend on ambiguous outcome.

## Setup (disabled by default)

1. Review and apply additive migration `030_add_seller_offer_email.sql` to the existing private staging database. Do not enable the live send switch during migration. It creates a service-role-only ledger with an atomic one-shot send claim, opt-out recheck, five attempts in a rolling 24-hour workspace limit and duplicate/uncertain-result safeguards.
2. Select the one authorized organization. Set `PI_SELLER_OFFER_EMAIL=true`, `SELLER_OFFER_SENDER_ORGANIZATION` to its UUID, `SELLER_OFFER_FROM` to a verified organization sending address (not the provider's test address) and `SELLER_OFFER_REPLY_TO` to a monitored address. This supports saved drafts without live sending.
3. Separately authorize and configure a Resend sending account and verified sending domain, using a sending-only, domain-restricted API key in `SELLER_OFFER_RESEND_API_KEY`. Never use an admin key, never expose secrets in a `VITE_` variable. Setup, external sending and any fees require owner approval. See [Resend send API](https://resend.com/docs/api-reference/emails/send-email) and [API key permissions](https://resend.com/docs/dashboard/api-keys/permissions).
4. Register a delivery-event webhook at `/seller-offer-email/resend-events` on the API. Subscribe only to sent, delivery_delayed, delivered, bounced, failed, suppressed, complained. Store its signing secret in `SELLER_OFFER_RESEND_WEBHOOK_SECRET`. See [signed webhook verification](https://resend.com/docs/webhooks/verify-webhooks-requests). Do not enable open/click tracking. Events verify the signed raw body and exact stored offer tag, provider ID, recipient and subject. No full-access provider key is needed for status tracking.
5. Explicitly approve `SELLER_OFFER_SEND_ENABLED=true` only after confirming sender/domain, webhook, recipient consent process and provider billing limits. Send one controlled test to a consenting owner-controlled address with explicit confirmation before permitting real seller outreach. Turn this switch off immediately if any delivery is ambiguous. Existing `COMMUNICATIONS_ENABLED` and console providers remain unchanged.

## Status semantics

Draft means no external delivery. Submitting or unknown means **do not resend**. Accepted by the provider is not delivery. Delivered means the recipient's mail server accepted the message, not that it was read or that the proposal was accepted. Bounced/suppressed/complaint status blocks future delivery to that recipient. Reply goes to the separately configured monitored mailbox; no reply content is ingested. The app does not mark a binding offer sent or advance a deal stage automatically.

Test using deterministic provider mocks and the disposable database migration suite. No real seller emails in CI.
