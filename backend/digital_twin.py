"""User-scoped workload simulation backed by Sarvam services."""

import json
import logging
import os
import re
import time
import uuid
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from typing import Literal
from urllib.request import Request, urlopen

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from urllib.error import HTTPError
from work_agents import (
    MANAGED_BASE,
    _safe_http_detail,
    managed_keys_to_try,
    resolve_managed_agent_id,
    start_managed_conversation,
)

log = logging.getLogger("taskpilot.digital_twin")
UTC = timezone.utc


class DeadlineChange(BaseModel):
    task_id: str = Field(min_length=1, max_length=160)
    due: str = Field(min_length=10, max_length=64)


class SimulationInput(BaseModel):
    scenario: str = Field(min_length=3, max_length=2000)
    weekly_focus_hours: float = Field(ge=1, le=112)
    deadline_changes: list[DeadlineChange] = Field(default_factory=list, max_length=100)


def _date(value):
    if isinstance(value, datetime):
        return value if value.tzinfo else value.replace(tzinfo=UTC)
    if isinstance(value, str):
        try:
            parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
            return parsed if parsed.tzinfo else parsed.replace(tzinfo=UTC)
        except ValueError:
            return None
    return None


def _iso(value):
    parsed = _date(value)
    return parsed.isoformat() if parsed else None


def _cosine(left, right):
    if not left or len(left) != len(right):
        return 0.0
    dot = sum(float(a) * float(b) for a, b in zip(left, right))
    norm_left = sum(float(a) ** 2 for a in left) ** 0.5
    norm_right = sum(float(b) ** 2 for b in right) ** 0.5
    return dot / (norm_left * norm_right) if norm_left and norm_right else 0.0


def _embeddings(texts, keys):
    key_list = [k for k in (keys if isinstance(keys, (list, tuple)) else [keys]) if k]
    if not key_list:
        raise HTTPException(503, "Sarvam Token Factory is not configured on the backend.")
    body = json.dumps({"model": "embeddinggemma-2", "input": texts, "encoding_format": "float"}).encode()
    last_exc = None
    for index, key in enumerate(key_list):
        req = Request("https://api.sarvam.ai/v2/embeddings", data=body, headers={
            "api-subscription-key": key, "Content-Type": "application/json", "Accept": "application/json",
        }, method="POST")
        try:
            with urlopen(req, timeout=30) as response:
                payload = json.loads(response.read())
            vectors = [row["embedding"] for row in sorted(payload.get("data", []), key=lambda row: row.get("index", 0))]
            if len(vectors) != len(texts):
                raise ValueError("Token Factory returned an unexpected embedding count.")
            return vectors, int(payload.get("usage", {}).get("prompt_tokens", 0))
        except HTTPError as error:
            last_exc = error
            if error.code in (401, 403, 404) and index + 1 < len(key_list):
                continue
            log.warning("Digital Twin embedding retrieval returned HTTP %s", error.code)
            raise HTTPException(502, "Token Factory could not retrieve similar workload history.") from None
        except HTTPException:
            raise
        except Exception as exc:
            last_exc = exc
            log.exception("Digital Twin embedding retrieval failed")
            raise HTTPException(502, "Token Factory could not retrieve similar workload history.") from None
    raise HTTPException(502, "Token Factory could not retrieve similar workload history.") from last_exc


