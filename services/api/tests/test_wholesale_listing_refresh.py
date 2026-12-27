"""Explicit owner listing refresh; synthetic data and mocked DB/provider."""
import json
import unittest
from datetime import datetime,timedelta,timezone
from types import SimpleNamespace
from unittest.mock import Mock,patch
from fastapi import FastAPI,HTTPException
from fastapi.testclient import TestClient
from app.routers import wholesale_scanner_router as router,wholesale_rentcast
from app.services import wholesale_listing_refresh as service

NOW=datetime.now(timezone.utc); OLD=(NOW-timedelta(days=8)).isoformat(); NEW=NOW.isoformat()
CLAIM="47500000-0000-0000-0000-000000000001"
OWNER=SimpleNamespace(role="owner",organization_id="org",user_id="user")
BUDGET={"remaining":35,"live_enabled":True,"reserved":10,"cap":45}
MARKET={"city":"Fixture","state":"OH","property_type":"Single Family","listing_cached":True,"sales_cached":False,"listing_fetched":OLD}
BODY={"city":"Fixture","state":"OH","property_type":"Single Family","previous_fetched":OLD,"confirm_one_request":True}
STATUS={"eligible":True,"reason":None,"city":"Fixture","state":"OH","property_type":"Single Family","previous_fetched":OLD,
        "next_eligible_at":OLD,"remaining":35,"request_cost":1,"sales_cached":False}
