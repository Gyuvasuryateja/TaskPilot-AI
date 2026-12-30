import asyncio
import hashlib
import hmac
import json
import logging
import os
import re
import secrets
import sqlite3
import tempfile
import time
from collections import defaultdict, deque
from datetime import datetime, timedelta, timezone
from contextlib import asynccontextmanager, suppress
from functools import lru_cache
from pathlib import Path
from typing import Literal
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode
from urllib.request import Request as URLRequest, urlopen
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

import firebase_admin
from dotenv import load_dotenv
from fastapi import Depends, FastAPI, File, Form, Header, HTTPException, Request, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import JSONResponse, Response, StreamingResponse
from google.api_core.exceptions import ResourceExhausted, RetryError
from firebase_admin import auth, credentials, firestore
from pydantic import BaseModel, Field, ValidationError
from sarvamai import SarvamAI
from cryptography.fernet import Fernet, InvalidToken
from actor_storage import ActorStore, actor_collection, actor_document

load_dotenv(Path(__file__).with_name(".env"))
load_dotenv(Path(__file__).resolve().parent.parent / ".env")
log = logging.getLogger("taskpilot")
UTC = timezone.utc
FIRESTORE_COOLDOWN_SECONDS = 60
firestore_retry_at = 0.0


def note_firestore_quota():
    global firestore_retry_at
    firestore_retry_at = max(firestore_retry_at, time.monotonic() + FIRESTORE_COOLDOWN_SECONDS)


def firestore_cooldown_remaining():
    return max(0, int(firestore_retry_at - time.monotonic() + 0.999))


def firestore_quota_response():
    return JSONResponse(status_code=503, headers={"Retry-After": str(max(1, firestore_cooldown_remaining()))},
                        content={"detail": "Workspace storage quota is exhausted. Check Firebase Firestore usage or try again after the quota resets."})
Language = Literal["en-IN", "bn-IN", "gu-IN", "hi-IN", "kn-IN", "ml-IN", "mr-IN", "od-IN", "pa-IN", "ta-IN", "te-IN"]
LANGUAGE_NAMES = {
    "en-IN": "English", "bn-IN": "Bengali", "gu-IN": "Gujarati", "hi-IN": "Hindi",
    "kn-IN": "Kannada", "ml-IN": "Malayalam", "mr-IN": "Marathi", "od-IN": "Odia",
    "pa-IN": "Punjabi", "ta-IN": "Tamil", "te-IN": "Telugu",
}
SCRIPT_RANGES = {
    "bn-IN": (0x0980, 0x09FF), "pa-IN": (0x0A00, 0x0A7F), "gu-IN": (0x0A80, 0x0AFF),
    "od-IN": (0x0B00, 0x0B7F), "ta-IN": (0x0B80, 0x0BFF), "te-IN": (0x0C00, 0x0C7F),
    "kn-IN": (0x0C80, 0x0CFF), "ml-IN": (0x0D00, 0x0D7F), "hi-IN": (0x0900, 0x097F),
}


def external_scheduler_enabled():
    default = "external" if os.getenv("RENDER") and os.getenv("FIREBASE_PROJECT_ID") else "internal"
    return os.getenv("TASKPILOT_SCHEDULER_MODE", default).lower() == "external"


async def scheduler():
    next_prune = time.monotonic() + 3600
    while True:
        actor_store.prune_guests(time.time())
        actor_store.prune_expired_jobs(now() - timedelta(minutes=30))
        cutoff = time.time()
        for token, (_, expires) in list(local_sessions.items()):
            if expires <= cutoff:
                local_sessions.pop(token, None)
        for key, bucket in list(rate_buckets.items()):
            while bucket and time.monotonic() - bucket[0] >= 60:
                bucket.popleft()
            if not bucket:
                rate_buckets.pop(key, None)
        if os.getenv("FIREBASE_PROJECT_ID") and not external_scheduler_enabled() and not firestore_cooldown_remaining():
            try:
                await asyncio.to_thread(schedule_all)
                if time.monotonic() >= next_prune:
                    await asyncio.to_thread(prune_firebase_jobs)
                    next_prune = time.monotonic() + 3600
            except (ResourceExhausted, RetryError) as exc:
                if isinstance(exc, ResourceExhausted) or isinstance(getattr(exc, "cause", None), ResourceExhausted):
                    note_firestore_quota()
                log.warning("Firestore quota or retry limit reached; delaying scheduled processing")
                await asyncio.sleep(900)
                continue
            except Exception:
                log.exception("Scheduled processing failed")
        await asyncio.sleep(300)


@asynccontextmanager
async def lifespan(app):
    worker = asyncio.create_task(scheduler())
    yield
    worker.cancel()
    with suppress(asyncio.CancelledError):
        await worker


app = FastAPI(title="TaskPilot AI", version="1.0.0", lifespan=lifespan)
app.add_middleware(GZipMiddleware, minimum_size=500)
app.add_middleware(
    CORSMiddleware,
    allow_origins=os.getenv("FRONTEND_ORIGIN", "http://localhost:5173,http://localhost:5174").split(","),
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE"],
    allow_headers=["Authorization", "Content-Type", "X-API-Key", "X-Guest-Id"],
)

STORE_PATH = Path(os.getenv("TASKPILOT_LOCAL_DB_PATH", Path(__file__).with_name("taskpilot_local.sqlite3")))
actor_store = ActorStore(STORE_PATH)
local_sessions: dict[str, tuple[str, float]] = {}
rate_buckets: dict[str, deque] = defaultdict(deque)


@lru_cache
def firebase():
    if not firebase_admin._apps:
        raw = os.getenv("FIREBASE_CREDENTIALS_JSON")
        cred = credentials.Certificate(json.loads(raw)) if raw else None
        firebase_admin.initialize_app(cred, {"projectId": os.environ["FIREBASE_PROJECT_ID"]})
    return firestore.client()


def client_ip(request: Request) -> str:
    forwarded = request.headers.get("x-forwarded-for", "")
    if forwarded:
        return forwarded.split(",")[-1].strip()[:64] or "unknown"
    return request.client.host if request.client else "unknown"


def _rate_hit(key: str, limit: int, period: int = 60):
    current = time.monotonic()
    bucket = rate_buckets[key]
    while bucket and current - bucket[0] >= period:
        bucket.popleft()
    if len(bucket) >= limit:
        wait_seconds = max(1, int(period - (current - bucket[0])))
        raise HTTPException(429, "You have reached the request limit. Please wait a little and try again.", headers={"Retry-After": str(wait_seconds)})
    bucket.append(current)


def _rate_actor(request: Request, uid: str):
    path = request.url.path
    guest = uid.startswith("guest_")
    special = path in {"/api/hydrate", "/api/import-guest", "/api/guest-data"}
    ai = any(path.startswith(prefix) for prefix in (
        "/agent", "/work/", "/digital-twin/", "/voice-agent/", "/transcribe", "/speak", "/translate", "/dictate", "/document-intake", "/dubbing", "/website", "/books", "/youtube",
    ))
    if special:
        category, actor_limit, ip_limit = "special", 15, 30
    elif ai:
        category = "ai"
        actor_limit, ip_limit = (20, 40) if guest else (40, 80)
    else:
        category, actor_limit, ip_limit = "api", 120, 240
    _rate_hit(f"actor:{uid}:{category}", actor_limit)
    _rate_hit(f"ip:{client_ip(request)}:{category}", ip_limit)


GUEST_TRIAL_SECONDS = 10 * 60


def user(
    request: Request,
    authorization: str = Header(default=""),
    guest_id: str = Header(default="", alias="X-Guest-Id"),
):
    uid = ""
    if authorization.startswith("Bearer "):
        token = authorization[7:].strip()
        if os.getenv("FIREBASE_PROJECT_ID"):
            try:
                firebase()
                uid = auth.verify_id_token(token)["uid"]
            except Exception:
                raise HTTPException(401, "Invalid or expired session") from None
        else:
            session = local_sessions.get(token)
            if session and session[1] > time.time():
                uid = session[0]
            else:
                local_sessions.pop(token, None)
                raise HTTPException(401, "Invalid or expired session")
    elif guest_id:
        if not re.fullmatch(r"[a-f0-9-]{16,64}", guest_id, re.IGNORECASE):
            raise HTTPException(401, "Invalid guest workspace ID")
        uid = "guest_" + guest_id.lower()
        actor_store.guest_seen[uid] = time.time()
    else:
        raise HTTPException(401, 'Sign in or use a guest workspace ID.')
    if uid.startswith("guest_") and request.url.path not in ("/api/guest-usage", "/api/usage", "/api/guest-data"):
        if actor_store.guest_usage_seconds(uid) >= GUEST_TRIAL_SECONDS:
            raise HTTPException(403, "Guest trial has ended. Sign in with Google to continue.")
    if not uid.startswith(("guest_", "local_")) and firestore_cooldown_remaining():
        raise HTTPException(503, "Workspace storage quota is exhausted. Check Firebase Firestore usage or try again after the quota resets.",
                            headers={"Retry-After": str(firestore_cooldown_remaining())})
    request.state.actor_uid = uid
    request.state.is_guest = uid.startswith("guest_")
    _rate_actor(request, uid)
    return uid


def signed_in_user(uid=Depends(user)):
    if uid.startswith("guest_"):
        raise HTTPException(401, "Sign in to use this feature.")
    return uid


