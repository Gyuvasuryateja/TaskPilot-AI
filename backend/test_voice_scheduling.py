import json
import unittest
from types import SimpleNamespace
from unittest.mock import MagicMock, patch

import main


def completion(name=None, arguments=None, content="Please specify a time."):
    calls = [] if not name else [SimpleNamespace(
        id="call-1", function=SimpleNamespace(name=name, arguments=json.dumps(arguments))
    )]
    return SimpleNamespace(choices=[SimpleNamespace(
        message=SimpleNamespace(content=content, tool_calls=calls)
    )], usage=None)


class SpokenScheduleTests(unittest.TestCase):
    def run_agent(self, first):
        client = MagicMock()
        client.chat.completions_v2.side_effect = [first, completion()]
        collection = MagicMock()
        collection.where.return_value.stream.return_value = []
        with patch.object(main, "sarvam", return_value=client), \
             patch.object(main, "tasks", return_value=collection), \
             patch.object(main, "save_task", return_value="task-1") as save, \
             patch.object(main, "record_model_usage", return_value={}):
            result = main.agent(main.AgentInput(
                message="Schedule study tomorrow at 5 PM",
                timezone="Asia/Kolkata", response_language="en-IN", require_scheduled=True
            ), uid="test-user")
        return result, save

    def test_spoken_schedule_saves_requested_time(self):
        result, save = self.run_agent(completion("create_task", {
            "title": "Study", "scheduled": "2026-12-28T17:00:00+05:30", "steps": []
        }))
        self.assertEqual(result["actions"][0]["id"], "task-1")
        self.assertEqual(save.call_args.args[1].scheduled, "2026-12-28T17:00:00+05:30")

    def test_missing_time_does_not_save(self):
        result, save = self.run_agent(completion("create_task", {"title": "Study", "steps": []}))
        save.assert_not_called()
        self.assertEqual(result["actions"], [])


if __name__ == "__main__":
    unittest.main()
