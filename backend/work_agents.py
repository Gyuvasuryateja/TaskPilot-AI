"""TaskPilot work runs backed by Sarvam Managed Agents."""

import json
import logging
import os
import re
import time
import uuid
from datetime import datetime, timezone
from typing import Literal
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field

log = logging.getLogger("taskpilot.work_agents")
UTC = timezone.utc
MANAGED_BASE = "https://chat.sarvamclaw.sarvam.ai"
WORK_MODELS = {
    "embeddinggemma-2": {"input_inr": 2.0, "output_inr": 0.0},
    "sarvam-105b": {"input_inr": 10.0, "output_inr": 25.0},
    "sarvam-105b-conversations": {"input_inr": 10.0, "output_inr": 25.0},
    "sarvam-prism": {"input_inr": 4.0, "output_inr": 0.0},
    "glm5.3": {"input_inr": 126.0, "output_inr": 390.0},
    "glm5.3-flash": {"input_inr": 13.5, "output_inr": 45.0},
    "gemma4": {"input_inr": 35.0, "output_inr": 90.0},
    "deepseekv4.1-flash-1017": {"input_inr": 14.0, "output_inr": 55.0},
    "deepseekv4.1-flash-1214": {"input_inr": 14.0, "output_inr": 55.0},
    "qwen38-27b": {"input_inr": 18.0, "output_inr": 230.0},
}
SPECIALISTS = {"auto", "research-agent", "coding-agent", "planning-agent", "document-agent", "personal-assistant"}


class WorkPlanInput(BaseModel):
    goal: str = Field(min_length=3, max_length=4000)
    timezone: str = Field(default="Asia/Kolkata", max_length=64)
    response_language: str = Field(default="auto", max_length=12)
    specialist: str = "auto"


class ExecutePlanInput(BaseModel):
    timezone: str = Field(default="Asia/Kolkata", max_length=64)
    response_language: str = Field(default="auto", max_length=12)


class WorkControlInput(BaseModel):
    action: Literal["pause", "resume", "cancel", "retry"]


class KnowledgeInput(BaseModel):
    title: str = Field(min_length=1, max_length=160)
    body: str = Field(min_length=20, max_length=30000)
    source: str = Field(default="user note", max_length=200)


class SkillInput(BaseModel):
    name: str = Field(min_length=2, max_length=100)
    trigger: str = Field(min_length=5, max_length=500)
    instructions: str = Field(min_length=10, max_length=5000)


class MemoryInput(BaseModel):
    body: str = Field(max_length=5000)


class ScheduleInput(BaseModel):
    name: str = Field(min_length=2, max_length=120)
    goal: str = Field(min_length=3, max_length=2000)
    time: str = Field(pattern=r"^([01]\d|2[0-3]):[0-5]\d$")
    weekdays: list[int] = Field(min_length=1, max_length=7)
    timezone: str = Field(default="Asia/Kolkata", max_length=64)
    enabled: bool = True


def _safe_http_detail(error: HTTPError) -> str:
    try:
        raw = error.read().decode("utf-8", errors="replace")[:500]
        raw = re.sub(r"(?:sk|sarvam|bearer)[-_:\s]+[A-Za-z0-9._-]{8,}", "[redacted]", raw, flags=re.I)
        try:
            payload = json.loads(raw)
            msg = payload.get("detail") or payload.get("message") or (payload.get("error") or {}).get("message") if isinstance(payload, dict) else ""
            if isinstance(msg, str) and msg.strip():
                return f"HTTP {error.code}: {msg.strip()[:220]}"
        except ValueError:
            pass
        cleaned = re.sub(r"\s+", " ", raw).strip()
        if cleaned and not cleaned.startswith("<"):
            return f"HTTP {error.code}: {cleaned[:180]}"
    except Exception:
        pass
    return f"HTTP {error.code}"


def platform_managed_key():
    return (os.getenv("SARVAM_MANAGED_AGENTS_API_KEY") or os.getenv("SARVAM_API_KEY") or "").strip()


def managed_key(uid=None, key_resolver=None):
    platform_key = platform_managed_key()
    if uid and not uid.startswith("guest_") and key_resolver:
        try:
            personal = (key_resolver(uid) or "").strip()
            if personal:
                return personal
        except HTTPException:
            if not platform_key:
                raise
    if platform_key:
        return platform_key
    raise HTTPException(503, "Sarvam Managed Agents is not configured on the backend.")


