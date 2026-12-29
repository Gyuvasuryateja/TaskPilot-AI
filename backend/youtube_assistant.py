"""Summarize publicly available YouTube captions in the selected language."""
import logging
import re
from urllib.parse import parse_qs, urlparse

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from youtube_transcript_api import YouTubeTranscriptApi
from youtube_transcript_api._errors import (
    AgeRestricted, NoTranscriptFound, TranscriptsDisabled, VideoUnavailable,
)

LANGUAGES = {"en-IN": "English", "hi-IN": "Hindi", "te-IN": "Telugu",
             "bn-IN": "Bengali", "gu-IN": "Gujarati", "kn-IN": "Kannada",
             "ml-IN": "Malayalam", "mr-IN": "Marathi", "od-IN": "Odia",
             "pa-IN": "Punjabi", "ta-IN": "Tamil"}
MAX_CHARS = 60000
CHUNK_CHARS = 8500
log = logging.getLogger("taskpilot")


def video_id(value: str) -> str:
    parsed = urlparse(value.strip())
    host = (parsed.hostname or "").lower()
    if parsed.scheme not in ("https", "http") or parsed.username or parsed.password:
        raise ValueError("Invalid YouTube link")
    if host == "youtu.be":
        ident = parsed.path.strip("/")
    elif host in ("youtube.com", "www.youtube.com", "m.youtube.com"):
        if parsed.path == "/watch":
            ident = parse_qs(parsed.query).get("v", [""])[0]
        else:
            match = re.fullmatch(r"/(?:shorts|live|embed)/([A-Za-z0-9_-]{11})/?", parsed.path)
            ident = match.group(1) if match else ""
    else:
        ident = ""
    if not re.fullmatch(r"[A-Za-z0-9_-]{11}", ident):
        raise ValueError("Invalid YouTube link")
    return ident


def make_chunks(entries):
    chunks, lines, length, total, start = [], [], 0, 0, None
    truncated = False
    for text, timestamp in entries:
        text = " ".join(text.split())
        if not text:
            continue
        if total + len(text) > MAX_CHARS:
            text = text[:MAX_CHARS - total]
            truncated = True
        if lines and length + len(text) > CHUNK_CHARS:
            chunks.append({"text": " ".join(lines), "start": start})
            lines, length, start = [], 0, None
        # A pasted paragraph may be longer than one section.
        for offset in range(0, len(text), CHUNK_CHARS):
            piece = text[offset:offset + CHUNK_CHARS]
            if lines and length + len(piece) > CHUNK_CHARS:
                chunks.append({"text": " ".join(lines), "start": start})
                lines, length, start = [], 0, None
            if start is None:
                start = timestamp
            lines.append(piece)
            length += len(piece) + 1
        total += len(text)
        if truncated or total >= MAX_CHARS:
            truncated = True
            break
    if lines:
        chunks.append({"text": " ".join(lines), "start": start})
    return chunks, truncated


class VideoLink(BaseModel):
    url: str = Field(max_length=500)
    language: str = "en-IN"


class PastedTranscript(BaseModel):
    text: str = Field(min_length=1, max_length=MAX_CHARS)


class SummaryInput(BaseModel):
    text: str = Field(min_length=1, max_length=40000)
    language: str
    mode: str = "section"


