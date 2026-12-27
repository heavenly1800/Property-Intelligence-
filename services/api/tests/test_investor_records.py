import unittest
from datetime import date, timedelta, datetime, timezone
from types import SimpleNamespace
from unittest.mock import patch
from fastapi import FastAPI, HTTPException
from fastapi.testclient import TestClient
from app.services.investor_records import InvestorRecordInput, search_investor_records
from app.routers import wholesale_scanner_router as scanner

TODAY=date(2026,12,26)
QUERY=InvestorRecordInput(city="Toledo",state="oh",property_type="Single Family",buyer_price=100000,sqft=1000,zip_code="43610")
def record(n, owner="Example Holdings LLC", org="Organization", **changes):
    return {"id":f"synthetic-address-{n}","formattedAddress":f"{n} PRIVATE STREET","city":"Toledo","state":"OH","county":"Lucas","zipCode":"43610","propertyType":"Single Family","squareFootage":1000,"lastSaleDate":(TODAY-timedelta(days=n)).isoformat()+"T00:00:00Z","lastSalePrice":100000+n*100,"assessorID":f"00-000{n}","owner":{"type":org,"names":[owner],"mailingAddress":{"formattedAddress":"PRIVATE MAILING ADDRESS"}},**changes}
class InvestorRecordsTest(unittest.TestCase):
    def test_ranking_and_only_business_leads(self):
        rows=[record(1),record(2,owner="EXAMPLE HOLDINGS, L.L.C."),record(3,"Other Capital INC"),record(4,"Private Person","Individual"),record(5,"Unknown Owner"),record(6,"Bank LLC"),record(7,owner="Third LLC",lastSalePrice=500000),record(8,owner="Fourth LLC",squareFootage=2000),record(9,owner="Old LLC",lastSaleDate="2023-01-01"),record(10,owner="Wrong Market LLC",city="Elsewhere"), record(11,owner="Different Type LLC",propertyType="Condo")]
        data=search_investor_records(rows,QUERY,today=TODAY,fetched="2026-12-26T00:00:00Z")
        self.assertEqual(data['business_candidates'],2)
        self.assertEqual(data['candidates'][0]['matching_property_count'],2)
        self.assertEqual(data['candidates'][0]['same_zip_count'],2)
        self.assertEqual(data['candidates'][0]['evidence'][0]['assessor_parcel_id'],"00-0001")
        self.assertEqual(data['live_requests'],0)
        self.assertIn('not a verified deed grantee',data['buyer_verification'])
        for private in ['PRIVATE STREET','PRIVATE MAILING','Private Person','Unknown Owner','Bank LLC','synthetic-address']:
            self.assertNotIn(private,str(data))
    def test_duplicate_conflicting_and_bundle_records_do_not_inflate_rank(self):
        rows=[record(1),record(1),record(2),record(2,"Conflicting Holdings LLC"),*[record(i,lastSaleDate="2026-12-01",lastSalePrice=90000) for i in (7,8,9)]]
        result=search_investor_records(rows,QUERY,today=TODAY)
        self.assertEqual(result['candidates'][0]['matching_property_count'],1)
    def test_missing_owner_fields_are_not_claimed(self):
        result=search_investor_records([record(1,owner=None),record(2,owner="Jane Doe"),record(3,owner="Private Family Trust")],QUERY,today=TODAY)
        self.assertEqual(result['candidates'],[])
    def test_route_cache_only_no_budget_no_provider_call(self):
        app=FastAPI();app.include_router(scanner.router)
        body=QUERY.model_dump();body['sqft']=None
        now=datetime.now(timezone.utc).date().isoformat()
        with TestClient(app) as client, patch.object(scanner,'local_only'), patch.object(scanner,'require_permission',return_value=SimpleNamespace(role='owner',user_id='member')), patch.object(scanner,'market_cache',return_value={'properties':{'payload':[record(1,lastSaleDate=now)],'fetched':now}}) as cache, patch.object(scanner,'fetch') as fetch, patch.object(scanner,'claim_live_scan') as claim,patch.object(scanner,'budget') as budget:
            result=client.post('/wholesale-scanner/investor-records',json=body)
            self.assertEqual(result.status_code,200,result.text);self.assertEqual(result.json()['business_candidates'],1)
            cache.assert_called_once();fetch.assert_not_called();claim.assert_not_called();budget.assert_not_called()
            cache.return_value={}
            self.assertEqual(client.post('/wholesale-scanner/investor-records',json=body).status_code,409)
            fetch.assert_not_called();claim.assert_not_called();budget.assert_not_called()
    def test_route_permission_and_viewer_allowance(self):
        app=FastAPI();app.include_router(scanner.router)
        with TestClient(app) as client, patch.object(scanner,'local_only'), patch.object(scanner,'require_permission',side_effect=HTTPException(403,'Denied')) as permission,patch.object(scanner,'market_cache') as cache,patch.object(scanner,'fetch') as fetch,patch.object(scanner,'live_allowance',return_value=None):
            self.assertEqual(client.post('/wholesale-scanner/investor-records',json=QUERY.model_dump()).status_code,403)
            permission.side_effect=None;permission.return_value=SimpleNamespace(role='viewer',user_id='viewer-not-enabled')
            self.assertEqual(client.post('/wholesale-scanner/investor-records',json=QUERY.model_dump()).status_code,403)
            cache.assert_not_called();fetch.assert_not_called()
