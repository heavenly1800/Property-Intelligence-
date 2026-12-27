begin;
create table if not exists buyer_preferences (
  buyer_id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(organization_id) on delete cascade,
  buyer_name text not null check (length(buyer_name) between 1 and 150),
  contact_details text check (length(contact_details) <= 500),
  source text not null check (source in ('buyer_opt_in','authorized_user_entry')),
  preference_note text check (length(preference_note) <= 500),
  max_price numeric not null check (max_price > 0 and max_price <= 1000000000),
  min_price numeric check (min_price >= 0 and min_price <= max_price),
  markets jsonb not null check (jsonb_typeof(markets) = 'array' and jsonb_array_length(markets) between 1 and 30),
  property_types text[] not null check (cardinality(property_types) between 1 and 20),
  strategies text[] not null check (cardinality(strategies) between 1 and 20),
  active boolean not null default true,
  updated_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);
create index if not exists idx_buyer_preferences_organization on buyer_preferences(organization_id, active, buyer_id);
alter table buyer_preferences enable row level security;
drop policy if exists buyer_preferences_read on buyer_preferences;
drop policy if exists buyer_preferences_write on buyer_preferences;
create policy buyer_preferences_read on buyer_preferences for select to authenticated
  using (organization_id=request_organization_id() and org_can_write(organization_id));
create policy buyer_preferences_write on buyer_preferences for all to authenticated
  using (organization_id=request_organization_id() and org_can_write(organization_id))
  with check (organization_id=request_organization_id() and org_can_write(organization_id));
revoke all on buyer_preferences from public, anon, service_role;
grant select, insert, update, delete on buyer_preferences to authenticated;
commit;
