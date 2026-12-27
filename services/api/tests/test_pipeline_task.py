import unittest
from datetime import datetime, timezone, timedelta
from types import SimpleNamespace
from unittest.mock import patch, Mock
from pydantic import ValidationError
from fastapi import HTTPException
from app.schemas.pipeline_task import PipelineTaskInput
from app.services.pipeline_task_service import create_pipeline_task
from app.services.notification_service import NotificationService

USER="25a9f63a-969e-44f0-8707-17504280677d"
ORG="organization-a"

class PipelineTaskTest(unittest.TestCase):
    def request(self, assigned=USER):
        return PipelineTaskInput(title="Check deal",due_at="2027-01-02T12:00:00Z",reminder_at="2027-01-01T12:00:00Z",assigned_to=assigned)

    def test_invalid_due_or_reminder(self):
        for value in ("2027-01-02T12:00:00Z","2027-01-03T12:00:00Z"):
            with self.assertRaises(ValidationError):
                PipelineTaskInput(title="Check",due_at="2027-01-02T12:00:00Z",reminder_at=value)
        with self.assertRaises(ValidationError):
            PipelineTaskInput(title="Check",due_at="2027-01-02T12:00")
        with self.assertRaises(ValidationError):
            PipelineTaskInput(title="  ",due_at="2027-01-02T12:00Z")

    @patch("app.services.pipeline_task_service.CrmService.create")
    @patch("app.services.pipeline_task_service.PropertyRepository.get",return_value={"organization_id":ORG})
    @patch("app.services.pipeline_task_service.require_permission",return_value=SimpleNamespace(organization_id=ORG))
    @patch("app.services.pipeline_task_service.service_supabase")
    def test_active_eligible_member_only(self,db,permission,prop,create):
        query=db.table.return_value.select.return_value
        query.eq.return_value=query
        for role in ("viewer","analyst","owner"):
            query.execute.return_value.data=[{"user_id":USER,"status":"active","role":role}]
            if role!="owner":
                with self.assertRaises(HTTPException) as caught:create_pipeline_task("property",self.request())
                self.assertEqual(caught.exception.status_code,422)
                create.assert_not_called()
            else:
                create_pipeline_task("property",self.request())
                self.assertEqual(create.call_args.args[2]["assigned_to"],USER)
                self.assertEqual(create.call_args.args[2]["status"],"open")
        permission.assert_called_with("crm.manage")

    @patch("app.services.pipeline_task_service.CrmService.create")
    @patch("app.services.pipeline_task_service.PropertyRepository.get",return_value={"organization_id":"other"})
    @patch("app.services.pipeline_task_service.require_permission",return_value=SimpleNamespace(organization_id=ORG))
    def test_wrong_organization_rejected(self,permission,prop,create):
        with self.assertRaises(HTTPException) as caught:create_pipeline_task("property",self.request(None))
        self.assertEqual(caught.exception.status_code,404)
        create.assert_not_called()

    def test_reminder_only_in_existing_scan_and_not_for_completed_or_due(self):
        now=datetime(2027,1,1,12,tzinfo=timezone.utc)
        task={"task_id":"t","title":"Call seller","due_at":(now+timedelta(days=10)).isoformat(),"reminder_at":now.isoformat(),"status":"open"}
        prop={"property_id":"p","workflow_stage":"CONTACTED"}
        def reminders(task,now):
            return [x for x in NotificationService.evaluate(prop,[task],[],[],[],[],now) if x["notification_type"]=="custom"]
        self.assertEqual(len(reminders(task,now)),1)
        self.assertEqual(reminders(task,now)[0]["metadata"]["reminder_at"],now.isoformat())
        self.assertEqual(reminders({**task,"status":"completed"},now),[])
        self.assertEqual(reminders(task,now-timedelta(minutes=1)),[])
        self.assertEqual(reminders(task,now+timedelta(days=11)),[])

    def test_pipeline_entrypoint_validates_request_without_real_mutation(self):
        from fastapi.testclient import TestClient
        from app.main import app
        with patch("app.routers.crm.create_pipeline_task",return_value={"task_id":"fixture","title":"Check deal"}) as create:
            client=TestClient(app)
            response=client.post("/properties/fixture/pipeline/tasks",json=self.request().model_dump(mode="json"))
            self.assertEqual(response.status_code,200,response.text)
            self.assertEqual(response.json()["task_id"],"fixture")
            self.assertEqual(create.call_args.args[0],"fixture")
            create.reset_mock()
            response=client.post("/properties/fixture/pipeline/tasks",json={"title":"No date"})
            self.assertEqual(response.status_code,422)
            create.assert_not_called()
