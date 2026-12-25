"""Explain public webpages with a bounded background job."""
import json
import logging
import os
from threading import Thread
from datetime import datetime, timedelta, timezone
from urllib.parse import urlsplit
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from youtube_assistant import LANGUAGES

log = logging.getLogger("taskpilot")
JOB_SECONDS = 120


class WebsiteInput(BaseModel):
    urls: list[str] = Field(min_length=1, max_length=3)
    language: str = "en-IN"
    length: Literal["detailed", "short"] = "detailed"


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


def parse_result(response, urls):
    retrieved = set()
    for candidate in response.candidates or []:
        metadata = getattr(candidate, "url_context_metadata", None)
        for item in getattr(metadata, "url_metadata", None) or []:
            if getattr(item.url_retrieval_status, "value", item.url_retrieval_status) == "URL_RETRIEVAL_STATUS_SUCCESS" and item.retrieved_url:
                try:
                    retrieved.add(page_key(item.retrieved_url))
                except HTTPException:
                    pass
    sources = [url for url in urls if page_key(url) in retrieved]
    return (response.text or "").strip(), sources


def create_website_router(user, user_ref, matches_script):
    router = APIRouter(prefix="/website", tags=["Website Assistant"])

    def run_job(ref, urls, language, length):
        api = None
        try:
            from google import genai
            from google.genai import types
            api = genai.Client(api_key=os.environ["GEMINI_API_KEY"],
                               http_options=types.HttpOptions(timeout=60000, retry_options=types.HttpRetryOptions(attempts=1)))
            prompt = (
                "Use URL context to read only the public pages in this list: " + json.dumps(urls) +
                ". Explain their purpose, main features, intended audience, practical use cases and "
                "how a visitor would use them. Give a concise overview and concrete examples supported "
                "by the pages. Clearly state what is unknown or unavailable. Do not claim to inspect "
                "other pages. Write entirely in " + LANGUAGES[language] +
                " using its native script where applicable. Use plain text, short headings and bullets."
            )
            if length == "short":
                prompt += " Keep the explanation very short, at most three concise sentences."
            response = api.models.generate_content(
                model=os.getenv("GEMINI_WEBSITE_MODEL", "gemini-3.5-flash-lite"),
                contents=prompt, config=types.GenerateContentConfig(
                    tools=[types.Tool(url_context=types.UrlContext())],
                ),
            )
            answer, sources = parse_result(response, urls)
            if not sources or not answer:
                ref.update({"status": "failed", "error": "Gemini could not read the supplied public pages. Try another URL."})
                return
            if language != "en-IN" and not matches_script(answer, language):
                ref.update({"status": "failed", "error": "The explanation was not in the selected language. Please retry."})
                return
            ref.update({"status": "completed", "answer": answer, "sources": sources,
                        "unavailable": [url for url in urls if url not in sources]})
        except Exception as exc:
            log.warning("Website analysis failed: %s (provider status %s)", type(exc).__name__, getattr(exc, "code", None))
            try:
                ref.update({"status": "failed", "error": "Website analysis failed or timed out. Please try again."})
            except Exception:
                log.warning("Could not record website analysis failure")
        finally:
            if api is not None:
                api.close()

    @router.post("/start")
    def start(data: WebsiteInput, uid=Depends(user)):
        if data.language not in LANGUAGES:
            raise HTTPException(422, "Unsupported explanation language.")
        if not os.getenv("GEMINI_API_KEY"):
            raise HTTPException(503, "Website analysis is not configured on the backend.")
        urls = list(dict.fromkeys(u.strip() for u in data.urls))
        for url in urls:
            if len(url) > 2048:
                raise HTTPException(422, "Website URL is too long.")
            page_key(url)
        ref = user_ref(uid).collection("website_jobs").document()
        ref.set({"status": "processing", "language": data.language,
                 "created": datetime.now(timezone.utc)})
        Thread(target=run_job, args=(ref, urls, data.language, data.length), daemon=True).start()
        return {"job_id": ref.id}

    @router.get("/{job_id}")
    def status(job_id: str, uid=Depends(user)):
        ref = user_ref(uid).collection("website_jobs").document(job_id)
        doc = ref.get()
        if not doc.exists:
            raise HTTPException(404, "Website analysis job not found.")
        job = doc.to_dict()
        state = job.get("status")
        if state == "failed":
            raise HTTPException(502, job.get("error", "Website analysis failed."))
        if state == "completed":
            return {k: job[k] for k in ("status", "answer", "sources", "unavailable", "language")}
        if datetime.now(timezone.utc) - job["created"] > timedelta(seconds=JOB_SECONDS):
            raise HTTPException(504, "Website analysis timed out. Please try again.")
        return {"status": "processing"}

    return router