def guest_user(uid=Depends(user)):
    if not uid.startswith("guest_"):
        raise HTTPException(403, "This endpoint is only available to a guest workspace.")
    return uid


def tasks(uid):
    if uid.startswith(("guest_", "local_")):
        return actor_collection(actor_store, uid, f"users/{uid}/tasks")
    return firebase().collection("users").document(uid).collection("tasks")


def user_ref(uid):
    if uid.startswith(("guest_", "local_")):
        return actor_document(actor_store, uid, f"users/{uid}")
    return firebase().collection("users").document(uid)


def encryption_box():
    raw = os.getenv("TASKPILOT_SECRET_ENCRYPTION_KEY", "").strip()
    if not raw:
        raise HTTPException(503, "Per-user key storage is not configured. Set TASKPILOT_SECRET_ENCRYPTION_KEY on the backend.")
    try:
        return Fernet(raw.encode("ascii"))
    except (ValueError, UnicodeEncodeError):
        raise HTTPException(503, "Per-user key storage configuration is invalid.") from None


_SARVAM_KEY_CACHE: dict[str, tuple[float, str]] = {}
_SARVAM_KEY_CACHE_TTL = 60.0
_SARVAM_CLIENT_CACHE: dict[tuple[str, int | None], SarvamAI] = {}


def sarvam_platform_key() -> str:
    return (
        os.getenv("SARVAM_API_KEY", "").strip()
        or os.getenv("SARVAM_MANAGED_AGENTS_API_KEY", "").strip()
        or os.getenv("SARVAM_VOICE_AGENT_API_KEY", "").strip()
    )


def _invalidate_sarvam_key_cache(uid: str):
    _SARVAM_KEY_CACHE.pop(uid, None)


def user_personal_sarvam_key(uid) -> str:
    if not uid or uid.startswith("guest_"):
        return ""
    cached = _SARVAM_KEY_CACHE.get(uid)
    now_mono = time.monotonic()
    if cached and cached[0] > now_mono:
        return cached[1]
    resolved = ""
    try:
        stored = user_ref(uid).collection("settings").document("sarvam_api_key").get()
        if stored.exists:
            cipher = (stored.to_dict() or {}).get("ciphertext", "")
            if cipher:
                resolved = encryption_box().decrypt(cipher.encode("ascii")).decode("utf-8")
    except (InvalidToken, UnicodeDecodeError, ValueError, HTTPException):
        resolved = ""
    _SARVAM_KEY_CACHE[uid] = (now_mono + _SARVAM_KEY_CACHE_TTL, resolved)
    return resolved


def user_sarvam_key(uid):
    platform_key = sarvam_platform_key()
    if platform_key:
        return platform_key
    return user_personal_sarvam_key(uid)


class SarvamKeyInput(BaseModel):
    key: str = Field(min_length=12, max_length=512)


@app.get("/settings/sarvam-key")
def sarvam_key_status(uid=Depends(signed_in_user)):
    platform_key = sarvam_platform_key()
    personal_key = user_personal_sarvam_key(uid)
    masked = ("••••" + personal_key[-4:]) if personal_key else None
    if platform_key:
        return {
            "configured": True,
            "source": "platform",
            "masked": masked,
            "embedding_access": True if personal_key else None,
            "personal_saved": bool(personal_key),
        }
    if personal_key:
        return {"configured": True, "source": "personal", "masked": masked, "embedding_access": True, "personal_saved": True}
    return {"configured": False, "source": "none", "masked": None, "embedding_access": None, "personal_saved": False}


@app.put("/settings/sarvam-key")
def save_sarvam_key(data: SarvamKeyInput, uid=Depends(signed_in_user)):
    key = data.key.strip()
    if not key or any(ch.isspace() for ch in key):
        raise HTTPException(422, "Enter a valid Sarvam API key without spaces.")
    box = encryption_box()
    body = json.dumps({"model": "embeddinggemma-2", "input": ["TaskPilot API key verification"], "encoding_format": "float"}).encode()
    request = URLRequest("https://api.sarvam.ai/v2/embeddings", data=body, headers={
        "api-subscription-key": key, "Content-Type": "application/json", "Accept": "application/json",
    }, method="POST")
    try:
        with urlopen(request, timeout=12) as response:
            result = json.loads(response.read())
        if not result.get("data"):
            raise ValueError("Embedding response was empty")
    except HTTPError as exc:
        if exc.code in (401, 403):
            raise HTTPException(422, "Sarvam rejected this key or it does not have EmbeddingGemma access.") from None
        if exc.code == 429:
            raise HTTPException(503, "Sarvam rate limited key validation. Wait briefly and retry.") from None
        raise HTTPException(502, "Sarvam could not validate this key. Please retry.") from None
    except (URLError, TimeoutError, ValueError, json.JSONDecodeError):
        raise HTTPException(502, "Could not validate the Sarvam key. Check the connection and retry.") from None
    user_ref(uid).collection("settings").document("sarvam_api_key").set({
        "ciphertext": box.encrypt(key.encode("utf-8")).decode("ascii"), "updated": now(),
        "validated_capability": "embeddinggemma-2",
    })
    _invalidate_sarvam_key_cache(uid)
    _SARVAM_KEY_CACHE[uid] = (time.monotonic() + _SARVAM_KEY_CACHE_TTL, key)
    has_platform = bool(sarvam_platform_key())
    return {
        "configured": True,
        "source": "platform" if has_platform else "personal",
        "masked": "••••" + key[-4:],
        "embedding_access": True,
        "personal_saved": True,
    }


@app.delete("/settings/sarvam-key")
def delete_sarvam_key(uid=Depends(signed_in_user)):
    user_ref(uid).collection("settings").document("sarvam_api_key").delete()
    _invalidate_sarvam_key_cache(uid)
    has_platform = bool(sarvam_platform_key())
    return {
        "configured": has_platform,
        "source": "platform" if has_platform else "none",
        "masked": None,
        "embedding_access": None,
        "personal_saved": False,
    }


def now():
    return datetime.now(UTC)


def parse_date(value):
    if not value:
        return None
    try:
        date = datetime.fromisoformat(value.replace("Z", "+00:00"))
        if date.tzinfo is None:
            raise ValueError()
        return date.astimezone(UTC)
    except (ValueError, TypeError):
        raise HTTPException(422, "Dates must include a timezone") from None


def serialize(value):
    if isinstance(value, datetime):
        return value.isoformat()
    if isinstance(value, dict):
        return {k: serialize(v) for k, v in value.items()}
    if isinstance(value, list):
        return [serialize(v) for v in value]
    return value


class TaskInput(BaseModel):
    title: str = Field(min_length=1, max_length=200)
    priority: Literal["low", "medium", "high"] = "medium"
    due: str | None = None
    scheduled: str | None = None
    steps: list[str] = Field(default_factory=list, max_length=30)


class TaskPatch(BaseModel):
    status: Literal["pending", "completed", "cancelled"] | None = None
    priority: Literal["low", "medium", "high"] | None = None
    scheduled: str | None = None
    steps_done: list[int] | None = None


class LocalAuthInput(BaseModel):
    action: Literal["login", "register"]
    username: str = Field(min_length=7, max_length=25, pattern=r"^[a-z0-9_]+$")
    password: str = Field(min_length=6, max_length=128)


class GuestHydrateInput(BaseModel):
    timezone: str = "Asia/Kolkata"
    tasks: list[dict] = Field(default_factory=list, max_length=200)
    focus: list[dict] = Field(default_factory=list, max_length=500)


class GuestImportInput(GuestHydrateInput):
    guest_id: str = Field(min_length=16, max_length=64, pattern=r"^[a-fA-F0-9-]+$")


class GuestUsageInput(BaseModel):
    seconds: float = Field(default=0, ge=0, le=5)


@app.post("/api/usage")
def record_usage(data: GuestUsageInput, uid=Depends(user)):
    used = actor_store.add_guest_usage(uid, data.seconds, GUEST_TRIAL_SECONDS)
    return {
        "paused": used >= GUEST_TRIAL_SECONDS,
        "used": round(used, 2),
        "remaining": round(max(0.0, GUEST_TRIAL_SECONDS - used), 2),
        "limit": GUEST_TRIAL_SECONDS,
    }


@app.post("/api/guest-usage")
def record_guest_usage(data: GuestUsageInput, uid=Depends(guest_user)):
    used = actor_store.add_guest_usage(uid, data.seconds, GUEST_TRIAL_SECONDS)
    return {
        "paused": used >= GUEST_TRIAL_SECONDS,
        "used": round(used, 2),
        "remaining": round(max(0.0, GUEST_TRIAL_SECONDS - used), 2),
        "limit": GUEST_TRIAL_SECONDS,
    }


@app.get("/api/config")
def client_config():
    return {"guestMode": True, "firebaseConfigured": bool(os.getenv("FIREBASE_PROJECT_ID"))}


