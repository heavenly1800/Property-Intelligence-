BEGIN;
DO $$ BEGIN
 IF has_table_privilege('anon','public.seller_proposal_drafts','SELECT,INSERT,UPDATE,DELETE')
 OR has_table_privilege('authenticated','public.seller_proposal_drafts','INSERT,UPDATE,DELETE')
 OR has_function_privilege('authenticated','public.mutate_seller_proposal_draft(uuid,uuid,text,text,integer,jsonb,numeric)','EXECUTE')
 THEN RAISE EXCEPTION 'Unsafe private proposal draft grants'; END IF;
END $$;
INSERT INTO auth.users(id) VALUES ('46000000-0000-0000-0000-000000000004');
SELECT set_config('request.jwt.claim.role','service_role',true);
INSERT INTO public.organization_members(organization_id,user_id,role,status) VALUES ('47000000-0000-0000-0000-000000000001','46000000-0000-0000-0000-000000000004','acquisitions_manager','active');
INSERT INTO public.wholesale_opportunities(property_id,organization_id,scanner_id,property_identity,original_listing,market_snapshot,original_underwriting,current_underwriting,imported_by,updated_by)
VALUES ('WHOLESALE-MANUAL-FIXTURE','47000000-0000-0000-0000-000000000001','49000000-0000-0000-0000-000000000022','test-private-draft','{}','{}','{}','{}','46000000-0000-0000-0000-000000000001','46000000-0000-0000-0000-000000000001');
-- Existing accepted email history must remain untouched by private draft changes.
DO $$
DECLARE c uuid;
BEGIN
 INSERT INTO public.property_contacts(property_id,organization_id,first_name,email,email_consent_status,email_consent_source,email_consent_at)
 VALUES('WHOLESALE-MANUAL-FIXTURE','47000000-0000-0000-0000-000000000001','Fixture','seller@example.test','consented','Verified email: seller@example.test — Synthetic permission',now()) RETURNING contact_id INTO c;
 INSERT INTO public.seller_offer_emails(organization_id,property_id,contact_id,created_by,recipient,sender,reply_to,subject,body,content_hash,status,attempted_at)
 VALUES('47000000-0000-0000-0000-000000000001','WHOLESALE-MANUAL-FIXTURE',c,'46000000-0000-0000-0000-000000000001','seller@example.test','sender@example.test','reply@example.test','Original ledger','Original immutable fixture',repeat('a',64),'accepted',now());
END $$;
SET LOCAL ROLE service_role;
DO $$
DECLARE a constant uuid:='47000000-0000-0000-0000-000000000001';b constant uuid:='47000000-0000-0000-0000-000000000002';
 o constant uuid:='46000000-0000-0000-0000-000000000001';other_o constant uuid:='46000000-0000-0000-0000-000000000002';
 viewer constant uuid:='46000000-0000-0000-0000-000000000003';manager constant uuid:='46000000-0000-0000-0000-000000000004';
 p constant text:='WHOLESALE-MANUAL-FIXTURE';s record;
 body constant jsonb:='{"sender":"Fixture author","recipient_name":"Fixture recipient","recipient_email":"seller@example.test","price":90000,"timing":"To be agreed","inspection":"","assignment":"","other":"","message":"Draft only"}';
