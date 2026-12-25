"""Public YouTube audiovisual analysis via Gemini, with Sarvam localization."""
import os
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from youtube_assistant import LANGUAGES, video_id


class VideoAnalysisInput(BaseModel):
    url: str = Field(max_length=500)
    language: str


def create_video_router(user, user_ref):
    router = APIRouter(prefix="/youtube/video", tags=["Video understanding"])

    def client():
        key = os.getenv("GEMINI_API_KEY")
        if not key:
            raise HTTPException(503, "Full video analysis requires GEMINI_API_KEY on the backend. Caption summaries remain available.")
        from google import genai
        return genai.Client(api_key=key)

    @router.post("/start")
    def start(data: VideoAnalysisInput, uid=Depends(user)):
        if data.language not in LANGUAGES:
            raise HTTPException(422, "Unsupported explanation language.")
        try:
            ident = video_id(data.url)
        except ValueError:
            raise HTTPException(422, "Enter a valid YouTube video link.") from None
        api = client()
        url = "https://www.youtube.com/watch?v=" + ident
        prompt = (
            "Analyze this public video using both its visuals and audio. In English, describe what the "
            "video is about, the visible actions, demonstrations, diagrams and on-screen text where "
            "legible, and explain the important concepts. Give a chronological outline with approximate "
            "MM:SS timestamps and key takeaways. Separate observed details from uncertainty. "
            "Do not invent scenes or claim to see details that are unclear. Paraphrase speech."
        )
        try:
            interaction = api.interactions.create(
                model=os.getenv("GEMINI_VIDEO_MODEL", "gemini-3.8-flash"),
                input=[{"type": "video", "uri": url, "processing": "auto"},
                       {"type": "text", "text": prompt}],
                background=True, store=True,
            )
            ref = user_ref(uid).collection("video_jobs").document()
            ref.set({"interaction_id": interaction.id, "language": data.language,
                     "created": datetime.now(timezone.utc)})
            return {"job_id": ref.id}
        except Exception:
            raise HTTPException(502, "Video analysis could not start. Check public video availability and Gemini access.") from None
        finally:
            api.close()

    @router.get("/{job_id}")
    def status(job_id: str, uid=Depends(user)):
        ref = user_ref(uid).collection("video_jobs").document(job_id)
        doc = ref.get()
        if not doc.exists:
            raise HTTPException(404, "Video analysis job not found.")
        job = doc.to_dict()
        created = job.get("created")
        if created and datetime.now(timezone.utc) - created > timedelta(hours=2):
            ref.delete()
            raise HTTPException(410, "Video analysis expired. Start it again.")
        api = client()
        try:
            interaction = api.interactions.get(job["interaction_id"])
            state = str(interaction.status).lower()
            if state == "completed":
                text = (interaction.output_text or "").strip()
                if not text:
                    raise HTTPException(502, "Video analysis returned no description.")
                ref.delete()
                return {"status": "completed", "description": text[:40000], "language": job["language"]}
            if state in ("failed", "cancelled", "incomplete", "requires_action"):
                ref.delete()
                raise HTTPException(502, "Video analysis failed. Try a different public video.")
            return {"status": "processing"}
        except HTTPException:
            raise
        except Exception:
            raise HTTPException(502, "Could not check video analysis status. Please retry.") from None
        finally:
            api.close()

    return router