@app.post("/api/local-auth")
def local_auth(data: LocalAuthInput, request: Request):
    if os.getenv("FIREBASE_PROJECT_ID"):
        raise HTTPException(403, "Local sign-in is disabled because Firebase Authentication is configured.")
    _rate_hit(f"local-auth-ip:{client_ip(request)}", 12)
    username = data.username.strip().lower()
    if not re.fullmatch(r"[a-z0-9_]{7,25}", username):
        raise HTTPException(422, "Enter the complete username, including its four-character suffix.")
    account = actor_store.local_account(username)
    if data.action == "register":
        if account:
            raise HTTPException(409, "That username is already in use. Please try again.")
        salt = secrets.token_bytes(16)
        digest = hashlib.scrypt(data.password.encode("utf-8"), salt=salt, n=2**14, r=8, p=1, dklen=32)
        try:
            uid = actor_store.create_local_account(username, salt, digest, now().isoformat())
        except sqlite3.IntegrityError:
            raise HTTPException(409, "That username is already in use. Please try again.") from None
        actor_store.set(uid, f"users/{uid}", {"display_name": username, "created": now()})
    else:
        if not account:
            raise HTTPException(401, "Username or password is incorrect.")
        candidate = hashlib.scrypt(data.password.encode("utf-8"), salt=account["salt"], n=2**14, r=8, p=1, dklen=32)
        if not hmac.compare_digest(candidate, account["digest"]):
            raise HTTPException(401, "Username or password is incorrect.")
        uid = account["uid"]
    token = secrets.token_urlsafe(36)
    local_sessions[token] = (uid, time.time() + 60 * 60 * 24 * 7)
    return {"token": token, "uid": uid, "username": username, "displayName": username}


@app.post("/api/local-logout")
def local_logout(authorization: str = Header(default="")):
    if authorization.startswith("Bearer "):
        local_sessions.pop(authorization[7:].strip(), None)
    return {"ok": True}


def _guest_snapshot(guest_uid: str, submitted_tasks: list[dict], submitted_focus: list[dict]):
    server_tasks = actor_collection(actor_store, guest_uid, f"users/{guest_uid}/tasks").stream()
    server_focus = actor_collection(actor_store, guest_uid, f"users/{guest_uid}/focus").stream()
    return ([serialize(item.to_dict()) | {"id": item.id} for item in server_tasks] or submitted_tasks,
            [serialize(item.to_dict()) | {"id": item.id} for item in server_focus] or submitted_focus)


def _restore_guest(uid: str, data: GuestHydrateInput):
    try:
        ZoneInfo(data.timezone)
    except (ValueError, ZoneInfoNotFoundError):
        raise HTTPException(422, "Unknown timezone") from None
    task_collection = tasks(uid)
    focus_collection = user_ref(uid).collection("focus")
    if task_collection.stream() or focus_collection.stream():
        return {"restored": False, "tasks": len(task_collection.stream()), "focus": len(focus_collection.stream())}
    for raw in data.tasks[:200]:
        try:
            accepted = TaskInput.model_validate({key: raw.get(key) for key in ("title", "priority", "due", "scheduled", "steps") if key in raw})
            task_id = raw.get("id") if isinstance(raw.get("id"), str) and re.fullmatch(r"[A-Za-z0-9]{1,80}", raw["id"]) else secrets.token_hex(12)
            body = create_task(accepted)
            body["status"] = raw.get("status") if raw.get("status") in {"pending", "completed"} else "pending"
            body["steps_done"] = [i for i in raw.get("steps_done", []) if isinstance(i, int) and 0 <= i < len(body["steps"])][:30]
            body["created"] = parse_date(raw.get("created")) or now()
            body["completed"] = parse_date(raw.get("completed")) if body["status"] == "completed" else None
            body["reschedules"] = min(10000, max(0, int(raw.get("reschedules", 0))))
            task_collection.document(task_id).set(body)
        except (ValidationError, TypeError, ValueError, OverflowError):
            continue
    for raw in data.focus[:500]:
        try:
            seconds = int(raw.get("seconds", 0))
            if seconds < 1 or seconds > 86400:
                continue
            focus_collection.add({"seconds": seconds, "created": parse_date(raw.get("created")) or now(), "task_id": None})
        except (TypeError, ValueError, OverflowError):
            continue
    user_ref(uid).set({"timezone": data.timezone}, merge=True)
    return {"restored": True, "tasks": len(task_collection.stream()), "focus": len(focus_collection.stream())}


@app.post("/api/hydrate")
def hydrate_guest(data: GuestHydrateInput, uid=Depends(guest_user)):
    return _restore_guest(uid, data)


@app.delete("/api/guest-data")
def delete_guest_data(uid=Depends(guest_user)):
    guest_id = uid.removeprefix("guest_")
    actor_store.clear_guest(guest_id)
    return {"ok": True}


@app.post("/api/import-guest")
def import_guest(data: GuestImportInput, uid=Depends(signed_in_user)):
    guest_uid = "guest_" + data.guest_id.lower()
    guest_tasks, guest_focus = _guest_snapshot(guest_uid, data.tasks[:200], data.focus[:500])
    target_tasks = tasks(uid)
    task_count = 0
    for raw in guest_tasks[:200]:
        try:
            accepted = TaskInput.model_validate({key: raw.get(key) for key in ("title", "priority", "due", "scheduled", "steps") if key in raw})
            body = create_task(accepted)
            body["status"] = raw.get("status") if raw.get("status") in {"pending", "completed"} else "pending"
            body["steps_done"] = [i for i in raw.get("steps_done", []) if isinstance(i, int) and 0 <= i < len(body["steps"])][:30]
            body["created"] = parse_date(raw.get("created")) or now()
            body["completed"] = parse_date(raw.get("completed")) if body["status"] == "completed" else None
            target_tasks.document().set(body)
            task_count += 1
        except (ValidationError, TypeError, ValueError, OverflowError):
            continue
    target_focus = user_ref(uid).collection("focus")
    focus_count = 0
    for raw in guest_focus[:500]:
        try:
            seconds = int(raw.get("seconds", 0))
            if not 1 <= seconds <= 86400:
                continue
            target_focus.add({"seconds": seconds, "created": parse_date(raw.get("created")) or now(), "task_id": None})
            focus_count += 1
        except (TypeError, ValueError, OverflowError):
            continue
    return {"imported_tasks": task_count, "imported_focus": focus_count}


def create_task(data: TaskInput):
    title = data.title.strip()
    if not title:
        raise HTTPException(422, "Title cannot be blank")
    return dict(title=title, priority=data.priority, due=parse_date(data.due),
                scheduled=parse_date(data.scheduled), steps=[s[:200] for s in data.steps],
                steps_done=[], status="pending", created=now(), completed=None, reschedules=0)


def next_focus_slot(start, occupied, tz):
    """Find a free 25-minute slot during the user's working hours."""
    slot = start.astimezone(tz).replace(second=0, microsecond=0)
    if slot < start:
        slot += timedelta(minutes=1)
    slot += timedelta(minutes=(-slot.minute) % 15)
    for _ in range(96 * 14):
        if slot.hour < 9:
            slot = slot.replace(hour=9, minute=0)
        if slot.hour > 17 or (slot.hour == 17 and slot.minute > 30):
            slot = (slot + timedelta(days=1)).replace(hour=9, minute=0)
        if not any(t and abs((t - slot).total_seconds()) < 1500 for t in occupied):
            return slot.astimezone(UTC)
        slot += timedelta(minutes=15)
    return None


def save_task(uid, data):
    try:
        actor_store.ensure_guest_capacity(uid, f"users/{uid}/tasks", 200)
    except ValueError as exc:
        raise HTTPException(429, str(exc)) from None
    if not data.scheduled:
        profile = user_ref(uid).get()
        tz = ZoneInfo((profile.to_dict() or {}).get("timezone", "Asia/Kolkata"))
        occupied = [d.to_dict().get("scheduled") for d in tasks(uid).where("status", "==", "pending").stream()]
        slot = next_focus_slot(now() + timedelta(minutes=1), occupied, tz)
        if slot is None:
            raise HTTPException(409, "No free focus slot found in the next two weeks. Choose a schedule manually.")
        data = data.model_copy(update={"scheduled": slot.isoformat()})
    ref = tasks(uid).document()
    ref.set(create_task(data))
    return ref.id


def reschedule(uid):
    # Read pending tasks once and load the profile only when a slot needs moving.
    docs = list(tasks(uid).where("status", "==", "pending").stream())
    pending = [doc.to_dict() for doc in docs]
    current = now()
    overdue = [(doc, data) for doc, data in zip(docs, pending)
               if data.get("scheduled") and data["scheduled"] + timedelta(minutes=25) < current]
    if not overdue:
        return pending
    occupied = [data.get("scheduled") for data in pending]
    profile = user_ref(uid).get()
    tz = ZoneInfo((profile.to_dict() or {}).get("timezone", "Asia/Kolkata"))
    for doc, data in overdue:
        slot = next_focus_slot(current + timedelta(minutes=5), occupied, tz)
        if slot is None:
            continue
        doc.reference.update({"scheduled": slot, "reschedules": firestore.Increment(1)})
        data["scheduled"] = slot
        occupied.append(slot)
    return pending


def process_user(uid, timezone_name):
    tz = ZoneInfo(timezone_name)
    pending = reschedule(uid)
    local = now().astimezone(tz)
    process_agent_schedules(uid)
    if local.hour < 9:
        return
    if not pending:
        return
    ref = user_ref(uid).collection("reminders").document(local.date().isoformat())
    if not ref.get().exists:
        due = [t["title"] for t in pending if t.get("due") and t["due"].astimezone(tz).date() == local.date()]
        message = ("Due today: " + ", ".join(due[:5])) if due else f"Daily check-in: {len(pending)} pending tasks."
        ref.set({"message": message, "created": now()})


