-- Separate fail-closed, global pilot allowance. No listing data is persisted.
begin;
create table if not exists public.wholesale_exa_monthly_budget (
  month_start date primary key check (extract(day from month_start) = 1),
  used integer not null check (used between 0 and 500)
);
alter table public.wholesale_exa_monthly_budget enable row level security;
revoke all on public.wholesale_exa_monthly_budget from public, anon, authenticated;
grant select, insert, update on public.wholesale_exa_monthly_budget to service_role;

create or replace function public.reserve_wholesale_exa_search()
returns integer
language plpgsql
security invoker
set search_path = pg_catalog, public
as $$
declare reserved integer;
begin
  insert into public.wholesale_exa_monthly_budget(month_start, used)
  values (date_trunc('month', current_timestamp at time zone 'UTC')::date, 1)
  on conflict (month_start) do update
    set used = wholesale_exa_monthly_budget.used + 1
    where wholesale_exa_monthly_budget.used < 500
  returning used into reserved;
  return coalesce(reserved, 0);
end;
$$;
revoke all on function public.reserve_wholesale_exa_search() from public, anon, authenticated;
grant execute on function public.reserve_wholesale_exa_search() to service_role;
commit;
