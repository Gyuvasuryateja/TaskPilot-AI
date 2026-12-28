"""Run hosted schedules once from the external scheduler."""
from datetime import datetime, timezone
import sys
from google.api_core.exceptions import ResourceExhausted, RetryError
from main import schedule_all, prune_firebase_jobs


def run():
    try:
        schedule_all()
        # Cleanup is hourly, rather than on every five-minute run.
        if datetime.now(timezone.utc).minute < 5:
            prune_firebase_jobs()
    except (ResourceExhausted, RetryError) as exc:
        if isinstance(exc, ResourceExhausted) or isinstance(getattr(exc, "cause", None), ResourceExhausted):
            print("::error::Firestore quota exceeded. Check Firebase usage and Google Cloud quotas before retrying.")
            return 1
        raise
    return 0


if __name__ == "__main__":
    sys.exit(run())
