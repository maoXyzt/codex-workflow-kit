import importlib.util
import io
import json
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch


MODULE_PATH = (
    Path(__file__).parents[1]
    / "modules"
    / "hook-goal-bark"
    / "goal_bark.py"
)
SPEC = importlib.util.spec_from_file_location("goal_bark", MODULE_PATH)
goal_bark = importlib.util.module_from_spec(SPEC)
assert SPEC.loader is not None
SPEC.loader.exec_module(goal_bark)


class GoalBarkTest(unittest.TestCase):
    def event(self, status="complete"):
        return {
            "hook_event_name": "PostToolUse",
            "tool_name": "update_goal",
            "cwd": "/work/private-project",
            "tool_response": {"goal": {"status": status}},
        }

    def test_terminal_status_uses_successful_response(self):
        self.assertEqual(goal_bark.terminal_status(self.event()), "complete")
        self.assertEqual(
            goal_bark.terminal_status(self.event("blocked")), "blocked"
        )
        failed = self.event()
        failed["tool_response"] = {"error": "update rejected"}
        failed["tool_input"] = {"status": "complete"}
        self.assertIsNone(goal_bark.terminal_status(failed))

    def test_terminal_status_ignores_other_events(self):
        event = self.event()
        event["tool_name"] = "exec_command"
        self.assertIsNone(goal_bark.terminal_status(event))
        event = self.event("active")
        self.assertIsNone(goal_bark.terminal_status(event))

    def test_notification_contains_only_project_name_and_state(self):
        title, body = goal_bark.notification("private-project", "blocked")
        self.assertEqual(title, "Codex 工作流")
        self.assertEqual(body, "private-project：Goal 需要你介入")
        self.assertNotIn("/work/", body)

    @patch.object(goal_bark, "urlopen")
    def test_send_push_uses_official_json_endpoint(self, mocked_urlopen):
        response = mocked_urlopen.return_value.__enter__.return_value
        response.status = 200
        goal_bark.send_push("secret-key", "title", "body")
        request = mocked_urlopen.call_args.args[0]
        payload = json.loads(request.data)
        self.assertEqual(request.full_url, "https://api.day.app/push")
        self.assertEqual(payload["device_key"], "secret-key")
        self.assertEqual(mocked_urlopen.call_args.kwargs["timeout"], 3)

    def test_runtime_failure_is_fail_open_and_sanitized(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            config = root / "config.json"
            log = root / "hook.log"
            config.write_text(
                json.dumps(
                    {"version": 1, "bark": {"deviceKey": "secret-key"}}
                ),
                encoding="utf-8",
            )
            stdin = io.StringIO(json.dumps(self.event()))
            with (
                patch.object(sys, "stdin", stdin),
                patch.object(
                    goal_bark,
                    "send_push",
                    side_effect=RuntimeError(
                        "https://api.day.app/push secret-key"
                    ),
                ),
            ):
                self.assertEqual(goal_bark.run_hook(config, log), 0)
            content = log.read_text(encoding="utf-8")
            self.assertIn("error=RuntimeError", content)
            self.assertNotIn("secret-key", content)
            self.assertEqual(log.stat().st_mode & 0o777, 0o600)


if __name__ == "__main__":
    unittest.main()
