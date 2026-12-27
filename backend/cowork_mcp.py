"""A small authenticated MCP connector so Sarvam Cowork can use TaskPilot."""

import hashlib
import json
import logging
import secrets
from datetime import datetime, timezone

from fastapi import APIRouter, Depends, Header, HTTPException, Request
from fastapi.responses import JSONResponse

log = logging.getLogger("taskpilot.cowork_mcp")
UTC = timezone.utc

TOOLS = [
    {"name": "taskpilot_list_tasks", "description": "Read tasks in the authenticated TaskPilot workspace.",
     "inputSchema": {"type": "object", "properties": {}, "additionalProperties": False}},
    {"name": "taskpilot_create_task", "description": "Create a task in the authenticated TaskPilot workspace.",
     "inputSchema": {"type": "object", "properties": {
         "title": {"type": "string", "minLength": 1, "maxLength": 200},
         "priority": {"type": "string", "enum": ["low", "medium", "high"]},
         "due": {"type": "string", "description": "ISO datetime with timezone, if provided"},
         "scheduled": {"type": "string", "description": "ISO datetime with timezone, if provided"},
         "steps": {"type": "array", "items": {"type": "string"}, "maxItems": 30},
     }, "required": ["title"], "additionalProperties": False}},
    {"name": "taskpilot_complete_task", "description": "Mark one of the authenticated user's TaskPilot tasks complete.",
     "inputSchema": {"type": "object", "properties": {"task_id": {"type": "string"}},
                      "required": ["task_id"], "additionalProperties": False}},
    {"name": "taskpilot_reschedule_task", "description": "Reschedule one of the authenticated user's TaskPilot tasks.",
     "inputSchema": {"type": "object", "properties": {"task_id": {"type": "string"},
                      "scheduled": {"type": "string", "description": "ISO datetime with timezone"}},
                      "required": ["task_id", "scheduled"], "additionalProperties": False}},
]


