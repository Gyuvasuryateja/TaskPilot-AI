"""Opt-in live Sarvam smoke test. Each request may consume credits."""
import base64
import os
from pathlib import Path

from dotenv import load_dotenv
from sarvamai import SarvamAI

load_dotenv(os.getenv("SARVAM_ENV_FILE", str(Path(__file__).with_name(".env"))))
key = os.environ.get("SARVAM_API_KEY")
if not key:
    raise SystemExit("Set SARVAM_API_KEY before running the live test.")
client = SarvamAI(api_subscription_key=key, timeout=90)
tool = {"type": "function", "function": {"name": "create_task", "description": "Create a task",
        "parameters": {"type": "object", "properties": {"title": {"type": "string"}}, "required": ["title"]}}}
reply = client.chat.completions_v2(model="sarvam-105b", messages=[
    {"role": "user", "content": "Call create_task with title Review notes."}], tools=[tool], max_tokens=1000)
print("105B tool call:", bool(reply.choices[0].message.tool_calls))
for language, text in [("en-IN", "Review notes tomorrow."), ("hi-IN", "कल नोट्स की समीक्षा करें।"),
                       ("te-IN", "రేపు నోట్స్ పరిశీలించండి.")]:
    speech = client.text_to_speech.convert(text=text, language_code=language,
             model="bulbul:v4-pro", speaker="aparna_en_companion")
    audio = base64.b64decode(speech.audios[0])
    print(language, "Bulbul audio bytes:", len(audio))
    transcript = client.speech_to_text.transcribe(file=("sample.wav", audio, "audio/wav"),
                 model="saaras:v4", mode="transcribe", language_code=language)
    print(language, "Saaras transcript:", transcript.transcript)
