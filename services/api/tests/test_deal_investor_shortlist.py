import unittest
from types import SimpleNamespace
from unittest.mock import patch
from fastapi import FastAPI, HTTPException
from fastapi.testclient import TestClient
from pydantic import ValidationError
from app.routers import deal_investor_shortlist as router
from app.services import deal_investor_shortlist as service

BUYER="49000000-0000-0000-0000-000000000031"
CANDIDATE="49000000-0000-0000-0000-000000000041"
saved={"market_snapshot":{"city":"Toledo","state":"OH","underwriting_inputs":{"property_type":"Single Family"},
 "row":{"property_type":"Single Family","sqft":1000,"zip_code":"43601"}}}
private={"source_kind":"private_directory","buyer_id":BUYER,"buyer_price":100000,"strategy":"fix_and_flip"}
class ShortlistTest(unittest.TestCase):
    def test_private_reference_verified_from_directory_no_name_or_contacts(self):
        with patch.object(service,"get_opportunity",return_value=saved),patch.object(service.BuyerPreferencesRepository,"list") as directory,patch.object(service,"match_preferences",return_value=[{"buyer_id":BUYER,"buyer_name":"Private name","updated_at":"2026-12-01T00:00:00Z","reasons":["Entered budget and market match."]}]),patch.object(service,"market_cache") as cache:
            result=service.reconstruct("org-a","prop-a",service.AddCandidate(**private))
            self.assertEqual(result["buyer_id"],BUYER);self.assertNotIn("Private name",str(result));cache.assert_not_called()
            directory.assert_called_once_with("org-a",active_only=True)
    def test_forged_or_removed_private_candidate_fails(self):
        with patch.object(service,"get_opportunity",return_value=saved),patch.object(service.BuyerPreferencesRepository,"list",return_value=[]):
            with self.assertRaises(HTTPException) as error:service.reconstruct("org-a","prop-a",service.AddCandidate(**private))
            self.assertEqual(error.exception.status_code,409)
    def test_business_reference_reconstructed_from_cached_candidates_only(self):
        candidate={"business_name":"Example LLC","matching_property_count":2,"most_recent_sale":"2026-12-01"}
        with patch.object(service,"get_opportunity",return_value=saved),patch.object(service,"market_cache",return_value={"properties":{"payload":[],"fetched":"2026-12-03"}}) as cache,patch.object(service,"search_investor_records",return_value={"candidates":[candidate],"cache_fetched_at":"2026-12-03"}):
            result=service.reconstruct("org-a","prop-a",service.AddCandidate(source_kind="cached_sale_records",business_name="Example LLC",buyer_price=100000))
            self.assertEqual(result["business_name"],"Example LLC");self.assertIn("Actual purchaser and intent unverified",result["reason"]);self.assertTrue(cache.call_args.kwargs["include_payload"])
            with self.assertRaises(HTTPException):service.reconstruct("org-a","prop-a",service.AddCandidate(source_kind="cached_sale_records",business_name="Fabricated LLC",buyer_price=100000))
    def test_review_requires_source_and_finding(self):
        for value in [{"expected_version":1,"stage":"record_verified"},{"expected_version":1,"stage":"criteria_confirmed","verification_note":"Verified","verification_reference":""}]:
            with self.assertRaises(ValidationError):service.UpdateCandidate(**value)
    def test_endpoint_permissions_and_versioned_mutation(self):
        app=FastAPI();app.include_router(router.router);client=TestClient(app)
        endpoint="/wholesale-scanner/opportunities/prop-a/investor-shortlist"
        with patch.object(router,"local_only"),patch.object(router,"require_permission") as permission,patch.object(router,"list_candidates",return_value=[]) as listing,patch.object(router,"reconstruct",return_value={"source_kind":"private_directory"}) as reconstruct,patch.object(router,"mutate",return_value={"candidate_id":CANDIDATE,"version":1}) as mutate:
            permission.side_effect=HTTPException(403,"Viewer denied")
            for method,path,kwargs in [("get",endpoint,{}),("post",endpoint,{"json":private}),("patch",endpoint+"/"+CANDIDATE,{"json":{"expected_version":1,"stage":"research"}}),("delete",endpoint+"/"+CANDIDATE+"?expected_version=1",{})]:self.assertEqual(getattr(client,method)(path,**kwargs).status_code,403)
            listing.assert_not_called();reconstruct.assert_not_called();mutate.assert_not_called()
            permission.side_effect=None;actor=SimpleNamespace(organization_id="org-a",user_id="owner-a");permission.return_value=actor
            self.assertEqual(client.get(endpoint).status_code,200);listing.assert_called_with("org-a","prop-a")
            self.assertEqual(client.post(endpoint,json=private).status_code,201);self.assertEqual(mutate.call_args.args[:3],(actor,"prop-a","add"))
            self.assertEqual(client.patch(endpoint+"/"+CANDIDATE,json={"expected_version":2,"stage":"research"}).status_code,200);self.assertEqual(mutate.call_args.args[4],2)
    def test_snapshot_is_never_embedded_in_saved_underwriting(self):
        with patch.object(service,"get_opportunity",return_value=saved),patch.object(service.BuyerPreferencesRepository,"list",return_value=[]),patch.object(service,"request_supabase") as client:
            query=client.return_value.table.return_value.select.return_value.eq.return_value.eq.return_value.order.return_value.limit.return_value.execute
            query.return_value.data=[{"candidate_id":CANDIDATE,"buyer_id":BUYER,"business_name":None}]
            output=service.list_candidates("org-a","prop-a")
            self.assertEqual(output[0]["display_name"],"Private buyer unavailable")
            self.assertNotIn("research",saved["market_snapshot"])
