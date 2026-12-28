import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from starlette.requests import Request
from fastapi import HTTPException
import main
from actor_storage import ActorStore


class GuestTrialTests(unittest.TestCase):
    def test_usage_persists_and_reset_does_not_replenish(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "trial.sqlite3"
            store = ActorStore(path)
            uid = "guest_0123456789abcdef"
            self.assertEqual(store.guest_usage_seconds(uid), 0)
            store.add_guest_usage(uid, 5, main.GUEST_TRIAL_SECONDS)
            store.clear_guest(uid.removeprefix("guest_"))
            self.assertEqual(ActorStore(path).guest_usage_seconds(uid), 5)

    def test_expired_guest_cannot_continue(self):
        with tempfile.TemporaryDirectory() as directory:
            store = ActorStore(Path(directory) / "trial.sqlite3")
            uid = "guest_0123456789abcdef"
            for _ in range(60):
                store.add_guest_usage(uid, 5, main.GUEST_TRIAL_SECONDS)
            request = Request({"type": "http", "method": "GET", "path": "/tasks", "headers": []})
            with patch.object(main, "actor_store", store):
                with self.assertRaises(HTTPException) as result:
                    main.user(request, authorization="", guest_id="0123456789abcdef")
                self.assertEqual(result.exception.status_code, 403)

    def test_usage_increment_is_bounded(self):
        with tempfile.TemporaryDirectory() as directory:
            store = ActorStore(Path(directory) / "trial.sqlite3")
            self.assertEqual(store.add_guest_usage("guest_test", 100, 300), 5)
            self.assertEqual(store.add_guest_usage("guest_test", -100, 300), 5)