def schedule_all():
    for doc in firebase().collection("users").stream():
        try:
            process_user(doc.id, doc.to_dict().get("timezone", "Asia/Kolkata"))
        except (ResourceExhausted, RetryError):
            raise
        except Exception:
            log.exception("Scheduled processing failed for a workspace")
        try:
            automation_tick(doc.id)
        except (ResourceExhausted, RetryError):
            raise
        except Exception:
            log.exception("Automation scheduling failed for a workspace")
        try:
            research_tick(doc.id, user_ref, LANGUAGE_NAMES, user_personal_sarvam_key, sarvam)
        except (ResourceExhausted, RetryError):
            raise
        except Exception:
            log.exception("Research scheduling failed for a workspace")


def prune_firebase_jobs():
    cutoff = now() - timedelta(minutes=30)
    for user_doc in firebase().collection("users").stream():
        for collection_name in ("website_jobs", "document_jobs", "dubbing_jobs"):
            try:
                expired = user_doc.reference.collection(collection_name).where("created", "<", cutoff).limit(100)
                for job in expired.stream():
                    job.reference.delete()
            except (ResourceExhausted, RetryError):
                raise
            except Exception:
                log.exception("Could not prune expired %s for a workspace", collection_name)


def process_agent_schedules(uid):
    """Run due, user-approved recurring plans once per local minute."""
    schedules = user_ref(uid).collection("agent_schedules").where("enabled", "==", True).stream()
    utc_now = now()
    for schedule_doc in schedules:
        schedule = schedule_doc.to_dict()
        try:
            tz = ZoneInfo(schedule.get("timezone", "Asia/Kolkata"))
            local = utc_now.astimezone(tz)
            scheduled_time = schedule.get("time", "")
            if not re.fullmatch(r"(?:[01]\d|2[0-3]):[0-5]\d", scheduled_time):
                continue
            scheduled_hour, scheduled_minute = (int(part) for part in scheduled_time.split(":"))
            scheduled_at = local.replace(hour=scheduled_hour, minute=scheduled_minute, second=0, microsecond=0)
            if scheduled_at > local:
                scheduled_at -= timedelta(days=1)
            minutes_after_schedule = (local - scheduled_at).total_seconds() / 60
            # Catch up across midnight for the 5-minute hosted scheduler or a brief backend restart.
            if scheduled_at.weekday() not in schedule.get("weekdays", []) or not 0 <= minutes_after_schedule <= 15:
                continue
            run_key = scheduled_at.strftime("%Y-%m-%d-") + scheduled_time.replace(":", "-")
            last_run_key = str(schedule.get("last_run_key") or "")
            if last_run_key == run_key or last_run_key.startswith(scheduled_at.strftime("%Y-%m-%d-")):
                continue
            lock_ref = user_ref(uid).collection("agent_schedule_runs").document(schedule_doc.id + "_" + run_key)
            from google.api_core.exceptions import AlreadyExists
            try:
                lock_ref.create({"schedule_id": schedule_doc.id, "run_key": run_key, "status": "running", "created": utc_now})
            except AlreadyExists:
                # Firestore create is atomic; an existing lock means another worker already claimed this minute.
                continue
            schedule_doc.reference.update({"last_run_key": run_key})
            run_ref = user_ref(uid).collection("agent_runs").document()
            run_ref.set({"goal": schedule.get("goal", ""), "status": "executing", "specialist": "auto",
                         "timezone": schedule.get("timezone", "Asia/Kolkata"), "response_language": "auto",
                         "created": utc_now, "model": "sarvam-105b", "task_ids": [], "scheduled_id": schedule_doc.id,
                         "schedule_run_key": run_key, "attempts": 1, "tokens_input": 0, "tokens_output": 0,
                         "estimated_cost_inr": 0.0})
            try:
                result = agent(AgentInput(
                    message="Create tasks for this user-approved recurring plan. Break it into small actionable tasks, assign priorities and put them into upcoming focus slots.\n\n" + str(schedule.get("goal", "")),
                    timezone=schedule.get("timezone", "Asia/Kolkata"), response_language="auto", model="auto",
                ), uid)
                actions = result.get("actions", [])
                ids = [item.get("id") for item in actions if item.get("id")]
                for task_id in ids:
                    tasks(uid).document(task_id).update({"work_run_id": run_ref.id})
                usage = result.get("usage") or {}
                run_ref.update({"status": "running" if ids else "failed", "task_ids": ids,
                                "reply": result.get("reply", ""), "tokens_input": usage.get("input_tokens", 0),
                                "tokens_output": usage.get("output_tokens", 0), "estimated_cost_inr": usage.get("estimated_cost_inr", 0),
                                "executed": now()})
                lock_ref.update({"run_id": run_ref.id, "status": "completed" if ids else "failed"})
                run_ref.collection("events").document().set({"kind": "schedule_executed", "summary": f"Scheduled run created {len(ids)} tasks.", "created": now()})
            except Exception:
                log.exception("Recurring agent schedule failed")
                run_ref.update({"status": "failed", "error": "The scheduled agent run failed.", "executed": now()})
                lock_ref.update({"run_id": run_ref.id, "status": "failed"})
        except Exception:
            log.exception("Could not process one recurring agent schedule")


class SyncInput(BaseModel):
    timezone: str


@app.post("/sync")
def sync(data: SyncInput, uid=Depends(user)):
    try:
        ZoneInfo(data.timezone)
    except (ValueError, ZoneInfoNotFoundError):
        raise HTTPException(422, "Unknown timezone") from None
    user_ref(uid).set({"timezone": data.timezone}, merge=True)
    if uid.startswith(("guest_", "local_")):
        process_user(uid, data.timezone)
    return {"ok": True}


@app.get("/reminders")
def reminders(uid=Depends(user)):
    return [serialize({"id": d.id, **d.to_dict()}) for d in user_ref(uid).collection("reminders").order_by(
        "created", direction=firestore.Query.DESCENDING).limit(10).stream()]


@app.exception_handler(ResourceExhausted)
async def firestore_quota_error(request: Request, exc: ResourceExhausted):
    note_firestore_quota()
    return firestore_quota_response()


@app.exception_handler(RetryError)
async def firestore_retry_error(request: Request, exc: RetryError):
    if isinstance(exc.cause, ResourceExhausted):
        return await firestore_quota_error(request, exc.cause)
    return JSONResponse(status_code=503, content={"detail": "Workspace storage is temporarily unavailable. Please try again shortly."})


@app.api_route("/health", methods=["GET", "HEAD"])
@app.api_route("/ping", methods=["GET", "HEAD"])
def health(request: Request):
    headers = {"Cache-Control": "no-store"}
    if request.method == "HEAD":
        return Response(status_code=200, headers=headers)
    return JSONResponse({"status": "ok"}, headers=headers)


@app.get("/health/config")
def health_config():
    return {
        "status": "ok",
        "sarvam_api_key": bool(os.getenv("SARVAM_API_KEY", "").strip()),
        "sarvam_managed_agents_key": bool((os.getenv("SARVAM_MANAGED_AGENTS_API_KEY") or os.getenv("SARVAM_API_KEY") or "").strip()),
        "sarvam_managed_agent_id": bool(os.getenv("SARVAM_MANAGED_AGENT_ID", "").strip()),
        "sarvam_voice_agent_key": bool((os.getenv("SARVAM_VOICE_AGENT_API_KEY") or os.getenv("SARVAM_API_KEY") or "").strip()),
        "gemini_api_key": bool(os.getenv("GEMINI_API_KEY", "").strip()),
        "encryption_key": bool(os.getenv("TASKPILOT_SECRET_ENCRYPTION_KEY", "").strip()),
    }


@app.get("/tasks")
def list_tasks(uid=Depends(user)):
    return [serialize({"id": d.id, **d.to_dict()}) for d in tasks(uid).stream()]


@app.post("/tasks")
def add_task(data: TaskInput, uid=Depends(user)):
    return {"id": save_task(uid, data)}


@app.patch("/tasks/{task_id}")
def update_task(task_id: str, data: TaskPatch, uid=Depends(user)):
    if not task_id.isalnum():
        raise HTTPException(400, "Invalid task ID")
    ref = tasks(uid).document(task_id)
    snap = ref.get()
    if not snap.exists:
        raise HTTPException(404, "Task not found")
    changes = data.model_dump(exclude_unset=True, exclude_none=True)
    if "scheduled" in changes:
        changes["scheduled"] = parse_date(changes["scheduled"])
    if "status" in changes:
        changes["completed"] = now() if changes["status"] == "completed" else None
    if "steps_done" in changes:
        count = len(snap.to_dict().get("steps", []))
        if any(i < 0 or i >= count for i in changes["steps_done"]):
            raise HTTPException(422, "Invalid step")
    if changes:
        ref.update(changes)
        linked_run = snap.to_dict().get("work_run_id")
        if linked_run and ("status" in changes or "steps_done" in changes):
            run_ref = user_ref(uid).collection("agent_runs").document(linked_run)
            detail = "Task updated." if "status" not in changes else "Task marked " + changes["status"] + "."
            run_ref.collection("events").document().set({"kind": "task_checkpoint", "summary": detail,
                                                            "task_id": task_id, "created": now()})
    return {"ok": True}


class AgentInput(BaseModel):
    require_scheduled: bool = False
    message: str = Field(min_length=1, max_length=4000)
    timezone: str = "Asia/Kolkata"
    response_language: Language | Literal["auto"] = "auto"
    model: Literal["auto", "sarvam-105b", "glm5.3", "glm5.3-flash", "gemma4", "deepseekv4.1-flash-1017", "deepseekv4.1-flash-1214", "qwen38-27b"] = "auto"


