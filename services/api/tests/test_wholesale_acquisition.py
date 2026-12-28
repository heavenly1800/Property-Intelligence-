import unittest
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock, patch

from fastapi import FastAPI, HTTPException
from fastapi.testclient import TestClient

from app.infrastructure.database.wholesale_opportunity_repository import WholesaleOpportunityRepository
from app.routers import crm, wholesale_engine, wholesale_rentcast, wholesale_scanner_router
from app.schemas.wholesale_opportunity import SaveOpportunityInput, UpdateOpportunityInput
from app.services import wholesale_opportunity_service as service
from test_wholesale_valuation_v4 import listing, sale

REVIEW_ITEM = "Review comparable sales"


class SavedOpportunityListTest(unittest.TestCase):
    def test_list_uses_request_client_and_scopes_every_page(self):
        client = Mock()
        query = client.table.return_value.select.return_value
        ordered = query.eq.return_value.order.return_value.order.return_value
        ordered.range.return_value.execute.side_effect = [
            SimpleNamespace(data=[{"property_id": f"fixture-{index}"} for index in range(100)]),
            SimpleNamespace(data=[{"property_id": "last"}]),
        ]
        with patch("app.infrastructure.database.wholesale_opportunity_repository.request_supabase", return_value=client), \
                patch("app.infrastructure.database.wholesale_opportunity_repository.service_supabase") as service_client:
            self.assertEqual(len(WholesaleOpportunityRepository.list_summaries("org-a")), 101)
        self.assertEqual([call.args for call in query.eq.call_args_list],
                         [("organization_id", "org-a"), ("organization_id", "org-a")])
        self.assertEqual([call.args for call in ordered.range.call_args_list], [(0, 99), (100, 199)])
        self.assertIn("property:properties!inner(address,city,state,workflow_stage)",
                      client.table.return_value.select.call_args.args[0])
        self.assertIn("listing_last_seen_at:market_snapshot->row->>listing_last_seen_at", client.table.return_value.select.call_args.args[0])
        self.assertIn("original_listing_last_seen_at:original_listing->>listing_last_seen_at", client.table.return_value.select.call_args.args[0])
        service_client.table.assert_not_called()

    def test_list_requires_crm_read_and_uses_authorized_organization(self):
        app = FastAPI()
        app.include_router(wholesale_scanner_router.router)
        with TestClient(app) as client, patch.object(wholesale_scanner_router, "local_only"), \
                patch.object(wholesale_scanner_router, "require_permission") as permission, \
                patch.object(WholesaleOpportunityRepository, "list_summaries", return_value=[]) as listing:
            permission.side_effect = HTTPException(403, "Permission required")
            self.assertEqual(client.get("/wholesale-scanner/opportunities").status_code, 403)
            listing.assert_not_called()
            permission.side_effect = None
            permission.return_value = SimpleNamespace(organization_id="org-a")
            response = client.get("/wholesale-scanner/opportunities?organization_id=org-b")
            self.assertEqual(response.status_code, 200)
            self.assertEqual(response.json(), [])
            permission.assert_called_with("crm.read")
            listing.assert_called_once_with("org-a")