def managed_request(method, path, body=None, timeout=30, uid=None, key_resolver=None):
    primary_key = managed_key(uid=uid, key_resolver=key_resolver)
    fallback_key = platform_managed_key()
    keys_to_try = [primary_key]
    if fallback_key and fallback_key != primary_key:
        keys_to_try.append(fallback_key)

    payload = json.dumps(body, ensure_ascii=False).encode("utf-8") if body is not None else None
    last_error = None
    for index, key in enumerate(keys_to_try):
        headers = {"Authorization": "Bearer " + key, "X-Panja-Origin": "managed_agents", "Accept": "application/json"}
        if payload is not None:
            headers["Content-Type"] = "application/json"
        req = Request(MANAGED_BASE + path, data=payload, headers=headers, method=method)
        try:
            with urlopen(req, timeout=timeout) as response:
                raw = response.read()
                return json.loads(raw) if raw else {}
        except HTTPError as error:
            detail = _safe_http_detail(error)
            log.warning("Managed Agents returned %s for %s", detail, path.split("?", 1)[0])
            if error.code in (401, 403) and index + 1 < len(keys_to_try):
                continue
            last_error = HTTPException(502, f"Sarvam Managed Agents returned {detail}.")
            break
        except (URLError, TimeoutError, json.JSONDecodeError) as exc:
            log.exception("Managed Agents request failed for %s (%s)", path.split("?", 1)[0], type(exc).__name__)
            last_error = HTTPException(502, f"Could not connect to Sarvam Managed Agents ({type(exc).__name__}).")
            break
    raise last_error or HTTPException(502, "Sarvam Managed Agents could not complete the request.")


def safe_text(value):
    if isinstance(value, str):
        return value
    if isinstance(value, dict):
        for key in ("text", "delta", "content"):
            text = safe_text(value.get(key))
            if text:
                return text
    return ""


def embed_text(text, prefix, key):
    if not key:
        raise HTTPException(503, "Sarvam Token Factory is not configured on the backend.")
    body = json.dumps({"model": "embeddinggemma-2", "input": [prefix + text], "encoding_format": "float"}).encode()
    req = Request("https://api.sarvam.ai/v2/embeddings", data=body, headers={
        "api-subscription-key": key, "Content-Type": "application/json", "Accept": "application/json",
    }, method="POST")
    try:
        with urlopen(req, timeout=30) as response:
            payload = json.loads(response.read())
        vector = payload["data"][0]["embedding"]
        usage = payload.get("usage", {})
        return vector, int(usage.get("prompt_tokens", 0))
    except HTTPError as error:
        log.warning("Token Factory embeddings returned HTTP %s", error.code)
        raise HTTPException(502, "Token Factory could not index this knowledge item.") from None
    except (URLError, TimeoutError, KeyError, ValueError, IndexError):
        log.exception("Token Factory embeddings request failed")
        raise HTTPException(502, "Could not connect to Token Factory embeddings.") from None


def track_embedding(uid, prompt_tokens):
    cost = prompt_tokens * 2.0 / 1_000_000
    user_ref(uid).collection("agent_usage").document().set({
        "model": "embeddinggemma-2", "tokens_input": prompt_tokens, "tokens_output": 0,
        "latency_ms": 0, "estimated_cost_inr": cost, "created": datetime.now(UTC),
    })


def work_event(run_ref, kind, summary, details=None):
    item = {"kind": kind, "summary": summary[:300], "created": datetime.now(UTC)}
    if details:
        item["details"] = details
    run_ref.collection("events").document().set(item)


