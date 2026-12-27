-- Immutable, organization-scoped proposal email ledger. Only the API service
-- role can write/read it; never expose it through the generic CRM write API.
create table if not exists public.seller_offer_emails (
 offer_email_id uuid primary key default gen_random_uuid(),
 organization_id uuid not null references public.organizations(organization_id) on delete cascade,
 property_id text not null references public.properties(property_id) on delete cascade,
 contact_id uuid not null,
 created_by uuid not null,
 recipient text not null check (length(recipient) between 3 and 254),
 sender text not null check (length(sender) between 3 and 254),
 reply_to text not null check (length(reply_to) between 3 and 254),
 subject text not null check (length(subject) between 1 and 300),
 body text not null check (length(body) between 1 and 10000),
 content_hash text not null check (content_hash ~ '^[a-f0-9]{64}$'),
 status text not null default 'draft' check (status in ('draft','submitting','accepted','delayed','delivered','bounced','failed','suppressed','complained','unknown')),
 provider_message_id uuid unique,
 created_at timestamptz not null default now(),
 attempted_at timestamptz,
 accepted_at timestamptz,
 last_event_at timestamptz,
 status_detail text,
 unique(organization_id, property_id, content_hash)
);
create index if not exists seller_offer_emails_org_property on public.seller_offer_emails(organization_id, property_id, created_at desc);
create index if not exists seller_offer_emails_attempts on public.seller_offer_emails(organization_id, attempted_at);
alter table public.seller_offer_emails enable row level security;
revoke all on public.seller_offer_emails from public, anon, authenticated;
revoke all on public.seller_offer_emails from service_role;
grant select, insert, update on public.seller_offer_emails to service_role;

-- Single durable send claim; count attempted (including failed/uncertain) requests.
-- Recheck contact/consent at the send boundary and fail closed on conflicting records.
create or replace function public.claim_seller_offer_email(p_org uuid,p_property text,p_id uuid,p_sender text,p_reply text,p_hash text)
returns setof public.seller_offer_emails language plpgsql security definer set search_path = public as $$
declare target public.seller_offer_emails;
begin
 perform pg_advisory_xact_lock(hashtextextended(p_org::text, 030));
 select * into target from public.seller_offer_emails where organization_id=p_org and property_id=p_property and offer_email_id=p_id for update;
 if not found or target.status <> 'draft' or target.sender<>p_sender or target.reply_to<>p_reply or target.content_hash<>p_hash then return; end if;
 if not exists (select 1 from public.properties p where p.organization_id=p_org and p.property_id=p_property) then return; end if;
 if not exists (select 1 from public.property_contacts c where c.organization_id=p_org and c.property_id=p_property and c.contact_id=target.contact_id and lower(trim(c.email))=lower(target.recipient) and c.email_consent_status='consented' and left(c.email_consent_source,length('Verified email: '||lower(target.recipient)||' — ')) = 'Verified email: '||lower(target.recipient)||' — ' and c.email_consent_at is not null and not c.do_not_contact and c.email_opted_out_at is null) then return; end if;
 if exists (select 1 from public.property_contacts c where c.organization_id=p_org and lower(trim(c.email))=lower(target.recipient) and (c.do_not_contact or c.email_opted_out_at is not null or c.email_consent_status in ('opted_out','prohibited'))) then return; end if;
 if exists(select 1 from public.seller_offer_emails where organization_id=p_org and lower(recipient)=lower(target.recipient) and status in ('bounced','suppressed','complained')) then return; end if;
 if exists(select 1 from public.seller_offer_emails where organization_id=p_org and property_id=p_property and lower(recipient)=lower(target.recipient) and status in ('submitting','unknown')) then return; end if;
 if (select count(*) from public.seller_offer_emails where organization_id=p_org and attempted_at>=now()-interval '24 hours')>=5 then return; end if;
 return query update public.seller_offer_emails set status='submitting',attempted_at=now(),status_detail=null where offer_email_id=p_id and organization_id=p_org and status='draft' returning *;
end;$$;
revoke all on function public.claim_seller_offer_email(uuid,text,uuid,text,text,text) from public,anon,authenticated;
grant execute on function public.claim_seller_offer_email(uuid,text,uuid,text,text,text) to service_role;
