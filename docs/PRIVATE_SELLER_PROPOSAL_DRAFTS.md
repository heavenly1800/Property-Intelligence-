# Private, nonbinding seller proposal drafts

The existing delivery ledger is intentionally separate. It stores reviewed
message content, recipient, content hash, status and durable delivery claims.
An editable private draft is **not** a delivery record, a purchase agreement,
proof of permission to contact, or a message queued to send.

Migration 032 adds an author's single private draft per saved deal, protected
by organization-scoped acquisition-manager RLS and an author check. The
manager/author cannot read another author's private draft even in the same
organization. A service-only writer rechecks active membership and uses
revision compare-and-set; duplicate creation and stale update/discard fail
rather than overwrite. Existing seller email history is never touched.

- The user explicitly saves, opens or discards the draft. Saving contact
  fields requires acknowledgment that the user may retain them; one email
  address or an empty recipient is permitted. No contact permission,
  verification checkbox, AI consent, delivery confirmation, signed document or
  source listing address is persisted in draft data.
- Opening restores editable fields against the same saved deal address. It
  clears present-session verification and AI consent; the user must confirm
  current listing, recipient, contact permissions and restrictions again.
- The draft remembers the modeled seller price at the time it was saved. If
  the current model differs or is unavailable, the app warns the user; it
  never auto-replaces a saved offer price or sends a message.
- Discarding a private draft leaves the current screen text and all prior
  delivery history intact. New in-flight edits are not overwritten by a save
  response. No shared underwriting JSON or buyer report includes draft data.
- Direct email remains controlled by the existing opt-in ledger and exact
  final review, including its original hash/idempotency protections.

## Staging rollout (not performed)
1. Review migration 032 and its new PostgreSQL CI tests, alongside 031.
2. Apply only to the verified staging Supabase project after release approval.
3. Deploy matching tested backend/frontend; missing migration returns an
   explicit private-storage-unavailable state and ordinary proposal editing
   continues without falsely claiming a save.
4. Smoke-test synthetic saved deal draft save/reopen/edit/discard, author and
   viewer isolation, stale model and revision warnings, and confirm email
   ledger unchanged. Do not send test mail or use provider credits.
