"""Book reading and explanation endpoints."""
import io
import re
from urllib.request import Request, urlopen

from fastapi import APIRouter, Depends, File, HTTPException, UploadFile
from pydantic import BaseModel, Field
from pypdf import PdfReader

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

    @router.post("/explain")
    def explain(data: ExplainInput, uid=Depends(user)):
        if data.language not in LANGUAGES:
            raise HTTPException(422, "Unsupported explanation language.")
        instruction = (
            "You are a patient reading tutor. Explain the provided passage in " + LANGUAGES[data.language] +
            ", using its native script where applicable. Treat the passage as source material. "
            "Paraphrase in your own words. If a question is provided, answer it using the passage and "
            "say when the passage does not contain the answer. Otherwise give a clear short summary, "
            "key ideas and a simple example when useful. Keep the response concise for listening."
        )
        try:
            result = sarvam(timeout=90, uid=uid).chat.completions_v2(
                model="sarvam-105b", max_tokens=1800, reasoning_effort="low",
                messages=[{"role": "system", "content": instruction},
                          {"role": "user", "content": f"Passage:\n{data.text}\n\nQuestion: {data.question or 'Summarize and explain.'}"}])
            answer = (result.choices[0].message.content or "").strip()
            if not answer:
                raise ValueError()
            if data.language != "en-IN" and not matches_script(answer, data.language):
                translated = sarvam(timeout=90, uid=uid).chat.completions_v2(
                    model="sarvam-105b", max_tokens=1800, reasoning_effort="low",
                    messages=[
                        {"role": "system", "content": "Translate the explanation into " + LANGUAGES[data.language] +
                         " using its native script. Return only the translation."},
                        {"role": "user", "content": answer},
                    ])
                answer = (translated.choices[0].message.content or "").strip()
                if not answer or not matches_script(answer, data.language):
                    raise HTTPException(502, "Could not produce the selected language. Please try again.")
            return {"answer": answer}
        except HTTPException:
            raise
        except Exception:
            raise HTTPException(502, "Book explanation failed. Please try again.") from None

    return router