def _managed_analysis(uid, user_ref, prompt, user_sarvam_key):
    keys_to_try = managed_keys_to_try(uid=uid, key_resolver=user_sarvam_key, prefer_platform=True)
    session_ref = user_ref(uid).collection("agent_sessions").document("digital_twin")
    current = session_ref.get()
    stored = current.to_dict() or {} if current.exists else {}
    conversation_id = stored.get("conversation_id")
    session_was_cached = bool(conversation_id)
    if conversation_id:
        agent_id = stored.get("agent_id") or resolve_managed_agent_id(uid=uid, key_resolver=user_sarvam_key)
    else:
        agent_id, created = start_managed_conversation(
            "TaskPilot Digital Twin",
            uid=uid,
            key_resolver=user_sarvam_key,
            metadata={"product": "TaskPilot Digital Twin"},
        )
        conversation_id = created.get("id")
        if not conversation_id:
            raise HTTPException(502, "Sarvam Managed Agents did not create a Digital Twin session.")
        session_ref.set({"conversation_id": conversation_id, "agent_id": agent_id, "updated": datetime.now(UTC)}, merge=True)

    last_detail = ""
    allow_recreate = session_was_cached
    attempts = 0
    while attempts < 2:
        attempts += 1
        message_id = str(uuid.uuid4())
        body = {"id": conversation_id, "agentId": agent_id, "stream": True,
                "message": {"id": message_id, "role": "user", "parts": [{"type": "text", "text": prompt}]}}
        payload = json.dumps(body, ensure_ascii=False).encode()
        should_recreate = False
        for index, key in enumerate(keys_to_try):
            req = Request(MANAGED_BASE + "/v1/responses", data=payload, headers={
                "Authorization": "Bearer " + key, "X-Panja-Origin": "managed_agents", "Accept": "text/event-stream",
                "Content-Type": "application/json", "Idempotency-Key": message_id,
            }, method="POST")
            text_parts = []
            specialists = set()
            try:
                with urlopen(req, timeout=60) as response:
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
                        kind = str(event.get("type", ""))
                        if kind in {"text-delta", "text_delta"}:
                            delta = event.get("delta") or event.get("text")
                            if isinstance(delta, str) and delta:
                                text_parts.append(delta)
                        if kind == "tool-input-available" and event.get("toolName") == "delegate_task":
                            details = event.get("input") if isinstance(event.get("input"), dict) else {}
                            if details.get("agent"):
                                specialists.add(str(details["agent"])[:80])
                result = "".join(text_parts).strip()
                if not result:
                    raise ValueError("Managed Agent returned no analysis text.")
                session_ref.update({"updated": datetime.now(UTC)})
                return result, sorted(specialists)
            except HTTPError as error:
                last_detail = _safe_http_detail(error)
                log.warning("Digital Twin Managed Agents returned %s", last_detail)
                if error.code in (401, 403, 404) and index + 1 < len(keys_to_try):
                    continue
                if error.code == 404 and allow_recreate:
                    should_recreate = True
                    break
                raise HTTPException(502, f"Sarvam Managed Agents returned {last_detail} during Digital Twin analysis.") from None
            except HTTPException:
                raise
            except Exception as exc:
                log.exception("Sarvam Managed Agent Digital Twin analysis failed (%s)", type(exc).__name__)
                raise HTTPException(502, f"Sarvam Managed Agents could not complete the Digital Twin analysis ({type(exc).__name__}).") from None
        if should_recreate:
            allow_recreate = False
            agent_id, created = start_managed_conversation(
                "TaskPilot Digital Twin",
                uid=uid,
                key_resolver=user_sarvam_key,
                metadata={"product": "TaskPilot Digital Twin"},
            )
            conversation_id = created.get("id")
            if not conversation_id:
                raise HTTPException(502, "Sarvam Managed Agents did not create a Digital Twin session.")
            session_ref.set({"conversation_id": conversation_id, "agent_id": agent_id, "updated": datetime.now(UTC)}, merge=True)
            continue
        break
    raise HTTPException(502, f"Sarvam Managed Agents could not complete the Digital Twin analysis ({last_detail or 'unknown error'}).")


