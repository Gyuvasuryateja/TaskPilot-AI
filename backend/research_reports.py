"""Scheduled, user-scoped research reports using Sarvam Managed Agents."""
import logging
import os
import re
import uuid
from datetime import datetime, timedelta, timezone
from urllib.parse import urlsplit
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from work_agents import managed_request

log = logging.getLogger("taskpilot.research")
UTC = timezone.utc


class ResearchInput(BaseModel):
    topic: str = Field(min_length=5, max_length=1500)
    language: str = Field(default="en-IN", max_length=12)


class ResearchSchedule(ResearchInput):
    time: str = Field(pattern=r"^([01]\d|2[0-3]):[0-5]\d$")
    timezone: str = Field(default="Asia/Kolkata", max_length=64)


def agent_id():
    value = os.getenv("SARVAM_MANAGED_AGENT_ID", "")
    if not re.fullmatch(r"[A-Za-z0-9_-]{8,100}", value):
        raise HTTPException(503, "Research requires a configured Sarvam Managed Agent.")
    return value


def sources_from(rows):
    sources, seen = [], set()
    for row in rows if isinstance(rows, list) else []:
        if not isinstance(row, dict):
            continue
        url = str(row.get("url") or "")[:2048]
        try:
            parsed = urlsplit(url)
            if parsed.scheme not in ("http", "https") or not parsed.hostname or parsed.username or parsed.password:
                continue
        except ValueError:
            continue
        if url not in seen:
            sources.append({"url": url, "title": str(row.get("title") or parsed.hostname)[:200]})
            seen.add(url)
        if len(sources) >= 30:
            break
    return sources


def _fallback_research_report(uid, ref, topic, language, languages, sarvam_client, managed_error):
    if not sarvam_client:
        return False
    target_lang = languages.get(language, "English")
    prompt = (
        f"Write a structured, factual briefing report on: {topic}. "
        f"Use {target_lang} (native script if applicable). "
        "Include: Executive Summary, Key Concepts & Developments, Practical Implications, and Limitations. "
        "Do NOT invent URLs, fake citations, or pretend you browsed live pages today. "
        "Explicitly note if a fact may require verification against current news."
    )
    for force_platform in (False, True):
        try:
            client = sarvam_client(timeout=90, uid=uid, force_platform=force_platform) if force_platform else sarvam_client(timeout=90, uid=uid)
            result = client.chat.completions_v2(
                model="sarvam-105b", max_tokens=2200, reasoning_effort="low",
                messages=[{"role": "system", "content": "You are a factual research analyst. Never fabricate sources or URLs."},
                          {"role": "user", "content": prompt}],
            )
            report = (result.choices[0].message.content or "").strip()[:50000]
            if report:
                note = "Note: Generated directly with Sarvam 105B because Managed Agents live web search was unavailable. Verify time-sensitive details against current sources."
                ref.update({
                    "status": "needs_review",
                    "report": f"{report}\n\n---\n*{note}*",
                    "sources": [],
                    "error": None,
                    "finished": datetime.now(UTC),
                })
                log.warning("Research report used sarvam-105b fallback after Managed Agents error: %s", managed_error)
                return True
        except TypeError:
            try:
                client = sarvam_client(timeout=90, uid=None if force_platform else uid)
                result = client.chat.completions_v2(
                    model="sarvam-105b", max_tokens=2200,
                    messages=[{"role": "system", "content": "You are a factual research analyst. Never fabricate sources or URLs."},
                              {"role": "user", "content": prompt}],
                )
                report = (result.choices[0].message.content or "").strip()[:50000]
                if report:
                    note = "Note: Generated directly with Sarvam 105B because Managed Agents live web search was unavailable. Verify time-sensitive details against current sources."
                    ref.update({
                        "status": "needs_review",
                        "report": f"{report}\n\n---\n*{note}*",
                        "sources": [],
                        "error": None,
                        "finished": datetime.now(UTC),
                    })
                    return True
            except Exception as inner_exc:
                log.warning("Research fallback retry failed (%s)", type(inner_exc).__name__)
        except Exception as exc:
            log.warning("Research fallback failed (%s)", type(exc).__name__)
    return False


