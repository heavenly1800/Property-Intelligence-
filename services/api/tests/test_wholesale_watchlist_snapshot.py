"""Read-only snapshot route; all DB/provider dependencies are mocked."""
import unittest
from types import SimpleNamespace
from unittest.mock import Mock, patch

from fastapi import FastAPI, HTTPException
from fastapi.testclient import TestClient

from app.routers import wholesale_scanner_router as router, wholesale_rentcast
from app.services import wholesale_watchlist_snapshot as service

FETCHED = "2026-12-20T10:00:00Z"
def raw(identity="fixture", price=100000, **kwargs):
    return dict(id=identity,formattedAddress="123 Synthetic St",propertyType="Single Family",price=price,status="Active",
                listedDate="2026-12-01T00:00:00Z",lastSeenDate="2026-12-20T00:00:00Z",
                listingAgent={"email":"not included"},**kwargs)

class SnapshotTest(unittest.TestCase):
    def test_bounded_observations_no_sensitive_or_extra_payload_fields(self):
        response=service.summarize_snapshot([raw(),raw("outside",price=950000),raw("missing",price=None),raw("not-active",price=10000)],FETCHED,"Fixture","OH","Single Family",False)
        self.assertEqual(response["source_row_count"],4)
        self.assertEqual(len(response["rows"]),4,"Do not prefilter by price or underwriting fields")
        self.assertEqual(set(response["rows"][0]),{"id","address","price","listed_on","last_seen_on","source_status"})
        self.assertFalse(response["sales_cached"])
        self.assertIn(None,[r["price"] for r in response["rows"]])
        self.assertEqual(response["fetched_at"],"2026-12-20T10:00:00+00:00")
        self.assertNotIn("not included",str(response))
        self.assertTrue(all(r["listed_on"]=="2026-12-01" for r in response["rows"]))

    def test_independent_availability_review_is_separate_from_source_status(self):
        import json
        review={"123 synthetic st":{"status":"unavailable","source":"https://example.test/removed",
                                    "observation":"Listing removed"}}
        with patch.dict("os.environ",{"WHOLESALE_LISTING_AVAILABILITY_REVIEWS":json.dumps(review)}):
            result=service.summarize_snapshot([raw()],FETCHED,"Fixture","OH","Single Family",True)["rows"][0]
        self.assertEqual(result["source_status"],"active")
        self.assertEqual(result["availability_review"],"unavailable")
        self.assertNotIn("example.test",str(result))

    def test_duplicate_conflicts_and_bad_records_are_not_treated_as_absence(self):
        other=raw("different");other["propertyType"]="Condo"
        response=service.summarize_snapshot([raw(),raw(price=120000),other,None],FETCHED,"Fixture","OH","Single Family",True)
        self.assertEqual(response["rows"],[])
        self.assertEqual(response["skipped_rows"],4)
        with self.assertRaises(ValueError):service.summarize_snapshot([raw()]*501,FETCHED,"Fixture","OH","Single Family",True)
        self.assertTrue(service.summarize_snapshot([raw()]*500,FETCHED,"Fixture","OH","Single Family",True)["page_limit_reached"])
        self.assertEqual(service.summarize_snapshot([],FETCHED,"Fixture","OH","Single Family",False)["rows"],[])

    def test_exact_listing_page_read_not_sale_payload_or_provider(self):
        database=Mock()
        execute=database.table.return_value.select.return_value.eq.return_value.execute
        execute.return_value=SimpleNamespace(data=[{"fetched":FETCHED,"payload":[raw()]}])
        inventory=[{"city":"Fixture","state":"OH","property_type":"Single Family","listing_cached":True,"sales_cached":False}]
        with patch.object(service,"cache_inventory",return_value=inventory),patch.object(wholesale_rentcast,"fetch") as fetch,patch.object(wholesale_rentcast,"build_opener") as opener:
            response=service.read_snapshot(database,"fixture","oh","Single Family")
            self.assertEqual(response["city"],"Fixture")
            database.table.return_value.select.assert_called_once_with("fetched,payload")
            self.assertEqual(database.table.return_value.select.return_value.eq.call_args.args,
                ("query","listings/sale?city=Fixture&limit=500&propertyType=Single+Family&state=OH&status=Active"))
            for state,kind in [("CA","Single Family"),("OH","Condo")]:
                with self.assertRaises(HTTPException) as failure:service.read_snapshot(database,"Fixture",state,kind)
                self.assertEqual(failure.exception.status_code,409)
            self.assertEqual(execute.call_count,1)
            fetch.assert_not_called();opener.assert_not_called();database.rpc.assert_not_called()

    def test_existing_canonical_spelling_is_not_switched_to_different_snapshot(self):
        database=Mock()
        database.table.return_value.select.return_value.eq.return_value.execute.return_value=SimpleNamespace(data=[{"fetched":FETCHED,"payload":[]}])
        inventory=[{"city":"Fixture","state":"OH","property_type":"Single Family","listing_cached":True,"sales_cached":False},
                   {"city":"FIXTURE","state":"OH","property_type":"Single Family","listing_cached":True,"sales_cached":True}]
        with patch.object(service,"cache_inventory",return_value=inventory):
            response=service.read_snapshot(database,"Fixture","OH","Single Family")
            self.assertEqual(response["city"],"Fixture")
            self.assertFalse(response["sales_cached"])

    def test_route_authorization_validation_and_zero_credit_path(self):
        app=FastAPI();app.include_router(router.router);client=TestClient(app)
        ctx=SimpleNamespace(role="viewer",user_id="fixture")
        with patch.object(router,"local_only"),patch.object(router,"require_permission",return_value=ctx) as permit, \
             patch.object(router,"live_allowance",return_value=0) as allowance,patch.object(service,"read_snapshot",return_value={"rows":[]}) as read, \
             patch.object(router,"fetch") as fetch,patch.object(router,"budget") as budget,patch.object(router,"claim_live_scan") as claim:
            path="/wholesale-scanner/watchlist-snapshot"
            params={"city":" Fixture ","state":"oh","property_type":"Condo"}
            self.assertEqual(client.get(path,params=params).status_code,200)
            read.assert_called_once_with(router.service_supabase,"Fixture","OH","Condo")
            permit.assert_called_with("analysis.read")
            allowance.return_value=None
            self.assertEqual(client.get(path,params=params).status_code,403)
            permit.side_effect=HTTPException(403,"Denied")
            self.assertEqual(client.get(path,params=params).status_code,403)
            self.assertEqual(client.get(path,params={**params,"property_type":"invalid"}).status_code,422)
            self.assertEqual(read.call_count,1)
            fetch.assert_not_called();budget.assert_not_called();claim.assert_not_called()

    def test_snapshot_service_failure_is_closed(self):
        app=FastAPI();app.include_router(router.router);client=TestClient(app)
        ctx=SimpleNamespace(role="owner",user_id="fixture")
        with patch.object(router,"local_only"),patch.object(router,"require_permission",return_value=ctx) as permit, \
             patch.object(service,"read_snapshot",side_effect=RuntimeError("storage down")),patch.object(router,"fetch") as fetch,patch.object(router,"claim_live_scan") as claim:
            response=client.get("/wholesale-scanner/watchlist-snapshot",params={"city":"Fixture","state":"OH"})
            self.assertEqual(response.status_code,503)
            self.assertIn("No live request",response.json()["detail"])
            self.assertEqual([call.args[0] for call in permit.call_args_list],["analysis.read","analysis.manage"])
            fetch.assert_not_called();claim.assert_not_called()
