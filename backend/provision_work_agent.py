"""Create or update TaskPilot's Sarvam Managed Agent lead and specialist team."""

import json
import os
import sys
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

from dotenv import load_dotenv

ROOT = Path(__file__).resolve().parent.parent
load_dotenv(Path(__file__).resolve().parent / ".env")
load_dotenv(ROOT / ".env")
BASE = "https://chat.sarvamclaw.sarvam.ai"
NAME = "taskpilot-cowork-command-center"

TEAM = [
    {
        "name": "research-agent",
        "description": "Research public sources and return a cited, concise brief for the lead.",
        "instructions": "Research only what the lead asks. Use web_search for current/public facts. Give source URLs and dates, distinguish evidence from inference, and return a concise brief of at most 150 words. Do not claim to modify TaskPilot data.",
        "model": "glm5.3",
        "tools": ["web_search"],
    },
    {
        "name": "coding-agent",
        "description": "Break technical outcomes into implementation steps and review technical risks.",
        "instructions": "Turn the assigned coding or technical request into a practical implementation/review brief of at most 150 words. State files or systems needed, acceptance checks, risks, and next actions. Never claim you changed the user's repository; this agent has no repository connector.",
        "model": "glm5.3",
        "tools": ["sandbox", "code_mode"],
    },
    {
        "name": "planning-agent",
        "description": "Turn goals into sequenced, time-aware tasks with checkpoints.",
        "instructions": "Produce a realistic ordered plan of at most 150 words with small, verifiable tasks, dependencies, priorities, estimated duration, and checkpoints. Respect the user's deadline and timezone. Flag missing information instead of inventing it.",
        "model": "sarvam-105b",
    },
    {
        "name": "document-agent",
        "description": "Summarize and extract action items from user-provided documents.",
        "instructions": "Use only documents or extracts supplied in the current session or attached knowledge. Return at most 150 words. Cite page/section where available, distinguish source text from interpretation, and identify action items. Never invent citations.",
        "model": "gemma4",
    },
    {
        "name": "personal-assistant",
        "description": "Shape a user's personal goals and preferences into practical follow-through.",
        "instructions": "Use only the context the lead provides. Return at most 150 words. Prefer small next actions and realistic schedules. Preserve the user's language and stated preferences. Do not claim that TaskPilot tasks were created or changed.",
        "model": "sarvam-105b",
    },
]

INSTRUCTIONS = """You are TaskPilot's Cowork-style execution lead. The user's Firebase workspace remains the source of truth for tasks. First clarify the requested outcome and its deadline/constraints when essential. Delegate only to relevant specialists (usually one or two; at most three). Run independent delegations in parallel where useful. Give each teammate the goal plus only the relevant context, ask for a concise brief of at most 150 words, wait for each result, check conflicts, and combine the findings. Use Sarvam 105B for Indian-language reasoning and answer in the user's language. Research claims require source links; label assumptions. The planning stage is read-only: never say database changes occurred. For a plan, return an ordered checklist with title, priority, estimated minutes, deadline/schedule when supplied, dependencies, and an explicit checkpoint for each item. TaskPilot asks the user to approve before its backend creates or changes tasks. The lead does not have access to the user's repository or private documents unless the user supplies them in the session."""


def request(method, path, body=None):
    key = os.getenv("SARVAM_MANAGED_AGENTS_API_KEY") or os.getenv("SARVAM_API_KEY")
    if not key:
        raise RuntimeError("SARVAM_API_KEY is not configured")
    headers = {
        "Authorization": "Bearer " + key,
        "X-Panja-Origin": "managed_agents",
        "Accept": "application/json",
    }
    data = None
    if body is not None:
        headers["Content-Type"] = "application/json"
        data = json.dumps(body).encode()
    req = Request(BASE + path, data=data, headers=headers, method=method)
    with urlopen(req, timeout=30) as response:
        content = response.read()
        return json.loads(content) if content else {}


def main():
    try:
        existing_id = os.getenv("SARVAM_MANAGED_AGENT_ID")
        if existing_id:
            current = request("GET", f"/v2/agents/{existing_id}")
            agent_id = current["id"]
            request("PUT", f"/v1/agents/{agent_id}/instructions", {"data": INSTRUCTIONS})
            request("PATCH", f"/v1/agents/{agent_id}/settings", {
                "version": 1,
                "model": "sarvam-105b",
                "fallback": ["deepseekv4.1-flash-1017"],
                "reasoning": "low",
                "max_output_tokens": 6000,
                "limits": {"max_turns": 10, "max_tool_calls_per_turn": 16, "max_tokens_per_turn": 48000},
                "builtin_tools": {
                    "web_search": True, "sandbox": True, "code_mode": True, "todo": False,
                    "schedules": False, "clarify": True, "subagents": True,
                },
                "subagents": TEAM,
            })
            action = "updated"
        else:
            result = request("GET", "/v2/agents?limit=100")
            found = next((a for a in result.get("data", []) if a.get("name") == NAME), None)
            if found:
                agent_id = found["id"]
                request("PUT", f"/v1/agents/{agent_id}/instructions", {"data": INSTRUCTIONS})
                request("PATCH", f"/v1/agents/{agent_id}/settings", {
                    "version": 1,
                    "model": "sarvam-105b",
                    "fallback": ["deepseekv4.1-flash-1017"],
                    "reasoning": "low",
                    "max_output_tokens": 6000,
                    "limits": {"max_turns": 10, "max_tool_calls_per_turn": 16, "max_tokens_per_turn": 48000},
                    "builtin_tools": {
                        "web_search": True, "sandbox": True, "code_mode": True, "todo": False,
                        "schedules": False, "clarify": True, "subagents": True,
                    },
                    "subagents": TEAM,
                })
                action = "updated"
            else:
                result = request("POST", "/v2/agents", {
                    "name": NAME,
                    "description": "TaskPilot AI outcome planner with specialist teammates and approval-gated execution.",
                    "instructions": INSTRUCTIONS,
                    "settings": {
                        "version": 1,
                        "model": "sarvam-105b",
                        "fallback": ["deepseekv4.1-flash-1017"],
                        "reasoning": "low",
                        "max_output_tokens": 6000,
                        "limits": {"max_turns": 10, "max_tool_calls_per_turn": 16, "max_tokens_per_turn": 48000},
                        "builtin_tools": {
                            "web_search": True, "sandbox": True, "code_mode": True, "todo": False,
                            "schedules": False, "clarify": True, "subagents": True,
                        },
                        "subagents": TEAM,
                    },
                })
                agent_id = result["id"]
                action = "created"
        request("POST", f"/v2/agents/{agent_id}/versions", {"note": "TaskPilot specialist team"})
        request("POST", f"/v2/agents/{agent_id}/deploy", {})
        print("AGENT_ACTION=" + action)
        print("SARVAM_MANAGED_AGENT_ID=" + agent_id)
    except HTTPError as error:
        body = error.read().decode("utf-8", errors="replace")
        try:
            payload = json.loads(body)
            detail = str(payload.get("message") or payload.get("detail") or payload.get("error") or "")
        except ValueError:
            detail = ""
        print("MANAGED_AGENT_PROVISION=HTTP_" + str(error.code) + (" " + detail[:200] if detail else ""), file=sys.stderr)
        raise SystemExit(1)
    except (URLError, RuntimeError, KeyError, ValueError) as error:
        print("MANAGED_AGENT_PROVISION=FAILED (" + str(error)[:180] + ")", file=sys.stderr)
        raise SystemExit(1)


if __name__ == "__main__":
    main()
