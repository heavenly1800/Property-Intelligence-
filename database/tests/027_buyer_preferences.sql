begin;
do $$ begin
 if has_table_privilege('anon','public.buyer_preferences','SELECT,INSERT,UPDATE,DELETE') or has_table_privilege('service_role','public.buyer_preferences','SELECT,INSERT,UPDATE,DELETE') then raise exception 'Unexpected buyer directory grants'; end if;
end $$;
set local role authenticated;
select set_config('request.jwt.claim.sub','46000000-0000-0000-0000-000000000001',true);
select set_config('request.jwt.claim.role','authenticated',true);
select set_config('request.headers','{"x-organization-id":"47000000-0000-0000-0000-000000000001"}',true);
insert into public.buyer_preferences(buyer_id,organization_id,buyer_name,source,max_price,markets,property_types,strategies)
values ('49000000-0000-0000-0000-000000000001','47000000-0000-0000-0000-000000000001','Fixture A','authorized_user_entry',100000,'[{"city":"Toledo","state":"OH"}]',array['single_family'],array['fix_and_flip']);
do $$ declare changed integer; begin
 if (select count(*) from public.buyer_preferences) <> 1 then raise exception 'Owner A cannot read directory'; end if;
 update public.buyer_preferences set max_price=120000;
 get diagnostics changed=row_count;
 if changed<>1 then raise exception 'Owner A cannot update'; end if;
 begin
 insert into public.buyer_preferences(organization_id,buyer_name,source,max_price,markets,property_types,strategies)
 values ('47000000-0000-0000-0000-000000000002','Unauthorized','buyer_opt_in',100000,'[{"state":"CA"}]',array['land'],array['land_development']);
 raise exception 'Cross-organization insert allowed';
 exception when insufficient_privilege then null; end;
end $$;
select set_config('request.jwt.claim.sub','46000000-0000-0000-0000-000000000003',true);
do $$ declare changed integer; begin
 if exists(select 1 from public.buyer_preferences) then raise exception 'Viewer read private buyer'; end if;
 update public.buyer_preferences set max_price=1;
 get diagnostics changed=row_count;
 if changed<>0 then raise exception 'Viewer updated private buyer'; end if;
 delete from public.buyer_preferences;
 get diagnostics changed=row_count;
 if changed<>0 then raise exception 'Viewer deleted private buyer'; end if;
 begin
 insert into public.buyer_preferences(organization_id,buyer_name,source,max_price,markets,property_types,strategies)
 values ('47000000-0000-0000-0000-000000000001','Unauthorized','buyer_opt_in',100000,'[{"state":"OH"}]',array['land'],array['land_development']);
 raise exception 'Viewer insert allowed';
 exception when insufficient_privilege then null; end;
end $$;
select set_config('request.jwt.claim.sub','46000000-0000-0000-0000-000000000002',true);
do $$ begin if exists(select 1 from public.buyer_preferences) then raise exception 'Other owner read A'; end if; end $$;
select set_config('request.headers','{"x-organization-id":"47000000-0000-0000-0000-000000000002"}',true);
insert into public.buyer_preferences(organization_id,buyer_name,source,max_price,markets,property_types,strategies)
values ('47000000-0000-0000-0000-000000000002','Fixture B','buyer_opt_in',90000,'[{"state":"CA"}]',array['land'],array['land_development']);
do $$ declare changed integer; begin
 if (select count(*) from public.buyer_preferences) <> 1 then raise exception 'B directory not isolated'; end if;
 delete from public.buyer_preferences where buyer_id='49000000-0000-0000-0000-000000000001';
 get diagnostics changed=row_count;
 if changed<>0 then raise exception 'B owner deleted A'; end if;
end $$;
select set_config('request.jwt.claim.sub','46000000-0000-0000-0000-000000000001',true);
select set_config('request.headers','{"x-organization-id":"47000000-0000-0000-0000-000000000001"}',true);
do $$ declare changed integer; begin
 if (select max_price from public.buyer_preferences) <> 120000 then raise exception 'A record changed'; end if;
 delete from public.buyer_preferences where buyer_id='49000000-0000-0000-0000-000000000001';
 get diagnostics changed=row_count;
 if changed<>1 then raise exception 'Owner cannot delete own buyer'; end if;
end $$;
rollback;
