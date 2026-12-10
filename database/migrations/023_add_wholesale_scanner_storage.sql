-- Additive migration. Server-only storage; no browser access.
begin;
create table if not exists public.wholesale_api_budget (
  id integer primary key check (id = 1),
  used integer not null check (used between 0 and 45),
  live_enabled boolean not null default false
);
create table if not exists public.wholesale_rentcast_cache (
  query text primary key,
  fetched timestamptz not null,
  payload jsonb not null check (jsonb_typeof(payload) = 'array')
);
alter table public.wholesale_api_budget enable row level security;
alter table public.wholesale_rentcast_cache enable row level security;
revoke all on public.wholesale_api_budget, public.wholesale_rentcast_cache from public, anon, authenticated;
grant select, insert, update on public.wholesale_api_budget, public.wholesale_rentcast_cache to service_role;
-- No default budget row: missing initialization must fail closed.
create or replace function public.reserve_wholesale_rentcast_request()
returns integer language sql security invoker set search_path = '' as $$
  update public.wholesale_api_budget set used = used + 1
  where id = 1 and live_enabled and used < 45 returning used;
$$;
revoke all on function public.reserve_wholesale_rentcast_request() from public, anon, authenticated;
grant execute on function public.reserve_wholesale_rentcast_request() to service_role;
commit;
