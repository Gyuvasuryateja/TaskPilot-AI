# TaskPilot AI

## Live deployment

**[Open TaskPilot AI](https://taskpilot-ai-alpha.vercel.app/)**

TaskPilot is a personal execution workspace for Sarvam AI Hackathon Resolution 05. It turns natural-language and voice requests into persisted tasks, actionable steps and scheduled work.

## Features

- React, TypeScript, Tailwind and responsive dashboard styling
- Account Settings for encrypted, user-scoped Sarvam BYOK, with an explicit EmbeddingGemma 2 key check
- FastAPI with Firebase Authentication and per-user Firestore data
- Sarvam 105B tool calling to create, complete and reschedule tasks
- Token Factory `/v2` model routing and usage accounting for supported chat models
- Digital Twin workload simulations that retrieve the user's real task/focus history, compare a proposed schedule, and wait for explicit approval before applying task date changes
- Cowork-style Sarvam Managed Agent lead with five specialist teammates, persistent user sessions and plan approval before task creation
- User-scoped reusable skills, semantic knowledge retrieval with EmbeddingGemma 2, persistent memory, recurring task schedules and downloadable plans
- Authenticated TaskPilot MCP connector for Sarvam Cowork, with a one-time connector key, task tools and audit events
- Saaras v4 transcription and Bulbul v4 Pro speech in English and 10 Indian languages
- Task priorities, deadlines, steps, focus sessions, streaks and seven-day analytics
- A scheduler that moves missed time slots and creates a daily in-app reminder after 9 AM in the user's timezone

All dashboard metrics come from stored user activity. A new account starts empty. Voice recordings are sent to Sarvam only after the user stops recording. Spoken reminders are played on request.

## Sarvam resources used

| Sarvam resource | TaskPilot use |
| --- | --- |
| Sarvam 105B | Plans goals, reasons over task context, and uses task tools. It also explains book sections. |
| Token Factory | Runs supported chat models and `embeddinggemma-2` embeddings for saved-knowledge search. |
| Sarvam Prism | Recommends task priorities with confidence scores. |
| Saaras v4 | Transcribes recorded voice commands. |
| Dictate | Provides the alternate speech-to-text route. |
| Bulbul v4 Pro | Reads agent, book and website explanations aloud. |
| Mayura and Sarvam Translate | Translate text into supported Indian languages and native scripts. |
| Document AI | Extracts text from user-provided PDFs for review and agent context. |
| Voice Agents | Powers live two-way voice sessions through an authenticated backend proxy. |
| Content Studio | Dubs user-provided study media into a selected target language. |
| Managed Agents | Runs TaskPilot's persistent lead agent and specialist delegation workflow. |

Digital Twin uses Sarvam 105B for the scenario analysis, Token Factory EmbeddingGemma 2 to retrieve similar user history, Sarvam Prism to score the plan choices, and the configured Managed Agent team for an independent workload review. Twin records are stored under the current user's existing workspace document. Simulations do not update tasks. On explicit apply, the selected weekly hours become the user's Twin baseline and validated deadline/schedule changes are written to pending tasks.

TaskPilot also exposes an optional authenticated MCP connector for Sarvam Cowork. It lets a user-configured Cowork session call TaskPilot task tools; it is not a direct Sarvam model API call and only becomes active after the connector is configured in Cowork.

## Prerequisites

Python 3.11 or newer, Node.js 20 or newer and a Sarvam API key are required for AI features. Firebase is optional: with Firebase configured, account workspaces use Firebase Authentication and Firestore; without it, username accounts use server-side scrypt password hashes and SQLite workspace storage. Visitors can always choose a browser-scoped guest workspace. Sarvam requests may consume credits.

To use Firebase accounts, enable Email/Password under Authentication, create a Firestore database, register a web app and obtain a service account for the backend. Keep the JSON and Sarvam key out of Git. The backend accesses Firestore with the Admin SDK; do not enable public database access. Each signup appends `_` plus four random lowercase letters or digits to the chosen username and shows the full username to save for later sign-ins. If Firebase client/server settings are omitted, TaskPilot falls back to its server-side local account flow. Local passwords are scrypt-hashed; session tokens remain in browser memory and local account/workspace records use SQLite. Set `TASKPILOT_LOCAL_DB_PATH` to a persistent disk path on a host with a mounted persistent disk if local accounts must survive host replacement or redeployment.

## Local setup

From the project root, create the backend environment.

```powershell
cd backend
python -m venv .venv
./.venv/Scripts/python.exe -m pip install -r requirements.txt
Copy-Item .env.example .env
```

Fill in `backend/.env` with `SARVAM_API_KEY`, `SARVAM_MANAGED_AGENT_ID`, and `SARVAM_VOICE_AGENT_API_KEY`. `TASKPILOT_SECRET_ENCRYPTION_KEY` must be generated once and preserved across restarts and deployments because account keys are encrypted with it. Never commit this value. Add `FIREBASE_PROJECT_ID` and `FIREBASE_CREDENTIALS_JSON` only when using Firebase accounts. The Managed Agents integration accepts `SARVAM_MANAGED_AGENTS_API_KEY` when it is a separate credential; otherwise it uses `SARVAM_API_KEY`. The Voice Agents key is separate: use the key from Voice Agents → Settings → API Key for live sessions. The service account JSON is one line. Alternatively, use Google Application Default Credentials with permission to access Firebase. Set `FRONTEND_ORIGIN=http://localhost:5173,http://localhost:5174` for local development. `TASKPILOT_LOCAL_DB_PATH` optionally selects the SQLite file used by local accounts.

The TaskPilot Managed Agent lead and inline specialist definitions are provisioned by `python backend/provision_work_agent.py`. It creates or updates and deploys the real agent in your Sarvam account. Set the returned agent ID as `SARVAM_MANAGED_AGENT_ID`. Do not place any Sarvam key in Vite or another browser environment variable.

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

Set `VITE_API_URL=http://localhost:8000`. If using Firebase accounts, also set the `VITE_FIREBASE_*` values from the Firebase web app configuration; leave them unset to use local username/password accounts. Restart Vite after editing environment variables. Open http://localhost:5173, choose **Try as guest** for immediate access, or **Sign in** to create/use an account. Guest tasks and focus logs stay isolated and are mirrored in this browser; account data is separate unless you choose to import it. Microphone recording requires localhost or HTTPS and browser permission.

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
- Content Studio Dubbing localizes user-provided study media into one target language, with audio and subtitle exports.
- Voice Agents provides a separate live, two-way voice session in the floating TaskPilot bot. Its browser SDK requests a short-lived connection URL through an authenticated backend proxy; the dedicated Voice Agents key stays on the backend.
- Digital Twin compares a user-entered weekly study/focus capacity and optional task deadline changes with real task, schedule, and focus history. It combines 105B analysis, EmbeddingGemma 2 retrieval, Prism choice probabilities, and an independent Managed Agent review.

To test on the deployed app, sign in and open **AI agent → Language and document tools**.
Choose Saaras or Dictate, record a short command, review the transcript and send it.
Choose a translation model and source language, set the target language in the header,
enter text and select Translate. Upload a PDF up to 10 MB, then select Check document status
until processing completes. Review the imported text before sending it to the agent.
In Tasks, select Prism triage on a pending task and optionally Apply the suggestion.
Use Read aloud on an agent reply to test Bulbul Pro.
Open **Study media**, upload a recording you have rights to use, choose a target language,
accept the billable request and wait for the dubbed audio and SRT links. Voice preservation
is opt-in and requires permission from every speaker. At the published pay-as-you-go API rate,
dubbing is ₹40 per source minute per target language; actual account pricing may differ.

To try Voice Agents, sign in, open the floating bot, choose **Voice**, and start a live session.
Allow microphone access; the session ends when you select **End voice session** or leave it idle
for 15 seconds. Sarvam must have a committed version of the configured app,
plus the separate Voice Agents key. The optional Cowork connector setup is documented in Deployment.

### Digital Twin

Open **Digital Twin** from the workspace navigation. The dashboard reads the current user's pending and completed tasks, deadlines, saved schedules, and focus history. Enter a what-if description and weekly study/focus hours; optionally set alternate deadlines for pending tasks. Run the simulation to retrieve related user history with EmbeddingGemma 2, get a specialist assessment from the configured Managed Agent team, analyze the comparison with Sarvam 105B, and score the options with Sarvam Prism. Open a saved simulation to review it later. The simulation itself does not modify tasks; choose **Apply task date changes** to write validated recommendations to pending tasks. A new workspace with no saved task or focus history needs records before simulation can run. The same backend Sarvam key and Managed Agent ID used by the execution workspace are required; the feature adds no environment variables.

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

## Research reports

Sign in and open **Research reports**. Enter a topic and choose **Research now** or a daily time and **Schedule daily**. TaskPilot starts a Sarvam Managed Agent research turn, checks its status, saves the report and provider citations to the account, and offers a Markdown download. Reports without provider citations are marked for review. Pause, resume or delete daily schedules from the same page.

Set `SARVAM_MANAGED_AGENT_ID` to the deployed agent with web search enabled. The backend uses `SARVAM_MANAGED_AGENTS_API_KEY` if configured, otherwise `SARVAM_API_KEY`. The GitHub recurring workflow uses the existing Firebase and Sarvam secrets. If the managed key differs, add `SARVAM_MANAGED_AGENTS_API_KEY` as a repository secret and set `SARVAM_MANAGED_AGENT_ID` as a repository variable if your agent differs from the ID in the workflow. The hosted scheduler checks every five minutes with a fifteen-minute catch-up window. Research consumes Sarvam usage.

## Personal Sarvam key

Signed-in users can open **Settings** and save a personal Sarvam key. The backend validates it with one short EmbeddingGemma 2 request (this can consume usage), encrypts it using `TASKPILOT_SECRET_ENCRYPTION_KEY`, and stores only the ciphertext under that user's account. The plaintext is never returned to the browser. Supported Sarvam API calls and Token Factory embeddings use that user key; the existing server key remains the fallback for users without a saved key and for guest workspaces. Managed Agents and Voice Agents may require their own service credentials. Key validation proves embedding access only, not access to every model or beta product.

## Android source

The `android/` project is a native Android shell around the deployed TaskPilot web application. It retains the existing account and data flow, asks Android for microphone access only after the web page requests audio capture, restricts audio capture to the TaskPilot origin, and uses Android's system document picker for uploads. It does not implement AccessibilityService or unattended device automation. Build with Android Studio/Gradle and an installed Android SDK; the current development environment did not have the SDK or Gradle installed, so no APK has been built or signed.

## Cross-platform status

| Client | Current status |
| --- | --- |
| Web | Existing deployed web application and authenticated workspace. |
| Android | Native WebView shell source is in `android/`; a GitHub Actions workflow builds an installable debug-signed APK and publishes it as a GitHub Release when an `android-v*` tag is pushed. The landing page links to the latest APK. |
| Windows desktop agent | Not implemented. The website can be opened on Windows, but it does not control Windows applications, mouse, keyboard or files. |

Download the latest installable Android APK from [GitHub Releases](https://github.com/Gyuvasuryateja/TaskPilot-AI/releases/latest). Android may ask the user to allow installing apps from the browser or file manager used to download the APK. The release APK is debug-signed for sideload testing, not Play Store distribution.

The Android shell does not run background automation, request notification permission or enable AccessibilityService. It reuses the real web app, including recurring schedules. Scheduled runs create TaskPilot tasks through Sarvam; they do not operate other Android apps. A GitHub Actions worker checks due schedules every five minutes, with a fifteen-minute catch-up window, so it does not depend on the Render web service staying awake. Configure its four repository secrets as described below.

## Deployment

### GitHub scheduled automation

The repository workflow `.github/workflows/recurring-schedules.yml` checks for due schedules every five minutes and calls the same Firebase-backed scheduler as the web app. In GitHub, open **Settings → Secrets and variables → Actions → New repository secret** and add `FIREBASE_PROJECT_ID`, `FIREBASE_CREDENTIALS_JSON`, `SARVAM_API_KEY`, and the same `TASKPILOT_SECRET_ENCRYPTION_KEY` used by Render. These secrets are required for the workflow; never put them in repository files. Run **Actions → Recurring TaskPilot schedules → Run workflow** once to verify setup. Daily scheduled plans call Sarvam and can consume API credits.

### Render

Create a web service from the repository using `render.yaml` or set the root directory to `backend`. Build with `pip install -r requirements.txt` and start with `uvicorn main:app --host 0.0.0.0 --port $PORT`. Set `SARVAM_API_KEY`, `TASKPILOT_SECRET_ENCRYPTION_KEY`, `SARVAM_MANAGED_AGENT_ID`, `SARVAM_VOICE_AGENT_API_KEY`, `FIREBASE_PROJECT_ID`, `FIREBASE_CREDENTIALS_JSON` and `FRONTEND_ORIGIN` in Render's environment settings. Generate `TASKPILOT_SECRET_ENCRYPTION_KEY` with `backend/.venv/Scripts/python.exe -c "from cryptography.fernet import Fernet; print(Fernet.generate_key().decode())"` and keep the same value for the lifetime of stored personal keys. Rotating it requires re-encrypting each user key first. Set `SARVAM_MANAGED_AGENTS_API_KEY` only when Managed Agents uses a separate key; otherwise it falls back to `SARVAM_API_KEY`. Use the deployed Vercel origin for `FRONTEND_ORIGIN`. The health endpoint is `/health`.

To register the TaskPilot MCP connector in Sarvam Cowork, sign in to TaskPilot, open AI agent → Connect Sarvam Cowork, generate a connector key, and copy it when shown. In Cowork, add a remote MCP server at the deployed backend URL ending in `/mcp`, choose bearer authentication and paste that key. The connector can list, create, complete and reschedule tasks for the TaskPilot account that generated the key. Revoke it from TaskPilot if it is exposed. Cowork-created agents cannot be managed through the Managed Agents API; TaskPilot provisions its own separate Managed Agent team.

The app scheduler can process due schedules in the web service, and GitHub Actions checks due schedules every five minutes with a fifteen-minute catch-up window. Recurring agent schedules create real tasks through Sarvam at the selected local time and weekday. Firestore run locks prevent the web service and GitHub worker from executing a schedule twice. Schedules outside the catch-up window can be missed if the hosted workflow is delayed or disabled. Reminders are stored in the app inbox and displayed when the app is open. Email and push delivery are not included.

### Vercel

Import the repository with root directory `frontend`, framework Vite and output directory `dist`. Set `VITE_API_URL` to the Render service URL and all `VITE_FIREBASE_*` values to the Firebase web app configuration. Add the Vercel domain to Firebase Authentication's authorized domains. Redeploy after changing build-time variables.

## Demo walkthrough

1. Sign in and show the empty workspace.
2. Ask the agent to plan a project with a deadline and verify the created steps.
3. Record a command in Hindi or Telugu, review the transcript and send it.
4. Run a short sprint from the TaskPilot Bot Timer tab.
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


## Website Assistant

Open **Website Assistant**, enter a public page URL and optionally up to two related page URLs. Choose an explanation language and select **Analyze website**. The assistant describes the purpose, features, audience and practical use cases from the supplied pages. It shows which pages were read and offers Bulbul v4 Pro playback. Automatic playback can be disabled.

The feature uses Gemini URL Context with the existing backend `GEMINI_API_KEY` and Bulbul requires Sarvam access. Public pages may be unavailable or incomplete, especially login-only or paywalled content. The assistant does not crawl the entire site or interact with forms. Gemini and Sarvam usage may consume credits.

## Automation Center

The current web interface prepares email drafts. After reviewing and approving a message, choose **Open email app** or **Open in Gmail**, then press Send in that app. No SMTP password or Google Cloud setup is required. TaskPilot cannot confirm delivery or send these drafts on a schedule. Existing SMTP jobs remain supported by the backend.


Open **Automation center** while signed in. Describe a document, an email with an explicit recipient, or a desktop action. Review each generated action and its full content before starting. Documents are saved as downloadable Markdown or text. Email and desktop actions require approval. Select the per-action approval checkbox before starting or scheduling to authorize that exact action in advance. Unselected actions stop for approval when reached.

Scheduled jobs run on the backend while it is online and require a Firebase workspace. Scheduled execution checks approximately once a minute on the existing backend scheduler. Use the default single backend instance and one Uvicorn worker for this implementation. The in-process lock does not coordinate multiple backend processes. A paused or sleeping server may run jobs late. A connected desktop must be running to receive desktop actions.

### Legacy SMTP email

Under **Connect email and desktop**, save the Gmail or Outlook SMTP address and an app password where the provider permits SMTP password authentication. The backend encrypts the credential using TASKPILOT_SECRET_ENCRYPTION_KEY. Provider policies can disable password SMTP; Microsoft 365 often requires OAuth, which this connector does not support. Saving credentials does not test them. An approved send reports SMTP acceptance, which does not guarantee delivery. Check the mailbox before retrying an uncertain send.

### Desktop companion

The companion requires Python 3 and a signed-in Firebase workspace. Generate a pairing token in Automation Center and copy it once. On the computer, from the repository run

    python taskpilot_companion.py --api https://YOUR-BACKEND-HOST --folder C:/Users/YOU/TaskPilot

Use your Render backend origin for --api and an existing folder you choose for new text files. Paste the token into the hidden prompt. Keep the companion running while jobs are due. Ctrl+C stops it. Revoke or replace the token in Automation Center when finished.

To allow specific Windows apps, create a local JSON file mapping names to absolute executable paths, then add --apps C:/path/to/apps.json. For example

    {"Notepad": "C:/Windows/System32/notepad.exe"}

The companion only opens approved HTTPS links, launches explicitly allowlisted executables without arguments, and creates new .txt or .md files in the chosen folder. It never overwrites existing files. File content is checked after writing. Browser and application launch reports confirm the launch request, not page loading or application work. This does not provide arbitrary mouse/keyboard automation, file deletion or form submission.

### Configuration and verification

Set TASKPILOT_SECRET_ENCRYPTION_KEY on the backend and retain it securely. Existing Firebase and Sarvam credentials are also required. Test with a new document first, then an email to yourself and a harmless allowlisted app or new file. Review the execution history for each action's result. Never share the pairing token or SMTP password. For scheduled tests, keep the backend and companion running.