def start_report(uid, ref, topic, language, languages, schedule_id=None, key_resolver=None, sarvam_client=None):
    ref.set({"topic": topic, "language": language, "status": "starting", "created": datetime.now(UTC),
             "schedule_id": schedule_id})
    try:
        aid = agent_id()
        session = managed_request("POST", "/v1/conversations", {
            "agentId": aid, "endUserId": uid, "title": "TaskPilot research report"}, uid=uid, key_resolver=key_resolver)
        session_id = session.get("id")
        if not session_id:
            raise ValueError("Missing session ID")
        prompt = (
            "Research the following topic using web search for current public sources. "
            "Read relevant sources, cite them in your answer, and provide their URLs. "
            "Write a factual report with an executive summary, key findings, dates, practical implications, "
            "and limitations. Distinguish evidence from inference. If sources are unavailable, say so. "
            "Use only read-only research tools. Do not send messages, modify external systems or take other actions. "
            f"Write in {languages[language]}. Topic: {topic}"
        )
        response = managed_request("POST", "/v1/responses", {
            "id": session_id, "agentId": aid, "stream": False,
            "message": {"id": str(uuid.uuid4()), "role": "user", "parts": [{"type": "text", "text": prompt}]},
        }, uid=uid, key_resolver=key_resolver)
        response_id = response.get("responseId") or response.get("response_id")
        if not response_id:
            raise ValueError("Missing response ID")
        ref.update({"status": "running", "session_id": session_id, "response_id": response_id})
        return "running"
    except HTTPException as exc:
        if _fallback_research_report(uid, ref, topic, language, languages, sarvam_client, str(exc.detail)):
            return "needs_review"
        ref.update({"status": "failed", "error": str(exc.detail)})
        raise
    except Exception as exc:
        log.warning("Research start failed (%s)", type(exc).__name__)
        if _fallback_research_report(uid, ref, topic, language, languages, sarvam_client, type(exc).__name__):
            return "needs_review"
        ref.update({"status": "failed", "error": f"Could not start research ({type(exc).__name__}). Check the Managed Agent configuration and access."})
        raise HTTPException(502, f"Could not start research ({type(exc).__name__}). Check the Managed Agent configuration and access.") from None


def poll_report(ref, uid=None, key_resolver=None):
    row = ref.get().to_dict() or {}
    if row.get("status") != "running":
        return
    session_id, response_id = row.get("session_id"), row.get("response_id")
    if not session_id or not response_id:
        return
    path = f"/v1/conversations/{session_id}/responses/{response_id}"
    try:
        status = managed_request("GET", path + "/status", uid=uid, key_resolver=key_resolver)
        state = status.get("status") if isinstance(status, dict) else None
        if state == "in_progress":
            return
        if state != "completed":
            ref.update({"status": "failed", "error": "Sarvam research stopped or needs additional approval.", "finished": datetime.now(UTC)})
            return
        result = managed_request("GET", path, uid=uid, key_resolver=key_resolver)
        parts = [part.get("text", "") for message in result.get("output", []) if isinstance(message, dict)
                 for part in message.get("parts", []) if isinstance(part, dict) and part.get("type") == "text"]
        report = "\n".join(str(p) for p in parts).strip()[:50000]
        sources = sources_from(result.get("outputCitations") or result.get("output_citations") or [])
        if not report:
            ref.update({"status": "failed", "error": "Sarvam returned an empty report.", "finished": datetime.now(UTC)})
            return
        ref.update({"status": "completed" if sources else "needs_review", "report": report,
                    "sources": sources, "finished": datetime.now(UTC)})
    except Exception as exc:
        # A transient provider error can be retried on the next scheduler tick.
        log.warning("Research status check failed (%s)", type(exc).__name__)
        if isinstance(row.get("created"), datetime) and datetime.now(UTC) - row["created"] > timedelta(hours=2):
            ref.update({"status": "failed", "error": "Research status could not be retrieved within two hours."})


