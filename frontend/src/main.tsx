import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { createPortal } from 'react-dom'
import { EmailAuthProvider, onAuthStateChanged, signInWithEmailAndPassword, createUserWithEmailAndPassword, reauthenticateWithCredential, signOut, updateEmail, updateProfile, type User } from 'firebase/auth'
import { Activity, ArrowDownRight, ArrowRight, AudioLines, BarChart3, Bell, CalendarDays, Check, CheckCircle2, ChevronDown, ChevronRight, Circle, Clock3, Flame, Home, LayoutDashboard, ListChecks, LogOut, Mic, Moon, Orbit, Plus, RotateCcw, Send, MessageSquareText, Sun, Target, Timer, Volume2, X, ClipboardCheck, BookOpen, Globe, Clapperboard, FileSearch, Settings as SettingsIcon, Menu } from 'lucide-react'
import { auth, configured, hasPendingWork, pauseGuestWork, firebaseUsageUrl, clearLocalSession, ensureGuestId, guestCache, hydrateGuest, importGuestWorkspace, publicRequest, request, resetGuestWorkspace, setGuestWorkspace, setLocalSession, setUserWorkspace, streamRequest, type Task, type FocusLog, type AgentReply } from './api'
import { ensureUserProfile, signInWithGoogle } from './firebase'
import './style.css'
import './workspace.css'
import './immersive.css'
import './dashboard-refinement.css'
import './welcome-guide.css'
import './effects.css'
import './welcome-site.css'
import { BookAssistant } from './BookAssistant'
import { WebsiteAssistant } from './WebsiteAssistant'
import { DubbingAssistant } from './DubbingAssistant'
import { FloatingBot } from './FloatingBot'
import { VoiceAgentControl } from './VoiceAgentControl'
import { CoworkCommandCenter } from './CoworkCommandCenter'
import { DigitalTwin } from './DigitalTwin'
import { Settings } from './Settings'
import { ResearchReports } from './ResearchReports'
import './research.css'
import './mobile.css'
import { WelcomeSite } from './WelcomeSite'
import { AmbientGlow, ConfettiLayer, CountUp, TiltFrame, fireConfetti, handleSpotlightMove } from './Effects'

