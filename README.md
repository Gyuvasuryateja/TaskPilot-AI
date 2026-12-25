# TaskPilot AI

## Live deployment

**[Open TaskPilot AI](https://taskpilot-ai-alpha.vercel.app/)**

TaskPilot is a personal execution workspace for Sarvam AI Hackathon Resolution 05. It turns natural-language and voice requests into persisted tasks, actionable steps and scheduled work.

## Features

- React, TypeScript, Tailwind and responsive dashboard styling
- FastAPI with Firebase Authentication and per-user Firestore data
- Sarvam 105B tool calling to create, complete and reschedule tasks
- Saaras v4 transcription and Bulbul v4 Pro speech in English and 10 Indian languages
- Task priorities, deadlines, steps, focus sessions, streaks and seven-day analytics
- A scheduler that moves missed time slots and creates a daily in-app reminder after 9 AM in the user's timezone

All dashboard metrics come from stored user activity. A new account starts empty. Voice recordings are sent to Sarvam only after the user stops recording. Spoken reminders are played on request.

## Prerequisites

Python 3.11 or newer, Node.js 20 or newer, a Sarvam API key and a Firebase project are required. Sarvam requests may consume credits.

In the Firebase console, enable Email/Password under Authentication and create a Firestore database. Register a web app and copy its configuration. Obtain a service account JSON for the backend using the Firebase console. Keep the JSON and Sarvam key out of Git. The backend accesses Firestore with the Admin SDK. Do not enable public database access.

## Local setup

From the project root, create the backend environment.

```powershell
cd backend
python -m venv .venv
./.venv/Scripts/python.exe -m pip install -r requirements.txt
Copy-Item .env.example .env
```

Fill in `backend/.env` with `SARVAM_API_KEY`, `FIREBASE_PROJECT_ID`, and `FIREBASE_CREDENTIALS_JSON`. The last value is the service account JSON as a single line. Alternatively, use Google Application Default Credentials with permission to access the Firebase project. If a root `.env` already contains `SARVAM_API_KEY`, the backend reads it as a fallback. Set `FRONTEND_ORIGIN=http://localhost:5173`.

```powershell
./.venv/Scripts/python.exe -m uvicorn main:app --reload --port 8000
```

In a second terminal, from the project root

```powershell
cd frontend
Copy-Item .env.example .env
npm ci
npm run dev
```

Set the `VITE_FIREBASE_*` values in `frontend/.env` from the Firebase web app configuration and `VITE_API_URL=http://localhost:8000`. Restart Vite after editing environment variables. Open http://localhost:5173 and create an account. Microphone recording requires localhost or HTTPS and browser permission.

## Using the agent

Open AI agent and ask, for example, “Plan my hackathon submission for Friday, with steps and a focus slot tomorrow.” The backend sends the request and pending task context to Sarvam. The model selects from the available tools. The backend validates arguments and writes changes to the signed-in user's tasks. Review the resulting task list. Ambiguous requests may prompt clarification.

Use the microphone button to record up to 30 seconds. Choose English, Bengali, Gujarati,
Hindi, Kannada, Malayalam, Marathi, Odia, Punjabi, Tamil or Telugu in the header.
The header controls transcription and translation targets. Reply language defaults to
native-script detection. Select Marathi explicitly because it shares Devanagari with Hindi.
Select the language manually for romanized input. Review the transcript before sending it.
Use Read aloud on an agent response or reminder for Bulbul playback.

Read aloud uses Bulbul v4 Pro exclusively. The Expressive delivery option adds a happy emotion tag. Longer responses are split into requests within the 500-character limit. Pro requires Sarvam account access and the pinned prerelease SDK. There is no Flash fallback.

## Verification

### Sarvam product tools

- Sarvam 105B on Token Factory plans and executes tasks.
- Saaras and Dictate are selectable microphone transcription routes.
- Bulbul v4 Pro remains the exclusive speech synthesis model.
- Sarvam Prism suggests a task priority. Apply the suggestion manually from Tasks.
- Mayura and Sarvam Translate translate short text into the header language.
- Document AI extracts PDF text into the agent composer for review.

To test on the deployed app, sign in and open **AI agent → Language and document tools**.
Choose Saaras or Dictate, record a short command, review the transcript and send it.
Choose a translation model and source language, set the target language in the header,
enter text and select Translate. Upload a PDF up to 10 MB, then select Check document status
until processing completes. Review the imported text before sending it to the agent.
In Tasks, select Prism triage on a pending task and optionally Apply the suggestion.
Use Read aloud on an agent reply to test Bulbul Pro.

Voice Agents, Content Studio and Cowork are separate Sarvam platforms. TaskPilot does not
embed or claim to use those platforms. Voice Agents can require separate workspace and
telephony setup. The current app uses its own agent orchestration and the APIs listed above.

```powershell
cd frontend
npm run build
```

With backend dependencies installed and a valid key configured, run the opt-in live Sarvam smoke test from `backend`

```powershell
./.venv/Scripts/python.exe smoke_sarvam.py
```

It makes real, billable 105B tool-calling, Bulbul and Saaras requests for all three languages. It does not write to Firestore. For end-to-end verification, sign in, create a task through the agent, complete a step, run a focus session, refresh analytics and try voice input. Check the daily reminder after 9 AM local time.

For the expanded language check, run from `backend`

```powershell
./.venv/Scripts/python.exe -m unittest discover -p "test_*.py" -v
./.venv/Scripts/python.exe language_smoke.py --report bulbul-beta-report.json --audio-dir ../bulbul-samples
```

The second command makes billable Bulbul Pro and Saaras calls for 11 languages, with
additional expressive samples in English, Hindi and Telugu. It saves WAV files for
human review. The report's character error rate measures the combined speech round trip;
it cannot identify which model caused a difference. Listen before submitting beta feedback.
The recorded run is in `backend/bulbul-beta-report.json` in the repository.

## Deployment

### Render

Create a web service from the repository using `render.yaml` or set the root directory to `backend`. Build with `pip install -r requirements.txt` and start with `uvicorn main:app --host 0.0.0.0 --port $PORT`. Set `SARVAM_API_KEY`, `FIREBASE_PROJECT_ID`, `FIREBASE_CREDENTIALS_JSON` and `FRONTEND_ORIGIN` in Render's environment settings. Use the deployed Vercel origin for the last value. The health endpoint is `/health`.

The in-process scheduler runs every minute while the service is awake. Free instances can sleep, so reminders and rescheduling may be delayed until the service wakes. For reliable unattended scheduling, use an always-on instance or a separately scheduled worker. Reminders are stored in the app inbox and displayed when the app is open. Email and push delivery are not included.

### Vercel

Import the repository with root directory `frontend`, framework Vite and output directory `dist`. Set `VITE_API_URL` to the Render service URL and all `VITE_FIREBASE_*` values to the Firebase web app configuration. Add the Vercel domain to Firebase Authentication's authorized domains. Redeploy after changing build-time variables.

## Demo walkthrough

1. Sign in and show the empty workspace.
2. Ask the agent to plan a project with a deadline and verify the created steps.
3. Record a command in Hindi or Telugu, review the transcript and send it.
4. Complete a task and run Focus mode.
5. Open Analytics and play an agent response aloud.

Record this flow with your screen recorder after configuring Firebase and deploying. No prerecorded demo or synthetic account data is bundled.

## Project layout

```text
backend/       FastAPI, agent tools, scheduler, speech and live smoke test
frontend/      React dashboard and Firebase sign-in
render.yaml    Render service definition
```

## API references

- [Sarvam chat completions](https://docs.sarvam.ai/api/token-factory/chat-completions)
- [Saaras speech to text](https://docs.sarvam.ai/api/api-guides-tutorials/speech-to-text/overview)
- [Bulbul text to speech](https://docs.sarvam.ai/api/api-guides-tutorials/text-to-speech/overview)


## Book Assistant

Open **Book Assistant** after signing in. Select the explanation language in the workspace header, then upload a text-based PDF (up to 10 MB) or import a Project Gutenberg book page such as https://www.gutenberg.org/ebooks/1342. Other websites and scanned PDFs are not supported. Confirm you have permission to use the book.

Navigate between sections, select **Summarize and explain**, ask a question about the current section, or select **Read aloud** for Bulbul v4 Pro playback. Summaries use Sarvam 105B. Imports are limited to 1 million characters and 400 PDF pages. Book text stays in the current browser session and is sent to the backend for explanations. Sarvam usage may consume credits.


## YouTube Summarizer

Open **YouTube Summarizer** after signing in. Paste a YouTube video link, select an explanation language and confirm permission to use the content. The app reads available captions, summarizes them with Sarvam 105B and offers Bulbul v4 Pro read-aloud. Section notes include caption timestamps when available.

Videos without accessible captions, and requests blocked by YouTube, may fail. Use **Paste transcript** as a fallback. The feature analyzes captions only and cannot inspect visuals. Imports are limited to 60,000 characters. Longer videos may be truncated. Each section and the final summary use a Sarvam request, which may consume credits.


### Full video understanding

The default **Full video** mode sends a public YouTube URL to Google Gemini for audiovisual analysis, then uses Sarvam 105B to explain the observations in the selected language. Bulbul v4 Pro reads the explanation aloud. Google samples video content, so details and timestamps can be approximate. Private and unlisted videos are not supported.

Create a Gemini API key in [Google AI Studio](https://aistudio.google.com/apikey), then set `GEMINI_API_KEY` in the backend environment. Optionally set `GEMINI_VIDEO_MODEL` (default `gemini-3.8-flash`). Keep the key out of Git. Install the updated backend requirements and restart the backend. Gemini video analysis may consume quota or incur charges. The background interaction is stored by Google for polling. Choose **Captions only** if you do not have a Gemini key.


## Website Assistant

Open **Website Assistant**, enter a public page URL and optionally up to two related page URLs. Choose an explanation language and select **Analyze website**. The assistant describes the purpose, features, audience and practical use cases from the supplied pages. It shows which pages were read and offers Bulbul v4 Pro playback. Automatic playback can be disabled.

The feature uses Gemini URL Context with the existing backend `GEMINI_API_KEY` and Bulbul requires Sarvam access. Public pages may be unavailable or incomplete, especially login-only or paywalled content. The assistant does not crawl the entire site or interact with forms. Gemini and Sarvam usage may consume credits.
