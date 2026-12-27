"""Offline workflow tests. No external email or model calls."""
import json
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch
from datetime import datetime, timedelta, timezone
from cryptography.fernet import Fernet
from fastapi import FastAPI
from fastapi.testclient import TestClient
from actor_storage import ActorStore, actor_collection, actor_document
from automation import create_automation_router


class AutomationTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        store = ActorStore(Path(self.tmp.name) / "test.sqlite3")
        self.uid = "local_test"
        self.box = Fernet(Fernet.generate_key())
        def user_ref(uid):
            return actor_document(store, uid, "users/" + uid)
        class Root:
            def collection(self, name):
                return actor_collection(store, "root", name)
        self.actions = []
        def completion(**kwargs):
            return SimpleNamespace(choices=[SimpleNamespace(message=SimpleNamespace(
                content=json.dumps({"actions": self.actions})))], usage=None)
        def sarvam(**kwargs):
            return SimpleNamespace(chat=SimpleNamespace(completions_v2=completion))
        router, self.tick = create_automation_router(lambda: self.uid, user_ref, lambda: Root(),
            sarvam, lambda: self.box, lambda *args: {})
        app = FastAPI()
        app.include_router(router)
        self.client = TestClient(app)
    def tearDown(self):
        self.client.close()
        self.tmp.cleanup()
    def plan(self, actions, goal="Create the requested report"):
        self.actions = actions
        response = self.client.post("/automation/plan", json={"goal": goal})
        self.assertEqual(response.status_code, 200, response.text)
        return response.json()
    def test_document_and_email_approval(self):
        job = self.plan([{"kind": "create_document", "name": "report.md", "content": "# Report"},
                         {"kind": "send_email", "to": "person@example.com", "subject": "Report", "content": "Report ready"}],
                        "Create a report and email person@example.com")
        route = "/automation/jobs/" + job["id"]
        response = self.client.post(route + "/start", json={})
        self.assertEqual(response.json()["status"], "awaiting_approval")
        self.assertEqual(self.client.get(route + "/document/0").text, "# Report")
        self.assertEqual(self.client.post(route + "/approve/1").json()["status"], "failed")
    def test_email_draft_never_sends(self):
        job = self.plan([{"kind": "send_email", "to": "person@example.com", "subject": "Hi", "content": "Hello"}],
                        "Draft email to person@example.com")
        route = "/automation/jobs/" + job["id"]
        with patch("automation.smtplib.SMTP_SSL") as smtp:
            self.assertEqual(self.client.post(route + "/start", json={
                "email_mode": "draft", "scheduled_at": (datetime.now(timezone.utc) + timedelta(hours=1)).isoformat()
            }).status_code, 422)
            self.assertEqual(self.client.post(route + "/start", json={"email_mode": "draft"}).json()["status"], "awaiting_approval")
            result = self.client.post(route + "/approve/0").json()
            self.assertEqual(result["status"], "completed")
            self.assertEqual(result["email_mode"], "draft")
            self.assertIn("press Send", result["actions"][0]["result"])
            smtp.assert_not_called()

    def test_desktop_approval_and_result(self):
        job = self.plan([{"kind": "open_url", "url": "https://example.com"}])
        route = "/automation/jobs/" + job["id"]
        self.assertEqual(self.client.post(route + "/start", json={}).json()["status"], "awaiting_approval")
        self.assertEqual(self.client.post(route + "/approve/0").json()["status"], "waiting_device")
        # Pairing is intentionally unavailable for local accounts.
        self.assertEqual(self.client.post("/automation/device-key").status_code, 503)
        self.assertEqual(self.client.post(route + "/cancel").status_code, 200)
    def test_paired_device_handoff(self):
        self.uid = "firebase_test"
        token = self.client.post("/automation/device-key").json()["token"]
        headers = {"Authorization": "Bearer " + token}
        job = self.plan([{"kind": "write_file", "name": "notes.txt", "content": "Notes"}])
        route = "/automation/jobs/" + job["id"]
        self.assertEqual(self.client.post(route + "/start", json={"approved_actions": [0]}).json()["status"], "waiting_device")
        claim = self.client.post("/automation/device/claim", headers=headers).json()
        self.assertEqual(claim["job_id"], job["id"])
        result = self.client.post("/automation/device/result", headers=headers, json={
            "job_id": job["id"], "index": 0, "claim": claim["claim"], "success": True, "detail": "Verified file"})
        self.assertEqual(result.status_code, 200)
        self.assertEqual(self.client.get("/automation/jobs").json()[0]["status"], "completed")
        self.client.delete("/automation/device-key")
        self.assertEqual(self.client.post("/automation/device/claim", headers=headers).status_code, 401)

    def test_scheduled_document(self):
        self.uid = "firebase_test"
        job = self.plan([{"kind": "create_document", "name": "report.md", "content": "Report"}])
        due = datetime.now(timezone.utc) + timedelta(hours=1)
        route = "/automation/jobs/" + job["id"]
        self.assertEqual(self.client.post(route + "/start", json={"scheduled_at": due.isoformat()}).json()["status"], "scheduled")
        self.tick(self.uid)
        self.assertEqual(self.client.get("/automation/jobs").json()[0]["status"], "scheduled")
        with patch("automation.stamp", return_value=due + timedelta(seconds=1)):
            self.tick(self.uid)
        self.assertEqual(self.client.get("/automation/jobs").json()[0]["status"], "completed")

    def test_recipient_and_file_validation(self):
        self.actions = [{"kind": "send_email", "to": "other@example.com", "subject": "Hi", "content": "Hello"}]
        self.assertEqual(self.client.post("/automation/plan", json={"goal": "Email person@example.com"}).status_code, 422)
        self.actions = [{"kind": "write_file", "name": "../file.txt", "content": "Hello"}]
        self.assertEqual(self.client.post("/automation/plan", json={"goal": "Create a file"}).status_code, 422)
    def test_advance_only_after_approval(self):
        job = self.plan([{"kind": "send_email", "to": "person@example.com", "subject": "Hi", "content": "Hello"}],
                        "Send email to person@example.com")
        route = "/automation/jobs/" + job["id"]
        with patch("automation.smtplib.SMTP_SSL") as smtp:
            self.client.put("/automation/mail", json={"provider": "gmail", "address": "me@example.com", "password": "app-password"})
            self.assertEqual(self.client.post(route + "/start", json={}).json()["status"], "awaiting_approval")
            smtp.assert_not_called()
            self.assertEqual(self.client.post(route + "/approve/0").json()["status"], "completed")
            smtp.assert_called_once()
            self.assertEqual(self.client.post(route + "/approve/0").status_code, 409)


if __name__ == "__main__":
    unittest.main()