type Page = 'Research reports' | 'Overview' | 'Tasks' | 'Analytics' | 'Settings' | 'Digital Twin' | 'AI agent' | 'Voice assistant' | 'Book Assistant' | 'Website Assistant' | 'Study media'
const languages = [
  ['en-IN', 'English'], ['bn-IN', 'Bengali · বাংলা'], ['gu-IN', 'Gujarati · ગુજરાતી'],
  ['hi-IN', 'Hindi · हिन्दी'], ['kn-IN', 'Kannada · ಕನ್ನಡ'], ['ml-IN', 'Malayalam · മലയാളം'],
  ['mr-IN', 'Marathi · मराठी'], ['od-IN', 'Odia · ଓଡ଼ିଆ'], ['pa-IN', 'Punjabi · ਪੰਜਾਬੀ'],
  ['ta-IN', 'Tamil · தமிழ்'], ['te-IN', 'Telugu · తెలుగు'],
] as const
const languageOptions = () => languages.map(([code, name]) => <option key={code} value={code}>{name}</option>)
const nav = [
  { name: 'Overview' as Page, icon: LayoutDashboard }, { name: 'Tasks' as Page, icon: ListChecks },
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
const workspaceNav = nav.slice(0, 6)
const assistantNav = nav.slice(6)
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
type LocalIdentity = { uid: string; displayName: string; email: string; kind: 'local' }
type WorkspaceIdentity = { uid: string; displayName: string | null; email: string | null; firebaseUser?: User; kind?: 'local' | 'guest' }
function AuthScreen({ onBack, onGuest, onLocalAuth, initialRegister = false, theme, onToggleTheme }: { onBack: () => void; onGuest: () => void; onLocalAuth: (identity: LocalIdentity) => void; initialRegister?: boolean; theme: 'light' | 'dark'; onToggleTheme: () => void }) {
  const [username, setUsername] = useState(''); const [password, setPassword] = useState('')
  const [register, setRegister] = useState(initialRegister); const [error, setError] = useState(''); const [busy, setBusy] = useState(false)
  const normalizeUsername = (value: string) => value.trim().toLowerCase()
  const usernameEmail = (value: string) => `${normalizeUsername(value)}@taskpilot.local`
  const newSuffix = () => {
    const alphabet = 'abcdefghijklmnopqrstuvwxyz0123456789'
    const bytes = crypto.getRandomValues(new Uint8Array(4))
    return Array.from(bytes, byte => alphabet[byte % alphabet.length]).join('')
  }
  async function submit(e: React.FormEvent) {
    e.preventDefault()
    setBusy(true); setError('')
    const entered = register ? normalizeUsername(username).replace(/_+$/, '') : normalizeUsername(username)
    if (!/^[a-z0-9_]{3,}$/.test(entered) || entered.length > (register ? 20 : 25)) {
      setError(register ? 'Use 3–20 letters, numbers or underscores for your username.' : 'Enter the full username shown after signup, including its four-character suffix.')
      setBusy(false)
      return
    }
    if (!register && entered.endsWith('_')) {
      setError('Enter the full username shown after signup, including its four-character suffix.')
      setBusy(false)
      return
    }
    try {
      if (!auth) {
        let lastError: unknown
        for (let attempt = 0; attempt < (register ? 12 : 1); attempt++) {
          const fullUsername = register ? `${entered}_${newSuffix()}` : entered
          try {
            const result = await publicRequest<{ token: string; uid: string; username: string; displayName: string }>('/api/local-auth', {
              action: register ? 'register' : 'login', username: fullUsername, password,
            })
            setLocalSession(result.token)
            if (register) sessionStorage.setItem('taskpilot_created_username', result.username)
            onLocalAuth({ uid: result.uid, displayName: result.displayName, email: `${result.username}@taskpilot.local`, kind: 'local' })
            return
          } catch (err) {
            lastError = err
            if (!register || !(err instanceof Error) || !err.message.includes('already in use')) throw err
          }
        }
        throw lastError instanceof Error ? lastError : new Error('Could not generate an available username. Please try again.')
      } else if (register) {
        let createdUsername = ''
        let account: Awaited<ReturnType<typeof createUserWithEmailAndPassword>> | undefined
        for (let attempt = 0; attempt < 12; attempt++) {
          createdUsername = `${entered}_${newSuffix()}`
          try {
            sessionStorage.setItem('taskpilot_created_username', createdUsername)
            account = await createUserWithEmailAndPassword(auth, usernameEmail(createdUsername), password)
            break
          }
          catch (err) {
            sessionStorage.removeItem('taskpilot_created_username')
            if ((err as { code?: string }).code !== 'auth/email-already-in-use') throw err
          }
        }
        if (!account) throw new Error('Could not generate an available username. Please try again.')
        await updateProfile(account.user, { displayName: createdUsername })
      } else {
        await signInWithEmailAndPassword(auth, usernameEmail(entered), password)
      }
    }
    catch (err) {
      const code = (err as { code?: string }).code
      setError(err instanceof Error && !code ? err.message : code === 'auth/invalid-credential' || code === 'auth/user-not-found'
        ? 'Username or password is incorrect.'
        : code === 'auth/email-already-in-use'
          ? 'Could not generate an available username. Please try again.'
          : 'Unable to continue. Check your details and Firebase configuration.')
    }
    finally { setBusy(false) }
  }
  return <main className="auth-screen">
    <div className="auth-visual-pane"><img src="/images/auth-studio.jpg" alt="Person writing in a notebook beside a sunny window" />
      <div className="auth-visual-scrim"><h2>Make room for what matters.</h2><p>Turn plans into steady progress with a calm, multilingual workspace.</p></div>
    </div>
    <section className="auth-form-pane"><div className="auth-card">
      <div className="auth-card-top"><button className="text-btn welcome-back" onClick={onBack}>← Back to TaskPilot</button><button className="icon-btn" aria-label={theme === 'light' ? 'Switch to dark mode' : 'Switch to light mode'} title={theme === 'light' ? 'Dark mode' : 'Light mode'} onClick={onToggleTheme}>{theme === 'light' ? <Moon size={17} /> : <Sun size={17} />}</button></div>
      <Brand /><div className="eyebrow">PERSONAL EXECUTION WORKSPACE</div>
      <h1>{register ? 'Create your workspace' : 'Welcome to TaskPilot'}</h1>
      <p>Turn your intentions into a clear plan of action. Use a username and password to access your workspace.</p>
      {!configured && <div className="notice">Accounts use secure server-side username and password authentication. Your password is never stored in this browser.</div>}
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
        <span>Continue with Google</span>
      </button>
      <div className="auth-divider"><span>or use username and password</span></div>
      <form onSubmit={submit}><label>Username<input autoComplete="username" required maxLength={register ? 20 : 25} value={username} onChange={e => setUsername(e.target.value)} placeholder={register ? 'Choose a username' : 'Your full username'} /></label>
        <label>Password<input type="password" required minLength={6} value={password} onChange={e => setPassword(e.target.value)} placeholder="Your password" /></label>
        {register && <small className="auth-help">Use 3–20 letters, numbers or underscores. TaskPilot adds _ plus four random letters or numbers; save the full username shown after signup.</small>}
        {!register && <small className="auth-help">Enter the full username shown after signup, including _ and its four-character suffix.</small>}
        {error && <div className="error">{error}</div>}
        <button className="primary" disabled={busy}>{busy ? 'Please wait…' : register ? 'Create account' : 'Sign in'} <ArrowRight size={16} /></button>
      </form><button className="text-btn auth-switch" onClick={() => setRegister(!register)}>{register ? 'Already registered? Sign in' : 'New here? Create an account'}</button>
      <button className="text-btn auth-switch guest-switch" onClick={onGuest}>Continue as guest instead</button>
    </div></section>
  </main>
}
function App() {
  const [user, setUser] = useState<User | null>(null); const [loading, setLoading] = useState(true)
  const [localUser, setLocalUser] = useState<LocalIdentity | null>(null)
  const [view, setView] = useState<'landing' | 'auth' | 'workspace'>('landing')
  const [mode, setMode] = useState<'guest' | 'user'>('user')
  const [guestId, setGuestIdState] = useState('')
  const [startWithSignup, setStartWithSignup] = useState(false)
  const [requestedPage, setRequestedPage] = useState<Page>('Overview')
  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    try {
      const saved = localStorage.getItem('taskpilot-theme')
      if (saved === 'dark' || saved === 'light') return saved
    } catch { /* Use the document default when storage is unavailable. */ }
    return document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light'
  })
  const toggleTheme = useCallback(() => setTheme(current => current === 'light' ? 'dark' : 'light'), [])
  useEffect(() => {
    if (!auth) { setLoading(false); return }
    return onAuthStateChanged(auth, u => {
      setUser(u)
      if (u) {
        setLocalUser(null)
        setUserWorkspace()
        setMode('user')
        setView('workspace')
        void ensureUserProfile(u, zone).catch(() => undefined)
      }
      else setView(current => current === 'workspace' ? 'landing' : current)
      setLoading(false)
    })
  }, [])
  const openGuest = useCallback((page: Page = 'Overview') => {
    setRequestedPage(page)
    const id = ensureGuestId()
    setGuestWorkspace(id)
    setGuestIdState(id)
    setRequestedPage(page)
    setMode('guest')
    setView('workspace')
  }, [])
  const openAuth = useCallback((page: Page = 'Overview', register = false) => {
    setRequestedPage(page)
    setStartWithSignup(register)
    setView('auth')
  }, [])
  const completeLocalAuth = useCallback((identity: LocalIdentity) => {
    setLocalUser(identity)
    setUserWorkspace()
    setMode('user')
    setView('workspace')
  }, [])
  const signOutWorkspace = useCallback(async () => {
    if (user && auth) { await signOut(auth); return }
    if (localUser) {
      try { await request('/api/local-logout', undefined, 'POST') } catch { /* The local token is removed regardless. */ }
      clearLocalSession()
      setLocalUser(null)
    }
    setView('landing')
  }, [localUser, user])
  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme)
    const meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]')
    if (meta) meta.setAttribute('content', theme === 'dark' ? '#0E1117' : '#F8F7F4')
    try { localStorage.setItem('taskpilot-theme', theme) } catch { /* Theme still applies for this session. */ }
  }, [theme])
  let screen: React.ReactNode
  const identity: WorkspaceIdentity | null = mode === 'guest' && guestId
    ? { uid: 'guest_' + guestId, displayName: 'Guest', email: null, kind: 'guest' }
    : user
      ? { uid: user.uid, displayName: user.displayName, email: user.email, firebaseUser: user }
      : localUser
        ? { uid: localUser.uid, displayName: localUser.displayName, email: localUser.email, kind: 'local' }
        : null
  if (loading) screen = <div className="auth-screen">Loading workspace…</div>
  else if (view === 'workspace' && identity) screen = <Workspace key={identity.uid} user={identity} mode={mode} guestId={guestId} initialPage={requestedPage} onToggleTheme={toggleTheme} theme={theme} onOpenAuth={() => openAuth(requestedPage)} onCreateAccount={() => openAuth(requestedPage, true)} onHome={() => setView('landing')} onSignOut={() => void signOutWorkspace()} onGuestReset={id => { setGuestIdState(id); setGuestWorkspace(id) }} />
  else if (view === 'auth') screen = <AuthScreen initialRegister={startWithSignup} onBack={() => setView('landing')} onGuest={() => openGuest(requestedPage)} onLocalAuth={completeLocalAuth} theme={theme} onToggleTheme={toggleTheme} />
  else screen = <WelcomeSite onOpen={page => openGuest(page)} onSignIn={page => openAuth(page)} theme={theme} onToggleTheme={toggleTheme} />
  return <><AmbientGlow /><ConfettiLayer />{screen}</>
}
function GuestUsageTracker({ onPause }: { onPause: () => void }) {
  useEffect(() => {
    let lastActivity = performance.now()
    let lastTick = performance.now()
    let voiceActive = false
    let speaking = false
    let sending = false
    let stopped = false
    const activity = () => { lastActivity = performance.now() }
    const voice = (event: Event) => { voiceActive = Boolean((event as CustomEvent<{ active: boolean }>).detail?.active) }
    const playback = (event: Event) => { speaking = Boolean((event as CustomEvent<boolean>).detail) }
    const visibility = () => { lastTick = performance.now() }
    const pulse = async (initial = false) => {
      if (sending || stopped) return
      const now = performance.now()
      const elapsed = Math.min(5, Math.max(0, (now - lastTick) / 1000))
      lastTick = now
      const active = document.visibilityState === 'visible' &&
        (now - lastActivity < 60000 || voiceActive || speaking || hasPendingWork())
      if (!initial && !active) return
      sending = true
      try {
        const result = await request<{ paused: boolean }>('/api/guest-usage', { seconds: initial ? 0 : elapsed }, 'POST', 15000)
        if (result.paused && !stopped) { stopped = true; onPause() }
      } catch (error) {
        if (error instanceof Error && error.message.includes('Guest trial has ended') && !stopped) {
          stopped = true; onPause()
        }
      } finally { sending = false }
    }
    const events = ['pointerdown', 'keydown', 'wheel', 'touchstart', 'input']
    events.forEach(event => window.addEventListener(event, activity, { passive: true }))
    window.addEventListener('taskpilot:voice-state', voice)
    window.addEventListener('taskpilot:playback-state', playback)
    document.addEventListener('visibilitychange', visibility)
    void pulse(true)
    const timer = window.setInterval(() => void pulse(), 5000)
    return () => {
      stopped = true; clearInterval(timer)
      events.forEach(event => window.removeEventListener(event, activity))
      window.removeEventListener('taskpilot:voice-state', voice)
      window.removeEventListener('taskpilot:playback-state', playback)
      document.removeEventListener('visibilitychange', visibility)
    }
  }, [onPause])
  return null
}
function Workspace({ user, mode, guestId, initialPage, theme, onToggleTheme, onOpenAuth, onHome, onSignOut, onGuestReset, onCreateAccount }: { user: WorkspaceIdentity; mode: 'guest' | 'user'; guestId: string; initialPage: Page; theme: 'light' | 'dark'; onToggleTheme: () => void; onOpenAuth: () => void; onCreateAccount: () => void; onHome: () => void; onSignOut: () => void; onGuestReset: (id: string) => void }) {
  const [guestPaused, setGuestPaused] = useState(false)
  const pause = useCallback(() => { pauseGuestWork(); setGuestPaused(true) }, [])
  const [needsSarvamKey, setNeedsSarvamKey] = useState(false)
  useEffect(() => {
    if (mode === 'guest') return
    let active = true
    const check = () => void request<{ source: string }>('/settings/sarvam-key')
      .then(s => { if (active) setNeedsSarvamKey(s.source !== 'personal') })
      .catch(() => {})
    check()
    window.addEventListener('taskpilot:key-updated', check)
    return () => { active = false; window.removeEventListener('taskpilot:key-updated', check) }
  }, [mode, user.uid])
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false)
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
  const [loaded, setLoaded] = useState(false); const [modal, setModal] = useState(false)
  const [resetPrompt, setResetPrompt] = useState(false); const [importPrompt, setImportPrompt] = useState(false); const [importBusy, setImportBusy] = useState(false)
  const [createdUsername, setCreatedUsername] = useState(() => {
    const createdUsername = sessionStorage.getItem('taskpilot_created_username')
    if (createdUsername) sessionStorage.removeItem('taskpilot_created_username')
    return createdUsername || ''
  })
  const [notice, setNotice] = useState(''); const [lang, setLang] = useState('en-IN')
  const [claimUsername, setClaimUsername] = useState(''); const [claimPassword, setClaimPassword] = useState('')
  const [claimBusy, setClaimBusy] = useState(false); const [claimError, setClaimError] = useState('')
  const isGoogleUser = Boolean(user.firebaseUser?.providerData?.some(p => p.providerId === 'google.com'))
  const needsUsernameClaim = !!user.firebaseUser && !isGoogleUser && !!user.email && !user.email.endsWith('@taskpilot.local')
  async function saveUsername(e: React.FormEvent) {
    e.preventDefault()
    if (!auth || !user.firebaseUser || !user.email) return
    const firebaseUser = user.firebaseUser
    const entered = claimUsername.trim().toLowerCase().replace(/_+$/, '')
    if (!/^[a-z0-9_]{3,20}$/.test(entered)) { setClaimError('Use 3–20 letters, numbers or underscores.'); return }
    if (!claimPassword) { setClaimError('Enter your current password to confirm this change.'); return }
    setClaimBusy(true); setClaimError('')
    const suffix = () => {
      const alphabet = 'abcdefghijklmnopqrstuvwxyz0123456789'
      return Array.from(crypto.getRandomValues(new Uint8Array(4)), byte => alphabet[byte % alphabet.length]).join('')
    }
    try {
      await reauthenticateWithCredential(firebaseUser, EmailAuthProvider.credential(user.email, claimPassword))
      let chosen = ''
      let changed = false
      for (let attempt = 0; attempt < 12; attempt++) {
        chosen = `${entered}_${suffix()}`
        try { await updateEmail(firebaseUser, `${chosen}@taskpilot.local`); changed = true; break }
        catch (err) {
          if ((err as { code?: string }).code !== 'auth/email-already-in-use') throw err
        }
      }
      if (!changed) throw new Error('Could not find an available generated username. Please try again.')
      await updateProfile(firebaseUser, { displayName: chosen })
      setClaimPassword(''); setClaimUsername(''); setCreatedUsername(chosen)
    } catch (err) {
      const code = (err as { code?: string }).code
      setClaimError(err instanceof Error && !code ? err.message : code === 'auth/wrong-password' || code === 'auth/invalid-credential'
        ? 'The current password did not match.'
        : code === 'auth/requires-recent-login' ? 'Please sign out and sign back in, then set your username again.'
          : 'Could not set this username. Check the password and try another username.')
    } finally { setClaimBusy(false) }
  }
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
      if (taskResult.status === 'fulfilled') setTasks(taskResult.value)
      if (logResult.status === 'fulfilled') setLogs(logResult.value)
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
    try {
      await request('/tasks/' + t.id, { status: t.status === 'pending' ? 'completed' : 'pending' }, 'PATCH')
      if (t.status === 'pending' && rect) {
        fireConfetti(rect.left + rect.width / 2, rect.top + rect.height / 2)
      }
      await refresh()
    }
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
    let streamedReply = ''
    let streamedLanguage: string | undefined
    let streamError = ''
    let completed = false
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
          updateStreamingReply(streamedReply, streamedLanguage)
          completed = true
        }
        if (event.type === 'error') streamError = String(event.message || 'Agent stream failed.')
      })
      if (streamError) throw new Error(streamError)
      if (!completed) throw new Error('The response stream ended before TaskPilot completed the reply.')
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
    <button className={'check ' + (t.status === 'completed' ? 'checked' : '')} onClick={e => void toggleTask(t, e)} aria-label="Toggle task completion">{t.status === 'completed' && <Check size={14} />}</button>
    <div className="task-body"><strong className={'task-title ' + (t.status === 'completed' ? 'struck' : '')}>{t.title}</strong>
      <span className="task-meta"><Clock3 size={13} /> {dateText(t.scheduled || t.due)} {t.reschedules > 0 && ' · Rescheduled ' + t.reschedules + '×'}</span>
      {detailed && t.due && t.scheduled && <span className="task-meta">Deadline · {dateText(t.due)}</span>}
      {detailed && t.steps.length > 0 && <div className="steps">{t.steps.map((s, i) => <label key={i}><input type="checkbox" checked={t.steps_done.includes(i)} onChange={() => void step(t, i)} />{s}</label>)}</div>}
    </div><span className={'pill priority-text ' + t.priority}>{t.priority}</span>
    {detailed && t.status === 'pending' && <div>
      <button className="text-btn" disabled={productBusy} onClick={() => void triageTask(t)}>Prism triage</button>
      {triageResults[t.id] && <div className="muted">Suggested {triageResults[t.id].priority} ({Math.round((triageResults[t.id].probabilities[triageResults[t.id].priority] || 0) * 100)}%)
        <button className="text-btn" onClick={() => {
          void request('/tasks/' + t.id, { priority: triageResults[t.id].priority }, 'PATCH').then(refresh).catch(e => setError(e.message))
        }}>Apply</button></div>}
    </div>}
  </div>)}</div> : <div className="empty"><ListChecks size={24} /><strong>No tasks here yet</strong><span>Create a task or ask the agent to plan one.</span></div>
  return <><div inert={guestPaused} className={mobileMenuOpen ? 'shell mobile-menu-open' : 'shell'}>
    {mode === 'guest' && !guestPaused && <GuestUsageTracker onPause={pause} />}
    {mobileMenuOpen && <button className="mobile-menu-backdrop" aria-label="Close navigation" onClick={() => setMobileMenuOpen(false)} />}
    <aside id="workspace-sidebar" className="sidebar"><Brand />
      <button className="mobile-menu-close icon-btn" aria-label="Close navigation" onClick={() => setMobileMenuOpen(false)}><X size={20} /></button><div className="voice-agent-host" aria-hidden="true"><VoiceAgentControl language={lang} userId={user.uid} onScheduleCommand={async text => {
        const result = await request<AgentReply>('/agent', { message: text, timezone: zone, response_language: lang, require_scheduled: true })
        const saved = result.actions.filter(action => action.tool === 'create_task' || action.tool === 'schedule_task')
        if (saved.length) {
          try { setTasks(await request<Task[]>('/tasks')) } catch { /* A saved task can be refreshed from Tasks. */ }
          setNotice('Schedule saved. View it in Tasks.')
          return { message: 'TaskPilot saved the schedule. Open Tasks to see it. ' + result.reply, needsClarification: false }
        }
        return { message: 'No schedule was saved. ' + result.reply, needsClarification: /[?？]/.test(result.reply) }
      }} /></div><div className="side-label">WORKSPACE</div>
      <nav>{workspaceNav.map(({ name, icon: Icon }) => <button key={name} className={page === name ? 'nav active' : 'nav'} onClick={() => { setPage(name); setMobileMenuOpen(false) }}><Icon size={19} />{name}{name === 'Tasks' && pending.length > 0 && <span className="nav-count">{pending.length}</span>}{page === name && <ChevronRight className="nav-arrow" size={15} />}</button>)}</nav>
      <div className="side-label assistant-label">ASSISTANTS WITH VOICE</div>
      <nav>{assistantNav.map(({ name, icon: Icon }) => <button key={name} className={page === name ? 'nav active' : 'nav'} onClick={() => { setPage(name); setMobileMenuOpen(false); if (name === 'Voice assistant') window.dispatchEvent(new Event('taskpilot:open-voice')) }}><Icon size={19} />{name}{page === name && <ChevronRight className="nav-arrow" size={15} />}</button>)}</nav>
      {mode === 'guest' ? <div className="side-bottom guest-side-bottom">
        <div className="avatar">G</div><div className="user-info"><strong>Guest workspace</strong><span>Saved in this browser</span></div>
        <button className="text-btn" onClick={onOpenAuth}>Sign in to sync</button>
        <button className="text-btn guest-reset" onClick={() => setResetPrompt(true)}><RotateCcw size={14} /> Reset data</button>
        <button className="text-btn guest-home" onClick={onHome}><Home size={14} /> Home</button>
      </div> : <div className="side-bottom">
        <button className="account-sidebar-button" onClick={() => openSettings('account')} aria-label="Open My account"><span className="avatar">{(user.displayName || createdUsername || 'U')[0].toUpperCase()}</span><span className="user-info"><strong>{user.displayName || createdUsername || 'My account'}</strong><span>My account</span></span></button>
        <button className="icon-btn" title="Home" aria-label="Home" onClick={onHome}><Home size={17} /></button>
        <button className="icon-btn" title="Sign out" aria-label="Sign out" onClick={onSignOut}><LogOut size={17} /></button>
      </div>}
    </aside>
    <main className="main"><header className="topbar">
      <button className="mobile-menu-trigger icon-btn" aria-label="Open navigation" aria-controls="workspace-sidebar" aria-expanded={mobileMenuOpen} onClick={() => setMobileMenuOpen(true)}><Menu size={20} /></button>
      <div className="crumb">Workspace <ChevronRight size={15} /> <strong>{page}</strong></div>
      <div className="top-actions"><label className="language-label" htmlFor="workspace-language">Language</label><select id="workspace-language" value={lang} onChange={e => setLang(e.target.value)} aria-label="Voice language">{languageOptions()}</select>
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
        {notice === 'Schedule saved. View it in Tasks.' && <button onClick={() => { setPage('Tasks'); setNotice('') }}>View tasks</button>}
        <button title="Read reminder aloud" onClick={() => void speak(notice)}><Volume2 size={15} /></button></div>}
      {needsSarvamKey && page !== 'Settings' && <div className="notice" role="status"><span>Add your personal Sarvam API key to unlock AI features.</span><button className="text-btn" onClick={() => setPage('Settings')}>Open Settings</button></div>}
      {createdUsername && <div className="notice username-created"><span>Your username is <strong>{createdUsername}</strong>. Use it to sign in next time.</span>
        <button className="text-btn" onClick={() => void navigator.clipboard?.writeText(createdUsername)}>Copy username</button>
        <button className="icon-btn" aria-label="Dismiss username reminder" onClick={() => setCreatedUsername('')}><X size={16} /></button>
      </div>}
      {needsUsernameClaim && <section className="panel username-claim">
        <div className="panel-head"><div><div className="eyebrow">ACCOUNT ACCESS</div><h2>Set your username</h2></div></div>
        <p>Choose a username for future sign-ins. Your workspace and saved tasks stay with this account.</p>
        <form onSubmit={saveUsername}>
          <label>Username<input required maxLength={20} autoComplete="username" value={claimUsername} onChange={e => setClaimUsername(e.target.value)} placeholder="Choose a username" /></label>
          <label>Current password<input required type="password" autoComplete="current-password" value={claimPassword} onChange={e => setClaimPassword(e.target.value)} placeholder="Confirm this account change" /></label>
          <small className="auth-help">Use 3–20 letters, numbers or underscores. TaskPilot adds _ plus four random letters or numbers; save the full username shown after this change.</small>
          {claimError && <div className="error">{claimError}</div>}
          <button className="primary" disabled={claimBusy}>{claimBusy ? 'Saving…' : 'Save username'} <ArrowRight size={16} /></button>
        </form>
      </section>}
      <div key={page} className="fx-page-enter">
      {page === 'Overview' && <>
        <div className="heading"><div><div className="eyebrow"><span className="dot" /> EXECUTION OVERVIEW</div><h1>Your command center</h1><p>Plan clearly. Focus deeply. Get things done.</p></div>
          <button className="primary" onClick={() => setModal(true)}><Plus size={18} /> New task</button></div>
        <section className="hero fx-spotlight" onPointerMove={handleSpotlightMove}><div className="hero-content"><div className="hero-tag"><MessageSquareText size={14} /> SARVAM AI AGENT</div>
          <h2>From intention to execution.</h2><p>Tell your agent what you need to accomplish. It can plan, prioritize and schedule your work.</p>
          <button className="hero-btn" onClick={() => setPage('AI agent')}>Open AI agent <ArrowRight size={17} /></button></div>
          <TiltFrame className="hero-media"><img src="/images/hero-studio.jpg" alt="Warm illustrated studio desk with a planning journal, lamp and plants" /></TiltFrame>
        </section>
        <div className="section-label snapshot-label"><div><div className="eyebrow">WORKSPACE METRICS</div><h2>Performance snapshot</h2></div><span>All time</span></div>
        <div className="stats">
          {[{ icon: CheckCircle2, name: 'Completed', value: completed.length, color: 'mint' }, { icon: ListChecks, name: 'Pending', value: pending.length, color: 'violet' },
            { icon: Flame, name: 'Current streak', value: streak + ' days', color: 'amber' }, { icon: Timer, name: 'Focus time', value: focusMinutes + ' min', color: 'blue' }].map(({ icon: Icon, name, value, color }) =>
            <div className="stat fx-spotlight" key={name} onPointerMove={handleSpotlightMove}><div className={'stat-icon ' + color}><Icon size={20} /></div><span>{name}</span><strong>{loaded ? <CountUp value={typeof value === 'number' ? value : Number.parseInt(value, 10)} suffix={name === 'Current streak' ? ' days' : name === 'Focus time' ? ' min' : ''} /> : '—'}</strong></div>)}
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
            <div className="segmented" role="group" aria-label="Filter by status">{(['all', 'pending', 'completed'] as const).map(status => <button type="button" key={status} className={statusFilter === status ? 'active' : ''} aria-pressed={statusFilter === status} onClick={() => setStatusFilter(status)}>{status === 'all' ? 'All' : status === 'pending' ? 'Pending' : 'Completed'}</button>)}</div>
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
      {page === 'Voice assistant' && <><div className="heading"><div><div className="eyebrow">LIVE VOICE WORKSPACE</div><h1>Voice assistant</h1><p>Speak naturally with TaskPilot in a live voice session.</p></div></div>
        <section className="panel voice-assistant-page"><div className="eyebrow">VOICE CONTROLS</div><h2>Talk through your next step.</h2>
          <p>Open the TaskPilot Bot, choose Voice, and start a session when you are ready. The microphone is active only during that session.</p>
          <button className="primary" onClick={() => window.dispatchEvent(new Event('taskpilot:open-voice'))}><AudioLines size={17} /> Open voice controls <ArrowRight size={16} /></button>
        </section>
      </>}
      {page === 'AI agent' && <><div className="heading"><div><div className="eyebrow">SARVAM TOKEN FACTORY · COWORK TEAM</div><h1>AI execution agent</h1><p>Plan outcomes with specialist teammates, review the work, then approve task creation.</p></div></div>
        <CoworkCommandCenter timezone={zone} language={responseLanguage} />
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
          {conversation.map((m, i) => <div className={'bubble ' + m.role} key={i}><div className="bubble-label">{m.role === 'agent' ? 'TaskPilot' : 'You'}</div>{m.role === 'agent' ? <ReplyText text={m.text} /> : <p>{m.text}</p>}{m.role === 'agent' && !busy && <button className="text-btn" disabled={speaking} onClick={() => void speak(m.text, m.language || lang)}><Volume2 size={15} /> Read aloud</button>}</div>)}
          {busy && <div className="muted">Working…</div>}</div>
          <form className="compose agent-compose" onSubmit={e => { e.preventDefault(); void send() }}><textarea ref={composeInput} aria-label="Message to TaskPilot" value={agentText} rows={3}
              onChange={e => setAgentText(e.target.value)} placeholder="Describe a task, a goal, or a schedule…"
              onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); e.currentTarget.form?.requestSubmit() } }} />
            <button type="button" className={'icon-btn ' + (recording ? 'recording' : '')} title={recording ? 'Stop recording' : 'Record voice'} onClick={() => void voice()}>{recording ? <AudioLines size={20} /> : <Mic size={20} />}</button>
            <button className="primary" disabled={busy || !agentText.trim()}><Send size={17} /> Send</button></form>
          {recording && <p className="muted">Recording… tap the microphone to stop (up to 30 seconds).</p>}
        </section></>}
      {page === 'Digital Twin' && <DigitalTwin timezone={zone} />}
      {page === 'Settings' && <Settings account={user} onSignIn={onOpenAuth} />}
      {page === 'Research reports' && <ResearchReports timezone={zone} language={lang} guest={mode === 'guest'} onSignIn={onOpenAuth} />}
      {page === 'Analytics' && <Analytics tasks={tasks} logs={logs} streak={streak} />}
      </div>
    </div></main>
    <FloatingBot
      mode="workspace"
      accessMode={mode}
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
    {guestPaused && createPortal(<div className="overlay"><div className="modal" role="dialog" aria-modal="true" aria-labelledby="guest-pause-title">
      <div className="eyebrow">GUEST ACCESS PAUSED</div><h2 id="guest-pause-title">Continue with your account</h2>
      <p>You have used your five minutes of guest access. Create an account or sign in, then add your Sarvam API key in Settings to continue.</p>
      <div className="button-row modal-actions"><button className="primary" onClick={onCreateAccount}>Create account</button>
      <button className="secondary" onClick={onOpenAuth}>Sign in</button></div>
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
          <div className="bar" style={{ height: (d.count / max * 100) + '%', '--bar-delay': i * 55 + 'ms' } as React.CSSProperties} /></div><small>{d.label}</small></div>)}</div>
    </section>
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
