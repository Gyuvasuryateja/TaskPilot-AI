"""Firestore-shaped storage for isolated guest and local-auth actors."""
from __future__ import annotations

import json
import sqlite3
import threading
import uuid
import time
from contextlib import contextmanager
from copy import deepcopy
from datetime import datetime
from pathlib import Path


def _encode(value):
    if isinstance(value, datetime):
        return {"__taskpilot_datetime__": value.isoformat()}
    if isinstance(value, dict):
        return {str(k): _encode(v) for k, v in value.items()}
    if isinstance(value, (list, tuple)):
        return [_encode(v) for v in value]
    return value


def _decode(value):
    if isinstance(value, dict):
        if set(value) == {"__taskpilot_datetime__"}:
            try:
                return datetime.fromisoformat(value["__taskpilot_datetime__"])
            except (TypeError, ValueError):
                return value["__taskpilot_datetime__"]
        return {k: _decode(v) for k, v in value.items()}
    if isinstance(value, list):
        return [_decode(v) for v in value]
    return value


class ActorStore:
    def __init__(self, db_path: str | Path):
        self.db_path = str(db_path)
        Path(self.db_path).parent.mkdir(parents=True, exist_ok=True)
        self.lock = threading.RLock()
        self.guests: dict[str, dict[str, dict]] = {}
        self.guest_seen: dict[str, float] = {}
        with self._db() as db:
            db.execute("CREATE TABLE IF NOT EXISTS actor_docs (uid TEXT NOT NULL, path TEXT NOT NULL, body TEXT NOT NULL, PRIMARY KEY(uid,path))")
            db.execute("CREATE TABLE IF NOT EXISTS guest_usage (uid TEXT PRIMARY KEY, seconds REAL NOT NULL DEFAULT 0)")
            db.execute("CREATE TABLE IF NOT EXISTS local_accounts (username TEXT PRIMARY KEY, uid TEXT UNIQUE NOT NULL, salt BLOB NOT NULL, digest BLOB NOT NULL, created TEXT NOT NULL)")

    @contextmanager
    def _db(self):
        db = sqlite3.connect(self.db_path, timeout=10)
        db.row_factory = sqlite3.Row
        try:
            yield db
            db.commit()
        except Exception:
            db.rollback()
            raise
        finally:
            db.close()

    def guest_usage_seconds(self, uid: str) -> float:
        with self.lock, self._db() as db:
            row = db.execute("SELECT seconds FROM guest_usage WHERE uid = ?", (uid,)).fetchone()
            return float(row["seconds"]) if row else 0.0

    def add_guest_usage(self, uid: str, seconds: float, limit: float) -> float:
        with self.lock, self._db() as db:
            db.execute("INSERT OR IGNORE INTO guest_usage (uid, seconds) VALUES (?, 0)", (uid,))
            db.execute("UPDATE guest_usage SET seconds = MIN(?, seconds + ?) WHERE uid = ?",
                       (limit, max(0, min(5, seconds)), uid))
            row = db.execute("SELECT seconds FROM guest_usage WHERE uid = ?", (uid,)).fetchone()
            return float(row["seconds"])

    def _is_guest(self, uid: str) -> bool:
        return uid.startswith("guest_")

    def get(self, uid: str, path: str) -> dict | None:
        with self.lock:
            if self._is_guest(uid):
                self.guest_seen[uid] = time.time()
                return deepcopy(self.guests.get(uid, {}).get(path))
            with self._db() as db:
                row = db.execute("SELECT body FROM actor_docs WHERE uid=? AND path=?", (uid, path)).fetchone()
            return _decode(json.loads(row["body"])) if row else None

    def set(self, uid: str, path: str, data: dict, merge: bool = False):
        with self.lock:
            current = self.get(uid, path) if merge else None
            body = {**(current or {}), **deepcopy(data)} if merge else deepcopy(data)
            if self._is_guest(uid):
                self.guest_seen[uid] = time.time()
                self.guests.setdefault(uid, {})[path] = body
                return
            encoded = json.dumps(_encode(body), ensure_ascii=False, separators=(",", ":"))
            with self._db() as db:
                db.execute("INSERT INTO actor_docs(uid,path,body) VALUES(?,?,?) ON CONFLICT(uid,path) DO UPDATE SET body=excluded.body", (uid, path, encoded))

    def delete(self, uid: str, path: str):
        with self.lock:
            if self._is_guest(uid):
                self.guests.get(uid, {}).pop(path, None)
                self.guest_seen[uid] = time.time()
                return
            with self._db() as db:
                db.execute("DELETE FROM actor_docs WHERE uid=? AND path=?", (uid, path))

    def list_collection(self, uid: str, path: str):
        prefix = path.rstrip("/") + "/"
        with self.lock:
            if self._is_guest(uid):
                self.guest_seen[uid] = time.time()
                docs = self.guests.get(uid, {})
                return [(key[len(prefix):], deepcopy(value)) for key, value in docs.items()
                        if key.startswith(prefix) and "/" not in key[len(prefix):]]
            with self._db() as db:
                rows = db.execute("SELECT path,body FROM actor_docs WHERE uid=? AND path LIKE ?", (uid, prefix + "%")).fetchall()
            return [(row["path"][len(prefix):], _decode(json.loads(row["body"]))) for row in rows
                    if "/" not in row["path"][len(prefix):]]

    def clear_guest(self, guest_id: str):
        uid = "guest_" + guest_id
        with self.lock:
            self.guests.pop(uid, None)
            self.guest_seen.pop(uid, None)

    def prune_guests(self, now: float, idle_seconds: int = 86400, maximum: int = 2000):
        with self.lock:
            for uid, touched in list(self.guest_seen.items()):
                if now - touched > idle_seconds:
                    self.guest_seen.pop(uid, None)
                    self.guests.pop(uid, None)
            if len(self.guests) > maximum:
                oldest = sorted(self.guest_seen, key=self.guest_seen.get)[:len(self.guests) - maximum]
                for uid in oldest:
                    self.guest_seen.pop(uid, None)
                    self.guests.pop(uid, None)

    def prune_expired_jobs(self, cutoff: datetime):
        collections = {"website_jobs", "document_jobs", "dubbing_jobs"}
        with self.lock:
            for uid, docs in self.guests.items():
                for path, body in list(docs.items()):
                    parts = path.split("/")
                    created = body.get("created") if isinstance(body, dict) else None
                    if len(parts) >= 4 and parts[-2] in collections and isinstance(created, datetime) and created < cutoff:
                        docs.pop(path, None)
            with self._db() as db:
                rows = db.execute("SELECT uid,path,body FROM actor_docs").fetchall()
                expired = []
                for row in rows:
                    parts = row["path"].split("/")
                    body = _decode(json.loads(row["body"]))
                    created = body.get("created") if isinstance(body, dict) else None
                    if len(parts) >= 4 and parts[-2] in collections and isinstance(created, datetime) and created < cutoff:
                        expired.append((row["uid"], row["path"]))
                db.executemany("DELETE FROM actor_docs WHERE uid=? AND path=?", expired)

    def ensure_guest_capacity(self, uid: str, collection: str, cap: int):
        if not self._is_guest(uid):
            return
        count = len(self.list_collection(uid, collection))
        if count >= cap:
            raise ValueError(f"Guest limit reached ({cap}). Reset this guest workspace or sign in to keep more data.")

    def create_local_account(self, username: str, salt: bytes, digest: bytes, created: str):
        uid = "local_" + uuid.uuid4().hex
        with self._db() as db:
            db.execute("INSERT INTO local_accounts(username,uid,salt,digest,created) VALUES(?,?,?,?,?)", (username, uid, salt, digest, created))
        return uid

    def local_account(self, username: str):
        with self._db() as db:
            row = db.execute("SELECT username,uid,salt,digest,created FROM local_accounts WHERE username=?", (username,)).fetchone()
        return dict(row) if row else None

    def actor_rows(self, uid: str):
        with self._db() as db:
            return db.execute("SELECT path FROM actor_docs WHERE uid=?", (uid,)).fetchall()


