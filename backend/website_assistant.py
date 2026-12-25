"""Explain the public content of user-supplied webpages."""
import json
import logging
import os
from datetime import datetime, timedelta, timezone
from urllib.parse import urlsplit, urlunsplit

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from youtube_assistant import LANGUAGES

log = logging.getLogger("taskpilot")


class WebsiteInput(BaseModel):
    urls: list[str] = Field(min_length=1, max_length=3)
    language: str = "en-IN"


def page_key(value: str):
    try:
        parsed = urlsplit(value.strip())
        host = (parsed.hostname or "").lower().removeprefix("www.")
        if (parsed.scheme not in ("http", "https") or not host or "." not in host
                or parsed.username or parsed.password or any(c.isspace() for c in value)):
            raise ValueError()
        return host, parsed.port, parsed.path.rstrip("/") or "/", parsed.query
    except ValueError:
        raise HTTPException(422, "Enter a complete public website URL, starting with https://.") from None


def create_website_router(user, user_ref, matches_script):
    router = APIRouter(prefix="/website", tags=["Website Assistant"])

    def client():
        key = os.getenv("GEMINI_API_KEY")
        if not key:
            raise HTTPException(503, "Website analysis requires GEMINI_API_KEY on the backend.")
        from google import genai
        return genai.Client(api_key=key)

    @router.post("/start")
    def start(data: WebsiteInput, uid=Depends(user)):
        if data.language not in LANGUAGES:
            raise HTTPException(422, "Unsupported explanation language.")
        urls = list(dict.fromkeys(u.strip() for u in data.urls))
        for url in urls:
            if len(url) > 2048:
                raise HTTPException(422, "Website URL is too long.")
            page_key(url)
        api = client()
        prompt = (
            "Use URL context to read only the public pages in this list: " + json.dumps(urls) +
            ". Explain their purpose, main features, intended audience, practical use cases and "
            "how a visitor would use them. Give a concise overview and concrete examples supported "
            "by the pages. Clearly state what is unknown or unavailable. Do not claim to inspect "
            "other pages. Write entirely in " + LANGUAGES[data.language] +
            " using its native script where applicable. Use plain text, short headings and bullets."
        )
        try:
            interaction = api.interactions.create(
                model=os.getenv("GEMINI_VIDEO_MODEL", "gemini-3.8-flash"),
                input=prompt, tools=[{"type": "url_context"}], background=True, store=True,
            )
            ref = user_ref(uid).collection("website_jobs").document()
            ref.set({"interaction_id": interaction.id, "urls": urls, "language": data.language,
                     "created": datetime.now(timezone.utc)})
            return {"job_id": ref.id}
        except Exception as exc:
            log.warning("Website analysis start failed: %s", type(exc).__name__)
            raise HTTPException(502, "Website analysis could not start. Please retry.") from None
        finally:
            api.close()

    @router.get("/{job_id}")
    def status(job_id: str, uid=Depends(user)):
        ref = user_ref(uid).collection("website_jobs").document(job_id)
        doc = ref.get()
        if not doc.exists:
            raise HTTPException(404, "Website analysis job not found.")
        job = doc.to_dict()
        if datetime.now(timezone.utc) - job["created"] > timedelta(hours=2):
            ref.delete()
            raise HTTPException(410, "Website analysis expired. Start again.")
        api = client()
        try:
            result = api.interactions.get(job["interaction_id"])
            state = str(result.status).lower()
            if state in ("failed", "cancelled", "incomplete", "requires_action", "budget_exceeded"):
                ref.delete()
                raise HTTPException(502, "Website analysis failed. Try again with a public page.")
            if state != "completed":
                return {"status": "processing"}
            retrieved = set()
            for step in result.steps or []:
                if getattr(step, "type", None) == "url_context_result" and not getattr(step, "is_error", False):
                    for item in step.result or []:
                        if item.status == "success" and item.url:
                            try:
                                retrieved.add(page_key(item.url))
                            except HTTPException:
                                pass
            sources = [url for url in job["urls"] if page_key(url) in retrieved]
            answer = (result.output_text or "").strip()
            ref.delete()
            if not sources or not answer:
                raise HTTPException(422, "Gemini could not read the supplied public pages. Try another URL.")
            if job["language"] != "en-IN" and not matches_script(answer, job["language"]):
                raise HTTPException(502, "The explanation was not in the selected language. Please retry.")
            return {"status": "completed", "answer": answer, "sources": sources,
                    "unavailable": [url for url in job["urls"] if url not in sources],
                    "language": job["language"]}
        except HTTPException:
            raise
        except Exception as exc:
            log.warning("Website analysis status failed: %s", type(exc).__name__)
            raise HTTPException(502, "Could not check website analysis. Please retry.") from None
        finally:
            api.close()

    return router
