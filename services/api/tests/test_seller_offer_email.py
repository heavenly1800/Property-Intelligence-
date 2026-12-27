import base64
import hashlib
import hmac
import json
import time
import unittest
from types import SimpleNamespace
from unittest.mock import MagicMock, patch
from uuid import UUID

from fastapi import HTTPException, Response
from fastapi.testclient import TestClient
from app.main import app
from app.routers import seller_offer_email as offer

ORG = '00000000-0000-0000-0000-000000000001'
ACTOR = '10000000-0000-0000-0000-000000000001'
CONTACT_ID = '10000000-0000-0000-0000-000000000002'
ID = '10000000-0000-0000-0000-000000000003'
PROVIDER_ID = '10000000-0000-0000-0000-000000000004'
SECRET = 'whsec_' + base64.b64encode(b'local-fixture-only-signature-key').decode()
BASE = dict(PI_SELLER_OFFER_EMAIL=True, SELLER_OFFER_SEND_ENABLED=False, SELLER_OFFER_SENDER_ORGANIZATION=ORG, SELLER_OFFER_FROM='sender@example.test', SELLER_OFFER_REPLY_TO='reply@example.test', SELLER_OFFER_RESEND_API_KEY='fixture-only', SELLER_OFFER_RESEND_WEBHOOK_SECRET=SECRET)
CONTACT = dict(organization_id=ORG,property_id='p1',contact_id=CONTACT_ID,email='seller@example.test',email_consent_status='consented',email_consent_source='Verified email: seller@example.test — Fixture permission',email_consent_at='2026-12-27T00:00:00Z',do_not_contact=False,email_opted_out_at=None)
ROW = dict(organization_id=ORG,property_id='p1',offer_email_id=ID,contact_id=CONTACT_ID,recipient='seller@example.test',sender='sender@example.test',reply_to='reply@example.test',subject='Nonbinding purchase proposal: Fixture property',body=offer.DISCLAIMER,content_hash='a'*64,status='draft')

