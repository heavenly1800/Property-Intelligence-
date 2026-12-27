"""Cache availability metadata and live-protection regression tests; no real services."""
import unittest
from types import SimpleNamespace
from unittest.mock import Mock, patch
from urllib.parse import urlencode

from fastapi import FastAPI, HTTPException
from fastapi.testclient import TestClient

from app.routers import wholesale_scanner_router as router
from app.services.wholesale_cache_inventory import cache_inventory, cached_market, describe_cache
from app.services.wholesale_opportunity_service import market_requests

def record(city, state, kind="Single Family", which=0):
    endpoint, params = market_requests(city, state, kind)[which]
    return {"query": endpoint + "?" + urlencode(sorted(params.items())),
            "fetched": "2026-12-20T12:00:00Z", "payload": [{"address": "Not exposed"}], "user_id": "Not exposed"}

class CacheInventoryTest(unittest.TestCase):
    def setUp(self):
        self.app = FastAPI()
        self.app.include_router(router.router)
        self.client = TestClient(self.app)
        self.ctx = SimpleNamespace(role="viewer", user_id="fixture")
        self.budget = {"remaining":35,"reserved":10,"cap":45,"live_enabled":True}

    def test_exact_market_type_and_endpoint_pair_only(self):
        rows = [record("Akron","OH"), record("Akron","OH",which=1),
                record("Akron","OH","Condo"), record("Akron","NY"), record("Toledo","OH",which=1),
                {"query": "listings/sale?city=Ignored&limit=100&propertyType=Single+Family&state=OH&status=Active", "fetched":None}]
        entries = describe_cache(rows)
        self.assertEqual(len(entries),4)
        match = cached_market(entries," akron ","oh","Single Family")
        self.assertTrue(match["listing_cached"] and match["sales_cached"])
        self.assertEqual(match["listing_fetched"],"2026-12-20T12:00:00+00:00")
        self.assertEqual(set(match),{"city","state","property_type","listing_cached","sales_cached","listing_fetched","sales_fetched"})
        self.assertFalse(cached_market(entries,"Akron","OH","Condo")["sales_cached"])
        self.assertFalse(cached_market(entries,"Akron","NY","Single Family")["sales_cached"])
        self.assertFalse(cached_market(entries,"Toledo","OH","Single Family")["listing_cached"])
        self.assertIsNone(cached_market(entries,"Akron","CA","Single Family"))
        self.assertIsNone(cached_market(entries,"Akron","OH","Land"))
        self.assertIsNone(cached_market(entries,"Ignored","OH","Single Family"))

    def test_case_variants_do_not_fabricate_complete_pair(self):
        entries = describe_cache([record("Akron","OH"),record("AKRON","OH",which=1)])
        match = cached_market(entries,"akron","OH","Single Family")
        self.assertNotEqual(match["listing_cached"],match["sales_cached"])
        entries = describe_cache([record("Akron","OH"),record("AKRON","OH",which=1),record("AKRON","OH")])
        self.assertEqual(cached_market(entries,"Akron","OH","Single Family")["city"],"AKRON")

    def test_metadata_query_has_no_payload_and_truncation_fails_closed(self):
        database = Mock()
        q = database.table.return_value.select.return_value.order.return_value.limit.return_value.execute
        q.return_value = SimpleNamespace(data=[record("Fixture","OH")])
        self.assertEqual(len(cache_inventory(database)),1)
        database.table.assert_called_once_with("wholesale_rentcast_cache")
        database.table.return_value.select.assert_called_once_with("query,fetched")
        database.rpc.assert_not_called()
        q.return_value = SimpleNamespace(data=[record("Fixture","OH")]*501)
        with self.assertRaises(RuntimeError): cache_inventory(database)

    def test_inventory_endpoint_permission_and_no_provider_or_budget_claim(self):
        rows = describe_cache([record("Akron","OH")])
        with patch.object(router,"local_only"),patch.object(router,"require_permission",return_value=self.ctx) as permit, \
             patch.object(router,"live_allowance",return_value=1) as allowance,patch.object(router,"cache_inventory",return_value=rows) as inv, \
             patch.object(router,"fetch") as fetch,patch.object(router,"claim_live_scan") as claim,patch.object(router,"budget") as budget:
            response = self.client.get("/wholesale-scanner/cached-markets")
            self.assertEqual(response.status_code,200)
            self.assertEqual(response.json(),{"markets":rows})
            permit.assert_called_with("analysis.read")
            allowance.return_value = None
            self.assertEqual(self.client.get("/wholesale-scanner/cached-markets").status_code,403)
            self.assertEqual(inv.call_count,1)
            permit.side_effect=HTTPException(403,"Denied")
            self.assertEqual(self.client.get("/wholesale-scanner/cached-markets").status_code,403)
            self.assertEqual(inv.call_count,1)
            for mock in (fetch,claim,budget): mock.assert_not_called()

    def test_live_guard_complete_partial_and_unavailable_inventory_never_claim(self):
        with patch.object(router,"local_only"),patch.object(router,"require_permission",return_value=self.ctx), \
             patch.object(router,"live_allowance",return_value=1),patch.object(router,"budget",return_value=self.budget), \
             patch.object(router,"cache_inventory") as inv,patch.object(router,"fetch") as fetch,patch.object(router,"claim_live_scan") as claim:
            for rows in ([record("Akron","OH")],[record("Akron","OH"),record("Akron","OH",which=1)],[record("Akron","OH",which=1)]):
                inv.return_value=describe_cache(rows)
                response=self.client.post("/wholesale-scanner/scan",json={"city":"akron","state":"oh","allow_live":True})
                self.assertEqual(response.status_code,409,response.text)
                self.assertIn("no live allowance",response.json()["detail"])
            inv.side_effect=RuntimeError("inventory unavailable")
            response=self.client.post("/wholesale-scanner/scan",json={"city":"Akron","state":"OH","allow_live":True})
            self.assertEqual(response.status_code,503)
            self.assertEqual(self.client.get("/wholesale-scanner/cached-markets").status_code,503)
            fetch.assert_not_called();claim.assert_not_called()

    def test_known_different_type_or_state_does_not_prevent_explicit_live_scan(self):
        with patch.object(router,"local_only"),patch.object(router,"require_permission",return_value=self.ctx), \
             patch.object(router,"live_allowance",return_value=1),patch.object(router,"budget",return_value=self.budget), \
             patch.object(router,"cache_inventory",return_value=describe_cache([record("Akron","OH","Condo"),record("Akron","NY")])), \
             patch.object(router,"fetch",return_value=([],0)) as fetch,patch.object(router,"claim_live_scan") as claim,patch.object(router,"market_cache",return_value={}):
            response=self.client.post("/wholesale-scanner/scan",json={"city":"Akron","state":"OH","allow_live":True})
            self.assertEqual(response.status_code,200,response.text)
            claim.assert_called_once_with("fixture",1)
            self.assertEqual(fetch.call_count,2)
            self.assertTrue(all(call.args[-1] is True for call in fetch.call_args_list))