BEGIN
 SELECT * INTO s FROM public.mutate_seller_proposal_draft(a,o,p,'save',0,body,100000);
 IF s.version<>1 OR s.draft_data<>body OR s.modeled_price_at_save<>100000 THEN RAISE EXCEPTION 'Initial draft not saved'; END IF;
 IF EXISTS(SELECT FROM public.mutate_seller_proposal_draft(a,o,p,'save',0,body,100000)) THEN RAISE EXCEPTION 'Duplicate author draft'; END IF;
 IF NOT EXISTS(SELECT FROM public.mutate_seller_proposal_draft(a,o,p,'save',1,jsonb_set(body,'{price}','85000'),95000)) THEN RAISE EXCEPTION 'Draft revision update failed'; END IF;
 IF EXISTS(SELECT FROM public.mutate_seller_proposal_draft(a,o,p,'save',1,body,100000)) THEN RAISE EXCEPTION 'Stale draft overwrote newer version'; END IF;
 IF EXISTS(SELECT FROM public.mutate_seller_proposal_draft(a,o,p,'discard',1,'{}',null)) THEN RAISE EXCEPTION 'Stale discard succeeded'; END IF;
 IF EXISTS(SELECT FROM public.mutate_seller_proposal_draft(a,manager,p,'save',2,body,100000)) THEN RAISE EXCEPTION 'Other manager updated owner draft'; END IF;
 IF NOT EXISTS(SELECT FROM public.mutate_seller_proposal_draft(a,manager,p,'save',0,body,100000)) THEN RAISE EXCEPTION 'Manager cannot create own draft'; END IF;
 BEGIN
  PERFORM public.mutate_seller_proposal_draft(a,viewer,p,'save',0,body,100000);
  RAISE EXCEPTION 'Viewer draft write succeeded';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN
  PERFORM public.mutate_seller_proposal_draft(b,other_o,p,'save',0,body,100000);
  RAISE EXCEPTION 'Cross tenant write succeeded';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN
  PERFORM public.mutate_seller_proposal_draft(a,o,p,'save',2,body||'{"consent":true}',100000);
  RAISE EXCEPTION 'Consent flag persisted';
 EXCEPTION WHEN check_violation THEN NULL; END;
END $$;
RESET ROLE;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.role','authenticated',true);
SELECT set_config('request.jwt.claim.sub','46000000-0000-0000-0000-000000000001',true);
SELECT set_config('request.headers','{"x-organization-id":"47000000-0000-0000-0000-000000000001"}',true);
DO $$ BEGIN
 IF (SELECT count(*) FROM public.seller_proposal_drafts)<>1 OR NOT EXISTS(SELECT FROM public.seller_proposal_drafts WHERE version=2 AND draft_data->>'price'='85000' AND modeled_price_at_save=95000) THEN RAISE EXCEPTION 'Owner cannot reopen own latest draft'; END IF;
END $$;
SELECT set_config('request.jwt.claim.sub','46000000-0000-0000-0000-000000000004',true);
DO $$ BEGIN IF (SELECT count(*) FROM public.seller_proposal_drafts)<>1 OR EXISTS(SELECT FROM public.seller_proposal_drafts WHERE version=2) THEN RAISE EXCEPTION 'Manager can read another author draft'; END IF; END $$;
SELECT set_config('request.jwt.claim.sub','46000000-0000-0000-0000-000000000003',true);
DO $$ BEGIN IF EXISTS(SELECT FROM public.seller_proposal_drafts) THEN RAISE EXCEPTION 'Viewer read draft'; END IF; END $$;
SELECT set_config('request.jwt.claim.sub','46000000-0000-0000-0000-000000000002',true);
DO $$ BEGIN IF EXISTS(SELECT FROM public.seller_proposal_drafts) THEN RAISE EXCEPTION 'Other org read draft'; END IF; END $$;
RESET ROLE;
SET LOCAL ROLE service_role;
DO $$ BEGIN
 IF NOT EXISTS(SELECT FROM public.mutate_seller_proposal_draft('47000000-0000-0000-0000-000000000001','46000000-0000-0000-0000-000000000001','WHOLESALE-MANUAL-FIXTURE','discard',2,'{}',null)) THEN RAISE EXCEPTION 'Discard latest revision failed'; END IF;
 IF (SELECT count(*) FROM public.seller_proposal_drafts)<>1 THEN RAISE EXCEPTION 'Discard affected another author'; END IF;
 IF (SELECT count(*) FROM public.seller_offer_emails)<>1 OR NOT EXISTS(SELECT FROM public.seller_offer_emails WHERE subject='Original ledger' AND body='Original immutable fixture' AND status='accepted' AND content_hash=repeat('a',64)) THEN RAISE EXCEPTION 'Delivery history changed'; END IF;
END $$;
ROLLBACK;