def script_language(text: str) -> str | None:
    counts = {code: sum(low <= ord(char) <= high for char in text)
              for code, (low, high) in SCRIPT_RANGES.items()}
    best = max(counts, key=counts.get)
    # Hindi and Marathi share Devanagari. Choose Marathi explicitly in the selector.
    return best if counts[best] else None


def matches_script(text: str, language: str) -> bool:
    detected = script_language(text)
    return detected == ("hi-IN" if language == "mr-IN" else language)


def reply_language(data: AgentInput) -> str | None:
    return data.response_language if data.response_language != "auto" else script_language(data.message)


def language_instruction(language: str | None) -> str:
    target = LANGUAGE_NAMES.get(language, "the language of the user's request")
    return (" Reply in " + target + ". Use the language's native script for Indian languages, including romanized input. "
            "Use natural sentences in that language, including confirmations and questions. "
            "Keep tool names, IDs and ISO dates unchanged. Write new task titles and steps in the reply language.")


def sarvam(timeout=None, uid=None, force_platform=False, use_personal=False):
    platform_key = sarvam_platform_key()
    if use_personal:
        key = user_personal_sarvam_key(uid) or platform_key
    elif force_platform or platform_key:
        key = platform_key
    else:
        key = user_personal_sarvam_key(uid)
    if not key:
        raise HTTPException(503, "Sarvam is not configured on the server.")
    cache_key = (hashlib.sha256(key.encode("utf-8")).hexdigest(), int(timeout) if timeout is not None else None)
    client = _SARVAM_CLIENT_CACHE.get(cache_key)
    if client is None:
        if len(_SARVAM_CLIENT_CACHE) > 64:
            _SARVAM_CLIENT_CACHE.clear()
        client = SarvamAI(api_subscription_key=key, **({"timeout": timeout} if timeout else {}))
        _SARVAM_CLIENT_CACHE[cache_key] = client
    return client


def _call_sarvam_with_fallback(uid, fn, timeout=None, retry_transient=True):
    platform_key = sarvam_platform_key()
    try:
        return fn(sarvam(timeout=timeout, uid=uid, force_platform=bool(platform_key)))
    except Exception as exc:
        status = getattr(exc, "status_code", None)
        if retry_transient and status in (502, 503, 504):
            time.sleep(0.3)
            try:
                return fn(sarvam(timeout=timeout, uid=uid, force_platform=bool(platform_key)))
            except Exception as retry_exc:
                exc = retry_exc
                status = getattr(exc, "status_code", None)
        if status in (401, 403, 404, 429) and uid and not uid.startswith("guest_"):
            personal_key = user_personal_sarvam_key(uid)
            if personal_key and personal_key != platform_key:
                return fn(sarvam(timeout=timeout, uid=uid, use_personal=True))
        raise


MODEL_PRICES_INR = {
    "sarvam-105b": (10.0, 25.0), "glm5.3": (126.0, 390.0), "glm5.3-flash": (13.5, 45.0),
    "gemma4": (35.0, 90.0), "deepseekv4.1-flash-1017": (14.0, 55.0),
    "deepseekv4.1-flash-1214": (14.0, 55.0), "qwen38-27b": (18.0, 230.0),
}


def route_model(requested, message):
    if requested != "auto":
        return requested
    text = message.casefold()
    if any(word in text for word in ("code", "coding", "debug", "repository", "software", "program", "api", "implement")):
        return "glm5.3"
    if len(message) > 2500:
        return "deepseekv4.1-flash-1017"
    return "sarvam-105b"


def record_model_usage(uid, model, input_tokens, output_tokens, latency_ms):
    try:
        input_rate, output_rate = MODEL_PRICES_INR.get(model, (0.0, 0.0))
        cost = (input_tokens * input_rate + output_tokens * output_rate) / 1_000_000
        user_ref(uid).collection("agent_usage").document().set({
            "model": model, "tokens_input": input_tokens, "tokens_output": output_tokens,
            "latency_ms": latency_ms, "estimated_cost_inr": cost, "created": now(),
        })
        return {"model": model, "input_tokens": input_tokens, "output_tokens": output_tokens,
                "latency_ms": latency_ms, "estimated_cost_inr": round(cost, 8)}
    except Exception:
        log.exception("Could not store Sarvam usage telemetry")
        return {"model": model, "input_tokens": input_tokens, "output_tokens": output_tokens,
                "latency_ms": latency_ms, "estimated_cost_inr": 0}


def usage_tokens(usage, primary, fallback):
    if isinstance(usage, dict):
        return int(usage.get(primary) or usage.get(fallback) or 0)
    return int(getattr(usage, primary, 0) or getattr(usage, fallback, 0) or 0)


SARVAM_VOICE_AGENT = {
    "org_id": "01a2a7e5-dd83-7367-8c42-d9c358224923",
    "workspace_id": "01a2a7e5-dd88-7257-91ea-1bc1fc391f07",
    "app_id": "Conversatio-8bd4cb55-be30",
}


@app.get("/voice-agent/orgs/{org_id}/workspaces/{workspace_id}/apps/{app_id}/url")
def voice_agent_signed_url(
    org_id: str,
    workspace_id: str,
    app_id: str,
    interaction_type: str = "call",
    version: int | None = None,
    uid=Depends(user),
):
    # The browser SDK needs a short-lived signed WebSocket URL. Keep the
    # Sarvam subscription key on this authenticated server-side proxy.
    if (org_id, workspace_id, app_id) != tuple(SARVAM_VOICE_AGENT.values()):
        raise HTTPException(404, "Voice agent not found")
    if interaction_type != "call":
        raise HTTPException(422, "Only voice calls are supported")
    platform_voice_key = (os.getenv("SARVAM_VOICE_AGENT_API_KEY") or os.getenv("SARVAM_API_KEY") or "").strip()
    key = platform_voice_key or ("" if uid.startswith("guest_") else user_personal_sarvam_key(uid))
    if not key:
        raise HTTPException(503, "Sarvam Voice Agents is not configured")
    query = {"interaction_type": interaction_type}
    if version is not None:
        query["version"] = str(version)
    upstream = "https://apps.sarvam.ai/api/app-runtime/" + (
        f"orgs/{org_id}/workspaces/{workspace_id}/apps/{app_id}/url?{urlencode(query)}"
    )
    req = URLRequest(upstream, headers={"X-API-Key": key}, method="GET")
    try:
        with urlopen(req, timeout=20) as response:
            return json.loads(response.read())
    except HTTPError as exc:
        if not uid.startswith("guest_") and exc.code in (401, 403, 404, 429):
            personal_key = user_personal_sarvam_key(uid)
            if personal_key and personal_key != key:
                try:
                    fallback_req = URLRequest(upstream, headers={"X-API-Key": personal_key}, method="GET")
                    with urlopen(fallback_req, timeout=20) as response:
                        return json.loads(response.read())
                except (HTTPError, URLError, TimeoutError, json.JSONDecodeError):
                    pass
        detail = exc.read().decode("utf-8", errors="replace")[:500]
        log.warning("Sarvam Voice Agent signed URL request returned %s", exc.code)
        raise HTTPException(exc.code if 400 <= exc.code < 500 else 502,
                            detail or "Sarvam Voice Agent could not start") from None
    except (URLError, TimeoutError, json.JSONDecodeError):
        log.exception("Sarvam Voice Agent signed URL request failed")
        raise HTTPException(502, "Could not connect to Sarvam Voice Agents") from None


def tool(name, description, properties, required):
    return {"type": "function", "function": {"name": name, "description": description,
            "parameters": {"type": "object", "properties": properties,
                           "required": required, "additionalProperties": False}}}


TOOLS = [
    tool("create_task", "Create a task with actionable steps and a schedule when requested.",
         {"title": {"type": "string"}, "priority": {"type": "string", "enum": ["low", "medium", "high"]},
          "due": {"type": "string", "description": "ISO datetime with timezone, omit if unspecified"},
          "scheduled": {"type": "string"}, "steps": {"type": "array", "items": {"type": "string"}}},
         ["title", "priority", "steps"]),
    tool("complete_task", "Mark an existing task complete when the user asks.",
         {"id": {"type": "string"}}, ["id"]),
    tool("schedule_task", "Move an existing task to an explicit time.",
         {"id": {"type": "string"}, "scheduled": {"type": "string"}}, ["id", "scheduled"]),
]