PAGE=[{"formattedAddress":"1 Synthetic St","status":"Active","city":"Fixture","state":"OH","propertyType":"Single Family","price":90000}]
class RefreshTest(unittest.TestCase):
    def setUp(self):
        self.app=FastAPI();self.app.include_router(router.router);self.client=TestClient(self.app)
        self.db=Mock();self.data=service.ListingRefreshInput.model_validate(BODY)
        self.env={"PI_WHOLESALE_LISTING_REFRESH":"1","RENTCAST_API_KEY":"fixture-key"}
    def provider(self,opener,value):
        opener.return_value.open.return_value.__enter__.return_value.read.return_value=json.dumps(value).encode()
    def test_preview_metadata_only_and_known_eligibility(self):
        lookup=self.db.table.return_value.select.return_value.eq.return_value.eq.return_value.execute
        lookup.return_value=SimpleNamespace(data=[])
        with patch.dict("os.environ",self.env),patch.object(service,"cache_inventory",return_value=[MARKET]),patch.object(wholesale_rentcast,"build_opener") as opener:
            status=service.preview(self.db,"fixture","oh","Single Family",BUDGET,-1,now=NOW)
            self.assertTrue(status["eligible"]);self.assertEqual(status["city"],"Fixture");self.assertEqual(status["request_cost"],1)
            for b,a in [(BUDGET,1),(BUDGET,None),({**BUDGET,"remaining":0},-1),({**BUDGET,"live_enabled":False},-1)]:
                self.assertFalse(service.preview(self.db,"Fixture","OH","Single Family",b,a,now=NOW)["eligible"])
            self.assertFalse(service.preview(self.db,"Fixture","OH","Single Family",BUDGET,-1,now=NOW-timedelta(days=3))["eligible"])
            lookup.return_value=SimpleNamespace(data=[{"claim_id":CLAIM}])
            self.assertFalse(service.preview(self.db,"Fixture","OH","Single Family",BUDGET,-1,now=NOW)["eligible"])
            lookup.side_effect=RuntimeError("migration missing")
            with self.assertRaises(RuntimeError):service.preview(self.db,"Fixture","OH","Single Family",BUDGET,-1,now=NOW)
            self.db.rpc.assert_not_called();opener.assert_not_called()
    def test_explicit_auth_matching_version_and_feature_flag(self):
        with patch.dict("os.environ",self.env),patch.object(wholesale_rentcast,"build_opener") as opener:
            for status,who in [(STATUS,SimpleNamespace(role="viewer",organization_id="org",user_id="partner")),
                ({**STATUS,"eligible":False,"reason":"no budget"},OWNER),({**STATUS,"previous_fetched":NEW},OWNER),({**STATUS,"city":"FIXTURE"},OWNER)]:
                with self.assertRaises(HTTPException):service.refresh(self.db,who,self.data,status)
            with patch.dict("os.environ",{"PI_WHOLESALE_LISTING_REFRESH":"0"}):
                with self.assertRaises(HTTPException):service.refresh(self.db,OWNER,self.data,STATUS)
            self.db.rpc.assert_not_called();opener.assert_not_called()
    def test_success_reserves_once_fetches_listing_only_and_promotes(self):
        self.db.rpc.return_value.execute.side_effect=[SimpleNamespace(data=CLAIM),SimpleNamespace(data=NEW)]
        with patch.dict("os.environ",self.env),patch.object(wholesale_rentcast,"build_opener") as opener:
            self.provider(opener,PAGE);result=service.refresh(self.db,OWNER,self.data,STATUS)
            self.assertEqual(result["requests_reserved"],1);self.assertEqual(result["listing_count"],1)
            self.assertEqual(self.db.rpc.call_count,2);self.assertEqual(self.db.rpc.call_args_list[0].args[0],"reserve_wholesale_listing_refresh")
            args=self.db.rpc.call_args_list[0].args[1]
            self.assertEqual(args["p_query"],"listings/sale?city=Fixture&limit=500&propertyType=Single+Family&state=OH&status=Active")
            self.assertEqual(args["p_previous_fetched"],OLD);self.assertEqual(args["p_actor_user_id"],"user")
            self.assertEqual(self.db.rpc.call_args_list[1].args,("complete_wholesale_listing_refresh",{"p_claim_id":CLAIM,"p_payload":PAGE}))
            opener.return_value.open.assert_called_once()
            self.assertEqual(opener.return_value.open.call_args.args[0].full_url,"https://api.rentcast.io/v1/"+args["p_query"])
            self.db.table.assert_not_called()
    def test_duplicate_or_uncertain_reservation_never_contacts_provider(self):
        with patch.dict("os.environ",self.env),patch.object(wholesale_rentcast,"build_opener") as opener:
            for value in (None,False,123,"not-uuid"):
                self.db.rpc.return_value.execute.return_value=SimpleNamespace(data=value)
                with self.assertRaises(HTTPException):service.refresh(self.db,OWNER,self.data,STATUS)
            self.db.rpc.return_value.execute.side_effect=RuntimeError("RPC absent or timeout")
            with self.assertRaises(HTTPException):service.refresh(self.db,OWNER,self.data,STATUS)
            opener.assert_not_called()
    def test_provider_failure_keeps_claim_and_blocks_retry(self):
        with patch.dict("os.environ",self.env),patch.object(wholesale_rentcast,"build_opener") as opener:
            self.db.rpc.return_value.execute.return_value=SimpleNamespace(data=CLAIM);opener.return_value.open.side_effect=TimeoutError("fixture")
            with self.assertRaises(HTTPException) as error:service.refresh(self.db,OWNER,self.data,STATUS)
            self.assertEqual(error.exception.status_code,502);self.assertIn("Previous cache kept",error.exception.detail)
            self.db.rpc.assert_called_once();opener.return_value.open.assert_called_once();self.db.table.assert_not_called()
            self.db.rpc.return_value.execute.return_value=SimpleNamespace(data=None)
            with self.assertRaises(HTTPException):service.refresh(self.db,OWNER,self.data,STATUS)
            opener.return_value.open.assert_called_once()
    def test_invalid_provider_payload_never_promotes(self):
        for value in ({},[{"error":"bad"}],[{**PAGE[0],"propertyType":"Condo"}],[{**PAGE[0],"state":"CA"}],[{}]*501):
            with self.subTest(value=str(value)[:80]),patch.dict("os.environ",self.env),patch.object(wholesale_rentcast,"build_opener") as opener:
                self.db.reset_mock();self.db.rpc.return_value.execute.return_value=SimpleNamespace(data=CLAIM);self.provider(opener,value)
                with self.assertRaises(HTTPException) as error:service.refresh(self.db,OWNER,self.data,STATUS)
                self.assertEqual(error.exception.status_code,502);self.db.rpc.assert_called_once();opener.return_value.open.assert_called_once()
        self.assertEqual(service.validate_payload([],"Fixture","OH","Single Family"),[])
    def test_ambiguous_completion_never_retries(self):
        self.db.rpc.return_value.execute.side_effect=[SimpleNamespace(data=CLAIM),RuntimeError("lost completion response")]
        with patch.dict("os.environ",self.env),patch.object(wholesale_rentcast,"build_opener") as opener:
            self.provider(opener,PAGE)
            with self.assertRaises(HTTPException) as error:service.refresh(self.db,OWNER,self.data,STATUS)
            self.assertEqual(error.exception.status_code,503);self.assertIn("could not be confirmed",error.exception.detail)
            self.assertEqual(self.db.rpc.call_count,2);opener.return_value.open.assert_called_once()
    def test_route_explicit_true_owner_free_preview_and_missing_migration(self):
        with patch.dict("os.environ",self.env),patch.object(router,"local_only"),patch.object(router,"require_permission",return_value=OWNER) as permission, \
          patch.object(router,"budget",return_value=BUDGET),patch.object(router,"live_allowance",return_value=-1),patch.object(router,"service_supabase",self.db), \
          patch.object(service,"preview",return_value=STATUS) as preview,patch.object(service,"refresh",return_value={"requests_reserved":1}) as action, \
          patch.object(wholesale_rentcast,"build_opener") as opener:
            self.assertEqual(self.client.get("/wholesale-scanner/listing-refresh-status",params={"city":"Fixture","state":"OH"}).status_code,200)
            action.assert_not_called()
            for body in ({**BODY,"confirm_one_request":False},{**BODY,"confirm_one_request":1},{k:v for k,v in BODY.items() if k!="confirm_one_request"},{**BODY,"allow_live":True}):
                self.assertEqual(self.client.post("/wholesale-scanner/listing-refresh",json=body).status_code,422)
            permission.return_value=SimpleNamespace(role="viewer",organization_id="org",user_id="partner")
            self.assertEqual(self.client.post("/wholesale-scanner/listing-refresh",json=BODY).status_code,403);action.assert_not_called()
            permission.return_value=OWNER
            with patch.dict("os.environ",{"PI_WHOLESALE_LISTING_REFRESH":"0"}):
                self.assertEqual(self.client.post("/wholesale-scanner/listing-refresh",json=BODY).status_code,403)
            preview.side_effect=RuntimeError("migration absent")
            self.assertEqual(self.client.post("/wholesale-scanner/listing-refresh",json=BODY).status_code,503);action.assert_not_called()
            preview.side_effect=None
            self.assertEqual(self.client.post("/wholesale-scanner/listing-refresh",json=BODY).status_code,200)
            action.assert_called_once();opener.assert_not_called()