def create_digital_twin_router(user_dep, user_ref, tasks_ref, sarvam_client, record_usage, user_sarvam_key):
    router = APIRouter()

    def snapshot(uid):
        root_ref = user_ref(uid)

        def load_tasks():
            rows = []
            for doc in tasks_ref(uid).limit(500).stream():
                row = doc.to_dict() or {}
                rows.append({
                    "id": doc.id, "title": str(row.get("title", ""))[:240],
                    "status": str(row.get("status", "pending")), "priority": str(row.get("priority", "medium")),
                    "due": _iso(row.get("due")), "scheduled": _iso(row.get("scheduled")),
                    "completed": _iso(row.get("completed")), "steps": row.get("steps", [])[:30] if isinstance(row.get("steps"), list) else [],
                    "steps_done": row.get("steps_done", [])[:30] if isinstance(row.get("steps_done"), list) else [],
                    "reschedules": int(row.get("reschedules", 0) or 0),
                })
            return rows

        def load_focus():
            rows = []
            for doc in root_ref.collection("focus").order_by("created", direction="DESCENDING").limit(1000).stream():
                row = doc.to_dict() or {}
                rows.append({"id": doc.id, "seconds": max(0, int(row.get("seconds", 0) or 0)),
                             "created": _iso(row.get("created")), "task_id": row.get("task_id")})
            return rows

        def load_schedules():
            rows = []
            for doc in root_ref.collection("agent_schedules").limit(100).stream():
                row = doc.to_dict() or {}
                rows.append({key: row.get(key) for key in ("name", "goal", "time", "weekdays", "timezone", "enabled")})
            return rows

        with ThreadPoolExecutor(max_workers=3) as pool:
            tf = pool.submit(load_tasks)
            ff = pool.submit(load_focus)
            sf = pool.submit(load_schedules)
            return tf.result(), ff.result(), sf.result()

    def historical_facts(task_rows, focus_rows):
        now = datetime.now(UTC)
        recent = [item for item in focus_rows if (created := _date(item.get("created"))) and created >= now - timedelta(days=30)]
        past = [item for item in focus_rows if (created := _date(item.get("created"))) and now - timedelta(days=30) > created >= now - timedelta(days=90)]
        pending = [task for task in task_rows if task["status"] not in {"completed", "cancelled"}]
        overdue = [task for task in pending if (due := _date(task.get("due"))) and due < now]
        next_week = [task for task in pending if (due := _date(task.get("due"))) and now <= due <= now + timedelta(days=7)]
        clashes = {}
        for task in pending:
            if task.get("scheduled"):
                clashes[task["scheduled"]] = clashes.get(task["scheduled"], 0) + 1
        conflict_slots = sum(1 for count in clashes.values() if count > 1)
        return {
            "task_total": len(task_rows), "pending": len(pending), "completed": sum(1 for task in task_rows if task["status"] == "completed"),
            "overdue": len(overdue), "due_next_7_days": len(next_week), "same_start_time_conflicts": conflict_slots,
            "focus_sessions_total": len(focus_rows), "focus_hours_total": round(sum(item["seconds"] for item in focus_rows) / 3600, 2),
            "focus_sessions_last_30_days": len(recent), "focus_hours_last_30_days": round(sum(item["seconds"] for item in recent) / 3600, 2),
            "focus_sessions_previous_30_days": len(past), "focus_hours_previous_30_days": round(sum(item["seconds"] for item in past) / 3600, 2),
            "rescheduled_pending": sum(int(task.get("reschedules", 0)) for task in pending),
        }

    @router.get("/digital-twin/state")
    def state(uid=Depends(user_dep)):
        root_ref = user_ref(uid)
        with ThreadPoolExecutor(max_workers=3) as pool:
            snap_future = pool.submit(snapshot, uid)
            runs_future = pool.submit(lambda: list(root_ref.collection("digital_twin_runs").order_by("created", direction="DESCENDING").limit(20).stream()))
            profile_future = pool.submit(lambda: root_ref.get().to_dict() or {})
            task_rows, focus_rows, schedules = snap_future.result()
            run_docs = runs_future.result()
            profile = profile_future.result()
        runs = []
        for doc in run_docs:
            row = doc.to_dict() or {}
            runs.append({"id": doc.id, "created": _iso(row.get("created")), "scenario": row.get("scenario", ""),
                         "prism_choice": row.get("prism_choice"), "summary": (row.get("analysis") or {}).get("summary", "")})
        return {"tasks": task_rows, "focus_sessions": focus_rows[:200], "schedules": schedules,
                "weekly_focus_hours": profile.get("digital_twin_weekly_focus_hours"),
                "facts": historical_facts(task_rows, focus_rows), "history": runs}

    @router.get("/digital-twin/runs/{run_id}")
    def get_run(run_id: str, uid=Depends(user_dep)):
        doc = user_ref(uid).collection("digital_twin_runs").document(run_id).get()
        if not doc.exists:
            raise HTTPException(404, "Digital Twin simulation not found.")
        row = doc.to_dict() or {}
        return {"id": doc.id, "scenario": row.get("scenario", ""), "weekly_focus_hours": row.get("weekly_focus_hours"),
                "deadline_changes": row.get("deadline_changes", []), "facts": row.get("facts", {}),
                "analysis": row.get("analysis", {}), "managed_assessment": row.get("managed_assessment", ""),
                "specialists": row.get("specialists", []), "prism_choice": row.get("prism_choice", ""),
                "prism_probabilities": row.get("prism_probabilities", {}), "retrieved_history": row.get("retrieved_history", []),
                "created": _iso(row.get("created")),
                "applied": bool(row.get("applied"))}

    @router.post("/digital-twin/simulate")
    def simulate(data: SimulationInput, uid=Depends(user_dep)):
        try:
            root_ref = user_ref(uid)
            with ThreadPoolExecutor(max_workers=2) as pool:
                snap_future = pool.submit(snapshot, uid)
                past_future = pool.submit(lambda: list(root_ref.collection("digital_twin_runs").order_by("created", direction="DESCENDING").limit(50).stream()))
                task_rows, focus_rows, schedules = snap_future.result()
                past_runs = past_future.result()
            facts = historical_facts(task_rows, focus_rows)
            tasks_by_id = {task["id"]: task for task in task_rows}
            changes = []
            changed_task_ids = set()
            for change in data.deadline_changes:
                if change.task_id in changed_task_ids:
                    raise HTTPException(422, "Provide only one changed deadline for each task.")
                changed_task_ids.add(change.task_id)
                if change.task_id not in tasks_by_id:
                    raise HTTPException(422, "A changed deadline refers to a task outside this workspace.")
                if tasks_by_id[change.task_id]["status"] != "pending":
                    raise HTTPException(422, "Only pending tasks can be changed in a workload scenario.")
                due = _date(change.due)
                if not due:
                    raise HTTPException(422, "Use a valid date and time for each changed deadline.")
                changes.append({"task_id": change.task_id, "title": tasks_by_id[change.task_id]["title"], "due": due.isoformat()})

            scenario_text = (data.scenario.strip() + f" Available focus/study time: {data.weekly_focus_hours:g} hours per week. " +
                             "Deadline changes: " + json.dumps(changes, ensure_ascii=False))
            history_docs = []
            completed_rows = sorted((task for task in task_rows if task["status"] == "completed"),
                                    key=lambda item: item.get("completed") or "", reverse=True)
            for task in completed_rows[:25]:
                history_docs.append(f"Completed task: {task['title']}; priority {task['priority']}; deadline {task['due']}; completion {task['completed']}; rescheduled {task['reschedules']} times.")
            for item in focus_rows[:25]:
                if item["created"]:
                    history_docs.append(f"Focus session: {round(item['seconds'] / 60)} minutes; date {item['created']}; linked task {item['task_id'] or 'not linked'}.")
            similar_history = []
            vectors = []
            embed_keys = managed_keys_to_try(uid=uid, key_resolver=user_sarvam_key, prefer_platform=True)
            vectors, prompt_tokens = _embeddings(["task: digital twin scenario | query: " + scenario_text] +
                                                  ["task: historical productivity record | text: " + text for text in history_docs], embed_keys)
            for index, text in enumerate(history_docs, start=1):
                score = _cosine(vectors[0], vectors[index])
                if score > 0.15:
                    similar_history.append({"score": round(score, 4), "text": text, "source": "task and focus history"})
            for old in past_runs:
                old_data = old.to_dict() or {}
                old_vector = old_data.get("embedding") or []
                score = _cosine(vectors[0], old_vector)
                if old.id and score > 0.15:
                    similar_history.append({"score": round(score, 4), "text": (
                        f"Earlier scenario: {str(old_data.get('scenario', ''))[:500]}. "
                        f"Result: {str((old_data.get('analysis') or {}).get('summary', ''))[:700]}"),
                        "source": "prior Digital Twin simulation"})
            similar_history.sort(key=lambda item: item["score"], reverse=True)
            root_ref.collection("agent_usage").document().set({
                "model": "embeddinggemma-2", "tokens_input": prompt_tokens, "tokens_output": 0,
                "latency_ms": 0, "estimated_cost_inr": prompt_tokens * 2 / 1_000_000, "created": datetime.now(UTC),
            })

            active_tasks = [task for task in task_rows if task["status"] == "pending"]
            active_tasks.sort(key=lambda task: (0 if task["priority"] == "high" else 1 if task["priority"] == "medium" else 2,
                                                task.get("due") or "9999", task.get("scheduled") or "9999"))
            selected_tasks = active_tasks[:120]
            selected_ids = {task["id"] for task in selected_tasks}
            selected_tasks += [tasks_by_id[item["task_id"]] for item in changes if item["task_id"] not in selected_ids]
            baseline_tasks = [{key: task[key] for key in ("id", "title", "status", "priority", "due", "scheduled", "reschedules")} for task in selected_tasks]
            context = {
                "facts_from_records": facts, "pending_tasks": baseline_tasks,
                "focus_sessions_recent": focus_rows[:60], "existing_schedules": schedules[:30],
                "user_scenario": {"description": data.scenario.strip(), "weekly_focus_hours": data.weekly_focus_hours,
                                  "deadline_changes": changes},
                "similar_retrieved_history": similar_history[:12],
            }
            managed_prompt = (
                "Perform a Digital Twin workload stress test for this user's actual TaskPilot records. Do not create or modify tasks. "
                "Use the Planning Agent to assess deadlines and schedule conflicts, and the Personal Assistant to compare the user's recorded focus pattern with the proposed weekly study hours. "
                "Delegate those checks to the specialist teammates if available. State what is supported by records and what cannot be inferred. "
                "Return a concise specialist assessment with conflicts, risks, assumptions, and any task IDs that deserve attention.\n\n" +
                json.dumps(context, ensure_ascii=False)[:32000]
            )
            try:
                managed_text, specialists = _managed_analysis(uid, user_ref, managed_prompt, user_sarvam_key)
            except HTTPException as exc:
                log.warning("Digital Twin Managed Agents unavailable (%s); continuing with direct Sarvam 105B + Prism", exc.detail)
                managed_text = "Specialist team review was temporarily unavailable; this simulation was generated directly from your workspace records."
                specialists = []

            def _make_client(force_platform=True, use_personal=False):
                try:
                    return sarvam_client(timeout=90, uid=uid, force_platform=force_platform, use_personal=use_personal)
                except TypeError:
                    try:
                        return sarvam_client(timeout=90, uid=uid, force_platform=force_platform)
                    except TypeError:
                        return sarvam_client(timeout=90, uid=None if force_platform else uid)

            sarvam_started = time.perf_counter()
            llm = None
            active_client = None
            llm_messages = [
                {"role": "system", "content": (
                    "You are the Sarvam 105B reasoning engine in a personal workload simulator. Use only supplied user data and the Managed Agent specialist assessment. "
                    "Do not invent task durations, schedules, deadlines, productivity statistics, or guarantees. Keep unsupported estimates explicitly qualitative. "
                    "Return only valid JSON with keys: summary (string), workload_level (low|moderate|high|unknown), workload_reason (string), "
                    "comparisons (array of objects with option, outcome, risks array, confidence low|medium|high), recommendations (array of objects with title, reason, task_id nullable, scheduled nullable ISO string, due nullable ISO string), assumptions (array of strings). "
                    "comparison options must be current, proposed, or proposed_with_buffer. Recommendations may only reference supplied task IDs. "
                    "For proposed_with_buffer, do not invent a deadline change; describe a buffer recommendation unless a concrete date is justified by supplied records."
                )},
                {"role": "user", "content": "User scenario and actual records:\n" + json.dumps(context, ensure_ascii=False) +
                 "\n\nManaged Agent specialist assessment:\n" + managed_text[:12000]},
            ]
            for force_platform in (True, False):
                try:
                    active_client = _make_client(force_platform=force_platform, use_personal=not force_platform)
                    llm = active_client.chat.completions_v2(
                        model="sarvam-105b", reasoning_effort="low", max_tokens=3000, messages=llm_messages,
                    )
                    break
                except Exception as exc:
                    if force_platform and getattr(exc, "status_code", None) in (401, 403, 404, 429):
                        continue
                    raise
            elapsed_ms = int((time.perf_counter() - sarvam_started) * 1000)
            usage = getattr(llm, "usage", None)
            input_tokens = int(getattr(usage, "prompt_tokens", 0) or getattr(usage, "input_tokens", 0) or 0)
            output_tokens = int(getattr(usage, "completion_tokens", 0) or getattr(usage, "output_tokens", 0) or 0)
            record_usage(uid, "sarvam-105b", input_tokens, output_tokens, elapsed_ms)
            raw = (llm.choices[0].message.content or "").strip()
            raw = re.sub(r"^```(?:json)?\s*|\s*```$", "", raw, flags=re.I)
            try:
                analysis = json.loads(raw)
            except ValueError:
                log.warning("Sarvam 105B returned invalid Digital Twin JSON")
                raise HTTPException(502, "Sarvam 105B returned an unreadable simulation. Please retry.") from None
            if not isinstance(analysis, dict) or not isinstance(analysis.get("summary"), str):
                raise HTTPException(502, "Sarvam 105B returned an incomplete simulation. Please retry.")
            comparisons = analysis.get("comparisons")
            comparison_options = {item.get("option") for item in comparisons if isinstance(item, dict)} if isinstance(comparisons, list) else set()
            if not {"current", "proposed", "proposed_with_buffer"}.issubset(comparison_options):
                raise HTTPException(502, "Sarvam 105B did not return all three workload comparisons. Please retry.")
            analysis["workload_level"] = analysis.get("workload_level") if analysis.get("workload_level") in {"low", "moderate", "high", "unknown"} else "unknown"
            analysis["workload_reason"] = str(analysis.get("workload_reason", ""))[:800]
            allowed_ids = set(tasks_by_id)
            recommendations = []
            for item in analysis.get("recommendations", [])[:30] if isinstance(analysis.get("recommendations"), list) else []:
                if not isinstance(item, dict):
                    continue
                task_id = item.get("task_id")
                if task_id is not None and task_id not in allowed_ids:
                    task_id = None
                update = {"task_id": task_id, "title": str(item.get("title", ""))[:180], "reason": str(item.get("reason", ""))[:600]}
                for field in ("scheduled", "due"):
                    value = item.get(field)
                    parsed = _date(value) if isinstance(value, str) else None
                    update[field] = parsed.isoformat() if parsed else None
                if task_id and (update["scheduled"] or update["due"]) and tasks_by_id[task_id]["status"] != "pending":
                    update.update({"task_id": None, "scheduled": None, "due": None})
                if update["title"] or update["reason"]:
                    recommendations.append(update)
            analysis["recommendations"] = recommendations
            analysis["assumptions"] = [str(item)[:400] for item in analysis.get("assumptions", [])[:12]] if isinstance(analysis.get("assumptions"), list) else []
            analysis["comparisons"] = [{
                "option": item["option"], "outcome": str(item.get("outcome", ""))[:1200],
                "risks": [str(risk)[:400] for risk in item.get("risks", [])[:8]] if isinstance(item.get("risks"), list) else [],
                "confidence": item.get("confidence") if item.get("confidence") in {"low", "medium", "high"} else "unknown",
            } for item in analysis["comparisons"] if isinstance(item, dict) and item.get("option") in {"current", "proposed", "proposed_with_buffer"}]

            prism_started = time.perf_counter()
            prism_kwargs = dict(
                model="sarvam-prism",
                state={"facts": facts, "scenario": {"weekly_focus_hours": data.weekly_focus_hours, "deadline_changes": changes},
                       "analysis_summary": analysis["summary"], "specialist_assessment": managed_text[:4000]},
                questions={"recommended_option": {"type": "choice",
                    "instructions": "Which workload plan is best supported by the user's real focus history, active tasks, deadlines, and specialist assessment? Prefer lower conflict risk and a realistic workload; do not assume unrecorded capacity.",
                    "criteria": {"current": "Keep the current task deadlines and schedule.",
                                 "proposed": "Apply the user's proposed weekly hours and deadline changes.",
                                 "proposed_with_buffer": "Use the proposed study hours and preserve a buffer around the identified workload risks."}}},
            )
            try:
                prism = active_client.decisions.create(**prism_kwargs)
            except Exception as exc:
                if getattr(exc, "status_code", None) in (401, 403, 404, 429):
                    prism = _make_client(force_platform=False, use_personal=True).decisions.create(**prism_kwargs)
                else:
                    raise
            prism_elapsed_ms = int((time.perf_counter() - prism_started) * 1000)
            prism_answer = prism.answers["recommended_option"]
            probabilities = getattr(prism_answer, "probabilities", {}) or {}
            choice = str(getattr(prism_answer, "choice", ""))
            if choice not in {"current", "proposed", "proposed_with_buffer"}:
                raise HTTPException(502, "Sarvam Prism returned an unsupported option. Please retry.")
            record_usage(uid, "sarvam-prism", 0, 0, prism_elapsed_ms)

            run_ref = user_ref(uid).collection("digital_twin_runs").document()
            embedding = vectors[0] if vectors else None
            run_ref.set({"scenario": data.scenario.strip(), "weekly_focus_hours": data.weekly_focus_hours,
                         "deadline_changes": changes, "facts": facts, "analysis": analysis,
                         "managed_assessment": managed_text, "specialists": specialists,
                         "retrieved_history": similar_history[:12],
                         "prism_choice": choice, "prism_probabilities": probabilities,
                         "embedding": embedding, "embedding_model": "embeddinggemma-2" if embedding else None,
                         "created": datetime.now(UTC), "applied": False})
            return {"id": run_ref.id, "scenario": data.scenario.strip(), "facts": facts, "analysis": analysis,
                    "weekly_focus_hours": data.weekly_focus_hours, "deadline_changes": changes,
                    "managed_assessment": managed_text, "specialists": specialists, "prism_choice": choice,
                    "retrieved_history": similar_history[:12],
                    "prism_probabilities": probabilities, "created": datetime.now(UTC).isoformat(),
                    "usage": {"input_tokens": input_tokens, "output_tokens": output_tokens, "latency_ms": elapsed_ms}}
        except HTTPException:
            raise
        except Exception:
            log.exception("Digital Twin simulation failed")
            raise HTTPException(502, "The Digital Twin could not complete this simulation. Please retry.") from None

    @router.post("/digital-twin/apply")
    def apply(run_id: str, uid=Depends(user_dep)):
        ref = user_ref(uid).collection("digital_twin_runs").document(run_id)
        doc = ref.get()
        if not doc.exists:
            raise HTTPException(404, "Digital Twin simulation not found.")
        run = doc.to_dict() or {}
        if run.get("applied"):
            raise HTTPException(409, "These recommendations have already been applied.")
        updates = {}
        for item in (run.get("analysis") or {}).get("recommendations", []):
            if item.get("task_id") and (item.get("due") or item.get("scheduled")):
                updates[item["task_id"]] = {key: item.get(key) for key in ("due", "scheduled") if item.get(key)}
        for change in run.get("deadline_changes", []):
            updates.setdefault(change["task_id"], {})["due"] = change["due"]
        changed = 0
        for task_id, values in updates.items():
            task_ref = tasks_ref(uid).document(task_id)
            task_doc = task_ref.get()
            if not task_doc.exists or (task_doc.to_dict() or {}).get("status") != "pending":
                continue
            patch = {}
            for field, value in values.items():
                if value:
                    parsed = _date(value)
                    if parsed:
                        patch[field] = parsed
            if patch:
                task_ref.update(patch)
                changed += 1
        weekly_hours = run.get("weekly_focus_hours")
        profile_update = {"digital_twin_weekly_focus_hours": weekly_hours,
                          "digital_twin_updated": datetime.now(UTC)} if weekly_hours is not None else {}
        if profile_update:
            user_ref(uid).set(profile_update, merge=True)
        ref.update({"applied": True, "applied_at": datetime.now(UTC), "applied_task_count": changed})
        return {"applied": True, "updated_tasks": changed, "weekly_focus_hours": weekly_hours}

    return router
