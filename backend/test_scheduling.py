import unittest
from datetime import datetime, timedelta, timezone
from zoneinfo import ZoneInfo

from main import next_focus_slot


class SchedulingTests(unittest.TestCase):
    def setUp(self):
        self.tz = ZoneInfo("Asia/Kolkata")

    def local(self, day, hour, minute=0, second=0):
        return datetime(2026, 12, day, hour, minute, second, tzinfo=self.tz)

    def test_after_hours_moves_to_next_morning(self):
        result = next_focus_slot(self.local(25, 20), [], self.tz)
        self.assertEqual(result, self.local(26, 9).astimezone(timezone.utc))

    def test_overlapping_slots_are_skipped(self):
        result = next_focus_slot(self.local(25, 9), [self.local(25, 9)], self.tz)
        self.assertEqual(result, self.local(25, 9, 30).astimezone(timezone.utc))

    def test_late_slot_must_fit_working_hours(self):
        result = next_focus_slot(self.local(25, 17, 31), [], self.tz)
        self.assertEqual(result, self.local(26, 9).astimezone(timezone.utc))

    def test_rounds_up_without_returning_past_time(self):
        start = self.local(25, 10, 0, 1)
        result = next_focus_slot(start, [], self.tz)
        self.assertGreaterEqual(result, start)
        self.assertEqual(result, self.local(25, 10, 15).astimezone(timezone.utc))


if __name__ == "__main__":
    unittest.main()
