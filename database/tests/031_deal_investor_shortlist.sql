BEGIN;
DO $$ BEGIN
 IF has_table_privilege('anon','public.deal_investor_shortlist','SELECT,INSERT,UPDATE,DELETE')
 OR has_table_privilege('authenticated','public.deal_investor_shortlist','INSERT,UPDATE,DELETE')
 OR has_function_privilege('authenticated','public.mutate_deal_investor_shortlist(uuid,uuid,text,text,uuid,integer,jsonb)','EXECUTE')
 THEN RAISE EXCEPTION 'Unsafe shortlist grants'; END IF;
END $$;
INSERT INTO public.wholesale_opportunities(property_id,organization_id,scanner_id,property_identity,original_listing,market_snapshot,original_underwriting,current_underwriting,imported_by,updated_by)
VALUES ('WHOLESALE-MANUAL-FIXTURE','47000000-0000-0000-0000-000000000001','49000000-0000-0000-0000-000000000021','test-shortlist','{}','{}','{}','{}','46000000-0000-0000-0000-000000000001','46000000-0000-0000-0000-000000000001');
INSERT INTO public.buyer_preferences(buyer_id,organization_id,buyer_name,source,max_price,markets,property_types,strategies)
VALUES ('49000000-0000-0000-0000-000000000031','47000000-0000-0000-0000-000000000001','Private Fixture A','authorized_user_entry',100000,'[{"state":"OH"}]',array['single_family'],array['fix_and_flip']),
 ('49000000-0000-0000-0000-000000000032','47000000-0000-0000-0000-000000000002','Private Fixture B','authorized_user_entry',100000,'[{"state":"CA"}]',array['single_family'],array['fix_and_flip']);
SET LOCAL ROLE service_role;
DO $$
DECLARE a constant uuid:='47000000-0000-0000-0000-000000000001'; b constant uuid:='47000000-0000-0000-0000-000000000002';
 owner_a constant uuid:='46000000-0000-0000-0000-000000000001'; owner_b constant uuid:='46000000-0000-0000-0000-000000000002'; viewer_a constant uuid:='46000000-0000-0000-0000-000000000003';
 p constant text:='WHOLESALE-MANUAL-FIXTURE'; candidate record;
 private_values constant jsonb:='{"source_kind":"private_directory","buyer_id":"49000000-0000-0000-0000-000000000031","source_at":"2026-12-01T00:00:00Z","reason":"Entered criteria matched","modeled_buyer_price":100000,"strategy":"fix_and_flip"}';
BEGIN
 SELECT * INTO candidate FROM public.mutate_deal_investor_shortlist(a,owner_a,p,'add',null,null,private_values);
 IF candidate.candidate_id IS NULL OR candidate.stage <> 'research' OR candidate.version<>1 THEN RAISE EXCEPTION 'Failed initial private save'; END IF;
 IF EXISTS (SELECT FROM public.mutate_deal_investor_shortlist(a,owner_a,p,'add',null,null,private_values)) THEN RAISE EXCEPTION 'Duplicate saved'; END IF;
 IF NOT EXISTS(SELECT FROM public.mutate_deal_investor_shortlist(a,owner_a,p,'update',candidate.candidate_id,1,'{"stage":"record_verified","verification_reference":"Fixture deed","verification_note":"User reviewed source"}')) THEN RAISE EXCEPTION 'Revision update failed'; END IF;
 IF EXISTS(SELECT FROM public.mutate_deal_investor_shortlist(a,owner_a,p,'update',candidate.candidate_id,1,'{"stage":"research","verification_reference":"","verification_note":""}')) THEN RAISE EXCEPTION 'Stale revision overwrote review'; END IF;
 IF EXISTS(SELECT FROM public.mutate_deal_investor_shortlist(a,owner_a,p,'delete',candidate.candidate_id,1,'{}')) THEN RAISE EXCEPTION 'Stale delete succeeded'; END IF;
 SELECT * INTO candidate FROM public.mutate_deal_investor_shortlist(a,owner_a,p,'add',null,null,'{"source_kind":"cached_sale_records","business_name":"Fixture Company LLC","reason":"Cached business ownership not grantee","modeled_buyer_price":100000}');
 IF candidate.stage<>'research' OR candidate.business_name<>'Fixture Company LLC' THEN RAISE EXCEPTION 'Public business save failed'; END IF;
 IF NOT EXISTS(SELECT FROM public.mutate_deal_investor_shortlist(a,owner_a,p,'delete',candidate.candidate_id,1,'{}')) THEN RAISE EXCEPTION 'Public business delete failed'; END IF;
 BEGIN
  PERFORM public.mutate_deal_investor_shortlist(a,owner_a,p,'add',null,null,jsonb_set(private_values,'{buyer_id}','"49000000-0000-0000-0000-000000000032"'));
  RAISE EXCEPTION 'Cross-tenant private buyer reference allowed';
 EXCEPTION WHEN foreign_key_violation THEN NULL; END;
 BEGIN
  PERFORM public.mutate_deal_investor_shortlist(a,viewer_a,p,'add',null,null,private_values);
  RAISE EXCEPTION 'Viewer write allowed';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN
  PERFORM public.mutate_deal_investor_shortlist(b,owner_b,p,'add',null,null,private_values);
  RAISE EXCEPTION 'Other organization write allowed';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.role','authenticated',true);
SELECT set_config('request.jwt.claim.sub','46000000-0000-0000-0000-000000000001',true);
SELECT set_config('request.headers','{"x-organization-id":"47000000-0000-0000-0000-000000000001"}',true);
DO $$ BEGIN
 IF (SELECT count(*) FROM public.deal_investor_shortlist WHERE version=2 AND stage='record_verified')<>1 THEN RAISE EXCEPTION 'Owner cannot reopen saved shortlist'; END IF;
END $$;
SELECT set_config('request.jwt.claim.sub','46000000-0000-0000-0000-000000000003',true);
DO $$ BEGIN IF EXISTS(SELECT FROM public.deal_investor_shortlist) THEN RAISE EXCEPTION 'Viewer read private shortlist'; END IF; END $$;
SELECT set_config('request.jwt.claim.sub','46000000-0000-0000-0000-000000000002',true);
DO $$ BEGIN IF EXISTS(SELECT FROM public.deal_investor_shortlist) THEN RAISE EXCEPTION 'Other org read A'; END IF; END $$;
SELECT set_config('request.headers','{"x-organization-id":"47000000-0000-0000-0000-000000000002"}',true);
DO $$ BEGIN IF EXISTS(SELECT FROM public.deal_investor_shortlist) THEN RAISE EXCEPTION 'Other org read A from B context'; END IF; END $$;
RESET ROLE;
DELETE FROM public.buyer_preferences WHERE buyer_id='49000000-0000-0000-0000-000000000031';
DO $$ BEGIN IF EXISTS(SELECT FROM public.deal_investor_shortlist) THEN RAISE EXCEPTION 'Deleted buyer retained in shortlist'; END IF; END $$;
ROLLBACK;