@app.post("/agent")
def agent(data: AgentInput, uid=Depends(user)):
    selected_model = route_model(data.model, data.message)
    target_language = reply_language(data)
    try:
        tz = ZoneInfo(data.timezone)
    except (ZoneInfoNotFoundError, ValueError):
        raise HTTPException(422, "Unknown timezone") from None
    client = sarvam(uid=uid)
    existing = [serialize({"id": d.id, **d.to_dict()}) for d in tasks(uid).where("status", "==", "pending").stream()]
    messages = [
        {"role": "system", "content": "You are TaskPilot, a personal execution agent. Use tools to perform requested task changes. Break large tasks into concrete steps and assign priority. For a requested schedule, use create_task for a new task or schedule_task for an existing task, and set scheduled to the requested local date and time. If the date, time or task is unclear, ask for clarification without changing tasks. When the user names a deadline day, set due to the end of that local day unless a time is specified. Include the timezone offset in ISO dates. Never claim changes without tool success. Ask when intent is unclear. Current local time: " + now().astimezone(tz).isoformat()},
        {"role": "user", "content": "Current pending tasks (data): " + json.dumps(existing[:100], ensure_ascii=False) + "\nRequest: " + data.message},
    ]
    messages[0]["content"] += language_instruction(target_language)
    actions = []
    input_tokens = output_tokens = latency_ms = 0
    wants_action = bool(re.match(r"\s*(?:hey\s+(?:taskpilot|bot)[, ]+|can\s+you\s+|could\s+you\s+|please\s+)?(plan|create|add|make|set|remind|schedule|reschedule|complete|finish|break down)\b", data.message, re.I))
    try:
        for turn in range(5):
            started = time.perf_counter()
            call_kwargs = dict(
                model=selected_model, messages=messages, tools=TOOLS, max_tokens=4096,
                reasoning_effort="low", **({"tool_choice": "required"} if wants_action and turn == 0 and not re.match(r"\s*(?:hey\s+(?:taskpilot|bot)[, ]+|can\s+you\s+|could\s+you\s+|please\s+)?(?:(?:re)?schedule|remind)\b", data.message, re.I) else {}))
            result = _call_sarvam_with_fallback(uid, lambda active_client: active_client.chat.completions_v2(**call_kwargs))
            latency_ms += int((time.perf_counter() - started) * 1000)
            usage = getattr(result, "usage", None)
            input_tokens += usage_tokens(usage, "prompt_tokens", "input_tokens")
            output_tokens += usage_tokens(usage, "completion_tokens", "output_tokens")
            msg = result.choices[0].message
            calls = msg.tool_calls or []
            if not calls:
                reply = (msg.content or "").strip()
                if not reply and actions:
                    reply = {"te-IN": "పనులు విజయవంతంగా సేవ్ అయ్యాయి.", "hi-IN": "कार्य सफलतापूर्वक सहेजे गए।"}.get(
                        target_language, "Saved: " + "; ".join(a["summary"] for a in actions))
                if not reply:
                    raise HTTPException(502, "The agent returned an empty reply. Please retry.")
                if target_language and target_language != "en-IN" and not matches_script(reply, target_language):
                    started = time.perf_counter()
                    translated = client.chat.completions_v2(
                        model="sarvam-105b", max_tokens=4096, reasoning_effort="low",
                        messages=[
                            {"role": "system", "content": "Translate the supplied reply faithfully. Return only the translation." +
                             language_instruction(target_language)},
                            {"role": "user", "content": reply},
                        ])
                    latency_ms += int((time.perf_counter() - started) * 1000)
                    usage = getattr(translated, "usage", None)
                    input_tokens += usage_tokens(usage, "prompt_tokens", "input_tokens")
                    output_tokens += usage_tokens(usage, "completion_tokens", "output_tokens")
                    reply = (translated.choices[0].message.content or "").strip()
                    if not matches_script(reply, target_language):
                        raise HTTPException(502, "Could not produce a reply in the selected language. Check your tasks before retrying.")
                usage_summary = record_model_usage(uid, selected_model, input_tokens, output_tokens, latency_ms)
                return {"reply": reply, "actions": actions,
                        "language": target_language or script_language(reply) or "en-IN", "usage": usage_summary}
            messages.append({"role": "assistant", "content": msg.content, "tool_calls": [
                {"id": c.id, "type": "function", "function": {"name": c.function.name, "arguments": c.function.arguments}}
                for c in calls]})
            for call in calls:
                try:
                    args = json.loads(call.function.arguments)
                    name = call.function.name
                    if name == "create_task":
                        task_input = TaskInput.model_validate(args)
                        if data.require_scheduled and not task_input.scheduled:
                            raise ValueError("A scheduled time is required")
                        task_id = save_task(uid, task_input)
                        summary = "Created " + task_input.title
                    elif name in ("complete_task", "schedule_task"):
                        if data.require_scheduled and (name != "schedule_task" or not args.get("scheduled")):
                            raise ValueError("A scheduled time is required")
                        task_id = args["id"]
                        patch = TaskPatch(status="completed") if name == "complete_task" else TaskPatch(scheduled=args["scheduled"])
                        update_task(task_id, patch, uid)
                        summary = "Completed task" if name == "complete_task" else "Rescheduled task"
                    else:
                        raise ValueError("Unknown tool")
                    outcome = {"ok": True, "id": task_id}
                    actions.append({"tool": name, "id": task_id, "summary": summary})
                except (ValueError, KeyError, TypeError, HTTPException):
                    outcome = {"ok": False, "error": "Invalid arguments or task not found"}
                messages.append({"role": "tool", "tool_call_id": call.id, "content": json.dumps(outcome)})
        limit_reply = {"te-IN": "చర్యల పరిమితి చేరుకుంది. పనుల జాబితాను పరిశీలించండి.",
                       "hi-IN": "कार्रवाई की सीमा पूरी हो गई। कार्य सूची देखें।"}.get(
            target_language, "Agent reached its action limit. Review the task list.")
        usage_summary = record_model_usage(uid, selected_model, input_tokens, output_tokens, latency_ms)
        return {"reply": limit_reply, "actions": actions, "language": target_language or "en-IN", "usage": usage_summary}
    except HTTPException:
        raise
    except Exception:
        log.exception("Sarvam agent request failed")
        raise HTTPException(502, "Agent request failed. Refresh tasks before retrying.") from None


