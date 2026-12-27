import os
from pathlib import Path

from sarvamai import SarvamAI

env_file = Path(__file__).with_name(".env")
for line in env_file.read_text(encoding="utf-8-sig").splitlines():
    if line.startswith("SARVAM_API_KEY="):
        os.environ.setdefault("SARVAM_API_KEY", line.split("=", 1)[1].strip().strip(chr(34) + chr(39)))
        break

key = os.environ.get("SARVAM_API_KEY")
if not key:
    raise SystemExit("Paste your key into .env first.")

client = SarvamAI(api_subscription_key=key)
response = client.chat.completions(
    model="sarvam-105b-conversations",
    messages=[{"role": "user", "content": "Hello! How are you?"}],
)
print(response.choices[0].message.content)