def research_tick(uid, user_ref, languages, key_resolver=None):
    root = user_ref(uid)
    for doc in root.collection("research_reports").where("status", "==", "running").limit(50).stream():
        poll_report(doc.reference, uid=uid, key_resolver=key_resolver)
    for doc in root.collection("research_schedules").where("enabled", "==", True).stream():
        row = doc.to_dict()
        try:
            local = datetime.now(ZoneInfo(row["timezone"]))
            hour, minute = map(int, row["time"].split(":"))
            due = local.replace(hour=hour, minute=minute, second=0, microsecond=0)
            if due > local:
                due -= timedelta(days=1)
            if not 0 <= (local - due).total_seconds() <= 900:
                continue
            # Atomic create prevents duplicate runs across the web and scheduled worker.
            run = root.collection("research_reports").document(f"{doc.id}_{due.date().isoformat()}")
            try:
                run.create({"status": "claimed", "created": datetime.now(UTC)})
            except Exception as exc:
                if type(exc).__name__ in ("AlreadyExists", "ValueError"):
                    continue
                raise
            try:
                start_report(uid, run, row["topic"], row["language"], languages, doc.id, key_resolver=key_resolver)
            finally:
                doc.reference.update({"last_run": due.isoformat()})
        except Exception as exc:
            log.warning("Research schedule processing failed (%s)", type(exc).__name__)


def create_research_router(signed_in_user, user_ref, languages, key_resolver=None, sarvam_client=None):
    router = APIRouter(prefix="/research", tags=["Research reports"])

    def validate_language(language):
        if language not in languages:
            raise HTTPException(422, "Unsupported report language.")

    @router.post("/reports")
    def create_report(data: ResearchInput, uid=Depends(signed_in_user)):
        validate_language(data.language)
        ref = user_ref(uid).collection("research_reports").document()
        status = start_report(uid, ref, data.topic.strip(), data.language, languages, key_resolver=key_resolver, sarvam_client=sarvam_client)
        return {"id": ref.id, "status": status or "running"}

    @router.get("/reports")
    def list_reports(uid=Depends(signed_in_user)):
        docs = list(user_ref(uid).collection("research_reports").order_by("created", direction="DESCENDING").limit(50).stream())
        out = []
        for doc in docs:
            poll_report(doc.reference, uid=uid, key_resolver=key_resolver)
            row = doc.reference.get().to_dict() or {}
            out.append({"id": doc.id, **{k: row.get(k) for k in ("topic", "language", "status", "created", "finished", "report", "sources", "error")}})
        return out

    @router.post("/schedules")
    def add_schedule(data: ResearchSchedule, uid=Depends(signed_in_user)):
        validate_language(data.language)
        try:
            ZoneInfo(data.timezone)
        except (ValueError, ZoneInfoNotFoundError):
            raise HTTPException(422, "Unknown timezone.") from None
        ref = user_ref(uid).collection("research_schedules").document()
        ref.set({**data.model_dump(), "enabled": True, "created": datetime.now(UTC)})
        return {"id": ref.id}

    @router.get("/schedules")
    def list_schedules(uid=Depends(signed_in_user)):
        return [{"id": doc.id, **doc.to_dict()} for doc in user_ref(uid).collection("research_schedules").order_by("created", direction="DESCENDING").limit(50).stream()]

    @router.patch("/schedules/{schedule_id}")
    def toggle_schedule(schedule_id: str, enabled: bool, uid=Depends(signed_in_user)):
        ref = user_ref(uid).collection("research_schedules").document(schedule_id)
        if not ref.get().exists:
            raise HTTPException(404, "Schedule not found.")
        ref.update({"enabled": enabled})
        return {"enabled": enabled}

    @router.delete("/schedules/{schedule_id}")
    def delete_schedule(schedule_id: str, uid=Depends(signed_in_user)):
        ref = user_ref(uid).collection("research_schedules").document(schedule_id)
        if not ref.get().exists:
            raise HTTPException(404, "Schedule not found.")
        ref.delete()
        return {"ok": True}

    return router
