import asyncio
import unittest
from unittest.mock import patch
from google.api_core.exceptions import ResourceExhausted
from starlette.requests import Request
import main


class QuotaResponseTests(unittest.TestCase):
    def test_quota_response_sets_cooldown_and_retry_header(self):
        request = Request({"type": "http", "method": "GET", "path": "/settings/sarvam-key", "headers": []})
        with patch.object(main, "firestore_retry_at", 0.0):
            response = asyncio.run(main.firestore_quota_error(request, ResourceExhausted("quota")))
            self.assertEqual(response.status_code, 503)
            self.assertGreater(int(response.headers["Retry-After"]), 0)
            self.assertGreater(main.firestore_cooldown_remaining(), 0)