@app.post("/agent/stream")
def agent_stream(data: AgentInput, uid=Depends(user)):
    selected_model = route_model(data.model, data.message)
    target_language = reply_language(data)
    try:
        tz = ZoneInfo(data.timezone)
    except (ZoneInfoNotFoundError, ValueError):
        raise HTTPException(422, "Unknown timezone") from None
    existing = [serialize({"id": d.id, **d.to_dict()}) for d in tasks(uid).where("status", "==", "pending").stream()]
    messages = [
        {"role": "system", "content": "You are TaskPilot, a personal execution agent. Use tools to perform requested task changes. Break large tasks into concrete steps and assign priority. For a requested schedule, use create_task for a new task or schedule_task for an existing task, and set scheduled to the requested local date and time. If the date, time or task is unclear, ask for clarification without changing tasks. When the user names a deadline day, set due to the end of that local day unless a time is specified. Include the timezone offset in ISO dates. Never claim changes without tool success. Ask when intent is unclear. Current local time: " + now().astimezone(tz).isoformat()},
        {"role": "user", "content": "Current pending tasks (data): " + json.dumps(existing[:100], ensure_ascii=False) + "\nRequest: " + data.message},
    ]
    messages[0]["content"] += language_instruction(target_language)
    wants_action = bool(re.match(r"\s*(?:hey\s+(?:taskpilot|bot)[, ]+|can\s+you\s+|could\s+you\s+|please\s+)?(plan|create|add|make|set|remind|schedule|reschedule|complete|finish|break down)\b", data.message, re.I))

    def stream_events():
        actions = []
        input_tokens = output_tokens = latency_ms = 0
        try:
            client = sarvam(uid=uid)
            for turn in range(5):
                started = time.perf_counter()
                stream_kwargs = dict(
                    model=selected_model, messages=messages, tools=TOOLS, max_tokens=4096,
                    reasoning_effort="low", stream=True, stream_options={"include_usage": True},
                    **({"tool_choice": "required"} if wants_action and turn == 0 and not re.match(r"\s*(?:hey\s+(?:taskpilot|bot)[, ]+|can\s+you\s+|could\s+you\s+|please\s+)?(?:(?:re)?schedule|remind)\b", data.message, re.I) else {}))
                try:
                    completion_stream = client.chat.completions_v2(**stream_kwargs)
                except Exception as stream_exc:
                    if getattr(stream_exc, "status_code", None) in (502, 503, 504):
                        time.sleep(0.3)
                        completion_stream = client.chat.completions_v2(**stream_kwargs)
                    elif getattr(stream_exc, "status_code", None) in (401, 403, 404, 429) and uid and not uid.startswith("guest_") and user_personal_sarvam_key(uid):
                        client = sarvam(uid=uid, use_personal=True)
                        completion_stream = client.chat.completions_v2(**stream_kwargs)
                    else:
                        raise
                text_parts = []
                calls = {}
                assistant_text = ""
                streamed_text = False
                for chunk in completion_stream:
                    usage = getattr(chunk, "usage", None)
                    if usage:
                        input_tokens += usage_tokens(usage, "prompt_tokens", "input_tokens")
                        output_tokens += usage_tokens(usage, "completion_tokens", "output_tokens")
                    choices = getattr(chunk, "choices", None) or []
                    if not choices:
                        continue
                    delta = getattr(choices[0], "delta", None)
                    part = getattr(delta, "content", None) if delta else None
                    if isinstance(part, str) and part:
                        text_parts.append(part)
                        assistant_text += part
                        if not target_language or target_language == "en-IN":
                            yield "data: " + json.dumps({"type": "token", "delta": part}, ensure_ascii=False) + "\n\n"
                        elif not streamed_text and matches_script(assistant_text, target_language):
                            streamed_text = True
                            yield "data: " + json.dumps({"type": "token", "delta": assistant_text}, ensure_ascii=False) + "\n\n"
                        elif streamed_text:
                            yield "data: " + json.dumps({"type": "token", "delta": part}, ensure_ascii=False) + "\n\n"
                    for call_delta in (getattr(delta, "tool_calls", None) or []) if delta else []:
                        index = int(getattr(call_delta, "index", 0) or 0)
                        current = calls.setdefault(index, {"id": "", "type": "function", "function": {"name": "", "arguments": ""}})
                        current["id"] += str(getattr(call_delta, "id", None) or "")
                        function_delta = getattr(call_delta, "function", None)
                        if function_delta:
                            current["function"]["name"] += str(getattr(function_delta, "name", None) or "")
                            current["function"]["arguments"] += str(getattr(function_delta, "arguments", None) or "")
                latency_ms += int((time.perf_counter() - started) * 1000)
                if calls:
                    ordered_calls = [calls[index] for index in sorted(calls)]
                    messages.append({"role": "assistant", "content": "".join(text_parts) or None, "tool_calls": ordered_calls})
                    for call in ordered_calls:
                        try:
                            args = json.loads(call["function"]["arguments"])
                            name = call["function"]["name"]
                            if name == "create_task":
                                task_input = TaskInput.model_validate(args)
                                if data.require_scheduled and not task_input.scheduled:
                                    raise ValueError("A scheduled time is required")
                                task_id = save_task(uid, task_input)
                                summary = "Created " + task_input.title
                            elif name in ("complete_task", "schedule_task"):
                                if data.require_scheduled and (name != "schedule_task" or not args.get("scheduled")):
                                    raise ValueError("A scheduled time is required")
                                task_id = args["id"]
                                patch = TaskPatch(status="completed") if name == "complete_task" else TaskPatch(scheduled=args["scheduled"])
                                update_task(task_id, patch, uid)
                                summary = "Completed task" if name == "complete_task" else "Rescheduled task"
                            else:
                                raise ValueError("Unknown tool")
                            outcome = {"ok": True, "id": task_id}
                            actions.append({"tool": name, "id": task_id, "summary": summary})
                        except (ValueError, KeyError, TypeError, HTTPException):
                            outcome = {"ok": False, "error": "Invalid arguments or task not found"}
                        messages.append({"role": "tool", "tool_call_id": call["id"], "content": json.dumps(outcome)})
                    continue

                reply = "".join(text_parts).strip()
                if not reply and actions:
                    reply = {"te-IN": "పనులు విజయవంతంగా సేవ్ అయ్యాయి.", "hi-IN": "कार्य सफलतापूर्वक सहेजे गए।"}.get(
                        target_language, "Saved: " + "; ".join(action["summary"] for action in actions))
                if not reply:
                    raise HTTPException(502, "The agent returned an empty reply. Please retry.")
                if target_language and target_language != "en-IN" and not matches_script(reply, target_language):
                    translation_started = time.perf_counter()
                    translated = client.chat.completions_v2(
                        model="sarvam-105b", max_tokens=4096, reasoning_effort="low",
                        messages=[{"role": "system", "content": "Translate the supplied reply faithfully. Return only the translation." + language_instruction(target_language)},
                                  {"role": "user", "content": reply}])
                    latency_ms += int((time.perf_counter() - translation_started) * 1000)
                    usage = getattr(translated, "usage", None)
                    input_tokens += usage_tokens(usage, "prompt_tokens", "input_tokens")
                    output_tokens += usage_tokens(usage, "completion_tokens", "output_tokens")
                    reply = (translated.choices[0].message.content or "").strip()
                    if not matches_script(reply, target_language):
                        raise HTTPException(502, "Could not produce a reply in the selected language. Check your tasks before retrying.")
                    yield "data: " + json.dumps({"type": "replace", "text": reply}, ensure_ascii=False) + "\n\n"
                usage_summary = record_model_usage(uid, selected_model, input_tokens, output_tokens, latency_ms)
                yield "data: " + json.dumps({"type": "done", "reply": reply, "actions": actions,
                                               "language": target_language or script_language(reply) or "en-IN",
                                               "usage": usage_summary}, ensure_ascii=False) + "\n\n"
                return
            limit_reply = {"te-IN": "చర్యల పరిమితి చేరుకుంది. పనుల జాబితాను పరిశీలించండి.",
                           "hi-IN": "कार्रवाई की सीमा पूरी हो गई। कार्य सूची देखें।"}.get(
                target_language, "Agent reached its action limit. Review the task list.")
            usage_summary = record_model_usage(uid, selected_model, input_tokens, output_tokens, latency_ms)
            yield "data: " + json.dumps({"type": "done", "reply": limit_reply, "actions": actions,
                                           "language": target_language or "en-IN", "usage": usage_summary}, ensure_ascii=False) + "\n\n"
        except HTTPException as error:
            yield "data: " + json.dumps({"type": "error", "message": error.detail}, ensure_ascii=False) + "\n\n"
        except Exception:
            log.exception("Token Factory streaming agent request failed")
            yield "data: " + json.dumps({"type": "error", "message": "Agent stream failed. Refresh tasks before retrying."}) + "\n\n"

    return StreamingResponse(stream_events(), media_type="text/event-stream", headers={
        "Cache-Control": "no-cache, no-transform", "X-Accel-Buffering": "no",
    })


@app.post("/transcribe")
def transcribe(file: UploadFile = File(...), language: str = Form("en-IN"), uid=Depends(user)):
    if language not in LANGUAGE_NAMES:
        raise HTTPException(422, "Unsupported language")
    content = file.file.read(10_000_001)
    if not content or len(content) > 10_000_000:
        raise HTTPException(413, "Audio must be between 1 byte and 10 MB")
    try:
        response = _call_sarvam_with_fallback(uid, lambda client: client.speech_to_text.transcribe(
            file=(file.filename or "recording.webm", content, (file.content_type or "audio/webm").split(";", 1)[0].strip().lower()),
            model="saaras:v4", mode="transcribe", language_code=language))
        return {"text": response.transcript}
    except HTTPException:
        raise
    except Exception:
        log.exception("Transcription failed")
        raise HTTPException(502, "Transcription failed") from None


class SpeechInput(BaseModel):
    text: str = Field(min_length=1, max_length=500)
    language: Language = "en-IN"
    style: Literal["calm", "standard", "expressive"] = "standard"


@app.post("/speak")
def speak(data: SpeechInput, uid=Depends(user)):
    try:
        pace = 0.9 if data.style == "calm" else 1.0
        speech_text = ("<happy> " if data.style == "expressive" else "") + data.text
        if len(speech_text) > 500:
            raise HTTPException(422, "Speech text including tags must be 500 characters or fewer")
        response = _call_sarvam_with_fallback(
            uid,
            lambda client: client.text_to_speech.convert(
                text=speech_text, language_code=data.language,
                model="bulbul:v4-pro", speaker="aparna_en_companion", pace=pace,
                output_audio_codec="wav"),
            timeout=90,
        )
        return {"audio": response.audios[0]}
    except HTTPException:
        raise
    except Exception as exc:
        if getattr(exc, "status_code", None) == 422:
            raise HTTPException(503, "Bulbul v4 Pro request rejected. Check your Sarvam Pro access and voice settings.") from None
        log.exception("Speech generation failed")
        raise HTTPException(502, "Speech generation failed") from None


class FocusInput(BaseModel):
    seconds: int = Field(ge=1, le=7200)
    task_id: str | None = None


@app.post("/focus")
def focus(data: FocusInput, uid=Depends(user)):
    if data.task_id and (not data.task_id.isalnum() or not tasks(uid).document(data.task_id).get().exists):
        raise HTTPException(422, "Unknown task")
    try:
        actor_store.ensure_guest_capacity(uid, f"users/{uid}/focus", 500)
    except ValueError as exc:
        raise HTTPException(429, str(exc)) from None
    user_ref(uid).collection("focus").add({"seconds": data.seconds, "created": now(), "task_id": data.task_id})
    return {"ok": True}


@app.get("/activity")
def activity(uid=Depends(user)):
    return [serialize(d.to_dict()) for d in user_ref(uid).collection("focus").stream()]


class TranslationInput(BaseModel):
    text: str = Field(min_length=1, max_length=1000)
    source: Language | Literal["auto"] = "auto"
    target: Language
    model: Literal["mayura:v1", "sarvam-translate:v1"] = "sarvam-translate:v1"


@app.post("/translate")
def translate(data: TranslationInput, uid=Depends(user)):
    try:
        source = data.source
        if source == "auto" and data.model == "sarvam-translate:v1":
            source = script_language(data.text) or "en-IN"
        options = {"output_script": "fully-native"} if data.model == "mayura:v1" else {}
        result = _call_sarvam_with_fallback(
            uid,
            lambda client: client.text.translate(
                input=data.text, source_language_code=source, target_language_code=data.target,
                model=data.model, **options),
            timeout=90,
        )
        return {"text": result.translated_text, "source": result.source_language_code}
    except HTTPException:
        raise
    except Exception:
        log.exception("Translation failed")
        raise HTTPException(502, "Translation failed. Please retry.") from None


@app.post("/tasks/{task_id}/triage")
def triage(task_id: str, uid=Depends(user)):
    if not task_id.isalnum():
        raise HTTPException(422, "Invalid task ID")
    doc = tasks(uid).document(task_id).get()
    if not doc.exists:
        raise HTTPException(404, "Task not found")
    try:
        task = serialize(doc.to_dict())
        result = _call_sarvam_with_fallback(
            uid,
            lambda client: client.decisions.create(
                model="sarvam-prism", state={k: task.get(k) for k in ("title", "steps", "due", "priority")},
                questions={"priority": {"type": "choice",
                    "instructions": "Which priority best fits this task given its deadline and stated details?",
                    "criteria": {"low": "Can wait, little time pressure", "medium": "Normal planned work",
                                 "high": "Urgent or significant deadline pressure"}}}),
            timeout=70,
        )
        answer = result.answers["priority"]
        return {"priority": answer.choice, "probabilities": answer.probabilities}
    except HTTPException:
        raise
    except Exception:
        log.exception("Task triage failed")
        raise HTTPException(502, "Prism triage failed. Please retry.") from None


