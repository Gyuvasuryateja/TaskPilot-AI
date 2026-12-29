import React, { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { createPortal } from 'react-dom'
import { onAuthStateChanged, signOut, type User } from 'firebase/auth'
import { Activity, ArrowDownRight, ArrowRight, AudioLines, BarChart3, Bell, CalendarDays, Check, CheckCircle2, ChevronDown, ChevronRight, Circle, Clock3, Flame, Home, LayoutDashboard, ListChecks, LogOut, Mail, Mic, Moon, Orbit, PanelLeftClose, PanelLeftOpen, Plus, RotateCcw, Send, MessageSquareText, Sparkles, Sun, Target, Timer, Volume2, X, ClipboardCheck, BookOpen, Globe, Clapperboard, FileSearch, Settings as SettingsIcon, Menu } from 'lucide-react'
import { auth, pauseGuestWork, firebaseUsageUrl, ensureGuestId, guestCache, hydrateGuest, importGuestWorkspace, request, resetGuestWorkspace, setGuestWorkspace, setUserWorkspace, streamRequest, type Task, type FocusLog, type AgentReply } from './api'
import { clearGmailAccessToken, ensureUserProfile, signInWithGoogle } from './firebase'
import './style.css'
import './workspace.css'
import './immersive.css'
import './dashboard-refinement.css'
import './welcome-guide.css'
import './effects.css'
import './welcome-site.css'
import { FloatingBot } from './FloatingBot'
import { VoiceAgentControl } from './VoiceAgentControl'
import { getCachedTaskTranslation, getTaskStrings, needsTaskTranslation, translateTaskStrings } from './taskTranslations'
import { formatScheduledLabel, parseVoiceScheduleCommand } from './voiceScheduleParser'
import './research.css'
import './mobile.css'
import './saas-theme.css'
import { WelcomeSite } from './WelcomeSite'
import { LegalPage } from './LegalPages'
import { AmbientGlow, ConfettiLayer, CountUp, fireConfetti, handleSpotlightMove } from './Effects'

const BookAssistant = lazy(() => import('./BookAssistant').then(m => ({ default: m.BookAssistant })))
const WebsiteAssistant = lazy(() => import('./WebsiteAssistant').then(m => ({ default: m.WebsiteAssistant })))
const DubbingAssistant = lazy(() => import('./DubbingAssistant').then(m => ({ default: m.DubbingAssistant })))
const CoworkCommandCenter = lazy(() => import('./CoworkCommandCenter').then(m => ({ default: m.CoworkCommandCenter })))
const DigitalTwin = lazy(() => import('./DigitalTwin').then(m => ({ default: m.DigitalTwin })))
const Settings = lazy(() => import('./Settings').then(m => ({ default: m.Settings })))
const ResearchReports = lazy(() => import('./ResearchReports').then(m => ({ default: m.ResearchReports })))
const MailIntelligence = lazy(() => import('./MailIntelligence').then(m => ({ default: m.MailIntelligence })))
const OverviewActivityChart = lazy(() => import('./DashboardCharts').then(m => ({ default: m.OverviewActivityChart })))
const AnalyticsChartsGrid = lazy(() => import('./DashboardCharts').then(m => ({ default: m.AnalyticsChartsGrid })))

const PageFallback = () => <div className="tp-skeleton-stack" aria-busy="true" aria-label="Loading view"><div className="tp-skeleton is-tall" /><div className="tp-skeleton is-tall" /></div>

type Page = 'Research reports' | 'Overview' | 'Tasks' | 'Mail Intelligence' | 'Analytics' | 'Settings' | 'Digital Twin' | 'AI agent' | 'Voice assistant' | 'Book Assistant' | 'Website Assistant' | 'Study media'
const languages = [
  ['en-IN', 'English'], ['bn-IN', 'Bengali · বাংলা'], ['gu-IN', 'Gujarati · ગુજરાતી'],
  ['hi-IN', 'Hindi · हिन्दी'], ['kn-IN', 'Kannada · ಕನ್ನಡ'], ['ml-IN', 'Malayalam · മലയാളം'],
  ['mr-IN', 'Marathi · मराठी'], ['od-IN', 'Odia · ଓଡ଼ିଆ'], ['pa-IN', 'Punjabi · ਪੰਜਾਬੀ'],
  ['ta-IN', 'Tamil · தமிழ்'], ['te-IN', 'Telugu · తెలుగు'],
] as const
const languageOptions = () => languages.map(([code, name]) => <option key={code} value={code}>{name}</option>)
const nav = [
  { name: 'Overview' as Page, icon: LayoutDashboard }, { name: 'Tasks' as Page, icon: ListChecks },
  { name: 'Mail Intelligence' as Page, icon: Mail },
  { name: 'Analytics' as Page, icon: BarChart3 },
  { name: 'Digital Twin' as Page, icon: Orbit },
  { name: 'Settings' as Page, icon: SettingsIcon },
  { name: 'Research reports' as Page, icon: FileSearch },
  { name: 'AI agent' as Page, icon: MessageSquareText },
  { name: 'Voice assistant' as Page, icon: AudioLines },
  { name: 'Book Assistant' as Page, icon: BookOpen },
  { name: 'Website Assistant' as Page, icon: Globe },
  { name: 'Study media' as Page, icon: Clapperboard },
]
const workspaceNav = nav.slice(0, 7)
const assistantNav = nav.slice(7)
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
type WorkspaceIdentity = { uid: string; displayName: string | null; email: string | null; firebaseUser?: User; kind?: 'guest' }
const GUEST_TRIAL_LIMIT_SECONDS = 600

function SarvamAgentArtwork() {
  return (
    <div className="tp-agent-art" aria-hidden="true">
      <svg viewBox="0 0 360 240" fill="none" xmlns="http://www.w3.org/2000/svg">
        <defs>
          <radialGradient id="tpCoreGlow" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="var(--accent)" stopOpacity="0.45" />
            <stop offset="100%" stopColor="var(--accent)" stopOpacity="0" />
          </radialGradient>
          <linearGradient id="tpRingGrad" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="var(--accent)" stopOpacity="0.85" />
            <stop offset="100%" stopColor="var(--teal)" stopOpacity="0.65" />
          </linearGradient>
        </defs>
        <circle cx="180" cy="120" r="96" fill="url(#tpCoreGlow)" />
        <g className="tp-orbit-slow">
          <ellipse cx="180" cy="120" rx="112" ry="42" stroke="url(#tpRingGrad)" strokeOpacity="0.45" strokeWidth="1.25" transform="rotate(-18 180 120)" />
          <circle cx="282" cy="88" r="4" fill="var(--teal)" />
          <circle cx="80" cy="154" r="3.5" fill="var(--accent)" />
        </g>
        <g className="tp-orbit-rev">
          <ellipse cx="180" cy="120" rx="88" ry="62" stroke="var(--border-strong)" strokeDasharray="5 5" strokeWidth="1.2" transform="rotate(24 180 120)" />
          <circle cx="238" cy="72" r="3" fill="var(--amber)" />
        </g>
        <rect x="112" y="76" width="136" height="88" rx="18" fill="var(--bg-surface)" stroke="var(--border-strong)" strokeWidth="1.25" />
        <rect x="128" y="94" width="60" height="8" rx="4" fill="var(--accent)" fillOpacity="0.35" />
        <rect x="128" y="108" width="92" height="6" rx="3" fill="var(--border-strong)" />
        <g transform="translate(128, 126)">
          {[0, 12, 24, 36, 48, 60, 72, 84, 96].map((x, idx) => (
            <rect
              key={x}
              className="tp-wave-bar"
              x={x}
              y={idx % 3 === 1 ? 2 : idx % 2 === 0 ? 6 : 4}
              width="5"
              height={idx % 3 === 1 ? 22 : idx % 2 === 0 ? 14 : 18}
              rx="2.5"
              fill={idx % 2 === 0 ? 'var(--accent)' : 'var(--teal)'}
              style={{ animationDelay: `${idx * 140}ms` }}
            />
          ))}
        </g>
      </svg>
    </div>
  )
}

function formatTrialTime(seconds: number) {
  const safe = Math.max(0, Math.ceil(seconds))
  return `${Math.floor(safe / 60)}:${String(safe % 60).padStart(2, '0')}`
}

function AuthScreen({ onBack, onGuest, theme, onToggleTheme }: { onBack: () => void; onGuest: () => void; theme: 'light' | 'dark'; onToggleTheme: () => void }) {
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  return <main className="auth-screen">
    <div className="auth-visual-pane"><img src="/images/auth-studio.jpg" alt="Person writing in a notebook beside a sunny window" />
      <div className="auth-visual-scrim"><h2>Make room for what matters.</h2><p>Turn plans into steady progress with a calm, multilingual workspace.</p></div>
    </div>
    <section className="auth-form-pane"><div className="auth-card">
      <div className="auth-card-top"><button className="text-btn welcome-back" onClick={onBack}>← Back to TaskPilot</button><button className="icon-btn" aria-label={theme === 'light' ? 'Switch to dark mode' : 'Switch to light mode'} title={theme === 'light' ? 'Dark mode' : 'Light mode'} onClick={onToggleTheme}>{theme === 'light' ? <Moon size={17} /> : <Sun size={17} />}</button></div>
      <Brand /><div className="eyebrow">PERSONAL EXECUTION WORKSPACE</div>
      <h1>Welcome to TaskPilot</h1>
      <p>Sign in with your Google account for unlimited workspace access, or try as a guest for 10 minutes.</p>
      <button type="button" className="secondary google-auth-btn" disabled={busy} onClick={async () => {
        setBusy(true); setError('')
        try { await signInWithGoogle() }
        catch (err) {
          const code = (err as { code?: string }).code
          setError(code === 'auth/popup-closed-by-user'
            ? 'Google sign-in was cancelled.'
            : code === 'auth/popup-blocked'
              ? 'Popup was blocked by your browser. Allow popups for this site and try again.'
              : code === 'auth/unauthorized-domain'
                ? 'This domain is not yet authorized in Firebase Authentication.'
                : err instanceof Error ? err.message : 'Unable to sign in with Google. Please try again.')
        } finally { setBusy(false) }
      }}>
        <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
          <path fill="#4285F4" d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17z" />
          <path fill="#34A853" d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24z" />
          <path fill="#FBBC05" d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14z" />
          <path fill="#EA4335" d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96z" />
        </svg>
        <span>{busy ? 'Signing in…' : 'Continue with Google'}</span>
      </button>
      {error && <div className="error">{error}</div>}
      <button type="button" className="text-btn auth-switch guest-switch" onClick={onGuest}>Try as guest (10 min)</button>
    </div></section>
  </main>
}
function App() {
  const [user, setUser] = useState<User | null>(null); const [loading, setLoading] = useState(true)
  const [view, setView] = useState<'landing' | 'auth' | 'workspace'>('landing')
  const [mode, setMode] = useState<'guest' | 'user'>('user')
  const [guestId, setGuestIdState] = useState('')
  const [requestedPage, setRequestedPage] = useState<Page>('Overview')
  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    try {
      const saved = localStorage.getItem('taskpilot-theme')
      if (saved === 'dark' || saved === 'light') return saved
    } catch { /* Use the document default when storage is unavailable. */ }
    return document.documentElement.getAttribute('data-theme') === 'light' ? 'light' : 'dark'
  })
  const [pathname, setPathname] = useState<string>(() => window.location.pathname)
  const navigatePath = useCallback((nextPath: '/' | '/privacy' | '/terms') => {
    if (window.location.pathname !== nextPath) {
      window.history.pushState({}, '', nextPath)
    }
    setPathname(nextPath)
    window.scrollTo({ top: 0, behavior: 'auto' })
  }, [])
  useEffect(() => {
    const onPopState = () => setPathname(window.location.pathname)
    window.addEventListener('popstate', onPopState)
    return () => window.removeEventListener('popstate', onPopState)
  }, [])
  const toggleTheme = useCallback(() => setTheme(current => current === 'light' ? 'dark' : 'light'), [])
  useEffect(() => {
    if (!auth) { setLoading(false); return }
    return onAuthStateChanged(auth, u => {
      setUser(u)
      if (u) {
        setUserWorkspace()
        setMode('user')
        setView('workspace')
        void ensureUserProfile(u, zone).catch(() => undefined)
      }
      else {
        clearGmailAccessToken()
        setView(current => current === 'workspace' ? 'landing' : current)
      }
      setLoading(false)
    })
  }, [])
  const openGuest = useCallback((page: Page = 'Overview') => {
    setRequestedPage(page)
    const id = ensureGuestId()
    setGuestWorkspace(id)
    setGuestIdState(id)
    setMode('guest')
    setView('workspace')
  }, [])
  const openAuth = useCallback((page: Page = 'Overview') => {
    setRequestedPage(page)
    setView('auth')
  }, [])
  const signOutWorkspace = useCallback(async () => {
    clearGmailAccessToken()
    if (user && auth) { await signOut(auth); return }
    setView('landing')
  }, [user])
  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme)
    const meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]')
    if (meta) meta.setAttribute('content', theme === 'dark' ? '#0B0E14' : '#F7F8FA')
    try { localStorage.setItem('taskpilot-theme', theme) } catch { /* Theme still applies for this session. */ }
  }, [theme])
  const normalizedPath = pathname.replace(/\/+$/, '') || '/'
  let screen: React.ReactNode
  const identity: WorkspaceIdentity | null = mode === 'guest' && guestId
    ? { uid: 'guest_' + guestId, displayName: 'Guest', email: null, kind: 'guest' }
    : user
      ? { uid: user.uid, displayName: user.displayName, email: user.email, firebaseUser: user }
      : null
  if (normalizedPath === '/privacy' || normalizedPath === '/terms') {
    screen = <LegalPage kind={normalizedPath === '/privacy' ? 'privacy' : 'terms'} onNavigate={navigatePath} theme={theme} onToggleTheme={toggleTheme} />
  }
  else if (loading) screen = <div className="auth-screen">Loading workspace…</div>
  else if (view === 'workspace' && identity) screen = <Workspace key={identity.uid} user={identity} mode={mode} guestId={guestId} initialPage={requestedPage} onToggleTheme={toggleTheme} theme={theme} onOpenAuth={() => openAuth(requestedPage)} onHome={() => setView('landing')} onSignOut={() => void signOutWorkspace()} onGuestReset={id => { setGuestIdState(id); setGuestWorkspace(id) }} />
  else if (view === 'auth') screen = <AuthScreen onBack={() => setView('landing')} onGuest={() => openGuest(requestedPage)} theme={theme} onToggleTheme={toggleTheme} />
  else screen = <WelcomeSite onOpen={page => openGuest(page)} onSignIn={page => openAuth(page)} onNavigateLegal={path => navigatePath(path)} theme={theme} onToggleTheme={toggleTheme} />
  return <><AmbientGlow /><ConfettiLayer />{screen}</>
}
function SessionUsageTracker({ actorKey, mode, onPause, onTick }: { actorKey: string; mode: 'guest' | 'user'; onPause: () => void; onTick: (remaining: number) => void }) {
  useEffect(() => {
    const storageKey = mode === 'guest'
      ? `taskpilot_guest_used_seconds:${actorKey}`
      : `taskpilot_user_used_seconds:${actorKey}`
    const endpoint = mode === 'guest' ? '/api/guest-usage' : '/api/usage'
    let usedSeconds = 0
    try {
      const saved = Number(localStorage.getItem(storageKey) || '0')
      if (Number.isFinite(saved) && saved > 0) usedSeconds = Math.min(GUEST_TRIAL_LIMIT_SECONDS, saved)
    } catch { /* Fall back to server + in-memory tracking. */ }
    let pendingSync = 0
    let lastTick = performance.now()
    let sending = false
    let stopped = false
    const saveLocal = () => {
      try { localStorage.setItem(storageKey, String(usedSeconds.toFixed(1))) } catch { /* Optional browser mirror. */ }
    }
    const stopNow = () => {
      if (stopped) return
      stopped = true
      usedSeconds = GUEST_TRIAL_LIMIT_SECONDS
      saveLocal()
      onTick(0)
      onPause()
    }
    if (usedSeconds >= GUEST_TRIAL_LIMIT_SECONDS) {
      stopNow()
      return
    }
    onTick(Math.max(0, Math.ceil(GUEST_TRIAL_LIMIT_SECONDS - usedSeconds)))
    const syncServer = async (secondsToSend: number) => {
      if (sending || stopped) return
      sending = true
      const clamped = Math.min(5, Math.max(0, secondsToSend))
      try {
        const result = await request<{ paused: boolean; used?: number; remaining?: number }>(endpoint, { seconds: clamped }, 'POST', 15000)
        if (typeof result.used === 'number' && result.used > usedSeconds) {
          usedSeconds = Math.min(GUEST_TRIAL_LIMIT_SECONDS, result.used)
          saveLocal()
          onTick(Math.max(0, Math.ceil(GUEST_TRIAL_LIMIT_SECONDS - usedSeconds)))
        }
        if (result.paused && !stopped) stopNow()
      } catch (error) {
        if (error instanceof Error && /Guest trial has ended|5-minute session limit|10-minute session limit/i.test(error.message) && !stopped) {
          stopNow()
        }
      } finally { sending = false }
    }
    void syncServer(0)
    const tickTimer = window.setInterval(() => {
      if (stopped) return
      const now = performance.now()
      const delta = Math.min(2, Math.max(0, (now - lastTick) / 1000))
      lastTick = now
      usedSeconds = Math.min(GUEST_TRIAL_LIMIT_SECONDS, usedSeconds + delta)
      pendingSync += delta
      const remaining = Math.max(0, Math.ceil(GUEST_TRIAL_LIMIT_SECONDS - usedSeconds))
      onTick(remaining)
      if (usedSeconds >= GUEST_TRIAL_LIMIT_SECONDS) {
        saveLocal()
        void syncServer(pendingSync)
        pendingSync = 0
        stopNow()
        return
      }
      if (pendingSync >= 5) {
        saveLocal()
        const batch = Math.min(5, pendingSync)
        pendingSync -= batch
        void syncServer(batch)
      }
    }, 1000)
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') saveLocal()
      lastTick = performance.now()
    }
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      stopped = true
      saveLocal()
      clearInterval(tickTimer)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [actorKey, mode, onPause, onTick])
  return null
}
function Workspace({ user, mode, guestId, initialPage, theme, onToggleTheme, onOpenAuth, onHome, onSignOut, onGuestReset }: { user: WorkspaceIdentity; mode: 'guest' | 'user'; guestId: string; initialPage: Page; theme: 'light' | 'dark'; onToggleTheme: () => void; onOpenAuth: () => void; onHome: () => void; onSignOut: () => void; onGuestReset: (id: string) => void }) {
  const [guestPaused, setGuestPaused] = useState(false)
  const [guestSecondsLeft, setGuestSecondsLeft] = useState(GUEST_TRIAL_LIMIT_SECONDS)
  const pause = useCallback(() => { pauseGuestWork(); setGuestPaused(true) }, [])
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false)
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(() => {
    try { return localStorage.getItem('taskpilot-sidebar-collapsed') === 'true' } catch { return false }
  })
  const toggleSidebar = useCallback(() => {
    setSidebarCollapsed(prev => {
      const next = !prev
      try { localStorage.setItem('taskpilot-sidebar-collapsed', String(next)) } catch { /* Optional preference */ }
      return next
    })
  }, [])
  useEffect(() => {
    if (!mobileMenuOpen) return
    const close = (event: KeyboardEvent) => { if (event.key === 'Escape') setMobileMenuOpen(false) }
    const resize = () => { if (window.innerWidth > 820) setMobileMenuOpen(false) }
    window.addEventListener('keydown', close)
    window.addEventListener('resize', resize)
    return () => { window.removeEventListener('keydown', close); window.removeEventListener('resize', resize) }
  }, [mobileMenuOpen])
  const [page, setPage] = useState<Page>(initialPage); const [tasks, setTasks] = useState<Task[]>([])
  const [logs, setLogs] = useState<FocusLog[]>([]); const [error, setError] = useState('')
  const [loaded, setLoaded] = useState(false); const [tasksLoaded, setTasksLoaded] = useState(false); const [logsLoaded, setLogsLoaded] = useState(false)
  const [tasksError, setTasksError] = useState(''); const [logsError, setLogsError] = useState('')
  const [modal, setModal] = useState(false)
  const [resetPrompt, setResetPrompt] = useState(false); const [importPrompt, setImportPrompt] = useState(false); const [importBusy, setImportBusy] = useState(false)
  const [notice, setNotice] = useState(''); const [lang, setLang] = useState('en-IN')
  const [taskLang, setTaskLang] = useState<string>(() => {
    try { return localStorage.getItem('taskpilot-task-language') || 'en-IN' } catch { return 'en-IN' }
  })
  const [taskTranslations, setTaskTranslations] = useState<Record<string, string>>({})
  const [taskTranslating, setTaskTranslating] = useState(false)
  const [taskTranslateError, setTaskTranslateError] = useState('')
  const [showOriginalTasks, setShowOriginalTasks] = useState(false)
  const [taskTranslateTick, setTaskTranslateTick] = useState(0)
  const updateTaskLang = useCallback((nextLang: string) => {
    setTaskLang(nextLang)
    setShowOriginalTasks(false)
    setTaskTranslateError('')
    try { localStorage.setItem('taskpilot-task-language', nextLang) } catch { /* Optional preference. */ }
  }, [])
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
  useEffect(() => {
    const stop = () => { speechRun.current++; audioRef.current?.pause(); setSpeaking(false) }
    window.addEventListener('taskpilot:guest-paused', stop)
    return () => window.removeEventListener('taskpilot:guest-paused', stop)
  }, [])
  useEffect(() => {
    window.dispatchEvent(new CustomEvent('taskpilot:playback-state', { detail: speaking }))
  }, [speaking])
  const [voiceStyle, setVoiceStyle] = useState<'calm' | 'standard' | 'expressive'>('standard')
  const settingsTarget = useRef<'account' | 'notifications' | null>(null)
  const refreshing = useRef(false)
  const openSettings = (target: 'account' | 'notifications') => {
    settingsTarget.current = target
    setPage('Settings')
    setMobileMenuOpen(false)
    if (page === 'Settings') {
      document.getElementById(target === 'account' ? 'account-settings' : 'notification-settings')?.scrollIntoView({ block: 'start' })
      settingsTarget.current = null
    }
  }
  useEffect(() => {
    if (page !== 'Settings' || !settingsTarget.current) return
    document.getElementById(settingsTarget.current === 'account' ? 'account-settings' : 'notification-settings')?.scrollIntoView({ block: 'start' })
    settingsTarget.current = null
  }, [page])
  const notified = useRef(new Set<string>())
  const reminderIds = useRef(new Set<string>())
  const refresh = useCallback(async () => {
    if (refreshing.current) return
    refreshing.current = true
    try {
      const [taskResult, logResult, reminderResult] = await Promise.allSettled([
        request<Task[]>('/tasks'), request<FocusLog[]>('/activity'),
        request<{ id: string; message: string }[]>('/reminders'),
      ])
      setLoaded(true)
      if (taskResult.status === 'fulfilled') { setTasks(taskResult.value); setTasksLoaded(true); setTasksError('') }
      else setTasksError(taskResult.reason instanceof Error ? taskResult.reason.message : 'Unable to load tasks.')
      if (logResult.status === 'fulfilled') { setLogs(logResult.value); setLogsLoaded(true); setLogsError('') }
      else setLogsError(logResult.reason instanceof Error ? logResult.reason.message : 'Unable to load focus history.')
      const failed = [taskResult, logResult, reminderResult].find(r => r.status === 'rejected')
      if (failed?.status === 'rejected') setError(failed.reason instanceof Error ? failed.reason.message : 'Workspace refresh failed.')
      else setError(previous => /^(Cannot reach TaskPilot’s backend|Workspace storage |Workspace refresh failed|The backend took too long)/.test(previous) ? '' : previous)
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
    finally { refreshing.current = false }
  }, [])
  useEffect(() => {
    void (async () => {
      try {
        if (mode === 'guest') await hydrateGuest(zone)
        void request('/sync', { timezone: zone }, 'POST', 20000).catch(e => setError((e as Error).message))
      } catch (e) { setError((e as Error).message) }
      finally { await refresh() }
    })()
    const refreshVisible = () => { if (document.visibilityState === 'visible') void refresh() }
    const id = window.setInterval(refreshVisible, 300000)
    document.addEventListener('visibilitychange', refreshVisible)
    return () => { clearInterval(id); document.removeEventListener('visibilitychange', refreshVisible) }
  }, [mode, refresh])
  useEffect(() => {
    if (mode !== 'user') return
    const cached = guestCache()
    if (!cached.tasks.length && !cached.focus.length) return
    const key = `taskpilot_guest_import_prompt_${user.uid}`
    if (localStorage.getItem(key)) return
    setImportPrompt(true)
  }, [mode, user.uid])
  async function importGuestData() {
    setImportBusy(true)
    try {
      const result = await importGuestWorkspace(zone)
      localStorage.setItem(`taskpilot_guest_import_prompt_${user.uid}`, 'done')
      setImportPrompt(false)
      setNotice(`Imported ${result.imported_tasks} tasks and ${result.imported_focus} focus sessions.`)
      await refresh()
    } catch (e) { setError((e as Error).message) }
    finally { setImportBusy(false) }
  }
  function skipGuestImport() {
    localStorage.setItem(`taskpilot_guest_import_prompt_${user.uid}`, 'skipped')
    setImportPrompt(false)
  }
  useEffect(() => { if (!notice) return; const id = setTimeout(() => setNotice(''), 6000); return () => clearTimeout(id) }, [notice])
  async function toggleTask(t: Task, event?: React.MouseEvent<HTMLButtonElement>) {
    const rect = event?.currentTarget.getBoundingClientRect()
    const nextStatus: Task['status'] = t.status === 'pending' ? 'completed' : 'pending'
    const nextCompleted = nextStatus === 'completed' ? new Date().toISOString() : null
    const prevTasks = tasks
    setTasks(current => current.map(item => item.id === t.id ? { ...item, status: nextStatus, completed: nextCompleted } : item))
    if (nextStatus === 'completed' && rect) {
      fireConfetti(rect.left + rect.width / 2, rect.top + rect.height / 2)
    }
    try {
      await request('/tasks/' + t.id, { status: nextStatus }, 'PATCH')
    }
    catch (e) {
      setTasks(prevTasks)
      setError((e as Error).message)
    }
  }
  async function step(t: Task, index: number) {
    const done = t.steps_done.includes(index) ? t.steps_done.filter(i => i !== index) : [...t.steps_done, index]
    const prevTasks = tasks
    setTasks(current => current.map(item => item.id === t.id ? { ...item, steps_done: done } : item))
    try { await request('/tasks/' + t.id, { steps_done: done }, 'PATCH') }
    catch (e) {
      setTasks(prevTasks)
      setError((e as Error).message)
    }
  }
  async function send(text = agentText) {
    if (!text.trim() || busy) return
    setAgentText(''); setPage('AI agent'); setBusy(true); setError('')
    setConversation(c => [...c, { role: 'user', text }])
    let streamedReply = ''
    let streamedLanguage: string | undefined
    let streamError = ''
    let completed = false
    let hadActions = false
    const updateStreamingReply = (value: string, language?: string) => {
      setConversation(c => {
        const last = c[c.length - 1]
        const message = { role: 'agent', text: value, language }
        return last?.role === 'agent' ? [...c.slice(0, -1), message] : [...c, message]
      })
    }
    try {
      await streamRequest('/agent/stream', { message: text, timezone: zone, response_language: responseLanguage, model: 'auto' }, event => {
        if (event.type === 'token' && typeof event.delta === 'string') {
          streamedReply += event.delta
          updateStreamingReply(streamedReply, streamedLanguage)
        }
        if (event.type === 'replace' && typeof event.text === 'string') {
          streamedReply = event.text
          updateStreamingReply(streamedReply, streamedLanguage)
        }
        if (event.type === 'done') {
          streamedReply = String(event.reply || streamedReply || 'Task actions completed.')
          streamedLanguage = typeof event.language === 'string' ? event.language : undefined
          if (Array.isArray(event.actions) && event.actions.length > 0) hadActions = true
          updateStreamingReply(streamedReply, streamedLanguage)
          completed = true
        }
        if (event.type === 'error') streamError = String(event.message || 'Agent stream failed.')
      })
      if (streamError) throw new Error(streamError)
      if (!completed) throw new Error('The response stream ended before TaskPilot completed the reply.')
      if (hadActions) await refresh()
    } catch (e) {
      setError((e as Error).message)
      setAgentText(current => current || text)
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
      type Prepared = { audio: HTMLAudioElement; url: string } | { error: Error }
      const prepared = new Map<number, Promise<Prepared>>()
      const base64ToBlobUrl = (base64: string) => {
        const binary = atob(base64)
        const bytes = new Uint8Array(binary.length)
        for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
        return URL.createObjectURL(new Blob([bytes], { type: 'audio/wav' }))
      }
      const prepare = (index: number) => {
        if (index >= parts.length || prepared.has(index)) return
        prepared.set(index, request<{ audio: string }>('/speak', {
          text: parts[index], language: speechLanguage, style: voiceStyle
        }).then(r => {
          const url = base64ToBlobUrl(r.audio)
          const audio = new Audio(url)
          audio.preload = 'auto'
          audio.volume = Math.max(0, Math.min(1, volume))
          audio.playbackRate = Math.max(0.5, Math.min(2, speed))
          audio.preservesPitch = true
          return { audio, url } as Prepared
        }).catch(e => ({ error: e instanceof Error ? e : new Error('Audio generation failed') } as Prepared)))
      }
      // Generate upcoming chunks while the current one is playing.
      prepare(0); prepare(1); prepare(2)
      for (let i = 0; i < parts.length && run === speechRun.current; i++) {
        const item = await prepared.get(i)!
        prepared.delete(i)
        if (run !== speechRun.current) { if (!('error' in item)) URL.revokeObjectURL(item.url); return }
        if ('error' in item) throw item.error
        const a = item.audio
        prepare(i + 3)
        audioRef.current = a
        try {
          const finished = new Promise<boolean>((resolve, reject) => {
            a.onended = () => resolve(true)
            a.onpause = () => { if (!a.ended) resolve(false) }
            a.onerror = () => reject(new Error('Audio playback failed'))
          })
          const [, endedNormally] = await Promise.all([a.play(), finished])
          if (!endedNormally) break
        } finally {
          URL.revokeObjectURL(item.url)
        }
      }
    } catch (e) {
      if (run === speechRun.current) setError((e as Error).name === 'NotAllowedError'
        ? 'Audio was blocked by your browser. Select Read aloud to try again.' : (e as Error).message)
    } finally {
      if (run === speechRun.current) setSpeaking(false)
    }
  }
  const taskStrings = getTaskStrings(taskLang)
  const taskLangName = (languages.find(([code]) => code === taskLang)?.[1] || taskLang).split(' · ')[0]
  useEffect(() => {
    if (tasks.length === 0) {
      setTaskTranslating(false)
      setTaskTranslateError('')
      return
    }
    const allTexts: string[] = []
    for (const t of tasks) {
      if (t.title) allTexts.push(t.title)
      for (const s of t.steps) if (s) allTexts.push(s)
    }
    const toTranslate = allTexts.filter(txt => needsTaskTranslation(txt, taskLang))
    if (toTranslate.length === 0) {
      setTaskTranslating(false)
      setTaskTranslateError('')
      return
    }
    let cancelled = false
    const cachedSeed: Record<string, string> = {}
    let hasMissing = false
    for (const txt of toTranslate) {
      const clean = txt.replace(/\s+/g, ' ').trim()
      const hit = getCachedTaskTranslation(clean, taskLang)
      if (hit) cachedSeed[`${taskLang}::${clean}`] = hit
      else hasMissing = true
    }
    if (Object.keys(cachedSeed).length > 0) {
      setTaskTranslations(prev => ({ ...prev, ...cachedSeed }))
    }
    if (!hasMissing || guestPaused) {
      setTaskTranslating(false)
      return
    }
    setTaskTranslating(true)
    setTaskTranslateError('')
    void translateTaskStrings(toTranslate, taskLang)
      .then(result => {
        if (cancelled) return
        const nextEntries: Record<string, string> = {}
        for (const [orig, translated] of Object.entries(result.map)) {
          nextEntries[`${taskLang}::${orig}`] = translated
        }
        if (Object.keys(nextEntries).length > 0) {
          setTaskTranslations(prev => ({ ...prev, ...nextEntries }))
        }
        setTaskTranslateError(result.error || '')
      })
      .finally(() => {
        if (!cancelled) setTaskTranslating(false)
      })
    return () => { cancelled = true }
  }, [tasks, taskLang, taskTranslateTick, guestPaused])
  const displayTaskText = useCallback((raw: string) => {
    if (showOriginalTasks || !raw) return raw
    const clean = raw.replace(/\s+/g, ' ').trim()
    if (!needsTaskTranslation(clean, taskLang)) return raw
    return taskTranslations[`${taskLang}::${clean}`] || getCachedTaskTranslation(clean, taskLang) || raw
  }, [showOriginalTasks, taskLang, taskTranslations])
  const priorityLabel = (p: string) => p === 'high' ? taskStrings.high : p === 'low' ? taskStrings.low : taskStrings.medium
  const taskDateText = (v: string | null) => v ? new Date(v).toLocaleString(taskLang, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : taskStrings.unscheduled
  const pending = tasks.filter(t => t.status === 'pending')
  const completed = tasks.filter(t => t.status === 'completed')
  const streak = streakOf(tasks)
  const focusMinutes = Math.round(logs.reduce((s, l) => s + l.seconds, 0) / 60)
  const sorted = [...tasks].sort((a, b) => Number(a.status === 'completed') - Number(b.status === 'completed') || (a.scheduled || a.due || '9999').localeCompare(b.scheduled || b.due || '9999'))
  const filtered = sorted.filter(t => (statusFilter === 'all' || t.status === statusFilter)
    && (priorityFilter === 'all' || t.priority === priorityFilter)
    && (
      (t.title + ' ' + t.steps.join(' ')).toLowerCase().includes(query.trim().toLowerCase()) ||
      (displayTaskText(t.title) + ' ' + t.steps.map(displayTaskText).join(' ')).toLowerCase().includes(query.trim().toLowerCase())
    ))
  const todayTasks = pending.filter(t => (t.scheduled && day(t.scheduled) === day(new Date())) || (t.due && day(t.due) === day(new Date())))
  const taskList = (list: Task[], detailed = false) => list.length ? <div className="task-list">{list.map(t => <div className={detailed ? "task-row task-card" : "task-row"} key={t.id}>
    <button className={'check ' + (t.status === 'completed' ? 'checked' : '')} onClick={e => void toggleTask(t, e)} aria-label="Toggle task completion">{t.status === 'completed' && <Check size={14} />}</button>
    <div className="task-body"><strong className={'task-title ' + (t.status === 'completed' ? 'struck' : '')}>{displayTaskText(t.title)}</strong>
      <span className="task-meta"><Clock3 size={13} /> {taskDateText(t.scheduled || t.due)} {t.reschedules > 0 && ` · ${taskStrings.rescheduled} ${t.reschedules}×`}</span>
      {detailed && t.due && t.scheduled && <span className="task-meta">{taskStrings.deadline} · {taskDateText(t.due)}</span>}
      {detailed && t.steps.length > 0 && <div className="steps">{t.steps.map((s, i) => <label key={i}><input type="checkbox" checked={t.steps_done.includes(i)} onChange={() => void step(t, i)} />{displayTaskText(s)}</label>)}</div>}
    </div><span className={'pill priority-text ' + t.priority}>{priorityLabel(t.priority)}</span>
    {detailed && t.status === 'pending' && <div>
      <button className="text-btn" disabled={productBusy} onClick={() => void triageTask(t)}>{taskStrings.triage}</button>
      {triageResults[t.id] && <div className="muted">{taskStrings.suggested} {priorityLabel(triageResults[t.id].priority)} ({Math.round((triageResults[t.id].probabilities[triageResults[t.id].priority] || 0) * 100)}%)
        <button className="text-btn" onClick={() => {
          void request('/tasks/' + t.id, { priority: triageResults[t.id].priority }, 'PATCH').then(refresh).catch(e => setError(e.message))
        }}>{taskStrings.apply}</button></div>}
    </div>}
  </div>)}</div> : tasksError && !tasksLoaded
    ? <div className="empty"><Circle size={24} /><strong>Tasks unavailable</strong><span>{tasksError}</span><button className="text-btn" onClick={() => { setError(''); void refresh() }}>{taskStrings.retry}</button></div>
    : !loaded ? <div className="tp-skeleton-stack" aria-busy="true" aria-label="Loading tasks"><div className="tp-skeleton is-tall" /><div className="tp-skeleton is-tall" /><div className="tp-skeleton is-tall" /></div>
    : <div className="empty"><ListChecks size={24} /><strong>{taskStrings.noTasks}</strong><span>{taskStrings.noTasksHint}</span></div>
  return <><div inert={guestPaused} className={['shell', mobileMenuOpen ? 'mobile-menu-open' : '', sidebarCollapsed ? 'sidebar-collapsed' : ''].filter(Boolean).join(' ')}>
    {mode === 'guest' && !guestPaused && <SessionUsageTracker actorKey={guestId} mode="guest" onPause={pause} onTick={setGuestSecondsLeft} />}
    {mobileMenuOpen && <button className="mobile-menu-backdrop" aria-label="Close navigation" onClick={() => setMobileMenuOpen(false)} />}
    <aside id="workspace-sidebar" className="sidebar">
      <div className="sidebar-top-row">
        <Brand />
        <button type="button" className="icon-btn sidebar-collapse-btn" onClick={toggleSidebar} aria-label={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'} title={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}>
          {sidebarCollapsed ? <PanelLeftOpen size={17} /> : <PanelLeftClose size={17} />}
        </button>
      </div>
      <button className="mobile-menu-close icon-btn" aria-label="Close navigation" onClick={() => setMobileMenuOpen(false)}><X size={20} /></button><div className="voice-agent-host" aria-hidden="true"><VoiceAgentControl language={lang} userId={user.uid} onScheduleCommand={async (text, options) => {
        const fastTask = parseVoiceScheduleCommand(text)
        if (fastTask) {
          const tempId = `voice_tmp_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`
          const optimisticTask: Task = {
            id: tempId,
            title: fastTask.title,
            priority: fastTask.priority,
            status: 'pending',
            due: fastTask.due,
            scheduled: fastTask.scheduled,
            steps: fastTask.steps,
            steps_done: [],
            created: new Date().toISOString(),
            completed: null,
            reschedules: 0,
          }
          setTasks(prev => [optimisticTask, ...prev])
          const timeLabel = formatScheduledLabel(fastTask.scheduled)
          const instantMsg = fastTask.scheduled
            ? `Scheduled "${fastTask.title}" for ${timeLabel}. Added to Tasks.`
            : `Added task "${fastTask.title}" to Tasks.`
          setNotice(instantMsg)
          void request<{ id: string }>('/tasks', {
            title: fastTask.title,
            priority: fastTask.priority,
            due: fastTask.due,
            scheduled: fastTask.scheduled,
            steps: fastTask.steps,
          }).then(saved => {
            setTasks(prev => prev.map(t => t.id === tempId ? { ...t, id: saved.id } : t))
          }).catch(err => {
            setTasks(prev => prev.filter(t => t.id !== tempId))
            const detail = err instanceof Error ? err.message : 'Could not save task.'
            setError(detail)
            window.dispatchEvent(new CustomEvent('taskpilot:voice-transcript', {
              detail: { role: 'assistant', content: `Could not save "${fastTask.title}": ${detail}` },
            }))
          })
          return { message: instantMsg, needsClarification: false }
        }
        const requireScheduled = Boolean(options?.requireScheduled)
        const result = await request<AgentReply>('/agent', { message: text, timezone: zone, response_language: lang, require_scheduled: requireScheduled })
        const saved = result.actions.filter(action => action.tool === 'create_task' || action.tool === 'schedule_task' || action.tool === 'complete_task')
        if (saved.length) {
          try { setTasks(await request<Task[]>('/tasks')) } catch { /* A saved task can be refreshed from Tasks. */ }
          const label = saved.some(a => a.tool === 'schedule_task') || requireScheduled ? 'Schedule saved. View it in Tasks.' : saved.some(a => a.tool === 'create_task') ? 'Task saved. View it in Tasks.' : 'Task updated. View it in Tasks.'
          setNotice(label)
          return { message: label + ' ' + result.reply, needsClarification: false }
        }
        return { message: (requireScheduled ? 'No schedule was saved. ' : 'No task was changed. ') + result.reply, needsClarification: /[?？]/.test(result.reply) }
      }} /></div><div className="side-label">WORKSPACE</div>
      <nav>{workspaceNav.map(({ name, icon: Icon }) => <button key={name} title={name} className={page === name ? 'nav active' : 'nav'} onClick={() => { setPage(name); setMobileMenuOpen(false) }}><Icon size={18} /><span className="nav-label">{name}</span>{name === 'Tasks' && pending.length > 0 && <span className="nav-count">{pending.length}</span>}{page === name && <ChevronRight className="nav-arrow" size={14} />}</button>)}</nav>
      <div className="side-label assistant-label">ASSISTANTS</div>
      <nav>{assistantNav.map(({ name, icon: Icon }) => <button key={name} title={name} className={page === name ? 'nav active' : 'nav'} onClick={() => { setPage(name); setMobileMenuOpen(false); if (name === 'Voice assistant') window.dispatchEvent(new Event('taskpilot:open-voice')) }}><Icon size={18} /><span className="nav-label">{name}</span>{page === name && <ChevronRight className="nav-arrow" size={14} />}</button>)}</nav>
      {mode === 'guest' ? <div className="side-bottom guest-side-bottom">
        <div className="avatar" title={`Guest trial · ${formatTrialTime(guestSecondsLeft)} left`}>G</div><div className="user-info"><strong>Guest trial</strong><span>{formatTrialTime(guestSecondsLeft)} of 10:00 left</span></div>
        <div className={'guest-trial-meter ' + (guestSecondsLeft <= 60 ? 'is-low' : '')} role="progressbar" aria-valuenow={guestSecondsLeft} aria-valuemin={0} aria-valuemax={GUEST_TRIAL_LIMIT_SECONDS} aria-label="Guest trial remaining time"><span style={{ width: `${Math.max(0, Math.min(100, (guestSecondsLeft / GUEST_TRIAL_LIMIT_SECONDS) * 100))}%` }} /></div>
        <button className="text-btn" onClick={onOpenAuth}>Sign in with Google</button>
        <button className="text-btn guest-reset" onClick={() => setResetPrompt(true)}><RotateCcw size={14} /> Reset data</button>
        <button className="text-btn guest-home" onClick={onHome}><Home size={14} /> Home</button>
      </div> : <div className="side-bottom">
        <button className="account-sidebar-button" title={user.displayName || 'My account'} onClick={() => openSettings('account')} aria-label="Open My account"><span className="avatar">{(user.displayName || 'U')[0].toUpperCase()}</span><span className="user-info"><strong>{user.displayName || 'My account'}</strong><span>My account · Unlimited</span></span></button>
        <button className="icon-btn" title="Home" aria-label="Home" onClick={onHome}><Home size={17} /></button>
        <button className="icon-btn" title="Sign out" aria-label="Sign out" onClick={onSignOut}><LogOut size={17} /></button>
      </div>}
    </aside>
    <main className="main"><header className="topbar">
      <button className="mobile-menu-trigger icon-btn" aria-label="Open navigation" aria-controls="workspace-sidebar" aria-expanded={mobileMenuOpen} onClick={() => setMobileMenuOpen(true)}><Menu size={20} /></button>
      <div className="crumb">Workspace <ChevronRight size={15} /> <strong>{page}</strong></div>
      <div className="top-actions"><label className="language-label" htmlFor="workspace-language" title="Sets the default language for AI replies, voice sessions, translations, and audio tools. The app interface stays in English.">AI &amp; voice language</label><select id="workspace-language" value={lang} onChange={e => setLang(e.target.value)} title="Sets the default language for AI replies, voice sessions, translations, and audio tools. The app interface stays in English." aria-label="AI and voice language (interface stays in English)">{languageOptions()}</select>
      <button className="icon-btn theme-toggle" title={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'} aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'} onClick={onToggleTheme}>{theme === 'dark' ? <Sun size={18} /> : <Moon size={18} />}</button>
      <button className="icon-btn" title="Notification settings" aria-label="Notification settings" onClick={() => openSettings('notifications')}><Bell size={19} /></button></div>
      <button className="icon-btn mobile-signout" title={mode === 'guest' ? 'Home' : 'Sign out'} aria-label={mode === 'guest' ? 'Home' : 'Sign out'} onClick={mode === 'guest' ? onHome : onSignOut}>{mode === 'guest' ? <Home size={17} /> : <LogOut size={17} />}</button>
    </header>
    <div className="content">
      {error && <div className="error banner" role="alert">{error}
        {error.startsWith('Workspace storage quota') && <a className="text-btn" href={firebaseUsageUrl} target="_blank" rel="noopener noreferrer">View Firestore usage</a>}
        {/^(Cannot reach TaskPilot’s backend|Workspace storage |Workspace refresh failed|The backend took too long)/.test(error) &&
          <button className="text-btn" onClick={() => { setError(''); void refresh() }}>Retry</button>}
        <button aria-label="Dismiss error" onClick={() => setError('')}><X size={16} /></button></div>}
      {notice && <div className="toast" role="status">{notice}
        {/^(Schedule saved|Task saved|Task updated)\. View it in Tasks\.$/.test(notice) && <button onClick={() => { setPage('Tasks'); setNotice('') }}>View tasks</button>}
        <button title="Read reminder aloud" onClick={() => void speak(notice)}><Volume2 size={15} /></button></div>}
      <div key={page} className="fx-page-enter">
      {page === 'Overview' && <>
        <div className="heading"><div><div className="eyebrow">EXECUTION OVERVIEW</div><h1>Your command center</h1><p>Plan clearly. Focus deeply. Move work forward in your language.</p></div>
          <button className="primary" onClick={() => setModal(true)}><Plus size={17} /> New task</button></div>
        <section className="hero tp-agent-hero fx-spotlight" onPointerMove={handleSpotlightMove}>
          <div className="hero-content">
            <div className="tp-hero-kicker"><Sparkles size={14} /> SARVAM AI AGENT</div>
            <h2>From intention to execution.</h2>
            <p>Describe goals by voice or text. TaskPilot breaks them into actionable steps, prioritizes deadlines, and schedules focus blocks across 11 languages.</p>
            <div className="tp-hero-actions">
              <button className="hero-btn" onClick={() => setPage('AI agent')}>Open AI agent <ArrowRight size={16} /></button>
              <button className="secondary" onClick={() => { setPage('Voice assistant'); window.dispatchEvent(new Event('taskpilot:open-voice')) }}><AudioLines size={15} /> Live voice</button>
            </div>
          </div>
          <SarvamAgentArtwork />
        </section>
        <div className="section-label snapshot-label"><div><div className="eyebrow">WORKSPACE METRICS</div><h2>Performance snapshot</h2></div><span>{tasksLoaded ? `${tasks.length} total tasks` : 'All time'}</span></div>
        <div className="stats">
          {([
            { icon: CheckCircle2, name: 'Completed', value: completed.length, color: 'mint', ok: tasksLoaded, foot: tasks.length ? `${Math.round(completed.length / tasks.length * 100)}% completion rate` : 'Complete your first task' },
            { icon: ListChecks, name: 'Pending', value: pending.length, color: 'violet', ok: tasksLoaded, foot: todayTasks.length ? `${todayTasks.length} due today` : 'No items due today' },
            { icon: Flame, name: 'Current streak', value: streak + ' days', color: 'amber', ok: tasksLoaded, foot: streak > 0 ? 'Keep the momentum' : 'Finish a task to start' },
            { icon: Timer, name: 'Focus time', value: focusMinutes + ' min', color: 'blue', ok: logsLoaded, foot: `${logs.length} logged session${logs.length === 1 ? '' : 's'}` },
          ]).map(({ icon: Icon, name, value, color, ok, foot }) =>
            <div className="stat fx-spotlight" key={name} onPointerMove={handleSpotlightMove}>
              <div className={'stat-icon ' + color}><Icon size={19} /></div>
              <span>{name}</span>
              <strong>{ok ? <CountUp value={typeof value === 'number' ? value : Number.parseInt(value, 10)} suffix={name === 'Current streak' ? ' days' : name === 'Focus time' ? ' min' : ''} /> : '—'}</strong>
              <small className="tp-stat-foot">{ok ? foot : 'Loading…'}</small>
            </div>)}
        </div>
        <section className="panel tp-overview-chart-panel">
          <div className="panel-head">
            <div><div className="eyebrow">ACTIVITY TREND</div><h2>Weekly execution &amp; focus</h2></div>
            <button className="text-btn" onClick={() => setPage('Analytics')}>Full analytics <ArrowRight size={15} /></button>
          </div>
          <Suspense fallback={<PageFallback />}><OverviewActivityChart tasks={tasks} logs={logs} /></Suspense>
        </section>
        <div className="lower-grid"><section className="panel"><div className="panel-head"><div><div className="eyebrow">WORK QUEUE</div><h2>Upcoming tasks</h2></div><button className="text-btn" onClick={() => setPage('Tasks')}>View all <ArrowRight size={15} /></button></div>{taskList(sorted.slice(0, 5))}</section>
          <section className="panel"><div className="panel-head"><div><div className="eyebrow">TODAY</div><h2>Schedule</h2></div><CalendarDays size={20} /></div>
            {todayTasks.length ? todayTasks.map(t => <div className="schedule-item" key={t.id}><span className="schedule-time">{taskDateText(t.scheduled || t.due)}</span><div><strong>{displayTaskText(t.title)}</strong><span className={'priority-text ' + t.priority}>{priorityLabel(t.priority)}</span></div></div>)
              : tasksError && !tasksLoaded ? <div className="empty"><CalendarDays size={24} /><strong>Schedule unavailable</strong><span>{tasksError}</span><button className="text-btn" onClick={() => { setError(''); void refresh() }}>Retry</button></div>
              : !loaded ? <div className="tp-skeleton-stack" aria-busy="true"><div className="tp-skeleton is-tall" /><div className="tp-skeleton is-tall" /></div>
              : <div className="empty"><CalendarDays size={24} /><strong>Nothing scheduled today</strong><span>Ask the agent to schedule your work.</span></div>}
          </section></div>
      </>}
      {page === 'Tasks' && <><div className="heading"><div><div className="eyebrow">{taskStrings.eyebrow}</div><h1>{taskStrings.title}</h1><p>{taskStrings.subtitle}</p></div><button className="primary" onClick={() => setModal(true)}><Plus size={18} /> {taskStrings.newTask}</button></div>
        <section className="panel tasks-panel">
          <div className="task-tools">
            <input aria-label={taskStrings.searchPlaceholder} placeholder={taskStrings.searchPlaceholder} value={query} onChange={e => setQuery(e.target.value)} />
            <div className="segmented" role="group" aria-label="Filter by status">{(['all', 'pending', 'completed'] as const).map(status => <button type="button" key={status} className={statusFilter === status ? 'active' : ''} aria-pressed={statusFilter === status} onClick={() => setStatusFilter(status)}>{status === 'all' ? taskStrings.all : status === 'pending' ? taskStrings.pending : taskStrings.completed}</button>)}</div>
            <select aria-label="Filter by priority" value={priorityFilter} onChange={e => setPriorityFilter(e.target.value)}>
              <option value="all">{taskStrings.allPriorities}</option><option value="high">{taskStrings.high}</option><option value="medium">{taskStrings.medium}</option><option value="low">{taskStrings.low}</option>
            </select>
            <label className="task-lang-select" title="Show task labels, titles, and steps in the selected language">
              <Globe size={15} />
              <select aria-label={taskStrings.taskLanguage} value={taskLang} onChange={e => updateTaskLang(e.target.value)}>
                {languageOptions()}
              </select>
            </label>
          </div>
          {(taskTranslating || taskTranslateError || (tasks.length > 0 && taskLang !== 'en-IN')) && (
            <div className="task-translation-bar" role="status">
              <span>
                {taskTranslating
                  ? taskStrings.translating.replace('{lang}', taskLangName)
                  : taskTranslateError
                    ? `${taskTranslateError} Showing original task text.`
                    : `Showing tasks in ${taskLangName}`}
              </span>
              <div className="task-translation-actions">
                {taskTranslateError && (
                  <>
                    <button type="button" className="text-btn" onClick={() => setTaskTranslateTick(n => n + 1)}>{taskStrings.retry}</button>
                    {/Sarvam API key|Settings/i.test(taskTranslateError) && (
                      <button type="button" className="text-btn" onClick={() => setPage('Settings')}>{taskStrings.openSettings}</button>
                    )}
                  </>
                )}
                {!taskTranslateError && !taskTranslating && taskLang !== 'en-IN' && (
                  <button type="button" className="text-btn" onClick={() => setShowOriginalTasks(v => !v)}>
                    {showOriginalTasks ? taskStrings.showTranslated : taskStrings.showOriginal}
                  </button>
                )}
              </div>
            </div>
          )}
          <div className="results-label">{tasksError && !tasksLoaded ? 'Tasks unavailable' : taskStrings.tasksOf.replace('{shown}', String(filtered.length)).replace('{total}', String(tasks.length))}</div>
          {filtered.length ? taskList(filtered, true) : tasks.length
            ? <div className="empty"><strong>{taskStrings.noMatch}</strong><button className="text-btn" onClick={() => { setQuery(''); setStatusFilter('all'); setPriorityFilter('all') }}>{taskStrings.clearFilters}</button></div>
            : taskList([], true)}
        </section></>}
      {page === 'Website Assistant' && <Suspense fallback={<PageFallback />}><WebsiteAssistant language={lang} speak={speak} speaking={speaking} stopSpeaking={stopSpeaking} /></Suspense>}
      {page === 'Book Assistant' && <Suspense fallback={<PageFallback />}><BookAssistant language={lang} speak={speak} speaking={speaking} stopSpeaking={stopSpeaking} /></Suspense>}
      {page === 'Study media' && <Suspense fallback={<PageFallback />}><DubbingAssistant /></Suspense>}
      {page === 'Voice assistant' && <><div className="heading"><div><div className="eyebrow">LIVE VOICE WORKSPACE</div><h1>Voice assistant</h1><p>Speak naturally with TaskPilot in a live voice session.</p></div></div>
        <section className="panel voice-assistant-page"><div className="eyebrow">VOICE CONTROLS</div><h2>Talk through your next step.</h2>
          <p>Open the TaskPilot Bot, choose Voice, and start a session when you are ready. The microphone is active only during that session.</p>
          <button className="primary" onClick={() => window.dispatchEvent(new Event('taskpilot:open-voice'))}><AudioLines size={17} /> Open voice controls <ArrowRight size={16} /></button>
        </section>
      </>}
      {page === 'AI agent' && <><div className="heading"><div><div className="eyebrow">SARVAM TOKEN FACTORY · COWORK TEAM</div><h1>AI execution agent</h1><p>Plan outcomes with specialist teammates, review the work, then approve task creation.</p></div></div>
        <Suspense fallback={<PageFallback />}><CoworkCommandCenter timezone={zone} language={responseLanguage} /></Suspense>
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
          <div className="voice-settings"><label htmlFor="reply-language">Reply language</label><select id="reply-language" value={responseLanguage} onChange={e => setResponseLanguage(e.target.value)}><option value="auto">Auto-detect</option>{languageOptions()}</select><label htmlFor="voice-style">Voice delivery</label><select id="voice-style" value={voiceStyle} onChange={e => setVoiceStyle(e.target.value as typeof voiceStyle)}><option value="calm">Calm</option><option value="standard">Standard</option><option value="expressive">Expressive</option></select><span>Controls agent replies and voice only; app menus stay in English. Auto-detects native scripts.</span></div><div className="chat-log" ref={chatLog} aria-live="polite">{!conversation.length && <div className="empty"><MessageSquareText size={28} /><strong>What would you like to accomplish?</strong><span>Choose a prompt to edit before sending.</span>
          <div className="prompt-chips">{['Plan my week', 'Break a project into steps', 'Schedule a focus session'].map(s => <button key={s} onClick={() => { setAgentText(s); composeInput.current?.focus() }}>{s}</button>)}</div></div>}
          {conversation.map((m, i) => <div className={'bubble ' + m.role} key={i}><div className="bubble-label">{m.role === 'agent' ? 'TaskPilot' : 'You'}</div>{m.role === 'agent' ? <ReplyText text={m.text} /> : <p>{m.text}</p>}{m.role === 'agent' && !busy && <button className="text-btn" disabled={speaking} onClick={() => void speak(m.text, m.language || lang)}><Volume2 size={15} /> Read aloud</button>}</div>)}
          {busy && <div className="muted">Working…</div>}</div>
          <form className="compose agent-compose" onSubmit={e => { e.preventDefault(); void send() }}><textarea ref={composeInput} aria-label="Message to TaskPilot" value={agentText} rows={3}
              onChange={e => setAgentText(e.target.value)} placeholder="Describe a task, a goal, or a schedule…"
              onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); e.currentTarget.form?.requestSubmit() } }} />
            <button type="button" className={'icon-btn ' + (recording ? 'recording' : '')} title={recording ? 'Stop recording' : 'Record voice'} onClick={() => void voice()}>{recording ? <AudioLines size={20} /> : <Mic size={20} />}</button>
            <button className="primary" disabled={busy || !agentText.trim()}><Send size={17} /> Send</button></form>
          {recording && <p className="muted">Recording… tap the microphone to stop (up to 30 seconds).</p>}
        </section></>}
      {page === 'Digital Twin' && <Suspense fallback={<PageFallback />}><DigitalTwin timezone={zone} onCreateTask={() => setModal(true)} /></Suspense>}
      {page === 'Settings' && <Suspense fallback={<PageFallback />}><Settings account={user} onSignIn={onOpenAuth} /></Suspense>}
      {page === 'Research reports' && <Suspense fallback={<PageFallback />}><ResearchReports timezone={zone} language={lang} guest={mode === 'guest'} onSignIn={onOpenAuth} /></Suspense>}
      {page === 'Mail Intelligence' && <Suspense fallback={<PageFallback />}><MailIntelligence accessMode={mode} userEmail={user.email} onOpenAuth={onOpenAuth} onTaskCreated={refresh} /></Suspense>}
      {page === 'Analytics' && <Analytics tasks={tasks} logs={logs} streak={streak} tasksLoaded={tasksLoaded} logsLoaded={logsLoaded} tasksError={tasksError} logsError={logsError} onRetry={() => { setError(''); void refresh() }} />}
      </div>
    </div></main>
    <FloatingBot
      mode="workspace"
      accessMode={mode}
      guestSecondsLeft={mode === 'guest' ? guestSecondsLeft : undefined}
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
    {resetPrompt && <div className="overlay" onMouseDown={() => setResetPrompt(false)}><div className="modal" role="dialog" aria-modal="true" aria-labelledby="reset-guest-title" onMouseDown={e => e.stopPropagation()}>
      <div className="panel-head"><div><div className="eyebrow">GUEST WORKSPACE</div><h2 id="reset-guest-title">Reset browser data?</h2></div><button className="icon-btn" aria-label="Close reset confirmation" onClick={() => setResetPrompt(false)}><X size={18} /></button></div>
      <p>This clears this guest workspace’s tasks and focus history from this browser and the current server session.</p>
      <div className="button-row modal-actions"><button className="secondary" onClick={() => setResetPrompt(false)}>Cancel</button><button className="primary" onClick={async () => { try { const id = await resetGuestWorkspace(); onGuestReset(id); setResetPrompt(false); setTasks([]); setLogs([]); setNotice('Guest workspace reset.') } catch (e) { setError((e as Error).message); setResetPrompt(false) } }}>Reset data</button></div>
    </div></div>}
    {importPrompt && <div className="overlay"><div className="modal" role="dialog" aria-modal="true" aria-labelledby="import-guest-title">
      <div className="panel-head"><div><div className="eyebrow">WORKSPACE IMPORT</div><h2 id="import-guest-title">Import your guest tasks?</h2></div></div>
      <p>We found tasks or focus sessions saved in this browser. Import them into this account? Your guest workspace remains separate.</p>
      <div className="button-row modal-actions"><button className="secondary" disabled={importBusy} onClick={skipGuestImport}>Skip</button><button className="primary" disabled={importBusy} onClick={() => void importGuestData()}>{importBusy ? 'Importing…' : 'Import'}</button></div>
    </div></div>}
  </div>
    {mode === 'guest' && guestPaused && createPortal(<div className="overlay"><div className="modal" role="dialog" aria-modal="true" aria-labelledby="guest-pause-title">
      <div className="eyebrow">10-MINUTE TRIAL ENDED</div><h2 id="guest-pause-title">Sign in with Google to continue</h2>
      <p>You have used your 10-minute guest session. Sign in with Google for unlimited workspace access.</p>
      <div className="button-row modal-actions">
        <button className="primary" onClick={onOpenAuth}>Continue with Google</button>
        <button className="secondary" onClick={onHome}>Back to home</button>
      </div>
    </div></div>, document.body)}
  </>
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
    <div className="panel-head"><div><div className="eyebrow">WORK QUEUE</div><h2>Create a task</h2></div><button type="button" className="icon-btn" aria-label="Close modal" onClick={close}><X size={18} /></button></div>
    <form onSubmit={submit}><label>Task name<input autoFocus required maxLength={200} value={title} onChange={e => setTitle(e.target.value)} placeholder="What needs to get done?" /></label>
      <label>Priority<select value={priority} onChange={e => setPriority(e.target.value)}><option value="low">Low</option><option value="medium">Medium</option><option value="high">High</option></select></label>
      <label>Deadline<input type="datetime-local" value={due} onChange={e => setDue(e.target.value)} /></label>
      <label>Schedule<input type="datetime-local" value={scheduled} onChange={e => setScheduled(e.target.value)} /></label>
      {error && <div className="error">{error}</div>}<button className="primary" disabled={busy}><Plus size={17} /> Create task</button>
    </form></div></div>
}
function Analytics({ tasks, logs, streak, tasksLoaded, logsLoaded, tasksError, logsError, onRetry }: { tasks: Task[]; logs: FocusLog[]; streak: number; tasksLoaded: boolean; logsLoaded: boolean; tasksError: string; logsError: string; onRetry: () => void }) {
  const complete = tasks.filter(t => t.status === 'completed').length
  const loadErr = (tasksError && !tasksLoaded ? tasksError : '') || (logsError && !logsLoaded ? logsError : '')
  return <><div className="heading"><div><div className="eyebrow">PERFORMANCE</div><h1>Productivity analytics</h1><p>Interactive breakdown of your completions, priorities, and deep-work focus.</p></div></div>
    {loadErr && <div className="error banner" role="alert">Some analytics data could not be loaded: {loadErr}<button className="text-btn" onClick={onRetry}>Retry</button></div>}
    <div className="stats">{[{ icon: Target, name: 'Completion rate', value: tasksLoaded ? (tasks.length ? Math.round(complete / tasks.length * 100) : 0) + '%' : '—', color: 'mint' },
      { icon: CheckCircle2, name: 'Completed', value: tasksLoaded ? complete : '—', color: 'violet' }, { icon: Flame, name: 'Current streak', value: tasksLoaded ? streak + ' days' : '—', color: 'amber' },
      { icon: Timer, name: 'Focus minutes', value: logsLoaded ? Math.round(logs.reduce((s, l) => s + l.seconds, 0) / 60) : '—', color: 'blue' }].map(({ icon: Icon, name, value, color }) =>
      <div className="stat" key={name}><div className={'stat-icon ' + color}><Icon size={19} /></div><span>{name}</span><strong>{value}</strong></div>)}</div>
    <Suspense fallback={<PageFallback />}><AnalyticsChartsGrid tasks={tasks} logs={logs} /></Suspense>
    <section className="panel analytics-note"><div className="eyebrow">SCHEDULING</div><h2>Missed focus slots</h2>
      <p>{tasks.reduce((n, t) => n + (t.reschedules || 0), 0)} automatically rescheduled slots. A slot is counted when it remains pending 25 minutes after its start.</p>
    </section></>
}
class AppErrorBoundary extends React.Component<{ children: React.ReactNode }, { message: string }> {
  state = { message: '' }
  static getDerivedStateFromError(error: Error) { return { message: error.message || 'Something went wrong.' } }
  componentDidCatch(error: Error) { console.error('Workspace error boundary caught:', error) }
  render() {
    if (this.state.message) {
      return <main className="auth-screen"><div className="auth-card" role="alert"><h1>Workspace interrupted</h1><p>An unexpected error occurred while talking to your workspace. Please reload or sign in again.</p><div className="error">{this.state.message}</div><button className="primary" onClick={() => window.location.reload()}>Reload TaskPilot</button></div></main>
    }
    return this.props.children
  }
}
createRoot(document.getElementById('root')!).render(<AppErrorBoundary><App /></AppErrorBoundary>)