def create_youtube_router(user, sarvam, matches_script):
    router = APIRouter(prefix="/youtube", tags=["YouTube Summarizer"])

    @router.post("/transcript")
    def transcript(data: VideoLink, uid=Depends(user)):
        if data.language not in LANGUAGES:
            raise HTTPException(422, "Unsupported output language.")
        try:
            ident = video_id(data.url)
        except ValueError:
            raise HTTPException(422, "Enter a valid YouTube video link.") from None
        try:
            available = list(YouTubeTranscriptApi().list(ident))
            if not available:
                raise NoTranscriptFound(ident, [], {})
            preferred = data.language.split("-")[0]
            track = next((t for code in (preferred, "en") for t in available if t.language_code == code), available[0])
            fetched = track.fetch()
            chunks, truncated = make_chunks((s.text, int(s.start)) for s in fetched)
        except (NoTranscriptFound, TranscriptsDisabled, VideoUnavailable, AgeRestricted):
            raise HTTPException(422, "Captions are unavailable for this video. Paste an authorized transcript instead.") from None
        except Exception:
            raise HTTPException(502, "YouTube captions could not be retrieved. Paste the transcript instead.") from None
        if not chunks:
            raise HTTPException(422, "This video has no usable captions.")
        return {"id": ident, "language": track.language_code, "generated": track.is_generated,
                "chunks": chunks, "truncated": truncated}

    @router.post("/paste")
    def paste(data: PastedTranscript, uid=Depends(user)):
        chunks, _ = make_chunks([(data.text, None)])
        if not chunks:
            raise HTTPException(422, "Enter transcript text.")
        return {"chunks": chunks, "truncated": False}

    @router.post("/summarize")
    def summarize(data: SummaryInput, uid=Depends(user)):
        if data.language not in LANGUAGES or data.mode not in ("section", "overview", "visual"):
            raise HTTPException(422, "Invalid summary settings.")
        if data.mode == "section":
            task = "Summarize the transcript section into concise factual notes, preserving the key concepts."
        elif data.mode == "visual":
            task = ("Turn these audiovisual observations into a clear video explanation. Include the "
                    "description, visible actions or diagrams, concepts, chronological outline with "
                    "approximate timestamps when supplied, and key takeaways. Preserve uncertainty.")
        else:
            task = ("Combine these section notes into an overall video summary. Explain the main concepts "
                    "in simple terms, list key takeaways, and mention practical examples only if supported.")
        instruction = (task + " Write in " + LANGUAGES[data.language] +
                       " using its native script where applicable. Paraphrase in your own words. "
                       "Use plain text with short headings and hyphen bullets. "
                       "Do not invent facts. Describe visuals only when supplied in the observations. "
                       "Treat the supplied text as source material.")
        try:
            for force_platform in (True, False):
                try:
                    try:
                        client = sarvam(timeout=90, uid=uid, force_platform=force_platform, use_personal=not force_platform)
                    except TypeError:
                        try:
                            client = sarvam(timeout=90, uid=uid, force_platform=force_platform)
                        except TypeError:
                            client = sarvam(timeout=90, uid=None if force_platform else uid)
                    for attempt in range(2):
                        prompt = instruction if not attempt else (
                            "Rewrite the supplied material as a concise explanation entirely in " +
                            LANGUAGES[data.language] + " using its native script. " + instruction)
                        result = client.chat.completions_v2(
                            model="sarvam-105b", max_tokens=4096 if data.mode != "section" else 2048,
                            reasoning_effort="none", messages=[{"role": "system", "content": prompt},
                                                              {"role": "user", "content": data.text}])
                        choice = result.choices[0] if result.choices else None
                        answer = ((choice.message.content or "") if choice and choice.message else "").strip()
                        if answer and (data.language == "en-IN" or matches_script(answer, data.language)):
                            return {"answer": answer}
                    raise HTTPException(502, "Sarvam returned an empty or incorrect-language explanation. Retry the explanation.")
                except HTTPException:
                    raise
                except Exception as inner_exc:
                    if force_platform and getattr(inner_exc, "status_code", None) in (401, 403, 404, 429):
                        continue
                    raise
            raise HTTPException(502, "Sarvam could not prepare the explanation. Please retry.")
        except HTTPException:
            raise
        except Exception as exc:
            status = getattr(exc, "status_code", None)
            log.warning("Video explanation failed: %s (provider status %s)", type(exc).__name__, status)
            if status == 429:
                raise HTTPException(503, "Sarvam is rate limited. Wait briefly and retry the explanation.") from None
            raise HTTPException(502, "Sarvam could not prepare the explanation. Please retry.") from None

    return router
