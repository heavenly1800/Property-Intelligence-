import unittest
from unittest.mock import Mock, patch
from fastapi import FastAPI
from fastapi.testclient import TestClient
from pydantic import ValidationError
from app.core.auth import RequestContext, _context
from app.infrastructure.database.buyer_preferences_repository import BuyerPreferencesRepository as Repo
from app.routers import buyers
from app.schemas.buyer_preferences import BuyerPreferenceInput, MatchSubject
from app.services.buyer.preferences_matching import match_preferences

ORG = "00000000-0000-0000-0000-000000000001"
BUYER = "00000000-0000-0000-0000-000000000099"
def payload(**changes):
    return {"buyer_name":"Fixture buyer","source":"authorized_user_entry","max_price":200000,"min_price":100000,
            "markets":[{"city":"Toledo","state":"oh"}],"property_types":["single_family"],"strategies":["fix_and_flip"],
            "active":True,"permission_confirmed":True,**changes}
def row(**changes):
    data=payload(**changes); data.pop("permission_confirmed")
    return {"buyer_id":BUYER,"updated_at":"2026-01-01T00:00:00Z",**data}
def subject(**changes):
    return MatchSubject(**{"city":"Toledo","state":"OH","property_type":"single_family","strategy":"fix_and_flip","buyer_price":150000,**changes})
class MatchTest(unittest.TestCase):
    def test_all_criteria_and_sort(self):
        result=match_preferences([row(),row(buyer_name="A statewide",markets=[{"state":"OH"}]),row(active=False),row(max_price=140000),row(min_price=160000),row(property_types=["land"]),row(strategies=["buy_and_hold"]),row(markets=[{"state":"CA"}]),row(markets=[{"state":"OH","city":"Akron"}])],subject())
        self.assertEqual([m["buyer_name"] for m in result],["Fixture buyer","A statewide"])
        self.assertTrue(all(len(m["reasons"])==4 for m in result))
        self.assertNotIn("confidence",result[0])
        self.assertNotIn("contact_details",result[0])
        self.assertEqual(len(match_preferences([row()],subject(city="toledo",buyer_price=200000))),1)
    def test_missing_source_and_invalid_input(self):
        self.assertEqual(match_preferences([row(source="inferred"),row(markets=[])],subject()),[])
        for invalid in (payload(permission_confirmed=False),payload(max_price=1),payload(organization_id="other"),payload(source="inferred")):
            with self.assertRaises(ValidationError): BuyerPreferenceInput.model_validate(invalid)
class RepositoryTest(unittest.TestCase):
    def test_scope(self):
        client=Mock();query=client.table.return_value.select.return_value
        query.eq.return_value.eq.return_value.order.return_value.range.return_value.execute.return_value.data=[]
        with patch("app.infrastructure.database.buyer_preferences_repository.request_supabase",return_value=client):
            self.assertEqual(Repo.list(ORG,True),[])
            query.eq.assert_called_once_with("organization_id",ORG)
            query.eq.return_value.eq.assert_called_once_with("active",True)
            client.table.return_value.update.return_value.eq.return_value.eq.return_value.execute.return_value.data=[]
            self.assertIsNone(Repo.update(ORG,BUYER,{"active":False}))
            client.table.return_value.update.return_value.eq.assert_called_once_with("organization_id",ORG)
            client.table.return_value.update.return_value.eq.return_value.eq.assert_called_once_with("buyer_id",BUYER)
class RoleTest(unittest.TestCase):
    def setUp(self):
        app=FastAPI();self.role="owner"
        @app.middleware("http")
        async def context(request,call_next):
            token=_context.set(RequestContext("fixture-user",ORG,self.role,"fixture-membership"))
            try:return await call_next(request)
            finally:_context.reset(token)
        app.include_router(buyers.router);self.client=TestClient(app)
    def test_owner(self):
        with patch.object(Repo,"list",return_value=[row()]) as listing, patch.object(Repo,"create",return_value=row()) as create, patch.object(Repo,"update",return_value=row()) as update, patch.object(Repo,"delete",return_value=True) as delete:
            self.assertEqual(self.client.get("/buyers/preferences?organization_id=other").status_code,200)
            listing.assert_called_with(ORG)
            self.assertEqual(self.client.post("/buyers/preferences",json=payload()).status_code,201)
            self.assertEqual(create.call_args.args[0],ORG)
            self.assertNotIn("permission_confirmed",create.call_args.args[1])
            self.assertEqual(self.client.put("/buyers/preferences/"+BUYER,json=payload()).status_code,200)
            self.assertEqual(update.call_args.args[0],ORG)
            self.assertEqual(len(self.client.post("/buyers/match",json=subject().model_dump()).json()["matches"]),1)
            listing.assert_called_with(ORG,active_only=True)
            self.assertEqual(self.client.delete("/buyers/preferences/"+BUYER).status_code,204)
            self.assertEqual(delete.call_args.args[0],ORG)
    def test_viewer_and_analyst_denied_before_db(self):
        for role in ("viewer","analyst"):
            self.role=role
            with patch.object(Repo,"list") as listing,patch.object(Repo,"create") as create,patch.object(Repo,"update") as update,patch.object(Repo,"delete") as delete:
                self.assertEqual(self.client.get("/buyers/preferences").status_code,403)
                self.assertEqual(self.client.post("/buyers/preferences",json=payload()).status_code,403)
                self.assertEqual(self.client.put("/buyers/preferences/"+BUYER,json=payload()).status_code,403)
                self.assertEqual(self.client.post("/buyers/match",json=subject().model_dump()).status_code,403)
                self.assertEqual(self.client.delete("/buyers/preferences/"+BUYER).status_code,403)
                for mock in (listing,create,update,delete):mock.assert_not_called()