class WholesaleAcquisitionTest(unittest.TestCase):
    def setUp(self):
        self.subject = listing(
            city="Toledo", state="OH", zipCode="43601", yearBuilt=1968, isAuction=False,
            listingUrl="https://example.test/listing?authorization=fixture-secret",
            lastSeenDate="2026-12-09T13:00:00Z",
        )
        self.scanner_id = wholesale_engine.property_identity(
            self.subject, self.subject["formattedAddress"], wholesale_engine.coordinates(self.subject),
        )
        fetched = (datetime.now(timezone.utc) - timedelta(minutes=45)).isoformat()
        self.cache = {
            "listings/sale": {"payload": [self.subject], "fetched": fetched},
            "properties": {"payload": [sale(i, day=date.today()) for i in range(1, 6)], "fetched": fetched},
        }

    def request(self, **changes):
        return SaveOpportunityInput(scanner_id=self.scanner_id, city=" Toledo ", state="oh",
                                    assumptions={}, **changes)

    def test_save_reconstructs_provenance_and_calculates_draft_server_side(self):
        edited = {
            "asking_price": 1, "rehab_allowance": 45_000,
            "scenarios": {
                "central": {"resale_value": 240_000, "valuation_basis": "manual_assumption"},
                "conservative": {"resale_value": 99_999_999, "valuation_basis": "market_value_proxy"},
                "optimistic": {},
            },
        }
        with patch.object(WholesaleOpportunityRepository, "find_scanner", return_value=None) as existing, \
                patch.object(service, "market_cache", return_value=self.cache) as cache, \
                patch.object(WholesaleOpportunityRepository, "save", return_value={
                    "property_id": "PROP-WH-1", "created": True, "has_analysis": True,
                }) as save, patch.object(wholesale_rentcast, "build_opener") as provider, \
                patch.object(wholesale_rentcast, "service_supabase") as provider_db:
            result = service.save_opportunity(self.request(
                underwriting=edited, checklist=[REVIEW_ITEM, REVIEW_ITEM], note="<script>plain user note</script>",
                research={"Comparable sales": {"status":"Unverified","finding":"Review these comps","reference":"Fixture source"}}
            ), "org-a", "member-a")
        self.assertTrue(result["created"])
        existing.assert_called_once_with("org-a", self.scanner_id)
        cache.assert_called_once_with("Toledo", "OH", include_payload=True)
        provider.assert_not_called()
        provider_db.rpc.assert_not_called()

        payload = save.call_args.args[0]
        self.assertEqual(payload["p_organization_id"], "org-a")
        self.assertEqual(payload["p_actor_id"], "member-a")
        self.assertEqual(payload["p_provider_id"], self.subject["id"])
        self.assertEqual(payload["p_property"]["address"], self.subject["formattedAddress"])
        self.assertEqual(payload["p_property"]["year_built"], 1968)
        self.assertEqual(payload["p_property"]["listing_url"], "https://example.test/listing")
        self.assertEqual(payload["p_listing"]["source"], "RentCast")
        self.assertEqual(payload["p_listing"]["listing_last_seen_at"], "2026-12-09")
        self.assertNotIn("fixture-secret", str(payload))
        self.assertEqual(payload["p_market"]["cache_freshness"]["listings/sale"], self.cache["listings/sale"]["fetched"])
        self.assertEqual(len(payload["p_market"]["comparables"]), 5)
        self.assertEqual(payload["p_original"]["assumptions"]["scenarios"]["central"]["resale_value"], 200_000)
        self.assertEqual(payload["p_current"]["assumptions"]["asking_price"], 100_000)
        self.assertEqual(payload["p_current"]["assumptions"]["scenarios"]["central"]["resale_value"], 240_000)
        self.assertEqual(payload["p_current"]["assumptions"]["scenarios"]["conservative"]["resale_value"], 180_000)
        self.assertEqual(payload["p_current"]["results"]["scenarios"]["central"]["rehab_cost"], 45_000)
        self.assertIsNone(payload["p_current"]["results"]["verified_arv"])
        self.assertEqual(payload["p_checklist"], [REVIEW_ITEM])
        self.assertEqual(payload["p_current"]["research"]["Comparable sales"]["finding"], "Review these comps")
        self.assertNotIn("research", payload["p_original"])
        self.assertEqual(payload["p_note"], "<script>plain user note</script>")

    def test_duplicate_scanner_id_returns_existing_without_research_writes_or_cache(self):
        with patch.object(WholesaleOpportunityRepository, "find_scanner", return_value={"property_id": "A"}) as existing, \
                patch.object(service, "market_cache") as cache, patch.object(WholesaleOpportunityRepository, "save") as save:
            result = service.save_opportunity(self.request(), "org-a", "member-a")
        self.assertEqual(result, {"property_id": "A", "created": False, "has_analysis": True})
        existing.assert_called_once_with("org-a", self.scanner_id)
        cache.assert_not_called()
        save.assert_not_called()

    def test_normalized_existing_match_is_returned_without_silent_overwrite(self):
        outcome = {"property_id": "existing-manual", "created": False, "has_analysis": False}
        with patch.object(WholesaleOpportunityRepository, "find_scanner", return_value=None), \
                patch.object(service, "market_cache", return_value=self.cache), \
                patch.object(WholesaleOpportunityRepository, "save", return_value=outcome) as save:
            self.assertEqual(service.save_opportunity(self.request(note="new note"), "org-a", "member-a"), outcome)
        save.assert_called_once()

    def test_cache_miss_and_forged_identity_do_not_save_or_fetch_provider(self):
        with patch.object(WholesaleOpportunityRepository, "find_scanner", return_value=None), \
                patch.object(service, "market_cache", side_effect=[{}, self.cache]), \
                patch.object(WholesaleOpportunityRepository, "save") as save, \
                patch.object(wholesale_rentcast, "fetch") as live:
            with self.assertRaises(HTTPException) as miss:
                service.save_opportunity(self.request(), "org-a", "member-a")
            forged = self.request().model_copy(update={"scanner_id": "forged-id"})
            with self.assertRaises(HTTPException) as absent:
                service.save_opportunity(forged, "org-a", "member-a")
        self.assertEqual(miss.exception.status_code, 409)
        self.assertEqual(absent.exception.status_code, 404)
        save.assert_not_called()
        live.assert_not_called()

    def test_save_rejects_unknown_and_auction_terms_without_provider_calls(self):
        for auction_flag in (None, True):
            subject = {**self.subject}
            if auction_flag is None:
                subject.pop("isAuction")
            else:
                subject["isAuction"] = auction_flag
            cache = {**self.cache, "listings/sale": {**self.cache["listings/sale"], "payload": [subject]}}
            with patch.object(WholesaleOpportunityRepository, "find_scanner", return_value=None), \
                    patch.object(service, "market_cache", return_value=cache), \
                    patch.object(WholesaleOpportunityRepository, "save") as save, \
                    patch.object(wholesale_rentcast, "fetch") as live:
                with self.assertRaises(HTTPException) as rejected:
                    service.save_opportunity(self.request(), "org-a", "member-a")
                self.assertEqual(rejected.exception.status_code, 422)
                save.assert_not_called()
                live.assert_not_called()

    def test_save_rejects_known_unavailable_listing_without_provider_calls(self):
        import json
        from app.services.wholesale_listing_evidence import address_auction_key
        key = address_auction_key(self.subject["formattedAddress"])
        review = {key: {"status":"unavailable", "source":"https://example.test/removed", "observation":"Listing removed"}}
        with patch.dict("os.environ", {"WHOLESALE_LISTING_AVAILABILITY_REVIEWS":json.dumps(review)}), \
                patch.object(WholesaleOpportunityRepository, "find_scanner",return_value=None), \
                patch.object(service,"market_cache",return_value=self.cache), \
                patch.object(WholesaleOpportunityRepository,"save") as save, \
                patch.object(wholesale_rentcast,"fetch") as fetch:
            with self.assertRaises(HTTPException) as rejected:
                service.save_opportunity(self.request(),"org-a","member-a")
            self.assertEqual(rejected.exception.status_code,422)
            self.assertIn("unavailable",rejected.exception.detail)
            save.assert_not_called()
            fetch.assert_not_called()

    def test_update_preserves_original_snapshot_and_detects_version_conflicts(self):
        row, _ = wholesale_engine.analyze([self.subject], self.cache["properties"]["payload"], self.request().assumptions)
        baseline = service.initial_underwriting(row[0], self.request().assumptions)
        original = {"version": 2, "original_underwriting": service.snapshot(baseline)}
        central = baseline.scenarios.central.model_copy(update={"valuation_basis": "manual_assumption",
                                                                "resale_value": 230_000, "holding_savings": 500})
        draft = baseline.model_copy(update={"scenarios": baseline.scenarios.model_copy(update={"central": central})})
        request = UpdateOpportunityInput(expected_version=2, underwriting=draft, checklist=[REVIEW_ITEM])
        with patch.object(WholesaleOpportunityRepository, "get", return_value=original) as get, \
                patch.object(WholesaleOpportunityRepository, "update", side_effect=[{"version": 3}, None]) as update:
            self.assertEqual(service.update_opportunity("org-a", "member-a", "P", request), {"version": 3})
            get.assert_called_once_with("org-a", "P")
            self.assertEqual(update.call_args.args[:4], ("org-a", "member-a", "P", 2))
            changes, checklist = update.call_args.args[4:]
            self.assertEqual(changes["results"]["scenarios"]["central"]["resale_value"], 230_000)
            self.assertEqual(changes["results"]["scenarios"]["central"]["holding_savings_applied"], 500)
            self.assertEqual(original["original_underwriting"]["assumptions"]["scenarios"]["central"]["holding_savings"], 0)
            self.assertEqual(checklist, [REVIEW_ITEM])
            self.assertNotIn("original_underwriting", changes)
            with self.assertRaises(HTTPException) as conflict:
                service.update_opportunity("org-a", "member-a", "P", request)
            self.assertEqual(conflict.exception.status_code, 409)

    def test_routes_enforce_management_permissions_and_organization_scope(self):
        app = FastAPI()
        app.include_router(wholesale_scanner_router.router)
        current = SimpleNamespace(organization_id="org-b", user_id="member-b")

        def permission(name):
            if name != "crm.read":
                raise HTTPException(403, "Requires acquisitions manager")
            return current

        client = TestClient(app)
        with patch.dict("os.environ", {"PI_CLOUD_WHOLESALE_SCANNER": "1"}), \
                patch.object(wholesale_scanner_router, "require_permission", side_effect=permission), \
                patch.object(WholesaleOpportunityRepository, "get", side_effect=lambda org, _: (
                    {"property_id": "P", "version": 1} if org == "org-a" else None
                )) as get, patch.object(wholesale_scanner_router, "save_opportunity") as save:
            self.assertEqual(client.post("/wholesale-scanner/opportunities", json=self.request().model_dump(mode="json")).status_code, 403)
            self.assertEqual(client.get("/wholesale-scanner/opportunities/P").status_code, 404)
            get.assert_called_once_with("org-b", "P")
            current.organization_id = "org-a"
            self.assertEqual(client.get("/wholesale-scanner/opportunities/P").status_code, 200)
            save.assert_not_called()

    def test_research_note_read_and_write_require_permission_and_matching_organization(self):
        app = FastAPI()
        app.include_router(crm.router)
        client = TestClient(app)
        actor = SimpleNamespace(organization_id="org-b", can_write=False)

        def permission(name):
            if name == "crm.manage" and not actor.can_write:
                raise HTTPException(403, "CRM management required")
            return actor

        path = "/properties/P/notes"
        note = {"body": "Acquisition due diligence\nFull purchase price | Unverified"}
        with patch.object(crm, "require_permission", side_effect=permission) as permissions, \
                patch.object(crm.PropertyRepository, "get", return_value={"organization_id": "org-a"}), \
                patch.object(crm.CrmRepository, "list", return_value=[]) as list_notes, \
                patch.object(crm.CrmService, "create", return_value={"note_id": "fixture"}) as create_note:
            self.assertEqual(client.get(path).status_code, 404)
            self.assertEqual(client.post(path, json=note).status_code, 403)
            actor.can_write = True
            self.assertEqual(client.post(path, json=note).status_code, 404)
            list_notes.assert_not_called()
            create_note.assert_not_called()
            actor.organization_id = "org-a"
            self.assertEqual(client.get(path).status_code, 200)
            self.assertEqual(client.post(path, json=note).status_code, 200)
            list_notes.assert_called_once_with("notes", "P")
            self.assertEqual(create_note.call_args.args[:2], ("notes", "P"))
            self.assertEqual(create_note.call_args.args[2]["body"], note["body"])
            self.assertEqual([call.args[0] for call in permissions.call_args_list],
                             ["crm.read", "crm.manage", "crm.manage", "crm.read", "crm.manage"])

    def test_validation_rejects_client_results_unknown_checklist_and_live_flag(self):
        app = FastAPI()
        app.include_router(wholesale_scanner_router.router)
        client = TestClient(app)
        body = self.request().model_dump(mode="json")
        for addition in (
            {"allow_live": True}, {"market_snapshot": {}}, {"checklist": ["Verified ARV"]},
            {"assumptions": {"resale_rate": .99}}, {"scanner_id": "not-a-uuid"},
            {"organization_id": "other-org"}, {"actor_id": "other-user"},
        ):
            self.assertEqual(client.post("/wholesale-scanner/opportunities", json={**body, **addition}).status_code, 422)

    def test_repository_never_falls_back_to_an_unscoped_client(self):
        with self.assertRaisesRegex(RuntimeError, "Authenticated database context"):
            WholesaleOpportunityRepository.get("org-a", "P")
        table = Mock()
        query = table.select.return_value.eq.return_value.eq.return_value.limit.return_value
        query.execute.return_value.data = []
        with patch("app.infrastructure.database.wholesale_opportunity_repository.request_supabase",
                   return_value=SimpleNamespace(table=Mock(return_value=table))):
            self.assertIsNone(WholesaleOpportunityRepository.get("org-a", "P"))
        table.select.return_value.eq.assert_called_once_with("organization_id", "org-a")

    def test_write_repository_only_uses_scoped_rpc_arguments_on_backend_client(self):
        backend = Mock()
        backend.rpc.return_value.execute.return_value.data = [{"version": 2}]
        with patch("app.infrastructure.database.wholesale_opportunity_repository.service_supabase", backend), \
                patch("app.infrastructure.database.wholesale_opportunity_repository.request_supabase") as browser:
            self.assertEqual(WholesaleOpportunityRepository.update("org", "member", "P", 1, {"draft": True}, []),
                             {"version": 2})
            browser.assert_not_called()
        backend.rpc.assert_called_once_with("update_wholesale_underwriting", {
            "p_organization_id": "org", "p_actor_id": "member", "p_property_id": "P", "p_expected_version": 1,
            "p_current": {"draft": True}, "p_checklist": [],
        })

    def test_save_route_takes_actor_and_organization_only_from_verified_context(self):
        app = FastAPI()
        app.include_router(wholesale_scanner_router.router)
        current = SimpleNamespace(organization_id="org-b", user_id="member-b")
        with patch.dict("os.environ", {"PI_CLOUD_WHOLESALE_SCANNER": "1"}), \
                patch.object(wholesale_scanner_router, "require_permission", return_value=current) as permission, \
                patch.object(wholesale_scanner_router, "save_opportunity", return_value={"property_id": "P"}) as save:
            response = TestClient(app).post("/wholesale-scanner/opportunities", json=self.request().model_dump(mode="json"))
        self.assertEqual(response.status_code, 200)
        self.assertEqual([call.args for call in permission.call_args_list], [("property.create",), ("crm.manage",)])
        self.assertEqual(save.call_args.args[1:], ("org-b", "member-b"))

    def test_pipeline_stage_change_uses_authenticated_actor(self):
        app = FastAPI()
        app.include_router(crm.router)
        client = TestClient(app)
        with patch.object(crm, "require_permission", return_value=SimpleNamespace(user_id="member-a")) as permission, \
                patch.object(crm.CrmService, "change_stage", return_value={"current_stage": "QUALIFIED"}) as change:
            response = client.post("/properties/P/workflow/stage", json={
                "to_stage": "QUALIFIED", "reason": "Reviewed receipts", "changed_by": "untrusted",
            })
        self.assertEqual(response.status_code, 200)
        permission.assert_called_once_with("crm.manage")
        change.assert_called_once_with("P", "QUALIFIED", "Reviewed receipts", "member-a")

    def test_migration_preserves_tenant_keys_and_original_fields(self):
        sql = (Path(__file__).resolve().parents[3] / "database" / "migrations" /
               "025_add_wholesale_opportunities.sql").read_text(encoding="utf-8")
        for contract in (
            "FOREIGN KEY (organization_id, property_id)", "UNIQUE (organization_id, scanner_id)",
            "UNIQUE (organization_id, property_identity)", "ENABLE ROW LEVEL SECURITY",
            "organization_id = public.request_organization_id()", "public.require_wholesale_writer(p_organization_id, p_actor_id)",
            "SECURITY INVOKER", "pg_advisory_xact_lock", "public.wholesale_property_identity(p.address, p.city, p.state)",
            "FROM PUBLIC, anon, authenticated", "FOR SHARE", "opportunity.version = p_expected_version",
        ):
            self.assertIn(contract, sql)