def create_work_router(user_dep, user_ref, tasks_ref, agent_handler, agent_input_type, language_names, user_sarvam_key, sarvam_client=None):
    router = APIRouter()

    def configured_agent_id():
        agent_id = os.getenv("SARVAM_MANAGED_AGENT_ID")
        if not agent_id or not re.fullmatch(r"[A-Za-z0-9_-]{8,100}", agent_id):
            raise HTTPException(503, "Set SARVAM_MANAGED_AGENT_ID on the backend to enable the specialist team.")
        return agent_id

    def current_session(uid):
        ref = user_ref(uid).collection("agent_sessions").document("cowork")
        value = ref.get()
        if value.exists and value.to_dict().get("conversation_id"):
            return ref, value.to_dict()["conversation_id"]
        created = managed_request("POST", "/v1/conversations", {
            "agentId": configured_agent_id(),
            "endUserId": uid,
            "title": "TaskPilot execution workspace",
            "metadata": {"product": "TaskPilot AI"},
        }, uid=uid, key_resolver=user_sarvam_key)
        conversation_id = created.get("id")
        if not conversation_id:
            raise HTTPException(502, "Sarvam did not create a persistent agent session.")
        ref.set({"conversation_id": conversation_id, "agent_id": configured_agent_id(), "updated": datetime.now(UTC)}, merge=True)
        return ref, conversation_id

    @router.get("/work/capabilities")
    def capabilities(uid=Depends(user_dep)):
        return {
            "models": [{"id": name, "input_inr_per_million": price["input_inr"],
                        "output_inr_per_million": price["output_inr"]} for name, price in WORK_MODELS.items()],
            "lead_model": "sarvam-105b",
            "specialists": [
                {"id": "research-agent", "name": "Research Agent", "model": "glm5.3", "tool": "Sarvam web search"},
                {"id": "coding-agent", "name": "Coding Agent", "model": "glm5.3", "tool": "Sarvam sandbox and code mode"},
                {"id": "planning-agent", "name": "Planning Agent", "model": "sarvam-105b", "tool": "TaskPilot plan and schedule context"},
                {"id": "document-agent", "name": "Document Agent", "model": "gemma4", "tool": "Session documents and saved knowledge"},
                {"id": "personal-assistant", "name": "Personal Assistant", "model": "sarvam-105b", "tool": "User-scoped task context"},
            ],
        }

    @router.post("/work/stream")
    def stream_plan(data: WorkPlanInput, uid=Depends(user_dep)):
        goal = data.goal.strip()
        if not goal:
            raise HTTPException(422, "Describe the outcome you want to reach.")
        if data.specialist not in SPECIALISTS:
            raise HTTPException(422, "Choose one of the available specialists.")
        if data.response_language != "auto" and data.response_language not in language_names:
            raise HTTPException(422, "Unsupported reply language.")
        profile = user_ref(uid).get().to_dict() or {}
        memory = str(profile.get("agent_memory", ""))[:3000]
        skill_docs = list(user_ref(uid).collection("agent_skills").limit(50).stream())
        knowledge_docs = list(user_ref(uid).collection("agent_knowledge").limit(40).stream())
        scored = []
        if knowledge_docs:
            try:
                query_vector, query_tokens = embed_text(goal, "task: search result | query: ", user_sarvam_key(uid))
                track_embedding(uid, query_tokens)
                for doc in knowledge_docs:
                    item = doc.to_dict()
                    vector = item.get("embedding") or []
                    if len(vector) == len(query_vector):
                        score = sum(float(a) * float(b) for a, b in zip(query_vector, vector))
                    else:
                        score = 0.0
                    if score > 0:
                        scored.append((score, item))
            except HTTPException:
                log.warning("Skipping knowledge vector lookup after embedding failure")
        selected = [item for _, item in sorted(scored, key=lambda pair: pair[0], reverse=True)[:5]]
        goal_words = set(re.findall(r"[\w-]{3,}", goal.casefold()))
        ranked_skills = []
        for doc in skill_docs:
            skill = doc.to_dict()
            trigger_words = set(re.findall(r"[\w-]{3,}", (str(skill.get("name", "")) + " " + str(skill.get("trigger", ""))).casefold()))
            ranked_skills.append((len(goal_words & trigger_words), skill))
        picked_skills = [item for score, item in sorted(ranked_skills, key=lambda row: row[0], reverse=True) if score][:5]
        skill_text = "\n".join(f"{item.get('name')}: {str(item.get('instructions', ''))[:1200]}" for item in picked_skills)
        knowledge_text = "\n".join(f"[{item.get('title')}] ({item.get('source', 'user note')})\n{item.get('body', '')[:2000]}" for item in selected)
        specialist_instruction = "Delegate independent subtasks to one or two relevant teammates (at most three); keep their briefs concise and synthesize their results." if data.specialist == "auto" else f"Delegate the primary specialist work to {data.specialist}; use other teammates only when needed. Keep delegation output concise."
        prompt = (
            f"PLAN ONLY. Do not create or modify TaskPilot tasks. {specialist_instruction}\n"
            f"User language preference: {data.response_language}. User timezone: {data.timezone}.\n"
            f"Saved user memory:\n{memory or '(none)'}\n"
            f"Reusable user skills:\n{skill_text or '(none)'}\n"
            f"Retrieved user knowledge:\n{knowledge_text or '(no matching saved notes)'}\n\n"
            f"Outcome to plan:\n{goal}"
        )

        active_managed_key = None
        agent_id_value = None
        conversation_id = None
        managed_error_msg = ""
        try:
            active_managed_key = managed_key(uid=uid, key_resolver=user_sarvam_key)
            agent_id_value = configured_agent_id()
            _, conversation_id = current_session(uid)
        except HTTPException as exc:
            managed_error_msg = str(exc.detail)
            log.warning("Managed Agents unavailable for /work/stream (%s); using sarvam-105b fallback", managed_error_msg)

        runs = user_ref(uid).collection("agent_runs")
        run_ref = runs.document()
        run_ref.set({
            "goal": goal, "status": "planning", "specialist": data.specialist,
            "session_id": conversation_id, "agent_id": agent_id_value or "sarvam-105b-fallback",
            "timezone": data.timezone, "response_language": data.response_language,
            "created": datetime.now(UTC), "model": "sarvam-105b", "task_ids": [], "reply": "",
            "attempts": 1, "tokens_input": 0, "tokens_output": 0, "estimated_cost_inr": 0.0,
        })
        work_event(run_ref, "run_started", "The lead agent started the plan.", {"specialist": data.specialist})
        message_id = str(uuid.uuid4())
        request_body = {
            "id": conversation_id,
            "agentId": agent_id_value,
            "stream": True,
            "message": {"id": message_id, "role": "user", "parts": [{"type": "text", "text": prompt}]},
        } if conversation_id and agent_id_value else None

        def run_direct_fallback(reason: str):
            if not sarvam_client:
                return None, 0, 0, reason or "Sarvam API is not configured on the backend."
            target_lang = language_names.get(data.response_language, "the user's language")
            sys_prompt = (
                "You are TaskPilot's lead execution planner. Produce a clear, actionable step-by-step execution plan "
                "with phases, concrete tasks, priorities, suggested timelines, and key risks. "
                f"Focus perspective: {data.specialist}. Reply in {target_lang}. "
                "Keep formatting clean with concise markdown headings and bullet lists."
            )
            last_exc = None
            for force_platform in (False, True):
                try:
                    client = sarvam_client(timeout=90, uid=uid, force_platform=force_platform) if force_platform else sarvam_client(timeout=90, uid=uid)
                    result = client.chat.completions_v2(
                        model="sarvam-105b",
                        max_tokens=2200,
                        reasoning_effort="low",
                        messages=[{"role": "system", "content": sys_prompt}, {"role": "user", "content": prompt}],
                    )
                    text = (result.choices[0].message.content or "").strip()
                    if not text:
                        raise ValueError("Empty completion from sarvam-105b")
                    usage = getattr(result, "usage", None)
                    t_in = int(getattr(usage, "prompt_tokens", 0) or getattr(usage, "input_tokens", 0) or 0)
                    t_out = int(getattr(usage, "completion_tokens", 0) or getattr(usage, "output_tokens", 0) or 0)
                    return text, t_in, t_out, ""
                except TypeError:
                    try:
                        client = sarvam_client(timeout=90, uid=None if force_platform else uid)
                        result = client.chat.completions_v2(
                            model="sarvam-105b",
                            max_tokens=2200,
                            messages=[{"role": "system", "content": sys_prompt}, {"role": "user", "content": prompt}],
                        )
                        text = (result.choices[0].message.content or "").strip()
                        if text:
                            usage = getattr(result, "usage", None)
                            t_in = int(getattr(usage, "prompt_tokens", 0) or getattr(usage, "input_tokens", 0) or 0)
                            t_out = int(getattr(usage, "completion_tokens", 0) or getattr(usage, "output_tokens", 0) or 0)
                            return text, t_in, t_out, ""
                    except Exception as inner_exc:
                        last_exc = inner_exc
                except Exception as exc:
                    last_exc = exc
                    log.warning("Direct execution plan fallback attempt failed (%s)", type(exc).__name__)
            return None, 0, 0, f"{reason or 'Managed Agents unavailable'} (Direct model fallback failed: {type(last_exc).__name__ if last_exc else 'unknown'})"

        def events():
            started_at = time.perf_counter()
            final_text = []
            delegation_calls = {}
            token_input = token_output = 0
            yield "data: " + json.dumps({"type": "taskpilot.run", "run_id": run_ref.id}) + "\n\n"

            managed_failure = managed_error_msg
            if request_body and active_managed_key:
                header = {"Authorization": "Bearer " + active_managed_key, "X-Panja-Origin": "managed_agents",
                          "Accept": "text/event-stream", "Content-Type": "application/json", "Idempotency-Key": message_id}
                req = Request(MANAGED_BASE + "/v1/responses", data=json.dumps(request_body, ensure_ascii=False).encode(), headers=header, method="POST")
                try:
                    with urlopen(req, timeout=300) as response:
                        for raw_line in response:
                            line = raw_line.decode("utf-8", errors="replace").strip()
                            if not line.startswith("data:"):
                                continue
                            raw = line[5:].strip()
                            if not raw or raw == "[DONE]":
                                continue
                            try:
                                event = json.loads(raw)
                            except ValueError:
                                continue
                            kind = str(event.get("type", "event"))
                            if kind in {"text-delta", "text_delta"}:
                                fragment = safe_text(event.get("delta") or event.get("text"))
                                if fragment:
                                    final_text.append(fragment)
                            if kind == "tool-input-available" and event.get("toolName") == "delegate_task":
                                info = event.get("input") if isinstance(event.get("input"), dict) else {}
                                call_id = str(event.get("toolCallId", ""))
                                agent_name = str(info.get("agent", "specialist"))[:80]
                                delegation_calls[call_id] = agent_name
                                work_event(run_ref, "specialist_started", f"Delegated to {agent_name}.", {
                                    "agent": agent_name, "title": str(info.get("title", ""))[:120],
                                })
                            elif kind == "tool-output-available" and str(event.get("toolCallId", "")) in delegation_calls:
                                output = event.get("output") if isinstance(event.get("output"), dict) else {}
                                work_event(run_ref, "specialist_finished", f"{delegation_calls[str(event.get('toolCallId', ''))]} returned a result.", {
                                    "status": str(output.get("status", "returned"))[:40],
                                    "summary": str(output.get("summary", ""))[:250],
                                })
                            elif kind == "data-subagent-event":
                                details = event.get("data") if isinstance(event.get("data"), dict) else {}
                                specialist = str(details.get("subagentName") or details.get("delegationId") or "specialist")[:80]
                                work_event(run_ref, kind, f"{specialist} activity updated.", {
                                    "agent": specialist, "activity": str(details.get("subagentEventType", ""))[:80],
                                })
                            elif kind == "data-subagent-folded":
                                details = event.get("data") if isinstance(event.get("data"), dict) else {}
                                work_event(run_ref, "specialist_result", f"{str(details.get('label', 'Specialist'))[:80]} finished.", {
                                    "status": str(details.get("status", "finished"))[:40],
                                })
                            elif kind == "data-turn-limit":
                                details = event.get("data") if isinstance(event.get("data"), dict) else {}
                                work_event(run_ref, "turn_limit", "The Managed Agent reached a configured turn limit.", {
                                    "kind": str(details.get("kind", "unknown"))[:40], "limit": details.get("limit"),
                                })
                            if kind == "finish":
                                metadata = event.get("messageMetadata") or event.get("message_metadata") or {}
                                usage = metadata.get("usage") or event.get("usage") or {}
                                token_input = int(usage.get("input_tokens") or usage.get("prompt_tokens") or 0)
                                token_output = int(usage.get("output_tokens") or usage.get("completion_tokens") or 0)
                            yield "data: " + json.dumps({"type": "sarvam.event", "event": event}, ensure_ascii=False) + "\n\n"
                except HTTPError as error:
                    detail = _safe_http_detail(error)
                    log.warning("Managed Agent stream returned %s; attempting direct fallback", detail)
                    managed_failure = f"Sarvam Managed Agents returned {detail}."
                except (URLError, TimeoutError, ValueError) as exc:
                    log.exception("Managed Agent stream failed (%s); attempting direct fallback", type(exc).__name__)
                    managed_failure = f"Could not connect to Sarvam Managed Agents ({type(exc).__name__})."

            reply = "".join(final_text).strip()
            if not reply and managed_failure:
                work_event(run_ref, "fallback_started", "Switching to direct Sarvam 105B planner.")
                fallback_reply, fb_in, fb_out, fb_err = run_direct_fallback(managed_failure)
                if fallback_reply:
                    reply = fallback_reply + "\n\n---\n*Generated with Sarvam 105B directly because Managed Agents was temporarily unavailable.*"
                    token_input += fb_in
                    token_output += fb_out
                    yield "data: " + json.dumps({"type": "sarvam.event", "event": {"type": "text-delta", "delta": reply}}, ensure_ascii=False) + "\n\n"
                else:
                    msg = fb_err or managed_failure
                    run_ref.update({"status": "failed", "error": msg})
                    work_event(run_ref, "run_failed", "The agent could not finish this plan.")
                    yield "data: " + json.dumps({"type": "taskpilot.error", "run_id": run_ref.id, "message": msg}) + "\n\n"
                    return

            latest = run_ref.get().to_dict() or {}
            if latest.get("status") == "cancelled":
                yield "data: " + json.dumps({"type": "taskpilot.cancelled", "run_id": run_ref.id}) + "\n\n"
                return
            latency_ms = int((time.perf_counter() - started_at) * 1000)
            estimated_cost = (token_input * WORK_MODELS["sarvam-105b"]["input_inr"] +
                              token_output * WORK_MODELS["sarvam-105b"]["output_inr"]) / 1_000_000
            run_ref.update({"status": "awaiting_approval", "reply": reply, "tokens_input": token_input,
                            "tokens_output": token_output, "latency_ms": latency_ms,
                            "estimated_cost_inr": estimated_cost, "completed": datetime.now(UTC)})
            work_event(run_ref, "plan_ready", "The plan is ready for review.", {"characters": len(reply)})
            yield "data: " + json.dumps({"type": "taskpilot.done", "run_id": run_ref.id,
                                           "status": "awaiting_approval", "reply": reply}, ensure_ascii=False) + "\n\n"

        return StreamingResponse(events(), media_type="text/event-stream", headers={
            "Cache-Control": "no-cache, no-transform", "X-Accel-Buffering": "no",
        })

    @router.post("/work/runs/{run_id}/execute")
    def execute_plan(run_id: str, data: ExecutePlanInput, uid=Depends(user_dep)):
        run_ref = user_ref(uid).collection("agent_runs").document(run_id)
        snapshot = run_ref.get()
        if not snapshot.exists:
            raise HTTPException(404, "Execution plan not found.")
        run = snapshot.to_dict()
        if run.get("status") != "awaiting_approval":
            raise HTTPException(409, "This plan is not waiting for approval.")
        run_ref.update({"status": "executing", "approved": datetime.now(UTC)})
        work_event(run_ref, "plan_approved", "You approved the plan. TaskPilot is creating its tasks.", {"actor": "user"})
        message = (
            "Create TaskPilot tasks from this user-approved plan. Use one task for each concrete actionable item, "
            "keep the original priorities, deadlines, and steps, and do not duplicate existing tasks. "
            "After task creation, summarize what was saved.\n\nGoal:\n" + str(run.get("goal", "")) +
            "\n\nApproved plan:\n" + str(run.get("reply", ""))
        )
        result = agent_handler(agent_input_type(
            message=message, timezone=data.timezone, response_language=data.response_language
        ), uid)
        actions = result.get("actions", []) if isinstance(result, dict) else []
        ids = [action.get("id") for action in actions if action.get("id")]
        for task_id in ids:
            tasks_ref(uid).document(task_id).update({"work_run_id": run_id})
        status = "running" if ids else "failed"
        run_ref.update({"status": status, "task_ids": ids, "execution_reply": result.get("reply", ""),
                        "executed": datetime.now(UTC), "error": None if ids else "No tasks were created."})
        work_event(run_ref, "tasks_created" if ids else "run_failed",
                   f"Created {len(ids)} TaskPilot task(s)." if ids else "No task changes were returned.",
                   {"task_ids": ids})
        return {"run_id": run_id, "status": status, "task_ids": ids, "reply": result.get("reply", ""),
                "actions": actions}

    @router.get("/work/runs")
    def list_runs(uid=Depends(user_dep)):
        docs = user_ref(uid).collection("agent_runs").order_by("created", direction="DESCENDING").limit(30).stream()
        out = []
        for doc in docs:
            item = doc.to_dict()
            events = [{"id": event.id, **event.to_dict()} for event in doc.reference.collection("events").order_by("created").limit(100).stream()]
            tasks = []
            for task_id in item.get("task_ids", [])[:50]:
                task = tasks_ref(uid).document(task_id).get()
                if task.exists:
                    tasks.append({"id": task.id, **task.to_dict()})
            if item.get("status") == "running" and tasks and all(task.get("status") == "completed" for task in tasks):
                doc.reference.update({"status": "completed", "completed": datetime.now(UTC)})
                item["status"] = "completed"
                work_event(doc.reference, "run_completed", "All tasks in this run are complete.")
            out.append({"id": doc.id, **item, "events": events, "tasks": tasks})
        return out

    @router.post("/work/runs/{run_id}/control")
    def control_run(run_id: str, data: WorkControlInput, uid=Depends(user_dep)):
        run_ref = user_ref(uid).collection("agent_runs").document(run_id)
        snapshot = run_ref.get()
        if not snapshot.exists:
            raise HTTPException(404, "Execution plan not found.")
        run = snapshot.to_dict()
        current = run.get("status")
        transitions = {
            "pause": ({"running"}, "paused"),
            "resume": ({"paused"}, "running"),
            "cancel": ({"planning", "awaiting_approval", "executing", "running", "paused", "failed"}, "cancelled"),
            "retry": ({"failed"}, "awaiting_approval"),
        }
        allowed, target = transitions[data.action]
        if current not in allowed:
            raise HTTPException(409, f"Cannot {data.action} a run in {current} state.")
        if data.action == "cancel":
            for task_id in run.get("task_ids", []):
                ref = tasks_ref(uid).document(task_id)
                task = ref.get()
                if task.exists and task.to_dict().get("status") == "pending":
                    ref.update({"status": "cancelled", "cancelled": datetime.now(UTC)})
        run_ref.update({"status": target, "updated": datetime.now(UTC), "attempts": int(run.get("attempts", 1)) + (data.action == "retry")})
        work_event(run_ref, "run_" + data.action, f"Execution run {data.action}d by the user.", {"actor": "user"})
        if data.action == "cancel" and current == "planning" and run.get("session_id"):
            try:
                managed_request("POST", f"/v1/conversations/{run['session_id']}/stop", {}, uid=uid, key_resolver=user_sarvam_key)
            except HTTPException:
                log.warning("Could not stop the upstream planning turn after TaskPilot marked it cancelled.")
        return {"id": run_id, "status": target}

    @router.get("/work/analytics")
    def analytics(uid=Depends(user_dep)):
        runs = list(user_ref(uid).collection("agent_runs").stream())
        usage = list(user_ref(uid).collection("agent_usage").stream())
        # Scheduled agent calls already have an agent_usage record; don't count their linked run twice.
        measured_runs = [item for item in runs if not item.to_dict().get("scheduled_id")]
        telemetry = measured_runs + usage
        total_in = sum(int(item.to_dict().get("tokens_input", 0)) for item in telemetry)
        total_out = sum(int(item.to_dict().get("tokens_output", 0)) for item in telemetry)
        cost = sum(float(item.to_dict().get("estimated_cost_inr", 0)) for item in telemetry)
        status_counts = {}
        for item in runs:
            state = item.to_dict().get("status", "unknown")
            status_counts[state] = status_counts.get(state, 0) + 1
        completed = sum(1 for item in runs if item.to_dict().get("status") == "completed")
        latency = [int(item.to_dict().get("latency_ms", 0)) for item in telemetry if item.to_dict().get("latency_ms")]
        per_model = {}
        for item in telemetry:
            row = item.to_dict()
            name = row.get("model", "unknown")
            summary = per_model.setdefault(name, {"requests": 0, "input_tokens": 0, "output_tokens": 0,
                                                   "estimated_cost_inr": 0.0, "latency_ms_total": 0})
            summary["requests"] += 1
            summary["input_tokens"] += int(row.get("tokens_input", 0))
            summary["output_tokens"] += int(row.get("tokens_output", 0))
            summary["estimated_cost_inr"] += float(row.get("estimated_cost_inr", 0))
            summary["latency_ms_total"] += int(row.get("latency_ms", 0))
        return {"runs": len(runs), "completed_runs": completed, "status_counts": status_counts,
                "input_tokens": total_in, "output_tokens": total_out, "estimated_cost_inr": round(cost, 6),
                "average_latency_ms": round(sum(latency) / len(latency)) if latency else 0,
                "model_usage": per_model}

    @router.get("/work/knowledge")
    def list_knowledge(uid=Depends(user_dep)):
        return [{"id": doc.id, **{key: value for key, value in doc.to_dict().items() if key != "embedding"}}
                for doc in user_ref(uid).collection("agent_knowledge").order_by("created", direction="DESCENDING").limit(100).stream()]

    @router.post("/work/knowledge")
    def add_knowledge(data: KnowledgeInput, uid=Depends(user_dep)):
        vector, prompt_tokens = embed_text(data.body, f"title: {data.title.strip()} | text: ", user_sarvam_key(uid))
        ref = user_ref(uid).collection("agent_knowledge").document()
        ref.set({"title": data.title.strip(), "body": data.body.strip(), "source": data.source.strip(),
                 "embedding": vector, "embedding_model": "embeddinggemma-2", "created": datetime.now(UTC)})
        track_embedding(uid, prompt_tokens)
        return {"id": ref.id}

    @router.delete("/work/knowledge/{doc_id}")
    def delete_knowledge(doc_id: str, uid=Depends(user_dep)):
        ref = user_ref(uid).collection("agent_knowledge").document(doc_id)
        if not ref.get().exists:
            raise HTTPException(404, "Knowledge item not found.")
        ref.delete()
        return {"ok": True}

    @router.get("/work/skills")
    def list_skills(uid=Depends(user_dep)):
        return [{"id": doc.id, **doc.to_dict()} for doc in user_ref(uid).collection("agent_skills").order_by("created", direction="DESCENDING").limit(50).stream()]

    @router.post("/work/skills")
    def add_skill(data: SkillInput, uid=Depends(user_dep)):
        ref = user_ref(uid).collection("agent_skills").document()
        ref.set({"name": data.name.strip(), "trigger": data.trigger.strip(), "instructions": data.instructions.strip(), "created": datetime.now(UTC)})
        return {"id": ref.id}

    @router.delete("/work/skills/{skill_id}")
    def delete_skill(skill_id: str, uid=Depends(user_dep)):
        ref = user_ref(uid).collection("agent_skills").document(skill_id)
        if not ref.get().exists:
            raise HTTPException(404, "Skill not found.")
        ref.delete()
        return {"ok": True}

    @router.get("/work/schedules")
    def list_schedules(uid=Depends(user_dep)):
        return [{"id": doc.id, **doc.to_dict()} for doc in user_ref(uid).collection("agent_schedules").order_by("created", direction="DESCENDING").limit(50).stream()]

    @router.post("/work/schedules")
    def add_schedule(data: ScheduleInput, uid=Depends(user_dep)):
        if any(day < 0 or day > 6 for day in data.weekdays):
            raise HTTPException(422, "Weekdays use values 0 through 6.")
        try:
            from zoneinfo import ZoneInfo
            ZoneInfo(data.timezone)
        except Exception:
            raise HTTPException(422, "Unknown timezone.") from None
        ref = user_ref(uid).collection("agent_schedules").document()
        ref.set({**data.model_dump(), "weekdays": sorted(set(data.weekdays)), "created": datetime.now(UTC), "last_run_key": None})
        return {"id": ref.id}

    @router.patch("/work/schedules/{schedule_id}")
    def change_schedule(schedule_id: str, enabled: bool, uid=Depends(user_dep)):
        ref = user_ref(uid).collection("agent_schedules").document(schedule_id)
        if not ref.get().exists:
            raise HTTPException(404, "Schedule not found.")
        ref.update({"enabled": enabled})
        return {"ok": True, "enabled": enabled}

    @router.delete("/work/schedules/{schedule_id}")
    def remove_schedule(schedule_id: str, uid=Depends(user_dep)):
        ref = user_ref(uid).collection("agent_schedules").document(schedule_id)
        if not ref.get().exists:
            raise HTTPException(404, "Schedule not found.")
        ref.delete()
        return {"ok": True}

    @router.get("/work/memory")
    def get_memory(uid=Depends(user_dep)):
        profile = user_ref(uid).get().to_dict() or {}
        return {"body": str(profile.get("agent_memory", ""))}

    @router.put("/work/memory")
    def set_memory(data: MemoryInput, uid=Depends(user_dep)):
        user_ref(uid).set({"agent_memory": data.body.strip(), "agent_memory_updated": datetime.now(UTC)}, merge=True)
        return {"ok": True}

    return router
