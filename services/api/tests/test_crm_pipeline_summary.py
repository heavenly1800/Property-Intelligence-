from datetime import datetime, timezone
from types import SimpleNamespace
import unittest
from unittest.mock import patch
from fastapi import HTTPException
from fastapi.testclient import TestClient
from app.main import app
from app.services.crm_pipeline_summary import summarize_follow_ups, task_due

NOW = datetime(2027, 1, 2, 12, tzinfo=timezone.utc)
ORG = "organization-a"


class PipelineSummaryTest(unittest.TestCase):
    def test_chronological_timezone_sort_and_counts(self):
        rows = [
            {"task_id": "late", "status": "open", "due_at": "2027-01-02T08:00:00-08:00", "title": "later"},
            {"task_id": "early", "status": "open", "due_at": "2027-01-02T13:00:00+03:00", "title": "earliest", "description": "do not include"},
            {"task_id": "naive", "status": "open", "due_at": "2027-01-02T11:30:00", "title": "bad date"},
            {"task_id": "none", "status": "open", "due_at": None, "title": "missing date"},
            {"task_id": "closed", "status": "completed", "due_at": "2027-01-01T10:00:00Z"},
            {"task_id": "cancelled", "status": "cancelled", "due_at": "2027-01-01T10:00:00Z"},
        ]
        summary = summarize_follow_ups(rows, NOW, True)
        self.assertEqual(summary, {"next_follow_up": "2027-01-02T10:00:00+00:00", "has_overdue": True,
                                   "open_task_count": 4, "undated_task_count": 2, "next_task_title": "earliest"})
        self.assertNotIn("next_task_title", summarize_follow_ups(rows, NOW, False))
        self.assertIsNone(task_due("2027-01-02T11:30:00"))
        self.assertIsNone(task_due("2027-02-30T11:30:00Z"))

    def test_missing_due_vs_no_open_task(self):
        self.assertEqual(summarize_follow_ups([], NOW), {"next_follow_up": None,"has_overdue": False,"open_task_count": 0,"undated_task_count": 0})
        active = summarize_follow_ups([{"task_id":"a","status":"open","title":"manual review"}], NOW, True)
        self.assertEqual(active["open_task_count"], 1)
        self.assertEqual(active["undated_task_count"], 1)
        self.assertEqual(active["next_task_title"], "manual review")
        self.assertFalse(active["has_overdue"])
        self.assertIsNone(active["next_follow_up"])

    def test_dashboard_route_tenant_and_role_boundary(self):
        properties=[{"property_id":"p1","organization_id":ORG,"workflow_stage":"RESEARCH"},
                    {"property_id":"p2","organization_id":"other","workflow_stage":"CONTACTED"}]
        tasks=[{"property_id":"p1","organization_id":ORG,"task_id":"own","status":"open","title":"Manager-only task", "description":"private message", "contact_id":"private contact", "due_at":"2027-01-02T12:00:00Z"},
               {"property_id":"p1","organization_id":"other","task_id":"other","status":"open","title":"Other organization secret", "due_at":"2026-01-01T12:00:00Z"},
               {"property_id":"p2","organization_id":"other","task_id":"other-2","title":"Other organization secret", "status":"open"},
               {"property_id":"unknown","organization_id":ORG,"task_id":"orphan","status":"open","title":"Orphan secret"}]
        contacts=[{"property_id":"p1","organization_id":"other","is_primary":True,"first_name":"Other organization secret"}]
        for is_manager in [False,True]:
            with patch("app.routers.crm.require_permission", return_value=SimpleNamespace(organization_id=ORG)) as auth,\
                 patch("app.routers.crm.has_permission", return_value=is_manager) as permission,\
                 patch("app.routers.crm.PropertyRepository.get_all", return_value=properties),\
                 patch("app.routers.crm.CrmRepository.all", side_effect=[tasks,contacts]),\
                 patch("app.routers.crm.CrmRepository.create") as create,\
                 patch("app.routers.crm.CrmRepository.update") as update:
                response=TestClient(app).get("/crm/dashboard")
                self.assertEqual(response.status_code,200,response.text)
                data=response.json();summary=data["property_summaries"]
                self.assertEqual(set(summary),{"p1"})
                self.assertEqual(summary["p1"]["open_task_count"],1)
                self.assertEqual(data["follow_ups_needed"],1)
                self.assertEqual("next_task_title" in summary["p1"],is_manager)
                if is_manager:self.assertEqual(summary["p1"]["next_task_title"],"Manager-only task")
                for forbidden in ("Other organization secret","Orphan secret","private message","private contact"):
                    self.assertNotIn(forbidden,response.text)
                if not is_manager:self.assertNotIn("Manager-only task",response.text)
                auth.assert_called_once_with("crm.read");permission.assert_called_once_with("crm.manage")
                create.assert_not_called();update.assert_not_called()

    def test_dashboard_requires_read_permission_before_repository_access(self):
        with patch("app.routers.crm.require_permission", side_effect=HTTPException(403,"denied")),\
             patch("app.routers.crm.PropertyRepository.get_all") as read:
            self.assertEqual(TestClient(app).get("/crm/dashboard").status_code,403)
            read.assert_not_called()