class Snapshot:
    def __init__(self, reference, data):
        self.reference = reference
        self.id = reference.id
        self.exists = data is not None
        self._data = data

    def to_dict(self):
        return deepcopy(self._data) if self._data is not None else None


class Document:
    def __init__(self, store: ActorStore, uid: str, path: str):
        self.store, self.uid, self.path = store, uid, path
        self.id = path.rsplit("/", 1)[-1]

    def get(self):
        return Snapshot(self, self.store.get(self.uid, self.path))

    def set(self, data, merge=False):
        self.store.set(self.uid, self.path, data, merge)

    def update(self, data):
        current = self.store.get(self.uid, self.path)
        if current is None:
            raise KeyError(self.path)
        for key, value in data.items():
            if type(value).__name__ == "Increment":
                amount = getattr(value, "value", getattr(value, "_value", 1))
                current[key] = (current.get(key) or 0) + amount
            else:
                current[key] = deepcopy(value)
        self.store.set(self.uid, self.path, current)

    def create(self, data):
        if self.store.get(self.uid, self.path) is not None:
            raise ValueError("Document already exists")
        self.set(data)

    def delete(self):
        self.store.delete(self.uid, self.path)

    def collection(self, name):
        return Collection(self.store, self.uid, self.path + "/" + name)


class Collection:
    def __init__(self, store: ActorStore, uid: str, path: str, filters=(), ordering=None, maximum=None):
        self.store, self.uid, self.path = store, uid, path
        self.filters, self.ordering, self.maximum = filters, ordering, maximum

    def document(self, doc_id=None):
        return Document(self.store, self.uid, self.path + "/" + (doc_id or uuid.uuid4().hex))

    def add(self, data):
        reference = self.document()
        reference.set(data)
        return reference, reference.get()

    def where(self, field, operation, value):
        return Collection(self.store, self.uid, self.path, self.filters + ((field, operation, value),), self.ordering, self.maximum)

    def order_by(self, field, direction="ASCENDING"):
        return Collection(self.store, self.uid, self.path, self.filters, (field, direction), self.maximum)

    def limit(self, maximum):
        return Collection(self.store, self.uid, self.path, self.filters, self.ordering, maximum)

    def stream(self):
        result = []
        for doc_id, data in self.store.list_collection(self.uid, self.path):
            accepted = True
            for field, operation, value in self.filters:
                if operation != "==" or data.get(field) != value:
                    accepted = False
                    break
            if accepted:
                result.append(Snapshot(Document(self.store, self.uid, self.path + "/" + doc_id), data))
        if self.ordering:
            field, direction = self.ordering
            result.sort(key=lambda row: (row.to_dict() or {}).get(field) or "", reverse=str(direction).upper().endswith("DESCENDING"))
        return result[:self.maximum] if self.maximum is not None else result


def actor_document(store: ActorStore, uid: str, path: str) -> Document:
    return Document(store, uid, path)


def actor_collection(store: ActorStore, uid: str, path: str) -> Collection:
    return Collection(store, uid, path)
