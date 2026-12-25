"""Opt-in live Bulbul/Saaras language smoke test. Requests may consume credits."""
import argparse
import base64
import json
import os
import time
import unicodedata
from datetime import datetime, timezone
from pathlib import Path

from dotenv import load_dotenv
from sarvamai import SarvamAI

SAMPLES = {
    "en-IN": "Review the project plan tomorrow.",
    "bn-IN": "আগামীকাল প্রকল্পের পরিকল্পনাটি পর্যালোচনা করুন।",
    "gu-IN": "આવતીકાલે પ્રોજેક્ટની યોજના તપાસો.",
    "hi-IN": "कल परियोजना की योजना की समीक्षा करें।",
    "kn-IN": "ನಾಳೆ ಯೋಜನೆಯ ರೂಪುರೇಷೆಯನ್ನು ಪರಿಶೀಲಿಸಿ.",
    "ml-IN": "നാളെ പദ്ധതിയുടെ രൂപരേഖ പരിശോധിക്കുക.",
    "mr-IN": "उद्या प्रकल्पाच्या योजनेचे पुनरावलोकन करा.",
    "od-IN": "ଆସନ୍ତାକାଲି ପ୍ରକଳ୍ପର ଯୋଜନା ସମୀକ୍ଷା କରନ୍ତୁ।",
    "pa-IN": "ਭਲਕੇ ਪ੍ਰੋਜੈਕਟ ਦੀ ਯੋਜਨਾ ਦੀ ਸਮੀਖਿਆ ਕਰੋ।",
    "ta-IN": "நாளை திட்டத்தின் செயல்திட்டத்தை மதிப்பாய்வு செய்யுங்கள்.",
    "te-IN": "రేపు ప్రాజెక్ట్ ప్రణాళికను పరిశీలించండి.",
}


def normalized(text):
    text = unicodedata.normalize("NFKC", text).casefold()
    return " ".join("".join(c for c in text if c.isspace() or unicodedata.category(c)[0] in "LMN").split())


def character_error_rate(reference, transcript):
    a, b = normalized(reference), normalized(transcript)
    row = list(range(len(b) + 1))
    for i, x in enumerate(a, 1):
        new = [i]
        for j, y in enumerate(b, 1):
            new.append(min(new[-1] + 1, row[j] + 1, row[j - 1] + (x != y)))
        row = new
    return round(row[-1] / max(1, len(a)), 3)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--env", type=Path)
    parser.add_argument("--report", type=Path, default=Path("bulbul-beta-report.json"))
    parser.add_argument("--audio-dir", type=Path)
    args = parser.parse_args()
    if args.env:
        load_dotenv(args.env)
    load_dotenv(Path(__file__).with_name(".env"))
    load_dotenv(Path(__file__).resolve().parent.parent / ".env")
    key = os.environ.get("SARVAM_API_KEY")
    if not key:
        raise SystemExit("Set SARVAM_API_KEY before running.")
    client = SarvamAI(api_subscription_key=key, timeout=90)
    if args.audio_dir:
        args.audio_dir.mkdir(parents=True, exist_ok=True)
    results = []
    cases = [(lang, text, "standard") for lang, text in SAMPLES.items()]
    cases += [(lang, SAMPLES[lang], "expressive") for lang in ("en-IN", "hi-IN", "te-IN")]
    for lang, text, style in cases:
        item = {"language": lang, "style": style, "input": text, "model": "bulbul:v4-pro",
                "speaker": "aparna_en_companion", "pace": 1.0}
        start = time.monotonic()
        try:
            prompt = ("<happy> " if style == "expressive" else "") + text
            speech = client.text_to_speech.convert(text=prompt, language_code=lang,
                model="bulbul:v4-pro", speaker="aparna_en_companion", pace=1.0, output_audio_codec="wav")
            audio = base64.b64decode(speech.audios[0], validate=True)
            item["tts_seconds"] = round(time.monotonic() - start, 2)
            item["audio_bytes"] = len(audio)
            if args.audio_dir:
                (args.audio_dir / f"{lang}-{style}.wav").write_bytes(audio)
            transcript = client.speech_to_text.transcribe(file=("sample.wav", audio, "audio/wav"),
                model="saaras:v4", mode="transcribe", language_code=lang).transcript
            item["transcript"] = transcript
            item["round_trip_character_error_rate"] = character_error_rate(text, transcript)
            item["status"] = "completed"
        except Exception as exc:
            item["status"] = "failed"
            item["error_type"] = type(exc).__name__
            item["http_status"] = getattr(exc, "status_code", None)
        results.append(item)
        print(lang, style, item["status"], flush=True)
    report = {"created_utc": datetime.now(timezone.utc).isoformat(), "results": results,
              "note": "Round-trip errors can originate in Bulbul or Saaras. Listen to samples before reporting a Bulbul bug."}
    args.report.write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
    if any(r["status"] != "completed" for r in results):
        raise SystemExit(1)


if __name__ == "__main__":
    main()