class SellerOfferEmailTests(unittest.TestCase):
    def test_default_disabled_and_workspace_isolation(self):
        off = SimpleNamespace(**BASE)
        self.assertFalse(offer.send_enabled(off, ORG))
        self.assertIsNone(offer.sender_configuration(off, '20000000-0000-0000-0000-000000000001'))
        enabled = SimpleNamespace(**{**BASE,'SELLER_OFFER_SEND_ENABLED':True})
        self.assertTrue(offer.send_enabled(enabled, ORG))
        self.assertFalse(offer.send_enabled(SimpleNamespace(**{**enabled.__dict__,'SELLER_OFFER_RESEND_WEBHOOK_SECRET':''}),ORG))
        self.assertIsNone(offer.sender_configuration(SimpleNamespace(**{**BASE,'SELLER_OFFER_FROM':'onboarding@resend.dev'}),ORG))
    def test_sender_capabilities_no_provider_call(self):
        with patch.object(offer,'get_settings',return_value=SimpleNamespace(**BASE)), patch.object(offer,'submit_to_provider') as provider:
            result=TestClient(app).get('/seller-offer-email/configuration')
            self.assertEqual(result.status_code,200); self.assertTrue(result.json()['draft_available']);self.assertFalse(result.json()['send_available'])
            provider.assert_not_called();self.assertNotIn('fixture-only',result.text)
    def test_nonbinding_and_only_one_recipient(self):
        args=dict(contact_id=CONTACT_ID,recipient=ROW['recipient'],subject=ROW['subject'],body=ROW['body'],reviewed_contact=True)
        self.assertEqual(offer.ProposalDraft(**args).recipient,ROW['recipient'])
        for change in ({'recipient':'a@example.test,b@example.test'},{'subject':'Nonbinding purchase proposal: hi\nBcc: other@example.test'},{'body':'binding purchase contract'},{'reviewed_contact':'true'}):
            with self.assertRaises(ValueError):offer.ProposalDraft(**{**args,**change})
    def test_consent_and_identity_rechecked(self):
        with patch.object(offer.PropertyRepository,'get',return_value={'organization_id':ORG}), patch.object(offer.CrmRepository,'get',return_value=CONTACT):
            self.assertEqual(offer.verified_contact('p1',CONTACT_ID,ROW['recipient'],ORG),ROW['recipient'])
        for change in ({'email_consent_status':'opted_out'},{'email_consent_source':'unbound prior permission'},{'do_not_contact':True},{'email_opted_out_at':'yesterday'},{'email':'changed@example.test'},{'organization_id':'other'}):
            with patch.object(offer.PropertyRepository,'get',return_value={'organization_id':ORG}),patch.object(offer.CrmRepository,'get',return_value={**CONTACT,**change}):
                with self.assertRaises(HTTPException):offer.verified_contact('p1',CONTACT_ID,ROW['recipient'],ORG)
    def test_send_requires_exact_confirmation_and_durable_claim(self):
        settings=SimpleNamespace(**{**BASE,'SELLER_OFFER_SEND_ENABLED':True})
        def call(confirm=True,fingerprint='a'*64):
            return offer.send_email('p1',UUID(ID),offer.SendReview(confirm_send=confirm,content_hash=fingerprint,recipient=ROW['recipient']),Response())
        with patch.object(offer,'get_settings',return_value=settings),patch.object(offer,'require_permission',return_value=SimpleNamespace(organization_id=ORG,user_id=ACTOR)),patch.object(offer,'property_access'),patch.object(offer,'get_email',return_value=ROW),patch.object(offer,'verified_contact'),patch.object(offer,'submit_to_provider') as provider,patch.object(offer,'service_supabase') as db,patch.object(offer.rate_limiter,'check'):
            with self.assertRaises(HTTPException):call(False)
            with self.assertRaises(HTTPException):call(True,'b'*64)
            db.rpc.return_value.execute.return_value.data=[]
            with self.assertRaises(HTTPException):call()
            provider.assert_not_called()
            db.rpc.return_value.execute.return_value.data=[{**ROW,'status':'submitting'}]
            provider.return_value={'status':'accepted','provider_message_id':PROVIDER_ID}
            query=MagicMock();db.table.return_value.update.return_value=query;query.eq.return_value=query;query.execute.return_value.data=[{**ROW,'status':'accepted'}]
            self.assertEqual(call()['status'],'accepted');provider.assert_called_once()
        with patch.object(offer,'get_settings',return_value=settings),patch.object(offer,'require_permission',return_value=SimpleNamespace(organization_id=ORG,user_id=ACTOR)),patch.object(offer,'property_access'),patch.object(offer,'get_email',return_value={**ROW,'status':'submitting'}),patch.object(offer,'submit_to_provider') as provider:
            self.assertEqual(call()['status'],'submitting');provider.assert_not_called()
    def test_provider_exact_payload_and_no_retries(self):
        settings=SimpleNamespace(**BASE)
        with patch.object(offer.httpx,'Client') as mock:
            client=mock.return_value.__enter__.return_value
            client.post.return_value.status_code=200;client.post.return_value.json.return_value={'id':PROVIDER_ID}
            result=offer.submit_to_provider(ROW,settings);self.assertEqual(result['status'],'accepted')
            args,kwargs=client.post.call_args
            self.assertEqual(args[0],'https://api.resend.com/emails');self.assertEqual(kwargs['json']['to'],[ROW['recipient']]);self.assertEqual(kwargs['json']['text'],ROW['body']);self.assertNotIn('cc',kwargs['json']);self.assertNotIn('bcc',kwargs['json']);self.assertNotIn('attachments',kwargs['json']); self.assertEqual(kwargs['headers']['Idempotency-Key'],f'seller-proposal/{ID}')
            client.post.assert_called_once()
    def test_signed_event_and_tamper_rejection(self):
        now=int(time.time());raw=b'{"type":"email.delivered"}';event='msg_fixture';key=offer.signing_key(SECRET)
        signature=base64.b64encode(hmac.new(key,f'{event}.{now}.'.encode()+raw,hashlib.sha256).digest()).decode()
        headers={'svix-id':event,'svix-timestamp':str(now),'svix-signature':'v1,'+signature}
        self.assertTrue(offer.valid_signature(SECRET,headers,raw,now));self.assertFalse(offer.valid_signature(SECRET,headers,raw+b' ',now));self.assertFalse(offer.valid_signature(SECRET,headers,raw,now+301))
        self.assertNotIn('delivered',offer.PREDECESSORS['accepted'])
    def test_webhook_invalid_signature_never_reads_ledger(self):
        with patch.object(offer,'get_settings',return_value=SimpleNamespace(**BASE)),patch.object(offer,'service_supabase') as db:
            response=TestClient(app).post('/seller-offer-email/resend-events',json={'type':'email.delivered'})
            self.assertEqual(response.status_code,401);db.table.assert_not_called()
    def test_webhook_accepts_actual_signed_delivery_only(self):
        now=int(time.time());event_id='msg_fixture';raw=json.dumps({'type':'email.delivered','created_at':'2026-12-27T00:00:00Z','data':{'email_id':PROVIDER_ID,'to':[ROW['recipient']],'subject':ROW['subject'],'tags':{'pi_offer_email':ID}}}).encode()
        signature=base64.b64encode(hmac.new(offer.signing_key(SECRET),f'{event_id}.{now}.'.encode()+raw,hashlib.sha256).digest()).decode()
        headers={'svix-id':event_id,'svix-timestamp':str(now),'svix-signature':'v1,'+signature,'Content-Type':'application/json'}
        with patch.object(offer,'get_settings',return_value=SimpleNamespace(**BASE)),patch.object(offer,'service_supabase') as db:
            query=MagicMock();db.table.return_value.select.return_value=query;query.eq.return_value=query;query.limit.return_value=query;query.execute.return_value.data=[{**ROW,'status':'accepted','provider_message_id':PROVIDER_ID}]
            result=TestClient(app).post('/seller-offer-email/resend-events',content=raw,headers=headers)
            self.assertEqual(result.status_code,200);self.assertEqual(db.table.return_value.update.call_args.args[0]['status'],'delivered')
            query.execute.return_value.data=[{**ROW,'status':'delivered','provider_message_id':PROVIDER_ID}];db.table.return_value.update.reset_mock()
            TestClient(app).post('/seller-offer-email/resend-events',content=raw,headers=headers);db.table.return_value.update.assert_not_called()
