-- Synthetic fixtures; no network and no real addresses.
BEGIN;
DO $$
DECLARE
 org uuid:='47000000-0000-0000-0000-000000000001'; other_org uuid:='47000000-0000-0000-0000-000000000002'; actor uuid:='46000000-0000-0000-0000-000000000001';
 contact uuid; proposal uuid; other_proposal uuid; claim_count integer; idx integer;
 property_key text:='WHOLESALE-MANUAL-FIXTURE';
BEGIN
 IF has_table_privilege('authenticated','public.seller_offer_emails','SELECT,INSERT,UPDATE,DELETE')
 OR has_table_privilege('anon','public.seller_offer_emails','SELECT,INSERT,UPDATE,DELETE')
 OR has_table_privilege('service_role','public.seller_offer_emails','DELETE,TRUNCATE')
 OR has_function_privilege('authenticated','public.claim_seller_offer_email(uuid,text,uuid,text,text,text)','EXECUTE')
 OR has_function_privilege('anon','public.claim_seller_offer_email(uuid,text,uuid,text,text,text)','EXECUTE')
 OR NOT has_function_privilege('service_role','public.claim_seller_offer_email(uuid,text,uuid,text,text,text)','EXECUTE')
 THEN RAISE EXCEPTION 'Unsafe email ledger grants'; END IF;
 INSERT INTO public.property_contacts(property_id,organization_id,first_name,email,email_consent_status,email_consent_source,email_consent_at)
 VALUES(property_key,org,'Fixture','seller@example.test','consented','Verified email: seller@example.test — Synthetic permission',now()) RETURNING contact_id INTO contact;
 INSERT INTO public.seller_offer_emails(organization_id,property_id,contact_id,created_by,recipient,sender,reply_to,subject,body,content_hash)
 VALUES(org,property_key,contact,actor,'seller@example.test','sender@example.test','reply@example.test','Synthetic','Fixture proposal',repeat('a',64)) RETURNING offer_email_id INTO proposal;
 IF (select count(*) from public.claim_seller_offer_email(other_org,property_key,proposal,'sender@example.test','reply@example.test',repeat('a',64)))<>0
 OR (select count(*) from public.claim_seller_offer_email(org,property_key,proposal,'wrong@example.test','reply@example.test',repeat('a',64)))<>0
 OR (select count(*) from public.claim_seller_offer_email(org,property_key,proposal,'sender@example.test','reply@example.test',repeat('b',64)))<>0
 THEN RAISE EXCEPTION 'Wrong workspace, sender, or reviewed hash claimed'; END IF;
 UPDATE property_contacts SET email_consent_status='opted_out' WHERE contact_id=contact;
 IF (select count(*) from public.claim_seller_offer_email(org,property_key,proposal,'sender@example.test','reply@example.test',repeat('a',64)))<>0 THEN RAISE EXCEPTION 'Opted-out recipient claimed'; END IF;
 UPDATE property_contacts SET email_consent_status='consented',email_consent_source='Old consent not tied to address' WHERE contact_id=contact;
 IF (select count(*) from public.claim_seller_offer_email(org,property_key,proposal,'sender@example.test','reply@example.test',repeat('a',64)))<>0 THEN RAISE EXCEPTION 'Unbound consent claimed'; END IF;
 UPDATE property_contacts SET email_consent_source='Verified email: seller@example.test — Synthetic permission' WHERE contact_id=contact;
 SELECT count(*) INTO claim_count FROM public.claim_seller_offer_email(org,property_key,proposal,'sender@example.test','reply@example.test',repeat('a',64));
 IF claim_count<>1 OR (select count(*) from public.claim_seller_offer_email(org,property_key,proposal,'sender@example.test','reply@example.test',repeat('a',64)))<>0 THEN RAISE EXCEPTION 'Email claim is not single-use'; END IF;
 INSERT INTO public.seller_offer_emails(organization_id,property_id,contact_id,created_by,recipient,sender,reply_to,subject,body,content_hash)
 VALUES(org,property_key,contact,actor,'seller@example.test','sender@example.test','reply@example.test','Synthetic revision','Fixture',repeat('b',64)) RETURNING offer_email_id INTO other_proposal;
 IF (select count(*) from public.claim_seller_offer_email(org,property_key,other_proposal,'sender@example.test','reply@example.test',repeat('b',64)))<>0 THEN RAISE EXCEPTION 'Uncertain prior send can be duplicated'; END IF;
 UPDATE public.seller_offer_emails SET status='accepted' WHERE offer_email_id=proposal;
 FOR idx IN 1..4 LOOP
  INSERT INTO public.seller_offer_emails(organization_id,property_id,contact_id,created_by,recipient,sender,reply_to,subject,body,content_hash,status,attempted_at)
  VALUES(org,property_key,contact,actor,'seller@example.test','sender@example.test','reply@example.test','Synthetic history','Fixture',md5(idx::text)||md5(idx::text),'failed',now());
 END LOOP;
 IF (select count(*) from public.claim_seller_offer_email(org,property_key,other_proposal,'sender@example.test','reply@example.test',repeat('b',64)))<>0 THEN RAISE EXCEPTION 'Daily cap bypassed'; END IF;
 UPDATE public.seller_offer_emails SET attempted_at=now()-interval '25 hours' WHERE organization_id=org AND attempted_at IS NOT NULL;
 UPDATE public.seller_offer_emails SET status='complained' WHERE offer_email_id=proposal;
 IF (select count(*) from public.claim_seller_offer_email(org,property_key,other_proposal,'sender@example.test','reply@example.test',repeat('b',64)))<>0 THEN RAISE EXCEPTION 'Complaint suppression bypassed'; END IF;
END $$;
ROLLBACK;
