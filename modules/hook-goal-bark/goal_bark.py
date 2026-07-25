#!/usr/bin/env python3
"""Send low-noise Codex Goal terminal-state notifications through Bark."""

from __future__ import annotations

import argparse
import json
import os
import sys
from datetime import datetime, timezone
from pathlib import Path
from typing import Any
from urllib.request import Request, urlopen

BARK_ENDPOINT = "https://api.day.app/push"
TERMINAL_STATES = {"complete", "blocked"}


def parse_tool_response(value: Any) -> dict[str, Any] | None:
    if isinstance(value, dict):
        return value
    if isinstance(value, str):
        try:
            parsed = json.loads(value)
        except json.JSONDecodeError:
            return None
        return parsed if isinstance(parsed, dict) else None
    return None


def terminal_status(event: dict[str, Any]) -> str | None:
    if event.get("hook_event_name") != "PostToolUse":
        return None
    if event.get("tool_name") != "update_goal":
        return None
    response = parse_tool_response(event.get("tool_response"))
    goal = response.get("goal") if response else None
    status = goal.get("status") if isinstance(goal, dict) else None
    return status if status in TERMINAL_STATES else None


def notification(project: str, status: str) -> tuple[str, str]:
    if status == "complete":
        return "Codex 工作流", f"{project}：Goal 已完成"
    return "Codex 工作流", f"{project}：Goal 需要你介入"


def send_push(device_key: str, title: str, body: str) -> None:
    payload = json.dumps(
        {
            "device_key": device_key,
            "title": title,
            "body": body,
            "group": "Codex",
        }
    ).encode("utf-8")
    request = Request(
        BARK_ENDPOINT,
        data=payload,
        headers={"Content-Type": "application/json; charset=utf-8"},
        method="POST",
    )
    with urlopen(request, timeout=3) as response:
        if not 200 <= response.status < 300:
            raise RuntimeError(f"unexpected HTTP status {response.status}")


def read_device_key(config_path: Path) -> str:
    with config_path.open(encoding="utf-8") as handle:
        config = json.load(handle)
    key = config.get("bark", {}).get("deviceKey")
    if not isinstance(key, str) or not key:
        raise ValueError("missing Bark device key")
    return key


def append_log(log_path: Path, event: str, error: BaseException) -> None:
    try:
        log_path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
        timestamp = datetime.now(timezone.utc).isoformat()
        with log_path.open("a", encoding="utf-8") as handle:
            handle.write(
                f"{timestamp} event={event} error={type(error).__name__}\n"
            )
        os.chmod(log_path, 0o600)
    except OSError:
        pass


def project_name(event: dict[str, Any]) -> str:
    cwd = event.get("cwd")
    if not isinstance(cwd, str) or not cwd:
        return "unknown-project"
    name = Path(cwd).name
    return name or "unknown-project"


def run_hook(config_path: Path, log_path: Path) -> int:
    try:
        event = json.load(sys.stdin)
        if not isinstance(event, dict):
            return 0
        status = terminal_status(event)
        if status is None:
            return 0
        title, body = notification(project_name(event), status)
        send_push(read_device_key(config_path), title, body)
    except BaseException as error:
        append_log(log_path, "notification_failed", error)
    return 0


def send_test(config_path: Path, log_path: Path) -> int:
    try:
        send_push(
            read_device_key(config_path),
            "Codex 工作流",
            "codex-workflow-kit：测试通知",
        )
        return 0
    except BaseException as error:
        append_log(log_path, "test_notification_failed", error)
        return 1


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--config", required=True, type=Path)
    parser.add_argument("--log", required=True, type=Path)
    parser.add_argument("--send-test", action="store_true")
    args = parser.parse_args()
    if args.send_test:
        return send_test(args.config, args.log)
    return run_hook(args.config, args.log)


if __name__ == "__main__":
    raise SystemExit(main())