def create_cowork_router(user_dep, firebase, user_ref, tasks_ref, task_input, task_patch, save_task, update_task):
    router = APIRouter()

    def json_safe(value):
        if isinstance(value, datetime):
            return value.isoformat()
        if isinstance(value, dict):
            return {key: json_safe(item) for key, item in value.items()}
        if isinstance(value, (list, tuple)):
            return [json_safe(item) for item in value]
        return value

    @router.post("/cowork/connector-key")
    def create_connector_key(uid=Depends(user_dep)):
        if uid.startswith(("guest_", "local_")):
            raise HTTPException(403, "The Sarvam Cowork connector requires a Firebase account workspace.")
        raw = "tp_cwk_" + secrets.token_urlsafe(36)
        digest = hashlib.sha256(raw.encode()).hexdigest()
        root = firebase().collection("cowork_api_keys")
        profile = user_ref(uid)
        old = profile.get().to_dict() or {}
        previous = old.get("cowork_key_hash")
        if previous:
            root.document(previous).delete()
        root.document(digest).set({"uid": uid, "created": datetime.now(UTC), "label": "Sarvam Cowork connector"})
        profile.set({"cowork_key_hash": digest}, merge=True)
        return {"api_key": raw, "endpoint": "/mcp", "created": datetime.now(UTC).isoformat()}

    @router.delete("/cowork/connector-key")
    def revoke_connector_key(uid=Depends(user_dep)):
        if uid.startswith(("guest_", "local_")):
            raise HTTPException(403, "The Sarvam Cowork connector requires a Firebase account workspace.")
        profile = user_ref(uid)
        data = profile.get().to_dict() or {}
        digest = data.get("cowork_key_hash")
        if digest:
            firebase().collection("cowork_api_keys").document(digest).delete()
            profile.set({"cowork_key_hash": None}, merge=True)
        return {"ok": True}

    def key_user(authorization: str):
        if not authorization.startswith("Bearer "):
            raise HTTPException(401, "A TaskPilot Cowork connector key is required.")
        raw = authorization[7:].strip()
        if not raw.startswith("tp_cwk_") or len(raw) < 40:
            raise HTTPException(401, "Invalid TaskPilot Cowork connector key.")
        digest = hashlib.sha256(raw.encode()).hexdigest()
        snap = firebase().collection("cowork_api_keys").document(digest).get()
        if not snap.exists:
            raise HTTPException(401, "Invalid or revoked TaskPilot Cowork connector key.")
        return snap.to_dict()["uid"]

    def result(request_id, value=None, error=None):
        body = {"jsonrpc": "2.0", "id": request_id}
        body["error" if error else "result"] = error or value
        return JSONResponse(body)

    @router.post("/mcp")
    async def mcp(request: Request, authorization: str = Header(default="")):
        uid = key_user(authorization)
        try:
            payload = await request.json()
        except Exception:
            return result(None, error={"code": -32700, "message": "Invalid JSON"})
        if not isinstance(payload, dict) or payload.get("jsonrpc") != "2.0":
            return result(payload.get("id") if isinstance(payload, dict) else None,
                          error={"code": -32600, "message": "Invalid JSON-RPC request"})
        method = payload.get("method")
        params = payload.get("params") or {}
        request_id = payload.get("id")
        if method == "notifications/initialized" or method == "notifications/cancelled":
            return JSONResponse({}, status_code=202)
        if method == "initialize":
            return result(request_id, {
                "protocolVersion": params.get("protocolVersion", "2025-03-26"),
                "capabilities": {"tools": {"listChanged": False}},
                "serverInfo": {"name": "TaskPilot AI", "version": "1.0.0"},
                "instructions": "Tools operate only on the TaskPilot workspace that issued this connector key.",
            })
        if method == "ping":
            return result(request_id, {})
        if method == "tools/list":
            return result(request_id, {"tools": TOOLS})
        if method != "tools/call":
            return result(request_id, error={"code": -32601, "message": "Method not found"})
        name = params.get("name")
        args = params.get("arguments") or {}
        try:
            if name == "taskpilot_list_tasks":
                docs = tasks_ref(uid).stream()
                value = [{"id": doc.id, **doc.to_dict()} for doc in docs]
            elif name == "taskpilot_create_task":
                model = task_input.model_validate({"title": args.get("title", ""), "priority": args.get("priority", "medium"),
                                                   "due": args.get("due"), "scheduled": args.get("scheduled"),
                                                   "steps": args.get("steps", [])})
                task_id = save_task(uid, model)
                value = {"created": True, "task_id": task_id, "title": model.title}
                user_ref(uid).collection("cowork_audit").document().set({"tool": name, "task_id": task_id, "created": datetime.now(UTC)})
            elif name in {"taskpilot_complete_task", "taskpilot_reschedule_task"}:
                task_id = str(args.get("task_id", ""))
                if not task_id.isalnum():
                    raise HTTPException(422, "Invalid task ID.")
                patch = task_patch(status="completed") if name == "taskpilot_complete_task" else task_patch(scheduled=args.get("scheduled"))
                update_task(task_id, patch, uid)
                value = {"updated": True, "task_id": task_id, "action": name.removeprefix("taskpilot_")}
                user_ref(uid).collection("cowork_audit").document().set({"tool": name, "task_id": task_id, "created": datetime.now(UTC)})
            else:
                return result(request_id, error={"code": -32602, "message": "Unknown TaskPilot tool"})
            value = json_safe(value)
            return result(request_id, {"content": [{"type": "text", "text": json.dumps(value, ensure_ascii=False)}],
                                       "structuredContent": value, "isError": False})
        except HTTPException as error:
            return result(request_id, {"content": [{"type": "text", "text": error.detail}], "isError": True})
        except Exception:
            log.exception("TaskPilot MCP tool failed: %s", name)
            return result(request_id, {"content": [{"type": "text", "text": "TaskPilot could not complete this action."}], "isError": True})

    return router
