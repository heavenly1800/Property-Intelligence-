import unittest
from types import SimpleNamespace
from unittest.mock import patch
from pydantic import ValidationError
from fastapi import FastAPI,HTTPException
from fastapi.testclient import TestClient
from app.routers import private_seller_proposal_drafts as router
from app.services import private_seller_proposal_drafts as service
BODY={"expected_version":0,"draft":{"sender":"Private name","recipient_name":"Verified later","recipient_email":"seller@example.test","price":90000,"message":"Private wording"},"modeled_price_at_save":100000,"authorized_to_store_contact":True}
ACTOR=SimpleNamespace(organization_id="org-a",user_id="author-a")
ROW={"draft_id":"fixture","property_id":"prop-a","draft_data":service.SaveDraft(**BODY).draft.model_dump(),"modeled_price_at_save":100000,"version":1,"updated_at":"2026-12-01"}
class PrivateDraftTest(unittest.TestCase):
    def test_contact_acknowledgment_not_delivery_consent(self):
        for bad in [{**BODY,"authorized_to_store_contact":False},{**BODY,"draft":{**BODY["draft"],"recipient_email":"a@example.test,b@example.test"}},{**BODY,"draft":{**BODY["draft"],"verified":True}},{**BODY,"confirm_send":True}]:
            with self.assertRaises(ValidationError):service.SaveDraft(**bad)
    def test_author_and_org_scoped_read(self):
        with patch.object(service,"get_opportunity"),patch.object(service,"request_supabase") as client:
            query=client.return_value.table.return_value.select.return_value
            query.eq.return_value.eq.return_value.eq.return_value.limit.return_value.execute.return_value.data=[ROW]
            self.assertEqual(service.read_draft(ACTOR,"prop-a"),ROW)
            self.assertEqual(query.eq.call_args.args,("organization_id","org-a"))
            self.assertEqual(query.eq.return_value.eq.call_args.args,("property_id","prop-a"))
            self.assertEqual(query.eq.return_value.eq.return_value.eq.call_args.args,("author_id","author-a"))
    def test_rpc_omits_approval_flags_and_conflicts(self):
        with patch.object(service,"get_opportunity"),patch.object(service,"service_supabase") as client:
            client.rpc.return_value.execute.return_value.data=[ROW]
            self.assertEqual(service.mutate_draft(ACTOR,"prop-a","save",0,ROW["draft_data"],100000),ROW)
            call=client.rpc.call_args
            self.assertEqual(call.args[0],"mutate_seller_proposal_draft")
            self.assertEqual(call.args[1]["p_actor_id"],"author-a")
            self.assertNotIn("confirm_send",call.args[1]["p_data"])
            self.assertNotIn("authorized_to_store_contact",call.args[1]["p_data"])
            client.rpc.return_value.execute.return_value.data=[]
            with self.assertRaises(HTTPException) as error:service.mutate_draft(ACTOR,"prop-a","save",0,ROW["draft_data"],100000)
            self.assertEqual(error.exception.status_code,409)
    def test_role_denial_and_save_read_discard_no_email_route(self):
        app=FastAPI();app.include_router(router.router);client=TestClient(app)
        endpoint="/properties/prop-a/seller-proposal-draft"
        with patch.object(router,"local_only"),patch.object(router,"require_permission") as permission,patch.object(router,"read_draft",return_value=ROW) as read,patch.object(router,"mutate_draft",return_value=ROW) as mutation:
            permission.side_effect=HTTPException(403,"Viewer denied")
            self.assertEqual(client.get(endpoint).status_code,403);self.assertEqual(client.put(endpoint,json=BODY).status_code,403);self.assertEqual(client.delete(endpoint+"?expected_version=1").status_code,403)
            mutation.assert_not_called();read.assert_not_called()
            permission.side_effect=None;permission.return_value=ACTOR
            self.assertEqual(client.put(endpoint,json=BODY).status_code,200);self.assertEqual(mutation.call_args.args[:4],(ACTOR,"prop-a","save",0))
            self.assertEqual(client.get(endpoint).json(),ROW)
            self.assertEqual(client.delete(endpoint+"?expected_version=1").json(),{"discarded":True});self.assertEqual(mutation.call_args.args[:4],(ACTOR,"prop-a","discard",1))