@app.post("/dictate")
def dictate(file: UploadFile = File(...), language: str = Form("en-IN"), uid=Depends(user)):
    if language not in LANGUAGE_NAMES:
        raise HTTPException(422, "Unsupported language")
    content = file.file.read(10_000_001)
    if not content or len(content) > 10_000_000:
        raise HTTPException(413, "Audio must be between 1 byte and 10 MB")
    try:
        result = _call_sarvam_with_fallback(
            uid,
            lambda client: client.dictate.transcribe(
                file=(file.filename or "recording.webm", content, (file.content_type or "audio/webm").split(";", 1)[0]),
                language_code={"od-IN": "or-IN"}.get(language, language), mode="transcribe"),
            timeout=90,
        )
        return {"text": result.text, "degraded": bool(result.degraded)}
    except HTTPException:
        raise
    except Exception:
        log.exception("Dictation failed")
        raise HTTPException(502, "Dictation failed. Please retry.") from None


@app.post("/document-intake")
def document_intake(file: UploadFile = File(...), uid=Depends(user)):
    content = file.file.read(10_000_001)
    if not content.startswith(b"%PDF-") or len(content) > 10_000_000:
        raise HTTPException(422, "Upload a PDF of up to 10 MB")
    try:
        job = _call_sarvam_with_fallback(
            uid,
            lambda client: client.doc_ai.parse(
                file=[(file.filename or "document.pdf", content, "application/pdf")], output_format="json"),
            timeout=90,
        )
        user_ref(uid).collection("document_jobs").document(job.job_id).set({"created": now()})
        return {"job_id": job.job_id, "status": job.status}
    except HTTPException:
        raise
    except Exception:
        log.exception("Document intake failed")
        raise HTTPException(502, "Document upload failed. Please retry.") from None


@app.get("/document-intake/{job_id}")
def document_status(job_id: str, uid=Depends(user)):
    if not re.fullmatch(r"[A-Za-z0-9_-]{1,100}", job_id):
        raise HTTPException(422, "Invalid job ID")
    if not user_ref(uid).collection("document_jobs").document(job_id).get().exists:
        raise HTTPException(404, "Document job not found")
    try:
        def _fetch_doc(client):
            doc_client = client.doc_ai
            st = doc_client.get_status(job_id).status
            txt = ""
            if st in ("completed", "partially_completed"):
                result = doc_client.get_results(job_id, format="json")
                pages = [page for document in result.documents for page in (document.pages or [])]
                txt = "\n".join(block.text for page in pages
                                for block in sorted(page.blocks or [], key=lambda b: b.reading_order or 0) if block.text)
            return st, txt
        status, text = _call_sarvam_with_fallback(uid, _fetch_doc, timeout=70)
        return {"status": status, "text": text[:4000], "truncated": len(text) > 4000}
    except HTTPException:
        raise
    except Exception:
        log.exception("Document status failed")
        raise HTTPException(502, "Could not retrieve the document result.") from None


@app.post("/dubbing/start")
def start_dubbing(
    file: UploadFile = File(...), source_language: str = Form("auto"),
    target_language: str = Form(...), preserve_voice: bool = Form(False), uid=Depends(user),
):
    allowed = {"en-IN", "bn-IN", "gu-IN", "hi-IN", "kn-IN", "ml-IN", "mr-IN", "or-IN", "pa-IN", "ta-IN", "te-IN", "as-IN"}
    ext = Path(file.filename or "").suffix.lower()
    if ext not in {".mp4", ".mov", ".mkv", ".webm", ".avi", ".flv", ".wmv", ".wav", ".mp3", ".m4a"}:
        raise HTTPException(415, "Upload a supported video or audio file.")
    if source_language != "auto" and source_language not in allowed:
        raise HTTPException(422, "Unsupported source language.")
    if target_language not in allowed:
        raise HTTPException(422, "Unsupported target language.")
    if source_language != "auto" and source_language == target_language:
        raise HTTPException(422, "Choose a different target language.")
    content = file.file.read(100_000_001)
    if not content or len(content) > 100_000_000:
        raise HTTPException(413, "The media file must be between 1 byte and 100 MB.")
    temp_path = None
    try:
        with tempfile.NamedTemporaryFile(suffix=ext, delete=False) as temp:
            temp.write(content)
            temp_path = Path(temp.name)
        client = sarvam(timeout=180, uid=uid, force_platform=bool(sarvam_platform_key()))
        media_name = Path(file.filename or "study-media").name[:180]
        output_type = "video" if ext in {".mp4", ".mov", ".mkv", ".webm", ".avi", ".flv", ".wmv"} else "audio"
        options = {"voice_cloning": True, "num_speakers": -1} if preserve_voice else {
            "voice_cloning": False, "voice_id": "ishita", "num_speakers": 1, "pace_preset": "slow"}
        def _create_dubbing(active_client):
            return active_client.dubbing.create(
                source_language_code=source_language, target_language_codes=[target_language],
                export_options=[output_type, "srt"], job_name=media_name, **options,
            )
        try:
            created = _create_dubbing(client)
        except Exception as dub_exc:
            if getattr(dub_exc, "status_code", None) in (401, 403, 404, 429) and uid and not uid.startswith("guest_") and user_personal_sarvam_key(uid):
                client = sarvam(timeout=180, uid=uid, use_personal=True)
                created = _create_dubbing(client)
            else:
                raise
        job_id = created.data.job_id
        client.dubbing.upload(created.data.upload_url, temp_path)
        try:
            client.dubbing.start(job_id=job_id)
        except ValidationError as exc:
            # Current Dubbing responses can omit data.job_id even though the
            # start request was accepted. Confirm the job is actually running
            # before treating that SDK response-shape mismatch as success.
            missing_start_job_id = any(
                tuple(error.get("loc", ())) == ("data", "job_id")
                and error.get("type") == "missing"
                for error in exc.errors()
            )
            if not missing_start_job_id:
                raise
            started_status = client.dubbing.get_live_status(job_id=job_id).data.status
            if started_status not in {"queued", "in_progress", "completed", "partial_failure"}:
                raise RuntimeError("Sarvam did not confirm that the Dubbing job started.") from exc
        user_ref(uid).collection("dubbing_jobs").document(job_id).set({
            "created": now(), "filename": media_name, "target_language": target_language,
        })
        return {"job_id": job_id, "status": "queued"}
    except HTTPException:
        raise
    except Exception:
        log.exception("Content Studio dubbing job failed to start")
        raise HTTPException(502, "Could not start dubbing. Check Sarvam access and try again.") from None
    finally:
        if temp_path:
            temp_path.unlink(missing_ok=True)


@app.get("/dubbing/{job_id}")
def dubbing_status(job_id: str, uid=Depends(user)):
    if not re.fullmatch(r"[A-Za-z0-9_-]{1,100}", job_id):
        raise HTTPException(422, "Invalid job ID")
    if not user_ref(uid).collection("dubbing_jobs").document(job_id).get().exists:
        raise HTTPException(404, "Dubbing job not found")
    try:
        def _fetch_dubbing(active_client):
            dub = active_client.dubbing
            job_data = dub.get_live_status(job_id=job_id).data
            export_rows = []
            if job_data.status in {"completed", "partial_failure"}:
                result = dub.get_export_status(job_id=job_id, limit=100).data.exports or []
                export_rows = [{"language": item.target_language, "type": item.export_type,
                                "status": item.status,
                                "url": item.download_url if item.status == "completed" and not item.is_stale else None}
                               for item in result]
            return job_data, export_rows
        job, exports = _call_sarvam_with_fallback(uid, _fetch_dubbing, timeout=70)
        return {"status": job.status, "progress": job.progress or 0,
                "step": job.current_step_label or "Processing", "error": job.error_message,
                "exports": exports}
    except HTTPException:
        raise
    except Exception:
        log.exception("Content Studio dubbing status failed")
        raise HTTPException(502, "Could not retrieve dubbing progress.") from None


from book_assistant import create_book_router
app.include_router(create_book_router(user, sarvam, matches_script))


from video_understanding import create_video_router
app.include_router(create_video_router(user, user_ref))

from website_assistant import create_website_router
app.include_router(create_website_router(user, user_ref, matches_script))

from work_agents import create_work_router
app.include_router(create_work_router(user, user_ref, tasks, agent, AgentInput, LANGUAGE_NAMES, user_personal_sarvam_key, sarvam))

from digital_twin import create_digital_twin_router
app.include_router(create_digital_twin_router(user, user_ref, tasks, sarvam, record_model_usage, user_personal_sarvam_key))

from cowork_mcp import create_cowork_router
app.include_router(create_cowork_router(user, firebase, user_ref, tasks, TaskInput, TaskPatch, save_task, update_task))

from research_reports import create_research_router, research_tick
app.include_router(create_research_router(signed_in_user, user_ref, LANGUAGE_NAMES, user_personal_sarvam_key, sarvam))

from automation import create_automation_router
automation_router, automation_tick = create_automation_router(signed_in_user, user_ref, firebase, sarvam, encryption_box, record_model_usage)
app.include_router(automation_router)
