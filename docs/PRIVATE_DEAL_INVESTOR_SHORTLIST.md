# Private per-deal investor shortlist

The saved analysis JSON must remain viewer-readable to support partner review.
Private buyer names and IDs therefore do **not** belong in its snapshots or
buyer reports. Migration 031 creates a separate organization-qualified
shortlist table with manager-only RLS and a backend-only writer RPC that
rechecks active membership and prevents stale row update/delete.

- Members without CRM management permission cannot read, add, edit, or remove.
- Each saved deal has at most 30 candidates. Duplicate source candidates are
  rejected; private directory entries retain a reference, not a copied name or
  contact details. Deleting a buyer removes that private reference.
- Cached business candidates are rechecked against the saved deal's exact
  cached market and property type using the proposed buyer price. No new
  RentCast/Exa calls are allowed. The source is current-business-owner
  information, not a verified purchaser or buying intent.
- The private-directory match is reconstructed at addition using the authorized
  current preferences. A changed price, outdated source or inactive/changed
  directory record prompts verification. All newly added records are research
  candidates; higher review stages are user attestations with a reference and
  finding. None imply commitment, funds, or permission to contact.
- Shortlist versions are independent of underwriting revisions, so changing
  assumptions or research cannot overwrite shortlist entries. No outbound
  messages or external report visibility is added.

## Staging rollout (not performed by this change)
1. Review migration 031 and its CI SQL regression, confirm manager/viewer RLS.
2. Apply migration 031 to the verified staging Supabase project after explicit
   rollout approval, then release matching frontend/backend. If migration is
   missing, the shortlist fails closed and existing discovery remains usable.
3. Confirm through an authorized staging smoke test that manager add/reopen/edit/
   remove and viewer denial work using synthetic records and existing cache only.
   Do not use provider credits or actual contacts in smoke tests.
