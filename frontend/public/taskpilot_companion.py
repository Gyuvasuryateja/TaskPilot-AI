"""TaskPilot local desktop companion. Run only while you want approved actions executed."""
import argparse
import getpass
import hashlib
import json
import re
import subprocess
import time
import urllib.error
import urllib.request
import webbrowser
from pathlib import Path
from urllib.parse import urlsplit


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--api", required=True, help="TaskPilot backend HTTPS origin")
    parser.add_argument("--folder", required=True, help="Existing folder for new text files")
    parser.add_argument("--apps", help="Optional local JSON mapping aliases to absolute executable paths")
    args = parser.parse_args()
    api = args.api.rstrip("/")
    parsed = urlsplit(api)
    if parsed.username or parsed.password or parsed.query or parsed.fragment or parsed.path:
        parser.error("Use a backend origin without credentials or a path.")
    if parsed.scheme != "https" and not (parsed.scheme == "http" and parsed.hostname in {"localhost", "127.0.0.1"}):
        parser.error("Use HTTPS, except for localhost development.")
    folder = Path(args.folder).resolve(strict=True)
    if not folder.is_dir():
        parser.error("The selected folder must exist.")
    apps = json.loads(Path(args.apps).read_text(encoding="utf-8")) if args.apps else {}
    token = getpass.getpass("Paste the TaskPilot device token: ").strip()
    if not token.startswith("tp_device_"):
        parser.error("Invalid device token.")
    opener = urllib.request.build_opener(NoRedirect())

    def post(path, data):
        req = urllib.request.Request(api + path, data=json.dumps(data).encode(), method="POST",
            headers={"Authorization": "Bearer " + token, "Content-Type": "application/json"})
        with opener.open(req, timeout=40) as response:
            return json.load(response)

    def execute(action):
        kind = action.get("kind")
        if kind == "open_url":
            url = action.get("url", "")
            parsed_url = urlsplit(url)
            if parsed_url.scheme != "https" or not parsed_url.hostname or parsed_url.username or parsed_url.password:
                raise ValueError("Only HTTPS URLs without credentials are allowed.")
            if not webbrowser.open(url, new=2):
                raise ValueError("The browser did not accept the launch request.")
            return "Browser launch accepted; page loading was not verified."
        if kind == "open_app":
            alias = action.get("app", "")
            path = apps.get(alias)
            if not isinstance(path, str) or not Path(path).is_absolute() or not Path(path).is_file() or Path(path).suffix.lower() != ".exe":
                raise ValueError("Application is not in the local executable allowlist.")
            proc = subprocess.Popen([path], shell=False)
            return "Application launch accepted, process ID " + str(proc.pid) + "."
        if kind == "write_file":
            name = action.get("name", "")
            if not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9 _.-]{0,95}\.(md|txt)", name, re.I) or ".." in name:
                raise ValueError("Unsafe file name.")
            if name.split(".")[0].upper() in {"CON", "PRN", "AUX", "NUL", *("COM" + str(n) for n in range(1,10)), *("LPT" + str(n) for n in range(1,10))}:
                raise ValueError("Reserved file name.")
            content = action.get("content", "")
            if not isinstance(content, str) or not content or len(content) > 30000:
                raise ValueError("Invalid file content.")
            target = folder / name
            with target.open("x", encoding="utf-8") as output:
                output.write(content)
            if hashlib.sha256(target.read_bytes()).digest() != hashlib.sha256(content.encode()).digest():
                raise ValueError("File verification failed.")
            return "New file created and content verified in the selected folder."
        raise ValueError("Unsupported desktop action.")

    print("Paired companion running. Press Ctrl+C to stop. Only approved actions are executed.")
    while True:
        try:
            job = post("/automation/device/claim", {})
        except urllib.error.HTTPError as error:
            if error.code in (401, 403):
                print("Device token rejected or revoked. Stopping.")
                break
            print("Backend unavailable; retrying claim.")
            time.sleep(10)
            continue
        except (OSError, ValueError):
            print("Connection unavailable; retrying claim.")
            time.sleep(10)
            continue
        if not job.get("job_id"):
            time.sleep(5)
            continue
        try:
            detail = execute(job["action"])
            success = True
        except (ValueError, OSError, KeyError, TypeError) as error:
            detail, success = str(error)[:400], False
        print(("Completed: " if success else "Failed: ") + detail)
        result = {"job_id": job["job_id"], "index": job["index"], "claim": job["claim"],
                  "success": success, "detail": detail}
        # Retry only the report, never the device action.
        while True:
            try:
                post("/automation/device/result", result)
                break
            except urllib.error.HTTPError as error:
                if error.code in (401, 403, 404, 409):
                    print("Result could not be recorded. Check the workspace before retrying.")
                    return
                time.sleep(10)
            except (OSError, ValueError):
                time.sleep(10)


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        print("\nCompanion stopped.")

