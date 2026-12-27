import unittest
from datetime import date
from types import SimpleNamespace
from unittest.mock import patch
from fastapi import FastAPI, HTTPException
from fastapi.testclient import TestClient
from app.routers.wholesale_engine import property_identity, coordinates
from app.routers import seller_evidence as router
from app.services.seller_negotiation_evidence import SellerEvidenceInput, seller_evidence

LISTING={"id":"fixture-id","formattedAddress":"1 Fixture Street","city":"Toledo","state":"OH","county":"Lucas","propertyType":"Single Family","latitude":41.0,"longitude":-83.0,"listingSource":"FSBO"}
RECORD={**LISTING,"lastSaleDate":"2026-01-01","lastSalePrice":100000,"owner":{"names":["Private Fixture"]},"mortgage":{"amount":50000},"liens":[6000]}
ID=property_identity(LISTING,LISTING["formattedAddress"],coordinates(LISTING))
QUERY=SellerEvidenceInput(city="Toledo",state="OH",property_type="Single Family",property_id=ID)

def entries(listings=None,properties=None):
    return {"listings/sale":{"fetched":"2026-01-02","payload":[LISTING] if listings is None else listings},
            "properties":{"fetched":"2026-01-02","payload":[RECORD] if properties is None else properties}}

class EvidenceTest(unittest.TestCase):
    def test_exact_cached_sale_and_no_debt_or_current_owner_inference(self):
        result=seller_evidence(entries(),QUERY,today=date(2026,2,1))
        self.assertEqual(result["representation"]["status"],"owner_listed")
        self.assertEqual(result["latest_reported_sale"]["price"],100000)
        self.assertIsNone(result["current_owner_acquisition"])
        self.assertIsNone(result["original_recorded_loan"]);self.assertIsNone(result["outstanding_payoff"])
        self.assertEqual(result["lien_status"],"unknown")
        self.assertNotIn("Private Fixture",str(result));self.assertNotIn("Fixture Street",str(result))
        self.assertEqual(result["live_requests"],0)
    def test_missing_conflicting_or_other_property_unknown(self):
        for data in (entries(listings=[]),entries(properties=[]),entries(properties=[{**RECORD,"id":"other"}]),
                     entries(properties=[RECORD,{**RECORD,"lastSalePrice":90000}]),entries(properties=[{**RECORD,"lastSaleDate":"2027-01-01"}])):
            self.assertIsNone(seller_evidence(data,QUERY,today=date(2026,2,1))["latest_reported_sale"])
    def test_representation_only_explicit(self):
        for override,expected in [({"listingSource":"MLS"},"unknown"),({"listingSource":"MLS","listingAgent":{"name":"Fixture Broker"}},"agent_represented"),({"listingAgent":{"name":"Fixture Broker"}},"unknown")]:
            self.assertEqual(seller_evidence(entries(listings=[{**LISTING,**override}]),QUERY,today=date(2026,2,1))["representation"]["status"],expected)

class EndpointTest(unittest.TestCase):
    def test_cache_only_route_auth_and_no_viewer_expansion(self):
        app=FastAPI();app.include_router(router.router);client=TestClient(app)
        with patch.object(router,"local_only"), patch.object(router,"require_permission") as permit, patch.object(router,"market_cache",return_value=entries()) as cache, patch.object(router,"live_allowance",return_value=None):
            permit.return_value=SimpleNamespace(role="viewer",user_id="fixture")
            self.assertEqual(client.post("/wholesale-scanner/seller-evidence",json=QUERY.model_dump(mode="json")).status_code,403);cache.assert_not_called()
            permit.side_effect=HTTPException(403,"Denied")
            self.assertEqual(client.post("/wholesale-scanner/seller-evidence",json=QUERY.model_dump(mode="json")).status_code,403);cache.assert_not_called()
            permit.side_effect=None;permit.return_value=SimpleNamespace(role="owner",user_id="fixture")
            result=client.post("/wholesale-scanner/seller-evidence",json=QUERY.model_dump(mode="json"))
            self.assertEqual(result.status_code,200);self.assertEqual(result.json()["live_requests"],0)
            self.assertEqual(cache.call_args.args,("Toledo","OH"));self.assertTrue(cache.call_args.kwargs["include_payload"])
