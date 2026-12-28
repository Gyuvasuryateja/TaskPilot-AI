import os
import unittest
from unittest.mock import patch
from google.api_core.exceptions import ResourceExhausted
import main
import run_scheduler


class SchedulerModeTests(unittest.TestCase):
    def test_render_uses_external_scheduler_when_firebase_is_configured(self):
        with patch.dict(os.environ, {"RENDER": "true", "FIREBASE_PROJECT_ID": "example"}, clear=True):
            self.assertTrue(main.external_scheduler_enabled())

    def test_local_default_remains_internal(self):
        with patch.dict(os.environ, {}, clear=True):
            self.assertFalse(main.external_scheduler_enabled())

    def test_quota_failure_is_reported_as_failure(self):
        with patch.object(run_scheduler, "schedule_all", side_effect=ResourceExhausted("quota")):
            self.assertEqual(run_scheduler.run(), 1)