class AvailabilitySavedTest(unittest.TestCase):
    def test_private_availability_applies_to_saved_summary_and_detail_without_mutation(self):
        import json
        record = {"address": "42 Fixture Ave, Example, OH 43611", "acquisition_evidence": {
            "auction_screen": {"status": "likely_non_auction", "source": "named contact", "observation": "Likely regular sale"}}}
        saved = {"market_snapshot": {"row": record}}
        summary = {"property": {"address": record["address"]}, "listing_verification": record["acquisition_evidence"]}
        review = {"42 fixture ave example oh 43611": {"status":"unavailable","source":"https://example.test/property","observation":"Listing removed"}}
        with patch.dict("os.environ", {"WHOLESALE_LISTING_AVAILABILITY_REVIEWS": json.dumps(review)}), \
                patch.object(WholesaleOpportunityRepository, "get", return_value=saved), \
                patch.object(WholesaleOpportunityRepository, "list_summaries", return_value=[summary]):
            self.assertEqual(service.get_opportunity("org", "id")["market_snapshot"]["row"]["acquisition_evidence"]["auction_screen"]["status"], "unavailable")
            self.assertEqual(service.list_opportunity_summaries("org")[0]["listing_verification"]["auction_screen"]["status"], "unavailable")
            self.assertEqual(record["acquisition_evidence"]["auction_screen"]["status"], "likely_non_auction")
