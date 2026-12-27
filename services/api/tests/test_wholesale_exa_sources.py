import json
import os
import unittest
from types import SimpleNamespace
from unittest.mock import MagicMock, patch

from fastapi import FastAPI, HTTPException
from fastapi.testclient import TestClient
from app.routers import wholesale_engine, wholesale_scanner_router as router
from app.services import wholesale_exa_sources as exa

RAW={"id":"fixture-listing","formattedAddress":"10 Test St, Akron, OH 44312","price":100000}
SCANNER_ID=wholesale_engine.property_identity(RAW, RAW["formattedAddress"], None)
BODY={"city":"Akron","state":"OH","property_type":"Single Family","scanner_id":SCANNER_ID,"authorize":True}

def fake_client(used=0, reserved=1):
    client=MagicMock()
    client.table.return_value.select.return_value.eq.return_value.execute.return_value.data=[{"used":used}]
    client.rpc.return_value.execute.return_value.data=reserved
    return client

def page():
    return {"listings/sale":{"payload":[RAW]}}

class ExaResearchTest(unittest.TestCase):
    def setUp(self):
        self.env=patch.dict(os.environ,{"PI_EXA_SOURCE_RESEARCH":"1","EXA_API_KEY":"fake-test-key"})
        self.env.start()
        self.addCleanup(self.env.stop)

    def test_authorization_disabled_missing_and_budget_exhaustion_never_send(self):
        cases=[(dict(BODY,authorize=False),{},0,403),
            (BODY,{"PI_EXA_SOURCE_RESEARCH":"0"},0,503),
            (BODY,{"EXA_API_KEY":""},0,503),
            (BODY,{},500,429)]
        for body, env, used, status in cases:
            with self.subTest(body=body,env=env),patch.dict(os.environ,env),patch.object(exa,"market_cache") as cache,patch.object(exa,"build_opener") as opener:
                client=fake_client(used)
                with self.assertRaises(HTTPException) as error:
                    exa.find_sources(exa.ExaSourceInput(**body),client)
                self.assertEqual(error.exception.status_code,status)
                cache.assert_not_called();client.rpc.assert_not_called();opener.assert_not_called()

    def test_only_cached_listing_id_can_be_sent(self):
        with patch.object(exa,"market_cache",return_value=page()),patch.object(exa,"build_opener") as opener:
            data=exa.ExaSourceInput(**dict(BODY,scanner_id="00000000-0000-0000-0000-000000000001"))
            client=fake_client()
            with self.assertRaises(HTTPException) as error: exa.find_sources(data,client)
            self.assertEqual(error.exception.status_code,404)
            client.rpc.assert_not_called();opener.assert_not_called()

    def test_denied_reservation_prevents_provider_call(self):
        with patch.object(exa,"market_cache",return_value=page()),patch.object(exa,"build_opener") as opener:
            with self.assertRaises(HTTPException) as error:
                exa.find_sources(exa.ExaSourceInput(**BODY),fake_client(reserved=0))
            self.assertEqual(error.exception.status_code,429)
            opener.assert_not_called()

    def test_only_lite_cached_highlights_no_content_store_or_verification(self):
        client=fake_client(reserved=7)
        doc={"results":[{"title":"Listing page","url":"https://example.com/listing","text":"No auction"}, {"url":"javascript:alert(1)"},{"url":"https://user:pass@example.com/secret"},{"url":"https://example.com/listing"},{"url":"https://example.com/county"}]}
        with patch.object(exa,"market_cache",return_value=page()),patch.object(exa,"build_opener") as opener:
            opened=opener.return_value.open.return_value.__enter__.return_value
            opened.read.return_value=json.dumps(doc).encode()
            result=exa.find_sources(exa.ExaSourceInput(**BODY),client)
        request=opener.return_value.open.call_args.args[0]
        self.assertEqual(request.full_url,"https://api.exa.ai/search")
        self.assertEqual(request.get_method(),"POST")
        payload=json.loads(request.data)
        self.assertEqual(set(payload),{"query","type","numResults","userLocation","contents"})
        self.assertEqual(payload["type"],"lite");self.assertEqual(payload["numResults"],8)
        self.assertEqual(payload["contents"],{"highlights":{"maxCharacters":1200}})
        opener.return_value.open.assert_called_once()
        self.assertIn(RAW["formattedAddress"],payload["query"])
        self.assertFalse(result["verified"]);self.assertEqual(result["remaining"],493)
        self.assertEqual(result["sources"],[{"url":"https://example.com/listing","title":"Listing page"},{"url":"https://example.com/county","title":"example.com"}])
        client.rpc.assert_called_once_with("reserve_wholesale_exa_search",{})
        self.assertEqual(client.table.call_count,1)
        self.assertNotIn("text",result["sources"][0])

    def test_exact_address_cached_claims_and_old_content_are_explicitly_unverified(self):
        address=RAW["formattedAddress"]
        quote='10 Test Street, Akron, OH 44312. The listing says "roof needs repair", not replacement.'
        rows=exa.source_links({"results":[{"url":"https://example.com/old","title":address+" | Listing","publishedDate":"2019-01-02T00:00:00Z",
            "highlights":[quote],"image":"https://example.com/photo.jpg","text":"Full text must not appear"}]},address)
        self.assertEqual(rows[0]["repair_highlight"],{"quote":quote,"published_date":"2019-01-02","status":"cached_unverified"})
        self.assertNotIn("image",rows[0]);self.assertNotIn("text",rows[0])

    def test_wrong_street_unit_city_zip_or_unrelated_quote_stays_link_only(self):
        address=RAW["formattedAddress"]
        examples=[
            ("110 Test St, Akron, OH 44312", "110 Test St, Akron, OH 44312. Roof needs repair."),
            (address, "110 Test St, Akron, OH 44312. Roof needs repair."),
            ("10 Test St, Akron, OH 44313", "10 Test St, Akron, OH 44313. Roof needs repair."),
            ("10 Test St, Cleveland, OH 44312", "10 Test St, Cleveland, OH 44312. Roof needs repair."),
            ("10 Test St Unit 2, Akron, OH 44312", "10 Test St Unit 2, Akron, OH 44312. Roof needs repair."),
            (address, address+". Nearby 22 Test St needs a roof."),
            (address, "Needs repairs, roof replacement."),
            (address, address+". Nice location."),
        ]
        result=exa.source_links({"results":[{"url":f"https://example.com/{i}","title":title,"highlights":[highlight]} for i,(title,highlight) in enumerate(examples)]},address)
        self.assertEqual(len(result),8)
        self.assertTrue(all("repair_highlight" not in row for row in result))

    def test_address_specific_unit_and_bounded_quote(self):
        address="10 Test St #2, Akron, OH 44312"
        rows=exa.source_links({"results":[{"url":"https://example.com/1","title":"10 Test Street Apt 2, Akron, OH 44312","highlights":[
            "10 Test Street Apt 2, Akron, OH 44312. "+("Very nice property. "*15)+"The roof does not need replacement."]},
            {"url":"https://example.com/2","title":"10 Test Street Apt 3, Akron, OH 44312","highlights":["10 Test Street Apt 3, Akron, OH 44312. Roof needs replacement."]}]},address)
        self.assertEqual(rows[0]["repair_highlight"]["quote"],"The roof does not need replacement.")
        self.assertNotIn("repair_highlight",rows[1])

    def test_provider_error_retains_reservation_and_no_retry(self):
        client=fake_client()
        with patch.object(exa,"market_cache",return_value=page()),patch.object(exa,"build_opener") as opener:
            opener.return_value.open.side_effect=TimeoutError()
            with self.assertRaises(HTTPException) as error: exa.find_sources(exa.ExaSourceInput(**BODY),client)
        self.assertEqual(error.exception.status_code,502)
        client.rpc.assert_called_once();opener.return_value.open.assert_called_once()
        self.assertNotIn("fake-test-key",error.exception.detail)

    def test_router_only_owner_with_selected_org_and_no_rentcast(self):
        app=FastAPI();app.include_router(router.router)
        with TestClient(app) as test_client,patch.object(router,"local_only"),patch.object(router,"require_permission") as role,patch.object(router,"exa_find_sources",return_value={"verified":False,"sources":[]}) as find,patch.object(router,"exa_budget_status",return_value={"enabled":False}) as status,patch.object(router,"fetch") as rentcast:
            for user_role,org in (("viewer","org"),("analyst","org"),("owner",None)):
                role.return_value=SimpleNamespace(role=user_role,organization_id=org)
                self.assertEqual(test_client.post("/wholesale-scanner/source-research",json=BODY).status_code,403)
                self.assertEqual(test_client.get("/wholesale-scanner/source-research/status").status_code,403)
            find.assert_not_called();status.assert_not_called()
            role.return_value=SimpleNamespace(role="owner",organization_id="org")
            self.assertEqual(test_client.post("/wholesale-scanner/source-research",json=BODY).status_code,200)
            self.assertEqual(test_client.get("/wholesale-scanner/source-research/status").status_code,200)
            rentcast.assert_not_called()
