"""Book reading and explanation endpoints."""
import io
import logging
import re
from urllib.request import Request, urlopen

from fastapi import APIRouter, Depends, File, HTTPException, UploadFile
from pydantic import BaseModel, Field
from pypdf import PdfReader

log = logging.getLogger("taskpilot.books")

MAX_CHARS = 1_000_000
MAX_BYTES = 10_000_000
LANGUAGES = {"en-IN": "English", "hi-IN": "Hindi", "te-IN": "Telugu",
             "bn-IN": "Bengali", "gu-IN": "Gujarati", "kn-IN": "Kannada",
             "ml-IN": "Malayalam", "mr-IN": "Marathi", "od-IN": "Odia",
             "pa-IN": "Punjabi", "ta-IN": "Tamil"}


class BookLink(BaseModel):
    url: str = Field(max_length=300)


class ExplainInput(BaseModel):
    text: str = Field(min_length=1, max_length=12000)
    question: str = Field(default="", max_length=1000)
    language: str = "en-IN"


def create_book_router(user, sarvam, matches_script):
    router = APIRouter(prefix="/books", tags=["Book Assistant"])

    @router.post("/pdf")
    def read_pdf(file: UploadFile = File(...), uid=Depends(user)):
        content = file.file.read(MAX_BYTES + 1)
        if len(content) > MAX_BYTES:
            raise HTTPException(422, "PDF must be at most 10 MB.")
        try:
            reader = PdfReader(io.BytesIO(content))
            if reader.is_encrypted:
                raise HTTPException(422, "Please upload an unlocked PDF.")
            parts, size = [], 0
            for page in reader.pages[:400]:
                part = (page.extract_text() or "").strip()
                if part:
                    parts.append(part)
                    size += len(part) + 2
                if size >= MAX_CHARS:
                    break
            text = "\n\n".join(parts)
            truncated = len(reader.pages) > 400 or len(text) > MAX_CHARS or size >= MAX_CHARS
        except HTTPException:
            raise
        except Exception:
            raise HTTPException(422, "Could not read this PDF.") from None
        if not text.strip():
            raise HTTPException(422, "No selectable text found. Try a text-based PDF.")
        return {"title": file.filename or "Uploaded PDF", "text": text[:MAX_CHARS], "truncated": truncated}

    @router.post("/link")
    def read_link(data: BookLink, uid=Depends(user)):
        match = re.fullmatch(r"https?://(?:www\.)?gutenberg\.org/ebooks/(\d{1,7})/?", data.url.strip(), re.I)
        if not match:
            raise HTTPException(422, "Use a Project Gutenberg book page, such as https://www.gutenberg.org/ebooks/1342.")
        book_id = match.group(1)
        try:
            url = f"https://www.gutenberg.org/cache/epub/{book_id}/pg{book_id}.txt"
            with urlopen(Request(url, headers={"User-Agent": "TaskPilotBookReader/1.0"}), timeout=25) as response:
                raw = response.read(4_000_001)
            if len(raw) > 4_000_000:
                raise HTTPException(422, "This book is too large to import.")
            text = raw.decode("utf-8-sig", errors="replace")
            start = re.search(r"\*\*\* START OF (?:THE|THIS) PROJECT GUTENBERG.*?\*\*\*", text, re.I)
            end = re.search(r"\*\*\* END OF (?:THE|THIS) PROJECT GUTENBERG", text, re.I)
            text = text[start.end() if start else 0:end.start() if end else len(text)].strip()
            if not text:
                raise ValueError()
        except HTTPException:
            raise
        except Exception:
            raise HTTPException(502, "Could not load this Gutenberg book. Try a PDF upload.") from None
        return {"title": f"Project Gutenberg #{book_id}", "text": text[:MAX_CHARS], "truncated": len(text) > MAX_CHARS}

    def _chunk_text(text: str, limit: int = 850) -> list[str]:
        chunks, remaining = [], text.strip()
        while remaining:
            if len(remaining) <= limit:
                chunks.append(remaining)
                break
            split = remaining.rfind("\n", 0, limit)
            if split < limit // 2:
                split = remaining.rfind(". ", 0, limit)
            if split < limit // 2:
                split = remaining.rfind(" ", 0, limit)
            if split < 100:
                split = limit
            chunks.append(remaining[:split].strip())
            remaining = remaining[split:].strip()
        return [c for c in chunks if c]

    def _call_client(uid, force_platform: bool):
        try:
            return sarvam(timeout=90, uid=uid, force_platform=force_platform, use_personal=not force_platform)
        except TypeError:
            if not force_platform:
                return sarvam(timeout=90, uid=uid)
            try:
                return sarvam(timeout=90, uid=uid, force_platform=True)
            except TypeError:
                return sarvam(timeout=90, uid=None)

    def _generate_explanation(uid, instruction: str, user_prompt: str) -> str:
        last_error = None
        for force_platform in (True, False):
            for use_reasoning in (True, False):
                try:
                    client = _call_client(uid, force_platform)
                    kwargs = {
                        "model": "sarvam-105b",
                        "max_tokens": 1600,
                        "messages": [{"role": "system", "content": instruction},
                                     {"role": "user", "content": user_prompt}],
                    }
                    if use_reasoning:
                        kwargs["reasoning_effort"] = "low"
                    result = client.chat.completions_v2(**kwargs)
                    text = (result.choices[0].message.content or "").strip()
                    if text:
                        return text
                except HTTPException:
                    if not force_platform:
                        raise
                except Exception as exc:
                    last_error = exc
                    log.warning("Book explanation attempt failed (platform=%s, reasoning=%s): %s", force_platform, use_reasoning, exc)
        if last_error is not None:
            raise last_error
        raise ValueError("Empty explanation response")

    def _translate_answer(uid, answer: str, target_lang: str) -> str:
        for force_platform in (True, False):
            try:
                client = _call_client(uid, force_platform)
                parts = _chunk_text(answer)
                translated_parts = []
                for part in parts:
                    res = client.text.translate(
                        input=part,
                        source_language_code="en-IN",
                        target_language_code=target_lang,
                        model="sarvam-translate:v1",
                    )
                    translated_parts.append((res.translated_text or "").strip())
                combined = "\n\n".join(p for p in translated_parts if p).strip()
                if combined and matches_script(combined, target_lang):
                    return combined
            except Exception as exc:
                log.warning("Book translate attempt failed (platform=%s): %s", force_platform, exc)
        # Fallback: ask sarvam-105b to translate directly.
        return _generate_explanation(
            uid,
            f"Translate the following explanation faithfully into {LANGUAGES[target_lang]} using its native script. Return only the translation.",
            answer,
        )

    @router.post("/explain")
    def explain(data: ExplainInput, uid=Depends(user)):
        if data.language not in LANGUAGES:
            raise HTTPException(422, "Unsupported explanation language.")
        lang_name = LANGUAGES[data.language]
        base_instruction = (
            f"You are a patient reading tutor. Explain the provided passage clearly in {lang_name}. "
            "Treat the passage as source material and paraphrase in your own words. "
            "If a question is provided, answer it using the passage and say when the passage does not contain the answer. "
            "Otherwise give a clear short summary, key ideas, and a simple example when useful. "
            "Keep the response concise and easy to listen to."
        )
        user_prompt = f"Passage:\n{data.text}\n\nQuestion: {data.question or 'Summarize and explain.'}"
        try:
            answer = _generate_explanation(uid, base_instruction, user_prompt)
            if data.language != "en-IN" and not matches_script(answer, data.language):
                translated = _translate_answer(uid, answer, data.language)
                if translated and matches_script(translated, data.language):
                    answer = translated
                else:
                    log.warning("Book translation did not match script for %s; returning generated text", data.language)
            return {"answer": answer}
        except HTTPException:
            raise
        except Exception as exc:
            log.exception("Book explanation failed (%s)", type(exc).__name__)
            detail = str(exc)
            if "401" in detail or "403" in detail or "auth" in detail.lower():
                raise HTTPException(502, "Sarvam rejected the API key while explaining this document. Check SARVAM_API_KEY on the server.") from None
            if "429" in detail or "rate" in detail.lower():
                raise HTTPException(429, "Sarvam rate limit reached. Wait a few seconds and try again.") from None
            if "timeout" in detail.lower():
                raise HTTPException(504, "The explanation timed out. Try a shorter section or retry in a moment.") from None
            raise HTTPException(502, f"Book explanation failed ({type(exc).__name__}). Please try again.") from None

    return router
