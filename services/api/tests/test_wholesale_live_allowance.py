"""No real provider calls; simulate persisted account-scoped allowance claims."""
import unittest
from types import SimpleNamespace
from unittest.mock import Mock, patch

from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.routers import wholesale_scanner_router as scanner


class LiveAllowanceTest(unittest.TestCase):
    def setUp(self):
        self.ctx = SimpleNamespace(role="viewer", user_id="partner-id")
        self.remaining = 1
        self.client_db = Mock()
        self.client_db.table.side_effect = self.table
        self.app = FastAPI()
        self.app.include_router(scanner.router)
        self.client = TestClient(self.app)

    def table(self, name):
        self.assertEqual(name, "wholesale_live_search_allowances")
        query = Mock()
        def select_eq(column, value):
            self.assertEqual((column, value), ("user_id", "partner-id"))
            return Mock(execute=Mock(return_value=Mock(data=[] if self.remaining is None else [{"remaining": self.remaining}])))
        query.select.return_value.eq.side_effect = select_eq
        def update(values):
            self.assertEqual(values["remaining"], 0)
            def eq(column, user_id):
                self.assertEqual((column, user_id), ("user_id", "partner-id"))
                def remaining_eq(column, expected):
                    self.assertEqual((column, expected), ("remaining", 1))
                    def claim():
                        if self.remaining != 1:
                            return Mock(data=[])
                        self.remaining = 0
                        return Mock(data=[{"remaining": 0}])
                    return Mock(execute=Mock(side_effect=claim))
                return Mock(eq=Mock(side_effect=remaining_eq))
            return Mock(eq=Mock(side_effect=eq))
        query.update.side_effect = update
        return query

    def test_partner_can_search_once_and_then_cache_only(self):
        with patch.object(scanner, "local_only"), patch.object(scanner, "require_permission", return_value=self.ctx), \
                patch.object(scanner, "budget", side_effect=lambda: {"remaining": 35, "reserved": 10, "cap": 45, "live_enabled": True}), \
                patch.object(scanner, "service_supabase", self.client_db), patch.object(scanner, "cache_inventory", return_value=[]), patch.object(scanner, "market_cache", return_value={}), \
                patch.object(scanner, "fetch", return_value=([], 0)) as fetch:
            self.assertEqual(self.client.get("/wholesale-scanner/status").json()["live_searches_remaining"], 1)
            response = self.client.post("/wholesale-scanner/scan", json={"city":"Fixture","state":"OH","allow_live":True})
            self.assertEqual(response.status_code, 200, response.text)
            self.assertEqual(fetch.call_count, 2)
            self.assertEqual(response.json()["budget"]["live_searches_remaining"], 0)
            self.assertFalse(response.json()["budget"]["live_enabled"])
            second = self.client.post("/wholesale-scanner/scan", json={"city":"Elsewhere","state":"CA","allow_live":True})
            self.assertEqual(second.status_code, 403)
            self.assertEqual(fetch.call_count, 2)
            cached = self.client.post("/wholesale-scanner/scan", json={"city":"Fixture","state":"OH","allow_live":False})
            self.assertEqual(cached.status_code, 200, cached.text)
            self.assertEqual(fetch.call_count, 4)
            self.assertFalse(fetch.call_args.args[-1])

    def test_no_allowance_denied_even_if_new_account_becomes_owner(self):
        self.remaining = None
        self.ctx.role = "owner"
        with patch.object(scanner, "local_only"), patch.object(scanner, "require_permission", return_value=self.ctx), \
                patch.object(scanner, "budget", return_value={"remaining":35, "live_enabled":True}), \
                patch.object(scanner, "service_supabase", self.client_db), patch.object(scanner, "fetch") as fetch:
            response = self.client.post("/wholesale-scanner/scan", json={"city":"Fixture","state":"OH","allow_live":True})
            self.assertEqual(response.status_code,403)
            fetch.assert_not_called()

    def test_stale_claim_loses_atomically_before_provider_access(self):
        self.remaining = 0
        with patch.object(scanner, "service_supabase", self.client_db):
            from fastapi import HTTPException
            with self.assertRaises(HTTPException) as error:
                scanner.claim_live_scan("partner-id", 1)
            self.assertEqual(error.exception.status_code, 403)
