begin;
do $$
declare this_month date := date_trunc('month', current_timestamp at time zone 'UTC')::date;
begin
  if not has_function_privilege('service_role','public.reserve_wholesale_exa_search()','EXECUTE')
    or has_function_privilege('authenticated','public.reserve_wholesale_exa_search()','EXECUTE')
    or has_function_privilege('anon','public.reserve_wholesale_exa_search()','EXECUTE')
    or has_table_privilege('authenticated','public.wholesale_exa_monthly_budget','SELECT')
    or has_table_privilege('anon','public.wholesale_exa_monthly_budget','UPDATE') then
    raise exception 'Incorrect Exa budget privileges';
  end if;
  insert into public.wholesale_exa_monthly_budget(month_start, used) values (this_month, 499);
  if public.reserve_wholesale_exa_search() <> 500 or public.reserve_wholesale_exa_search() <> 0 then
    raise exception 'Exa cap was not enforced';
  end if;
  if not exists(select from public.wholesale_exa_monthly_budget where month_start=this_month and used=500) then
    raise exception 'Exa cap not retained';
  end if;
  if not exists(select from public.wholesale_api_budget where id=1 and used=10) then
    raise exception 'RentCast budget changed';
  end if;
end $$;
rollback;
