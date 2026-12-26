import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { onAuthStateChanged, signInWithEmailAndPassword, createUserWithEmailAndPassword, signOut, type User } from 'firebase/auth'
import { Activity, ArrowDownRight, ArrowRight, AudioLines, BarChart3, Bell, CalendarDays, Check, CheckCircle2, ChevronDown, ChevronRight, Circle, Clock3, Flame, LayoutDashboard, ListChecks, LogOut, Mic, Pause, Play, Plus, RotateCcw, Send, MessageSquareText, Target, Timer, Volume2, X, ClipboardCheck, BookOpen, Globe, Clapperboard } from 'lucide-react'
import { auth, configured, request, type Task, type FocusLog, type AgentReply } from './api'
import './style.css'
import './workspace.css'
import './immersive.css'
import './dashboard-refinement.css'
import './welcome-guide.css'
import { BookAssistant } from './BookAssistant'
import { WebsiteAssistant } from './WebsiteAssistant'
import { DubbingAssistant } from './DubbingAssistant'
import { FloatingBot } from './FloatingBot'
import { ImmersiveVisual } from './ImmersiveVisual'

type Page = 'Overview' | 'Tasks' | 'Focus mode' | 'Analytics' | 'AI agent' | 'Book Assistant' | 'Website Assistant' | 'Study media'
const languages = [
  ['en-IN', 'English'], ['bn-IN', 'Bengali · বাংলা'], ['gu-IN', 'Gujarati · ગુજરાતી'],
  ['hi-IN', 'Hindi · हिन्दी'], ['kn-IN', 'Kannada · ಕನ್ನಡ'], ['ml-IN', 'Malayalam · മലയാളം'],
  ['mr-IN', 'Marathi · मराठी'], ['od-IN', 'Odia · ଓଡ଼ିଆ'], ['pa-IN', 'Punjabi · ਪੰਜਾਬੀ'],
  ['ta-IN', 'Tamil · தமிழ்'], ['te-IN', 'Telugu · తెలుగు'],
] as const
const languageOptions = () => languages.map(([code, name]) => <option key={code} value={code}>{name}</option>)
const nav = [
  { name: 'Overview' as Page, icon: LayoutDashboard }, { name: 'Tasks' as Page, icon: ListChecks },
  { name: 'Focus mode' as Page, icon: Timer }, { name: 'Analytics' as Page, icon: BarChart3 },
  { name: 'AI agent' as Page, icon: MessageSquareText },
  { name: 'Book Assistant' as Page, icon: BookOpen },
  { name: 'Website Assistant' as Page, icon: Globe },
  { name: 'Study media' as Page, icon: Clapperboard },
]
const day = (v: string | Date) => new Date(v).toLocaleDateString()
const dateText = (v: string | null) => v ? new Date(v).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : 'Unscheduled'
const zone = Intl.DateTimeFormat().resolvedOptions().timeZone
function streakOf(tasks: Task[]) {
  const days = new Set(tasks.filter(t => t.completed).map(t => day(t.completed!)))
  const d = new Date()
  if (!days.has(day(d))) d.setDate(d.getDate() - 1)
  let n = 0
  while (days.has(day(d))) { n++; d.setDate(d.getDate() - 1) }
  return n
}
function Brand() {
  return <div className="brand flex items-center"><div className="brand-mark"><ClipboardCheck size={23} /></div><span>TaskPilot <b>AI</b></span></div>
}
function ReplyText({ text }: { text: string }) {
  const inline = (s: string) => s.split(/(\*\*[^*]+\*\*|`[^`]+`)/g).map((part, i) =>
    part.startsWith('**') && part.endsWith('**') ? <strong key={i}>{part.slice(2, -2)}</strong> :
      part.startsWith('`') && part.endsWith('`') ? <code key={i}>{part.slice(1, -1)}</code> : part)
  const blocks: { kind: 'p' | 'ul' | 'ol' | 'h'; lines: string[] }[] = []
  for (const line of text.split('\n')) {
    const trimmed = line.trim()
    if (!trimmed) continue
    const bullet = trimmed.match(/^[-*]\s+(.+)$/)
    const number = trimmed.match(/^\d+\.\s+(.+)$/)
    const heading = trimmed.match(/^#{1,4}\s+(.+)$/)
    const kind = bullet ? 'ul' : number ? 'ol' : heading ? 'h' : 'p'
    const value = bullet?.[1] || number?.[1] || heading?.[1] || trimmed
    const last = blocks[blocks.length - 1]
    if ((kind === 'ul' || kind === 'ol') && last?.kind === kind) last.lines.push(value)
    else blocks.push({ kind, lines: [value] })
  }
  return <div className="reply-text">{blocks.map((b, i) => b.kind === 'ul' || b.kind === 'ol'
    ? React.createElement(b.kind, { key: i }, b.lines.map((s, j) => <li key={j}>{inline(s)}</li>))
    : b.kind === 'h' ? <h3 key={i}>{inline(b.lines[0])}</h3> : <p key={i}>{inline(b.lines[0])}</p>)}</div>
}
function WelcomeScreen({ onOpen }: { onOpen: (page: Page) => void }) {
  const features = [
    { page: 'Overview' as Page, icon: LayoutDashboard, title: 'Workspace overview', description: 'See your schedule and productivity snapshot.' },
    { page: 'Tasks' as Page, icon: ListChecks, title: 'Task manager', description: 'Organize priorities, deadlines and steps.' },
    { page: 'AI agent' as Page, icon: MessageSquareText, title: 'AI execution agent', description: 'Turn your requests into actionable plans.' },
    { page: 'Website Assistant' as Page, icon: Globe, title: 'Website Assistant', description: 'Explore public websites with spoken explanations.' },
    { page: 'Book Assistant' as Page, icon: BookOpen, title: 'Book Assistant', description: 'Summarize books and listen to explanations.' },
    { page: 'Study media' as Page, icon: Clapperboard, title: 'Study media localizer', description: 'Dub a lecture into a selected Indian language.' },
    { page: 'Focus mode' as Page, icon: Timer, title: 'Focus mode', description: 'Work through a timed focus session.' },
    { page: 'Analytics' as Page, icon: BarChart3, title: 'Productivity analytics', description: 'Review completion trends and streaks.' },
  ]
  const sarvamProducts = [
    { icon: MessageSquareText, title: 'Sarvam 105B', detail: 'Plans work and uses task tools to create or schedule tasks.' },
    { icon: Activity, title: 'Token Factory', detail: 'Serves TaskPilot’s 105B reasoning and Prism decision calls.' },
    { icon: Target, title: 'Sarvam Prism', detail: 'Suggests task priorities and supplies confidence scores.' },
    { icon: Mic, title: 'Saaras', detail: 'Turns recorded voice commands into text.' },
    { icon: AudioLines, title: 'Dictate', detail: 'Offers another transcription path for recorded speech.' },
    { icon: Globe, title: 'Mayura', detail: 'Translate text into native Indian scripts.' },
    { icon: Globe, title: 'Sarvam Translate', detail: 'Translate short text into your selected language.' },
    { icon: Volume2, title: 'Bulbul v4 Pro', detail: 'Reads agent, book and website explanations aloud.' },
    { icon: ClipboardCheck, title: 'Document AI', detail: 'Extracts PDF text for review and agent context.' },
    { icon: Clapperboard, title: 'Content Studio', detail: 'Dubs user-provided lectures into local-language audio and subtitles.' },
  ]
  return <main className="welcome-screen">
    <header className="welcome-header"><Brand /><span>Personal execution workspace</span></header>
    <section className="welcome-hero">
      <div className="welcome-copy">
        <div className="eyebrow">TASKPILOT AI</div>
        <h1>Turn plans into progress.</h1>
        <p>Plan tasks, focus on the next step and track your progress with a multilingual AI workspace.</p>
        <button className="primary" onClick={() => onOpen('AI agent')}><MessageSquareText size={18} /> Open AI agent <ArrowRight size={17} /></button>
      </div>
      <ImmersiveVisual />
    </section>
    <section className="welcome-resources" aria-label="Workspace features">
      <h2>Explore the workspace</h2>
      <div className="welcome-grid">{features.map(({ page, icon: Icon, title, description }) =>
        <button className="welcome-card" key={page} onClick={() => onOpen(page)}>
          <span className="welcome-icon"><Icon size={21} /></span>
          <span><strong>{title}</strong><small>{description}</small></span><ChevronRight size={17} />
        </button>)}</div>
    </section>
    <section className="welcome-guide" aria-labelledby="welcome-guide-title">
      <div className="welcome-guide-heading">
        <div className="eyebrow">BEFORE YOU SIGN IN</div>
        <h2 id="welcome-guide-title">How TaskPilot helps you follow through</h2>
        <p>Start with a goal. Turn it into doable steps, focus sessions and progress you can see.</p>
      </div>
      <div className="welcome-steps">
        {[
          ['01', 'Tell TaskPilot your goal', 'Type or speak a goal in English, Telugu, Hindi or another supported Indian language.'],
          ['02', 'Get a practical plan', 'The Sarvam 105B agent can split work into tasks, set priorities and schedule next steps. Review the plan in your task list.'],
          ['03', 'Work through one step', 'Choose a task, start Focus mode, mark steps complete and check your progress in Analytics.'],
          ['04', 'Read and listen', 'Bring in a permitted text PDF or public book, or ask about a public website. Get an explanation in your selected language and hear it aloud.'],
        ].map(([number, title, description]) => <article className="welcome-step" key={number}>
          <span className="welcome-step-number">{number}</span>
          <div><h3>{title}</h3><p>{description}</p></div>
        </article>)}
      </div>
      <div className="welcome-sarvam-products">
        <div className="welcome-guide-heading">
          <div className="eyebrow">SARVAM IN THE WORKFLOW</div>
          <h2>Ten Sarvam resources, each with a job</h2>
          <p>TaskPilot uses Sarvam for planning, task decisions, voice, translation, document intake and study-media dubbing.</p>
        </div>
        <div className="welcome-sarvam-grid">
          {sarvamProducts.map(({ icon: Icon, title, detail }) => <article className="welcome-product-card" key={title}>
            <span className="welcome-product-icon"><Icon size={18} /></span>
            <div><h3>{title}</h3><p>{detail}</p></div>
          </article>)}
        </div>
      </div>
    </section>
    <FloatingBot mode="guest" onOpenWorkspace={target => onOpen((target as Page) || 'AI agent')} />
  </main>
}
function AuthScreen({ onBack }: { onBack: () => void }) {
  const [email, setEmail] = useState(''); const [password, setPassword] = useState('')
  const [register, setRegister] = useState(false); const [error, setError] = useState(''); const [busy, setBusy] = useState(false)
  async function submit(e: React.FormEvent) {
    e.preventDefault()
    if (!auth) return
    setBusy(true); setError('')
    try { await (register ? createUserWithEmailAndPassword(auth, email, password) : signInWithEmailAndPassword(auth, email, password)) }
    catch { setError('Unable to sign in. Check your details and Firebase configuration.') }
    finally { setBusy(false) }
  }
  return <main className="auth-screen"><div className="auth-card"><button className="text-btn welcome-back" onClick={onBack}>← Back to welcome</button><Brand /><div className="eyebrow">PERSONAL EXECUTION WORKSPACE</div>
    <h1>{register ? 'Create your workspace' : 'Welcome to TaskPilot'}</h1>
    <p>Turn your intentions into a clear plan of action.</p>
    {!configured && <div className="notice">Configure the Firebase values in frontend/.env to enable sign in. See README.</div>}
    <form onSubmit={submit}><label>Email<input type="email" required value={email} onChange={e => setEmail(e.target.value)} placeholder="you@example.com" /></label>
      <label>Password<input type="password" required minLength={6} value={password} onChange={e => setPassword(e.target.value)} placeholder="Your password" /></label>
      {error && <div className="error">{error}</div>}
      <button className="primary" disabled={!configured || busy}>{busy ? 'Please wait…' : register ? 'Create account' : 'Sign in'} <ArrowRight size={16} /></button>
    </form><button className="text-btn" onClick={() => setRegister(!register)}>{register ? 'Already registered? Sign in' : 'New here? Create an account'}</button>
  </div></main>
}
function App() {
  const [user, setUser] = useState<User | null>(null); const [loading, setLoading] = useState(true)
  const [showAccess, setShowAccess] = useState(false)
  const [requestedPage, setRequestedPage] = useState<Page>('Overview')
  useEffect(() => {
    if (!auth) { setLoading(false); return }
    return onAuthStateChanged(auth, u => { setUser(u); setLoading(false) })
  }, [])
  useEffect(() => { if (user) setShowAccess(false) }, [user])
  if (loading) return <div className="auth-screen">Loading workspace…</div>
  if (user) return <Workspace key={user.uid} user={user} initialPage={requestedPage} />
  return showAccess ? <AuthScreen onBack={() => setShowAccess(false)} /> :
    <WelcomeScreen onOpen={page => { setRequestedPage(page); setShowAccess(true) }} />
}
function Workspace({ user, initialPage }: { user: User; initialPage: Page }) {
  const [page, setPage] = useState<Page>(initialPage); const [tasks, setTasks] = useState<Task[]>([])
  const [logs, setLogs] = useState<FocusLog[]>([]); const [error, setError] = useState('')
  const [loaded, setLoaded] = useState(false); const [modal, setModal] = useState(false)
  const [notice, setNotice] = useState(''); const [lang, setLang] = useState('en-IN')
  const [recording, setRecording] = useState(false); const recorder = useRef<MediaRecorder | null>(null)
  const [agentText, setAgentText] = useState(''); const [busy, setBusy] = useState(false)
  const [responseLanguage, setResponseLanguage] = useState('auto')
  const [speechEngine, setSpeechEngine] = useState<'saaras' | 'dictate'>('saaras')
  const [translationModel, setTranslationModel] = useState<'mayura:v1' | 'sarvam-translate:v1'>('sarvam-translate:v1')
  const [translationSource, setTranslationSource] = useState('auto')
  const [translationText, setTranslationText] = useState('')
  const [translatedText, setTranslatedText] = useState('')
  const [productBusy, setProductBusy] = useState(false)
  const [documentJob, setDocumentJob] = useState('')
  const [triageResults, setTriageResults] = useState<Record<string, { priority: string; probabilities: Record<string, number> }>>({})
  const [conversation, setConversation] = useState<{ role: string; text: string; language?: string }[]>([])
  const [query, setQuery] = useState(''); const [statusFilter, setStatusFilter] = useState<'all' | 'pending' | 'completed'>('all')
  const [priorityFilter, setPriorityFilter] = useState('all')
  const chatLog = useRef<HTMLDivElement>(null); const composeInput = useRef<HTMLTextAreaElement>(null)
  useEffect(() => {
    if (page === 'AI agent' && chatLog.current) chatLog.current.scrollTop = chatLog.current.scrollHeight
  }, [conversation, busy, page])
  const [speaking, setSpeaking] = useState(false); const audioRef = useRef<HTMLAudioElement | null>(null); const speechRun = useRef(0)
  const [voiceStyle, setVoiceStyle] = useState<'calm' | 'standard' | 'expressive'>('standard')
  const [focusSeconds, setFocusSeconds] = useState(1500); const [running, setRunning] = useState(false)
  const [focusTask, setFocusTask] = useState(''); const endAt = useRef(0); const notified = useRef(new Set<string>())
  const reminderIds = useRef(new Set<string>())
  const refresh = useCallback(async () => {
    try {
      const [taskResult, logResult, reminderResult] = await Promise.allSettled([
        request<Task[]>('/tasks'), request<FocusLog[]>('/activity'),
        request<{ id: string; message: string }[]>('/reminders'),
      ])
      setLoaded(true)
      if (taskResult.status === 'fulfilled') setTasks(taskResult.value)
      if (logResult.status === 'fulfilled') setLogs(logResult.value)
      const failed = [taskResult, logResult, reminderResult].find(r => r.status === 'rejected')
      if (failed?.status === 'rejected') setError(failed.reason instanceof Error ? failed.reason.message : 'Workspace refresh failed.')
      const reminders = reminderResult.status === 'fulfilled' ? reminderResult.value : []
      for (const reminder of reminders) {
        if (!reminderIds.current.has(reminder.id)) {
          reminderIds.current.add(reminder.id)
          if (reminder.id === new Date().getFullYear() + '-' + String(new Date().getMonth() + 1).padStart(2, '0') + '-' + String(new Date().getDate()).padStart(2, '0')) setNotice(reminder.message)
        }
      }
      const today = new Date()
      for (const task of taskResult.status === 'fulfilled' ? taskResult.value : []) {
        if (task.status === 'pending' && task.due && day(task.due) === day(today) && !notified.current.has(task.id)) {
          notified.current.add(task.id); setNotice('Due today · ' + task.title)
        }
      }
    } catch (e) { setError((e as Error).message); setLoaded(true) }
  }, [])
  useEffect(() => {
    void request('/sync', { timezone: zone }).catch(e => setError(e.message)).finally(refresh)
    const id = window.setInterval(() => void refresh(), 60000)
    return () => clearInterval(id)
  }, [refresh])
  useEffect(() => { if (!notice) return; const id = setTimeout(() => setNotice(''), 6000); return () => clearTimeout(id) }, [notice])
  useEffect(() => {
    if (!running) return
    const id = window.setInterval(() => {
      const remaining = Math.max(0, Math.ceil((endAt.current - Date.now()) / 1000))
      setFocusSeconds(remaining)
      if (!remaining) {
        setRunning(false); setNotice('Focus session complete!')
        void request('/focus', { seconds: 1500, task_id: focusTask || null }).then(refresh).catch(e => setError(e.message))
      }
    }, 250)
    return () => clearInterval(id)
  }, [running, refresh, focusTask])
  async function toggleTask(t: Task) {
    try { await request('/tasks/' + t.id, { status: t.status === 'pending' ? 'completed' : 'pending' }, 'PATCH'); await refresh() }
    catch (e) { setError((e as Error).message) }
  }
  async function step(t: Task, index: number) {
    const done = t.steps_done.includes(index) ? t.steps_done.filter(i => i !== index) : [...t.steps_done, index]
    try { await request('/tasks/' + t.id, { steps_done: done }, 'PATCH'); await refresh() }
    catch (e) { setError((e as Error).message) }
  }
  async function send(text = agentText) {
    if (!text.trim() || busy) return
    setAgentText(''); setPage('AI agent'); setBusy(true); setError('')
    setConversation(c => [...c, { role: 'user', text }])
    try {
      const r = await request<AgentReply>('/agent', { message: text, timezone: zone, response_language: responseLanguage })
      setConversation(c => [...c, { role: 'agent', text: r.reply || 'Task actions completed.', language: r.language }])
      await refresh()
    } catch (e) {
      setError((e as Error).message)
      setAgentText(current => current || text)
      await refresh()
    }
    finally { setBusy(false) }
  }
  async function voice() {
    if (recording) { recorder.current?.stop(); setRecording(false); return }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      const r = new MediaRecorder(stream); const chunks: Blob[] = []; recorder.current = r
      r.ondataavailable = e => { if (e.data.size) chunks.push(e.data) }
      r.onstop = async () => {
        stream.getTracks().forEach(t => t.stop()); setBusy(true)
        try {
          const data = new FormData(); data.append('file', new Blob(chunks, { type: r.mimeType.split(';')[0] }), r.mimeType.includes('mp4') ? 'recording.m4a' : 'recording.webm'); data.append('language', lang)
          const result = await request<{ text: string; degraded?: boolean }>(speechEngine === 'dictate' ? '/dictate' : '/transcribe', data)
          if (result.degraded) setNotice('Dictate returned a raw transcript. Review it before sending.')
          setAgentText(result.text); setPage('AI agent')
        } catch (e) { setError((e as Error).message) } finally { setBusy(false) }
      }
      r.start(); setRecording(true)
      window.setTimeout(() => { if (r.state === 'recording') { r.stop(); setRecording(false) } }, 30000)
    } catch { setError('Microphone unavailable. Allow microphone access in your browser.') }
  }
  async function translateText() {
    if (!translationText.trim()) return
    setProductBusy(true); setError(''); setTranslatedText('')
    try {
      const result = await request<{ text: string }>('/translate', { text: translationText, source: translationSource, target: lang, model: translationModel })
      setTranslatedText(result.text)
    } catch (e) { setError((e as Error).message) } finally { setProductBusy(false) }
  }
  async function checkDocument(job: string) {
    setProductBusy(true); setError('')
    try {
      const result = await request<{ status: string; text: string; truncated: boolean }>('/document-intake/' + job)
      if (result.status === 'completed' || result.status === 'partially_completed') {
        setAgentText(result.text); setDocumentJob('')
        setNotice(result.truncated ? 'First 4,000 characters imported. Review before sending.' : 'Document text imported. Review before sending.')
      } else if (['failed', 'rejected'].includes(result.status)) {
        setDocumentJob(''); setError('Document processing failed. Try another PDF.')
      } else setNotice('Document is ' + result.status + '. Check again shortly.')
    } catch (e) { setError((e as Error).message) } finally { setProductBusy(false) }
  }
  async function uploadDocument(file?: File) {
    if (!file) return
    if (file.size > 10000000) { setError('PDF must be at most 10 MB.'); return }
    setProductBusy(true); setError('')
    try {
      const form = new FormData(); form.append('file', file)
      const job = await request<{ job_id: string }>('/document-intake', form)
      setDocumentJob(job.job_id); setNotice('Document submitted. Check its status shortly.')
    } catch (e) { setError((e as Error).message) } finally { setProductBusy(false) }
  }
  async function triageTask(t: Task) {
    setProductBusy(true); setError('')
    try {
      const result = await request<{ priority: string; probabilities: Record<string, number> }>('/tasks/' + t.id + '/triage', {})
      setTriageResults(r => ({ ...r, [t.id]: result }))
    } catch (e) { setError((e as Error).message) } finally { setProductBusy(false) }
  }
  function stopSpeaking() {
    speechRun.current++
    audioRef.current?.pause()
    setSpeaking(false)
  }
  async function speak(text: string, speechLanguage = lang, volume = 1, speed = 1) {
    const run = ++speechRun.current
    try {
      setSpeaking(true)
      audioRef.current?.pause()
      const cleanText = text
        .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
        .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
        .replace(/https?:\/\/\S+|www\.\S+/giu, ' ')
        .replace(/<[^>]*>/g, ' ')
        .replace(/[^\p{L}\p{M}\p{N}\s.,!?’']/gu, ' ')
        .replace(/\s+([.,!?])/g, '$1')
        .replace(/([.,!?])\1+/g, '$1')
        .replace(/\s+/g, ' ')
        .trim()
      if (!cleanText) return
      const chars = Array.from(cleanText)
      const parts: string[] = []
      while (chars.length) {
        let count = Math.min(470, chars.length)
        if (count < chars.length) {
          const boundary = chars.slice(0, count).lastIndexOf(' ')
          if (boundary > 230) count = boundary + 1
        }
        const part = chars.splice(0, count).join('').trim()
        if (part) parts.push(part)
      }
      type Prepared = { audio: HTMLAudioElement } | { error: Error }
      const prepared = new Map<number, Promise<Prepared>>()
      const prepare = (index: number) => {
        if (index >= parts.length || prepared.has(index)) return
        prepared.set(index, request<{ audio: string }>('/speak', {
          text: parts[index], language: speechLanguage, style: voiceStyle
        }).then(r => {
          const audio = new Audio('data:audio/wav;base64,' + r.audio)
          audio.preload = 'auto'
          audio.volume = Math.max(0, Math.min(1, volume))
          audio.playbackRate = Math.max(0.5, Math.min(2, speed))
          audio.preservesPitch = true
          return { audio } as Prepared
        }).catch(e => ({ error: e instanceof Error ? e : new Error('Audio generation failed') } as Prepared)))
      }
      // Generate upcoming chunks while the current one is playing.
      prepare(0); prepare(1); prepare(2)
      for (let i = 0; i < parts.length && run === speechRun.current; i++) {
        const item = await prepared.get(i)!
        prepared.delete(i)
        if (run !== speechRun.current) return
        if ('error' in item) throw item.error
        const a = item.audio
        prepare(i + 3)
        audioRef.current = a
        const finished = new Promise<boolean>((resolve, reject) => {
          a.onended = () => resolve(true)
          a.onpause = () => { if (!a.ended) resolve(false) }
          a.onerror = () => reject(new Error('Audio playback failed'))
        })
        const [, endedNormally] = await Promise.all([a.play(), finished])
        if (!endedNormally) break
      }
    } catch (e) {
      if (run === speechRun.current) setError((e as Error).name === 'NotAllowedError'
        ? 'Audio was blocked by your browser. Select Read aloud to try again.' : (e as Error).message)
    } finally {
      if (run === speechRun.current) setSpeaking(false)
    }
  }
  const pending = tasks.filter(t => t.status === 'pending')
  const completed = tasks.filter(t => t.status === 'completed')
  const streak = streakOf(tasks)
  const focusMinutes = Math.round(logs.reduce((s, l) => s + l.seconds, 0) / 60)
  const sorted = [...tasks].sort((a, b) => Number(a.status === 'completed') - Number(b.status === 'completed') || (a.scheduled || a.due || '9999').localeCompare(b.scheduled || b.due || '9999'))
  const filtered = sorted.filter(t => (statusFilter === 'all' || t.status === statusFilter)
    && (priorityFilter === 'all' || t.priority === priorityFilter)
    && (t.title + ' ' + t.steps.join(' ')).toLowerCase().includes(query.trim().toLowerCase()))
  const todayTasks = pending.filter(t => (t.scheduled && day(t.scheduled) === day(new Date())) || (t.due && day(t.due) === day(new Date())))
  const taskList = (list: Task[], detailed = false) => list.length ? <div className="task-list">{list.map(t => <div className={detailed ? "task-row task-card" : "task-row"} key={t.id}>
    <button className={'check ' + (t.status === 'completed' ? 'checked' : '')} onClick={() => void toggleTask(t)} aria-label="Toggle task completion">{t.status === 'completed' && <Check size={14} />}</button>
    <div className="task-body"><strong className={t.status === 'completed' ? 'struck' : ''}>{t.title}</strong>
      <span><Clock3 size={13} /> {dateText(t.scheduled || t.due)} {t.reschedules > 0 && ' · Rescheduled ' + t.reschedules + '×'}</span>
      {detailed && t.due && t.scheduled && <span>Deadline · {dateText(t.due)}</span>}
      {detailed && t.steps.length > 0 && <div className="steps">{t.steps.map((s, i) => <label key={i}><input type="checkbox" checked={t.steps_done.includes(i)} onChange={() => void step(t, i)} />{s}</label>)}</div>}
    </div><span className={'pill ' + t.priority}>{t.priority}</span>
    {detailed && t.status === 'pending' && <div>
      <button className="text-btn" disabled={productBusy} onClick={() => void triageTask(t)}>Prism triage</button>
      {triageResults[t.id] && <div className="muted">Suggested {triageResults[t.id].priority} ({Math.round((triageResults[t.id].probabilities[triageResults[t.id].priority] || 0) * 100)}%)
        <button className="text-btn" onClick={() => {
          void request('/tasks/' + t.id, { priority: triageResults[t.id].priority }, 'PATCH').then(refresh).catch(e => setError(e.message))
        }}>Apply</button></div>}
    </div>}
  </div>)}</div> : <div className="empty"><ListChecks size={24} /><strong>No tasks here yet</strong><span>Create a task or ask the agent to plan one.</span></div>
  function toggleFocus() {
    if (running) setFocusSeconds(Math.max(0, Math.ceil((endAt.current - Date.now()) / 1000)))
    if (!focusSeconds) setFocusSeconds(1500)
    if (!running) endAt.current = Date.now() + (focusSeconds || 1500) * 1000
    setRunning(!running)
  }
  return <div className="shell">
    <aside className="sidebar"><Brand /><div className="side-label">WORKSPACE</div>
      <nav>{nav.map(({ name, icon: Icon }) => <button key={name} className={page === name ? 'nav active' : 'nav'} onClick={() => setPage(name)}><Icon size={19} />{name}{page === name && <ChevronRight className="nav-arrow" size={15} />}</button>)}</nav>
      <div className="side-bottom"><div className="avatar">{(user.email || 'U')[0].toUpperCase()}</div><div className="user-info"><strong>My workspace</strong><span>{user.email}</span></div><button className="icon-btn" title="Sign out" onClick={() => auth && void signOut(auth)}><LogOut size={17} /></button></div>
    </aside>
    <main className="main"><header className="topbar"><div className="crumb">Workspace <ChevronRight size={15} /> <strong>{page}</strong></div>
      <div className="top-actions"><label className="language-label" htmlFor="workspace-language">Language</label><select id="workspace-language" value={lang} onChange={e => setLang(e.target.value)} aria-label="Voice language">{languageOptions()}</select>
      <button className="icon-btn" title="Due today" onClick={() => setNotice(todayTasks.length + ' tasks scheduled or due today')}><Bell size={19} /></button></div>
      <button className="icon-btn mobile-signout" title="Sign out" aria-label="Sign out" onClick={() => auth && void signOut(auth)}><LogOut size={17} /></button>
    </header>
    <div className="content">
      {error && <div className="error banner">{error}<button onClick={() => setError('')}><X size={16} /></button></div>}
      {notice && <div className="toast">{notice} <button title="Read reminder aloud" onClick={() => void speak(notice)}><Volume2 size={15} /></button></div>}
      {page === 'Overview' && <>
        <div className="heading"><div><div className="eyebrow"><span className="dot" /> EXECUTION OVERVIEW</div><h1>Your command center</h1><p>Plan clearly. Focus deeply. Get things done.</p></div>
          <button className="primary" onClick={() => setModal(true)}><Plus size={18} /> New task</button></div>
        <section className="hero"><div className="hero-content"><div className="hero-tag"><MessageSquareText size={14} /> SARVAM AI AGENT</div>
          <h2>From intention to execution.</h2><p>Tell your agent what you need to accomplish. It can plan, prioritize and schedule your work.</p>
          <button className="hero-btn" onClick={() => setPage('AI agent')}>Open AI agent <ArrowRight size={17} /></button></div>
          <ImmersiveVisual compact />
        </section>
        <div className="section-label snapshot-label"><div><div className="eyebrow">WORKSPACE METRICS</div><h2>Performance snapshot</h2></div><span>All time</span></div>
        <div className="stats">
          {[{ icon: CheckCircle2, name: 'Completed', value: completed.length, color: 'mint' }, { icon: ListChecks, name: 'Pending', value: pending.length, color: 'violet' },
            { icon: Flame, name: 'Current streak', value: streak + ' days', color: 'amber' }, { icon: Timer, name: 'Focus time', value: focusMinutes + ' min', color: 'blue' }].map(({ icon: Icon, name, value, color }) =>
            <div className="stat" key={name}><div className={'stat-icon ' + color}><Icon size={20} /></div><span>{name}</span><strong>{loaded ? value : '—'}</strong></div>)}
        </div>
        <div className="lower-grid"><section className="panel"><div className="panel-head"><div><div className="eyebrow">WORK QUEUE</div><h2>Upcoming tasks</h2></div><button className="text-btn" onClick={() => setPage('Tasks')}>View all <ArrowRight size={15} /></button></div>{taskList(sorted.slice(0, 5))}</section>
          <section className="panel"><div className="panel-head"><div><div className="eyebrow">TODAY</div><h2>Schedule</h2></div><CalendarDays size={20} /></div>
            {todayTasks.length ? todayTasks.map(t => <div className="schedule-item" key={t.id}><span className="schedule-line" /><div><strong>{t.title}</strong><span>{dateText(t.scheduled || t.due)}</span></div></div>) : <div className="empty"><CalendarDays size={24} /><strong>Nothing scheduled today</strong><span>Ask the agent to schedule your work.</span></div>}
          </section></div>
      </>}
      {page === 'Tasks' && <><div className="heading"><div><div className="eyebrow">WORK QUEUE</div><h1>Tasks</h1><p>Your plans, steps and priorities.</p></div><button className="primary" onClick={() => setModal(true)}><Plus size={18} /> New task</button></div>
        <section className="panel tasks-panel">
          <div className="task-tools">
            <input aria-label="Search tasks" placeholder="Search tasks or steps…" value={query} onChange={e => setQuery(e.target.value)} />
            <select aria-label="Filter by status" value={statusFilter} onChange={e => setStatusFilter(e.target.value as typeof statusFilter)}>
              <option value="all">All statuses</option><option value="pending">Pending</option><option value="completed">Completed</option>
            </select>
            <select aria-label="Filter by priority" value={priorityFilter} onChange={e => setPriorityFilter(e.target.value)}>
              <option value="all">All priorities</option><option value="high">High</option><option value="medium">Medium</option><option value="low">Low</option>
            </select>
          </div>
          <div className="results-label">{filtered.length} of {tasks.length} tasks</div>
          {filtered.length ? taskList(filtered, true) : tasks.length
            ? <div className="empty"><strong>No matching tasks</strong><button className="text-btn" onClick={() => { setQuery(''); setStatusFilter('all'); setPriorityFilter('all') }}>Clear filters</button></div>
            : taskList([], true)}
        </section></>}
      {page === 'Website Assistant' && <WebsiteAssistant language={lang} speak={speak} speaking={speaking} stopSpeaking={stopSpeaking} />}
      {page === 'Book Assistant' && <BookAssistant language={lang} speak={speak} speaking={speaking} stopSpeaking={stopSpeaking} />}
      {page === 'Study media' && <DubbingAssistant />}
      {page === 'AI agent' && <><div className="heading"><div><div className="eyebrow">SARVAM 105B</div><h1>AI execution agent</h1><p>Ask for a plan, create tasks or reschedule existing work.</p></div></div>
        <details className="panel product-tools">
          <summary>Language and document tools</summary>
          <div className="agent-tool-grid">
          <div className="voice-settings">
            <label htmlFor="speech-engine">Voice input</label>
            <select id="speech-engine" value={speechEngine} onChange={e => setSpeechEngine(e.target.value as typeof speechEngine)}>
              <option value="saaras">Saaras</option><option value="dictate">Dictate</option>
            </select>
            <span>Choose before recording.</span>
          </div>
          <div className="voice-settings">
            <label htmlFor="translation-model">Translate with</label>
            <select id="translation-model" value={translationModel} onChange={e => setTranslationModel(e.target.value as typeof translationModel)}>
              <option value="sarvam-translate:v1">Sarvam Translate</option><option value="mayura:v1">Mayura</option>
            </select>
            <span>Target uses the language in the header.</span>
            <label htmlFor="translation-source">Source</label>
            <select id="translation-source" value={translationSource} onChange={e => setTranslationSource(e.target.value)}>
              <option value="auto">Auto</option>{languageOptions()}
            </select>
            <input aria-label="Text to translate" placeholder="Text to translate (up to 1,000 characters)" maxLength={1000} value={translationText} onChange={e => setTranslationText(e.target.value)} />
            <button className="secondary" disabled={productBusy || !translationText.trim()} onClick={() => void translateText()}>Translate</button>
            {translatedText && <p>{translatedText}</p>}
          </div>
          <div className="voice-settings">
            <label htmlFor="document-upload">Document AI · Import PDF</label>
            <input id="document-upload" type="file" accept="application/pdf,.pdf" disabled={productBusy} onChange={e => { void uploadDocument(e.target.files?.[0]); e.target.value = '' }} />
            {documentJob && <button className="secondary" disabled={productBusy} onClick={() => void checkDocument(documentJob)}>Check document status</button>}
            <span>Up to 10 MB. Review imported text before sending it to the agent.</span>
          </div>
          </div>
        </details>
        <section className="panel agent-panel">
          <div className="agent-header"><div><div className="eyebrow">CONVERSATION</div><h2>Execution workspace</h2></div><span className="agent-model">Sarvam 105B</span></div>
          <div className="voice-settings"><label htmlFor="reply-language">Reply language</label><select id="reply-language" value={responseLanguage} onChange={e => setResponseLanguage(e.target.value)}><option value="auto">Auto-detect</option>{languageOptions()}</select><label htmlFor="voice-style">Voice delivery</label><select id="voice-style" value={voiceStyle} onChange={e => setVoiceStyle(e.target.value as typeof voiceStyle)}><option value="calm">Calm</option><option value="standard">Standard</option><option value="expressive">Expressive</option></select><span>Bulbul Pro · Auto-detects native scripts. Select a reply language for Marathi or romanized text.</span></div><div className="chat-log" ref={chatLog} aria-live="polite">{!conversation.length && <div className="empty"><MessageSquareText size={28} /><strong>What would you like to accomplish?</strong><span>Choose a prompt to edit before sending.</span>
          <div className="prompt-chips">{['Plan my week', 'Break a project into steps', 'Schedule a focus session'].map(s => <button key={s} onClick={() => { setAgentText(s); composeInput.current?.focus() }}>{s}</button>)}</div></div>}
          {conversation.map((m, i) => <div className={'bubble ' + m.role} key={i}><div className="bubble-label">{m.role === 'agent' ? 'TaskPilot' : 'You'}</div>{m.role === 'agent' ? <ReplyText text={m.text} /> : <p>{m.text}</p>}{m.role === 'agent' && <button className="text-btn" disabled={speaking} onClick={() => void speak(m.text, m.language || lang)}><Volume2 size={15} /> Read aloud</button>}</div>)}
          {busy && <div className="muted">Working…</div>}</div>
          <form className="compose agent-compose" onSubmit={e => { e.preventDefault(); void send() }}><textarea ref={composeInput} aria-label="Message to TaskPilot" value={agentText} rows={3}
              onChange={e => setAgentText(e.target.value)} placeholder="Describe a task, a goal, or a schedule…"
              onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); e.currentTarget.form?.requestSubmit() } }} />
            <button type="button" className={'icon-btn ' + (recording ? 'recording' : '')} title={recording ? 'Stop recording' : 'Record voice'} onClick={() => void voice()}>{recording ? <AudioLines size={20} /> : <Mic size={20} />}</button>
            <button className="primary" disabled={busy || !agentText.trim()}><Send size={17} /> Send</button></form>
          {recording && <p className="muted">Recording… tap the microphone to stop (up to 30 seconds).</p>}
        </section></>}
      {page === 'Focus mode' && <><div className="heading"><div><div className="eyebrow">DEEP WORK</div><h1>Focus mode</h1><p>One task. One focused interval.</p></div></div>
        <section className="panel focus-panel"><div className="focus-intro"><div className="eyebrow">POMODORO</div><h2>Focus session</h2></div>
          <div className="timer-ring" style={{ '--progress': ((1500 - focusSeconds) / 1500 * 100) + '%' } as React.CSSProperties}><Timer size={24} /><strong>{String(Math.floor(focusSeconds / 60)).padStart(2, '0')}:{String(focusSeconds % 60).padStart(2, '0')}</strong><span>FOCUS SESSION</span></div>
          <select disabled={running || focusSeconds < 1500} value={focusTask} onChange={e => setFocusTask(e.target.value)}><option value="">Choose a task (optional)</option>{pending.map(t => <option key={t.id} value={t.id}>{t.title}</option>)}</select>
          <div className="button-row"><button className="primary" onClick={toggleFocus}>{running ? <Pause size={17} /> : <Play size={17} />}{running ? 'Pause' : 'Start focus'}</button>
            <button className="secondary" onClick={() => { setRunning(false); setFocusSeconds(1500) }}><RotateCcw size={17} /> Reset</button></div>
        </section></>}
      {page === 'Analytics' && <Analytics tasks={tasks} logs={logs} streak={streak} />}
    </div></main>
    <FloatingBot
      mode="workspace"
      pendingCount={pending.length}
      dueTodayCount={todayTasks.length}
      speaking={speaking}
      language={lang}
      onNavigate={target => setPage(target as Page)}
      onAskAgent={async text => {
        const result = await request<AgentReply>('/agent', {
          message: text, timezone: zone,
          response_language: responseLanguage === 'auto' ? lang : responseLanguage,
        })
        await refresh()
        return { reply: result.reply, language: result.language }
      }}
      onCreateTask={async task => {
        await request('/tasks', { ...task, steps: [] })
        await refresh()
      }}
      onLogFocus={async seconds => {
        await request('/focus', { seconds, task_id: null })
        await refresh()
      }}
      onTranscribe={async (blob, filename) => {
        const form = new FormData()
        form.append('file', blob, filename)
        form.append('language', lang)
        const result = await request<{ text: string }>(speechEngine === 'dictate' ? '/dictate' : '/transcribe', form)
        return result.text
      }}
      onSpeak={(text, speechLanguage) => speak(text, speechLanguage || lang)}
      onStopSpeaking={stopSpeaking}
    />
    {modal && <TaskModal close={() => setModal(false)} saved={refresh} />}
  </div>
}

function TaskModal({ close, saved }: { close: () => void; saved: () => Promise<void> }) {
  const [title, setTitle] = useState(''); const [priority, setPriority] = useState('medium')
  const [due, setDue] = useState(''); const [scheduled, setScheduled] = useState('')
  const [error, setError] = useState(''); const [busy, setBusy] = useState(false)
  async function submit(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setError('')
    try {
      await request('/tasks', { title, priority, due: due ? new Date(due).toISOString() : null, scheduled: scheduled ? new Date(scheduled).toISOString() : null })
      await saved(); close()
    } catch (e) { setError((e as Error).message) } finally { setBusy(false) }
  }
  return <div className="overlay" onMouseDown={close}><div className="modal" role="dialog" aria-modal="true" aria-label="New task" onMouseDown={e => e.stopPropagation()}>
    <div className="panel-head"><div><div className="eyebrow">WORK QUEUE</div><h2>Create a task</h2></div><button className="icon-btn" onClick={close}><X size={18} /></button></div>
    <form onSubmit={submit}><label>Task name<input autoFocus required maxLength={200} value={title} onChange={e => setTitle(e.target.value)} placeholder="What needs to get done?" /></label>
      <label>Priority<select value={priority} onChange={e => setPriority(e.target.value)}><option value="low">Low</option><option value="medium">Medium</option><option value="high">High</option></select></label>
      <label>Deadline<input type="datetime-local" value={due} onChange={e => setDue(e.target.value)} /></label>
      <label>Schedule<input type="datetime-local" value={scheduled} onChange={e => setScheduled(e.target.value)} /></label>
      {error && <div className="error">{error}</div>}<button className="primary" disabled={busy}><Plus size={17} /> Create task</button>
    </form></div></div>
}
function Analytics({ tasks, logs, streak }: { tasks: Task[]; logs: FocusLog[]; streak: number }) {
  const days = useMemo(() => Array.from({ length: 7 }, (_, i) => {
    const d = new Date(); d.setDate(d.getDate() - 6 + i)
    return { label: d.toLocaleDateString([], { weekday: 'short' }), count: tasks.filter(t => t.completed && day(t.completed) === day(d)).length }
  }), [tasks])
  const complete = tasks.filter(t => t.status === 'completed').length
  const max = Math.max(1, ...days.map(d => d.count))
  return <><div className="heading"><div><div className="eyebrow">PERFORMANCE</div><h1>Productivity analytics</h1><p>See how your work is progressing.</p></div></div>
    <div className="stats">{[{ icon: Target, name: 'Completion rate', value: (tasks.length ? Math.round(complete / tasks.length * 100) : 0) + '%', color: 'mint' },
      { icon: CheckCircle2, name: 'Completed', value: complete, color: 'violet' }, { icon: Flame, name: 'Current streak', value: streak + ' days', color: 'amber' },
      { icon: Timer, name: 'Focus minutes', value: Math.round(logs.reduce((s, l) => s + l.seconds, 0) / 60), color: 'blue' }].map(({ icon: Icon, name, value, color }) =>
      <div className="stat" key={name}><div className={'stat-icon ' + color}><Icon size={20} /></div><span>{name}</span><strong>{value}</strong></div>)}</div>
    <section className="panel analytics-chart"><div className="panel-head"><div><div className="eyebrow">LAST 7 DAYS</div><h2>Completed tasks</h2></div><BarChart3 size={20} /></div>
      <div className="chart" role="img" aria-label={days.map(d => d.label + ': ' + d.count + ' completed').join(', ')}>
        {days.map((d, i) => <div className="bar-col" key={i}><div className="bar-track"><span>{d.count}</span>
          <div className="bar" style={{ height: (d.count / max * 100) + '%' }} /></div><small>{d.label}</small></div>)}</div>
    </section>
    <section className="panel analytics-note"><div className="eyebrow">SCHEDULING</div><h2>Missed focus slots</h2>
      <p>{tasks.reduce((n, t) => n + (t.reschedules || 0), 0)} automatically rescheduled slots. A slot is counted when it remains pending 25 minutes after its start.</p>
    </section></>
}
createRoot(document.getElementById('root')!).render(<App />)
