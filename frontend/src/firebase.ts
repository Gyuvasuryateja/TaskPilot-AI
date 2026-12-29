import { initializeApp } from 'firebase/app'
import { GoogleAuthProvider, getAuth, reauthenticateWithPopup, signInWithPopup, type User } from 'firebase/auth'
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  getFirestore,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore'
const cleanEnv = (value: unknown) => String(value ?? '').trim()
const env = import.meta.env
const envApiKey = cleanEnv(env.VITE_FIREBASE_API_KEY)
const envProjectId = cleanEnv(env.VITE_FIREBASE_PROJECT_ID)
const envAuthDomain = cleanEnv(env.VITE_FIREBASE_AUTH_DOMAIN)
const envAppId = cleanEnv(env.VITE_FIREBASE_APP_ID)
const envDatabaseId = cleanEnv(env.VITE_FIREBASE_DATABASE_ID)
const hasEnvFirebase = Boolean(envApiKey && envProjectId && envAuthDomain)

type FirebaseWebConfig = {
  apiKey: string
  authDomain: string
  projectId: string
  appId?: string
  firestoreDatabaseId?: string
}

const appletConfigs = import.meta.glob<{ default: FirebaseWebConfig }>('../../firebase-applet-config.json', { eager: true })
const firebaseAppletConfig = Object.values(appletConfigs)[0]?.default

const activeConfig: FirebaseWebConfig | null = hasEnvFirebase
  ? {
      apiKey: envApiKey,
      authDomain: envAuthDomain,
      projectId: envProjectId,
      appId: envAppId || undefined,
      firestoreDatabaseId: envDatabaseId,
    }
  : firebaseAppletConfig || null

const rawApiUrl = cleanEnv(env.VITE_API_URL).replace(/\/$/, '')
export const resolvedApiUrl = /^https?:\/\/(localhost|127\.0\.0\.1):8000$/i.test(rawApiUrl) ? '' : rawApiUrl

export const firebaseConfigured = Boolean(
  activeConfig?.apiKey && activeConfig?.projectId && activeConfig?.authDomain,
)
export const hasFirestoreDatabase = Boolean(String(activeConfig?.firestoreDatabaseId || '').trim())
export const useClientFirestore = firebaseConfigured && hasFirestoreDatabase && !resolvedApiUrl

const app = activeConfig && firebaseConfigured ? initializeApp(activeConfig) : null
export const db = app && hasFirestoreDatabase
  ? getFirestore(app, String(activeConfig?.firestoreDatabaseId).trim())
  : null
export const auth = app ? getAuth(app) : null
const requireDb = () => {
  if (!db) throw new Error('Firebase Firestore is not configured.')
  return db
}
export const SCOPES = ['https://www.googleapis.com/auth/gmail.readonly'] as const
export const googleProvider = new GoogleAuthProvider()
googleProvider.setCustomParameters({ prompt: 'select_account' })

export const gmailProvider = new GoogleAuthProvider()
for (const scope of SCOPES) {
  gmailProvider.addScope(scope)
}
gmailProvider.setCustomParameters({ prompt: 'consent select_account' })

// Keep Gmail OAuth access tokens strictly in memory (never localStorage/sessionStorage).
let cachedGmailAccessToken: string | null = null

export function getGmailAccessToken(): string | null {
  return cachedGmailAccessToken
}

export function clearGmailAccessToken(): void {
  cachedGmailAccessToken = null
}

export async function connectGmail(): Promise<{ user: User; accessToken: string }> {
  if (!auth) throw new Error('Firebase Authentication is not configured.')
  const current = auth.currentUser
  const provider = new GoogleAuthProvider()
  for (const scope of SCOPES) {
    provider.addScope(scope)
  }
  provider.setCustomParameters({
    prompt: 'consent select_account',
    ...(current?.email ? { login_hint: current.email } : {}),
  })
  cachedGmailAccessToken = null
  let result
  if (current && current.providerData.some(p => p.providerId === 'google.com')) {
    try {
      result = await reauthenticateWithPopup(current, provider)
    } catch (reauthErr) {
      const code = (reauthErr as { code?: string }).code
      if (
        code === 'auth/user-mismatch' ||
        code === 'auth/user-token-expired' ||
        code === 'auth/invalid-user-token' ||
        code === 'auth/requires-recent-login' ||
        code === 'auth/credential-already-in-use'
      ) {
        result = await signInWithPopup(auth, provider)
      } else {
        throw reauthErr
      }
    }
  } else {
    result = await signInWithPopup(auth, provider)
  }
  const credential = GoogleAuthProvider.credentialFromResult(result)
  const token = credential?.accessToken
  if (!token) {
    throw new Error('Google did not return a Gmail access token. Please allow popups and try again.')
  }
  try {
    const infoRes = await fetch('https://www.googleapis.com/oauth2/v3/tokeninfo', {
      headers: { Authorization: `Bearer ${token}` },
    })
    if (infoRes.ok) {
      const info = (await infoRes.json()) as { scope?: string }
      const granted = (info.scope || '').split(/\s+/).filter(Boolean)
      if (!granted.includes('https://www.googleapis.com/auth/gmail.readonly')) {
        throw new Error(
          'GMAIL_SCOPE_NOT_GRANTED: Google returned a token without Gmail read-only permission. When the Google consent screen appears, be sure to check the box for "View your email messages and settings" before clicking Continue.',
        )
      }
    }
  } catch (checkErr) {
    if (checkErr instanceof Error && checkErr.message.startsWith('GMAIL_SCOPE_NOT_GRANTED:')) {
      throw new Error(checkErr.message.replace('GMAIL_SCOPE_NOT_GRANTED: ', ''))
    }
    // If tokeninfo is unreachable, proceed and let the Gmail API response report the exact status.
  }
  cachedGmailAccessToken = token
  if (useClientFirestore) {
    await ensureUserProfile(result.user, Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC')
  }
  return { user: result.user, accessToken: token }
}

export const firebaseProjectId = activeConfig?.projectId || ''
export const firebaseDatabaseId = activeConfig?.firestoreDatabaseId || '(default)'
export const firebaseUsageUrl = activeConfig?.projectId
  ? (activeConfig.firestoreDatabaseId
      ? `https://console.firebase.google.com/project/${encodeURIComponent(activeConfig.projectId)}/firestore/databases/${encodeURIComponent(activeConfig.firestoreDatabaseId)}/data?openUpgradeDialog=true`
      : `https://console.firebase.google.com/project/${encodeURIComponent(activeConfig.projectId)}/firestore/usage`)
  : 'https://console.firebase.google.com/'

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string
  operationType: OperationType
  path: string | null
  authInfo: {
    userId?: string | null
    email?: string | null
    emailVerified?: boolean | null
    isAnonymous?: boolean | null
    tenantId?: string | null
    providerInfo?: {
      providerId?: string | null
      email?: string | null
    }[]
  }
}

export function handleFirestoreError(error: unknown, operationType: OperationType, path: string | null): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth?.currentUser?.uid,
      email: auth?.currentUser?.email,
      emailVerified: auth?.currentUser?.emailVerified,
      isAnonymous: auth?.currentUser?.isAnonymous,
      tenantId: auth?.currentUser?.tenantId,
      providerInfo: auth?.currentUser?.providerData?.map(provider => ({
        providerId: provider.providerId,
        email: provider.email,
      })) || [],
    },
    operationType,
    path,
  }
  console.error('Firestore Error: ', JSON.stringify(errInfo))
  throw new Error(JSON.stringify(errInfo))
}

let connectionChecked = false
export async function testConnection(): Promise<void> {
  if (!useClientFirestore || !db || connectionChecked) return
  connectionChecked = true
  try {
    await getDocFromServer(doc(db, 'test', 'connection'))
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.')
    }
  }
}
void testConnection()

export async function signInWithGoogle(): Promise<User> {
  if (!auth) throw new Error('Firebase Authentication is not configured.')
  const result = await signInWithPopup(auth, googleProvider)
  if (useClientFirestore) {
    await ensureUserProfile(result.user, Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC')
  }
  return result.user
}

const makeId = (prefix = '') => {
  const bytes = new Uint8Array(10)
  crypto.getRandomValues(bytes)
  return prefix + Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('')
}

const safeStr = (val: unknown, max: number) => String(val ?? '').trim().slice(0, max)
const safeIso = (val: unknown): string | null => {
  if (typeof val !== 'string' || !val) return null
  const d = new Date(val)
  return Number.isNaN(d.getTime()) ? null : d.toISOString().slice(0, 64)
}
const safePriority = (val: unknown): 'low' | 'medium' | 'high' =>
  val === 'high' || val === 'low' || val === 'medium' ? val : 'medium'
const safeStatus = (val: unknown): 'pending' | 'completed' =>
  val === 'completed' ? 'completed' : 'pending'

function sortByCreatedDesc<T extends Record<string, unknown>>(items: T[]): T[] {
  return [...items].sort((a, b) => String(b.created || '').localeCompare(String(a.created || '')))
}

export async function ensureUserProfile(user: User, timezone: string): Promise<void> {
  if (!useClientFirestore) return
  const path = `users/${user.uid}`
  try {
    const ref = doc(requireDb(), 'users', user.uid)
    const snap = await getDoc(ref)
    if (!snap.exists()) {
      await setDoc(ref, {
        ownerId: user.uid,
        displayName: safeStr(user.displayName || user.email?.split('@')[0] || 'TaskPilot User', 120),
        email: user.email ? safeStr(user.email, 254) : null,
        timezone: safeStr(timezone || 'UTC', 100),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path)
  }
}

async function listOwnerDocs<T extends Record<string, unknown>>(uid: string, subcollection: string, maxDocs = 200): Promise<(T & { id: string })[]> {
  const path = `users/${uid}/${subcollection}`
  try {
    const q = query(collection(requireDb(), 'users', uid, subcollection), where('ownerId', '==', uid), limit(maxDocs))
    const snap = await getDocs(q)
    return snap.docs.map(d => ({ id: d.id, ...(d.data() as T) }))
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path)
  }
}

async function getSettingsDoc(uid: string): Promise<{ timezone: string; weeklyFocusHours: number | null; workMemory: string; remindedDay: string }> {
  const path = `users/${uid}/settings/workspace`
  try {
    const ref = doc(requireDb(), 'users', uid, 'settings', 'workspace')
    const snap = await getDoc(ref)
    if (!snap.exists()) {
      return { timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC', weeklyFocusHours: null, workMemory: '', remindedDay: '' }
    }
    const data = snap.data()
    return {
      timezone: typeof data.timezone === 'string' ? data.timezone : 'UTC',
      weeklyFocusHours: typeof data.weeklyFocusHours === 'number' ? data.weeklyFocusHours : null,
      workMemory: typeof data.workMemory === 'string' ? data.workMemory : '',
      remindedDay: typeof data.remindedDay === 'string' ? data.remindedDay : '',
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path)
  }
}

async function upsertSettingsDoc(uid: string, patch: { timezone?: string; weeklyFocusHours?: number | null; workMemory?: string; remindedDay?: string }): Promise<void> {
  const path = `users/${uid}/settings/workspace`
  try {
    const ref = doc(requireDb(), 'users', uid, 'settings', 'workspace')
    const snap = await getDoc(ref)
    if (!snap.exists()) {
      await setDoc(ref, {
        ownerId: uid,
        timezone: safeStr(patch.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC', 100),
        weeklyFocusHours: typeof patch.weeklyFocusHours === 'number' ? Math.min(168, Math.max(0, patch.weeklyFocusHours)) : null,
        workMemory: safeStr(patch.workMemory || '', 10000),
        remindedDay: safeStr(patch.remindedDay || '', 20),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    } else {
      const updates: Record<string, unknown> = { updatedAt: serverTimestamp() }
      if (patch.timezone !== undefined) updates.timezone = safeStr(patch.timezone, 100)
      if (patch.weeklyFocusHours !== undefined) updates.weeklyFocusHours = patch.weeklyFocusHours === null ? null : Math.min(168, Math.max(0, patch.weeklyFocusHours))
      if (patch.workMemory !== undefined) updates.workMemory = safeStr(patch.workMemory, 10000)
      if (patch.remindedDay !== undefined) updates.remindedDay = safeStr(patch.remindedDay, 20)
      await updateDoc(ref, updates)
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path)
  }
}

export async function createTaskInFirestore(uid: string, input: {
  title: string
  priority?: string
  due?: string | null
  scheduled?: string | null
  steps?: string[]
  status?: string
  steps_done?: number[]
  created?: string
  completed?: string | null
  reschedules?: number
}): Promise<{ id: string }> {
  const id = makeId('t_')
  const path = `users/${uid}/tasks/${id}`
  const steps = Array.isArray(input.steps)
    ? input.steps.map(s => safeStr(s, 300)).filter(Boolean).slice(0, 30)
    : []
  const stepsDone = Array.isArray(input.steps_done)
    ? input.steps_done.filter(i => Number.isInteger(i) && i >= 0 && i < steps.length).slice(0, 30)
    : []
  const status = safeStatus(input.status)
  const created = safeIso(input.created) || new Date().toISOString()
  const completed = status === 'completed' ? (safeIso(input.completed) || new Date().toISOString()) : null
  const title = safeStr(input.title, 300)
  if (!title) throw new Error('Task title is required.')
  try {
    await setDoc(doc(requireDb(), 'users', uid, 'tasks', id), {
      ownerId: uid,
      title,
      priority: safePriority(input.priority),
      status,
      due: safeIso(input.due),
      scheduled: safeIso(input.scheduled),
      steps,
      steps_done: stepsDone,
      created,
      completed,
      reschedules: Math.min(10000, Math.max(0, Math.trunc(Number(input.reschedules) || 0))),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    })
    return { id }
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path)
  }
}

export async function computeAndListTwinState(uid: string) {
  const [tasks, focus, settings, runs] = await Promise.all([
    listOwnerDocs<Record<string, unknown>>(uid, 'tasks', 200),
    listOwnerDocs<Record<string, unknown>>(uid, 'focus', 500),
    getSettingsDoc(uid),
    listOwnerDocs<Record<string, unknown>>(uid, 'twinRuns', 50),
  ])
  const now = Date.now()
  const dayMs = 86400000
  const pending = tasks.filter(t => t.status === 'pending')
  const completed = tasks.filter(t => t.status === 'completed')
  const overdue = pending.filter(t => typeof t.due === 'string' && new Date(t.due).getTime() < now)
  const dueNext7 = pending.filter(t => typeof t.due === 'string' && new Date(t.due).getTime() >= now && new Date(t.due).getTime() <= now + 7 * dayMs)
  const slotCounts = new Map<string, number>()
  let conflicts = 0
  for (const t of pending) {
    if (typeof t.scheduled !== 'string') continue
    const key = t.scheduled.slice(0, 16)
    const count = (slotCounts.get(key) || 0) + 1
    slotCounts.set(key, count)
    if (count > 1) conflicts++
  }
  let focusTotal = 0, last30Count = 0, last30Sec = 0, prev30Count = 0, prev30Sec = 0
  for (const f of focus) {
    const ts = new Date(String(f.created || '')).getTime()
    const sec = Number(f.seconds) || 0
    focusTotal += sec
    if (ts >= now - 30 * dayMs) { last30Count++; last30Sec += sec }
    else if (ts >= now - 60 * dayMs) { prev30Count++; prev30Sec += sec }
  }
  const facts = {
    task_total: tasks.length,
    pending: pending.length,
    completed: completed.length,
    overdue: overdue.length,
    due_next_7_days: dueNext7.length,
    same_start_time_conflicts: conflicts,
    focus_sessions_total: focus.length,
    focus_hours_total: Number((focusTotal / 3600).toFixed(1)),
    focus_sessions_last_30_days: last30Count,
    focus_hours_last_30_days: Number((last30Sec / 3600).toFixed(1)),
    focus_sessions_previous_30_days: prev30Count,
    focus_hours_previous_30_days: Number((prev30Sec / 3600).toFixed(1)),
    rescheduled_pending: pending.filter(t => Number(t.reschedules || 0) > 0).length,
  }
  const sortedRuns = sortByCreatedDesc(runs.map(r => ({
    id: r.id,
    created: String(r.created || ''),
    scenario: String(r.scenario || ''),
    prism_choice: String(r.prism_choice || ''),
    summary: String(r.summary || ''),
  })))
  return { tasks, facts, weekly_focus_hours: settings.weeklyFocusHours, history: sortedRuns }
}

const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday']

function parseNaturalSchedule(text: string): { scheduled: string | null; due: string | null } {
  const now = new Date()
  const timeMatch = text.match(/\b(?:at\s+)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b|\b(?:at\s+)([01]?\d|2[0-3]):([0-5]\d)\b/i)
  let hours: number | null = null
  let minutes = 0
  if (timeMatch) {
    if (timeMatch[1]) {
      let h = Number(timeMatch[1])
      minutes = Number(timeMatch[2] || 0)
      const meridiem = timeMatch[3].toLowerCase()
      if (meridiem === 'pm' && h < 12) h += 12
      if (meridiem === 'am' && h === 12) h = 0
      hours = h
    } else if (timeMatch[4]) {
      hours = Number(timeMatch[4])
      minutes = Number(timeMatch[5])
    }
  }

  let dayOffset: number | null = null
  let isDateOnly = false
  if (/\btomorrow\b/i.test(text)) {
    dayOffset = 1
  } else if (/\btoday\b|\btonight\b/i.test(text)) {
    dayOffset = 0
  } else {
    const weekdayMatch = text.match(/\b(sunday|monday|tuesday|wednesday|thursday|friday|saturday)\b/i)
    if (weekdayMatch) {
      const target = WEEKDAYS.indexOf(weekdayMatch[1].toLowerCase())
      dayOffset = (target - now.getDay() + 7) % 7 || 7
      isDateOnly = hours === null
    }
  }

  let scheduled: string | null = null
  let due: string | null = null
  if (hours !== null) {
    const slot = new Date(now)
    if (dayOffset !== null) {
      slot.setDate(slot.getDate() + dayOffset)
    }
    slot.setHours(hours, minutes, 0, 0)
    if (dayOffset === null && slot.getTime() <= now.getTime()) {
      slot.setDate(slot.getDate() + 1)
    }
    scheduled = slot.toISOString()
    const endOfDay = new Date(slot)
    endOfDay.setHours(23, 59, 0, 0)
    due = endOfDay.toISOString()
  } else if (dayOffset !== null) {
    const targetDay = new Date(now)
    targetDay.setDate(targetDay.getDate() + dayOffset)
    if (!isDateOnly) {
      const slot = new Date(targetDay)
      slot.setHours(/\btonight\b/i.test(text) ? 20 : 10, 0, 0, 0)
      if (dayOffset === 0 && slot.getTime() <= now.getTime()) {
        slot.setTime(now.getTime() + 60 * 60 * 1000)
      }
      scheduled = slot.toISOString()
    }
    targetDay.setHours(23, 59, 0, 0)
    due = targetDay.toISOString()
  }

  return { scheduled, due }
}

export async function runClientAgentCommand(
  uid: string,
  rawMessage: string,
  options?: { requireScheduled?: boolean },
): Promise<{ reply: string; language: string; actions: { tool: string; id: string }[] }> {
  const message = String(rawMessage || '').trim()
  const lower = message.toLowerCase()
  const requireScheduled = Boolean(options?.requireScheduled)

  const completeMatch = lower.match(/\b(?:complete|finish|done with|mark\s+(?:the\s+task\s+)?(.+?)\s+(?:as\s+)?(?:done|complete|completed))\b/i)
  if (completeMatch || /\b(?:complete|finish)\s+(?:the\s+)?task\b/i.test(lower)) {
    const queryText = (completeMatch?.[1] || message.replace(/^(?:please\s+)?(?:complete|finish|done with|mark done)\s+(?:the\s+task\s+)?/i, ''))
      .replace(/[.!?]+$/, '')
      .trim()
      .toLowerCase()
    const items = await listOwnerDocs(uid, 'tasks', 200)
    const found = items.find(t => t.status === 'pending' && queryText && String(t.title || '').toLowerCase().includes(queryText))
    if (found) {
      await updateDoc(doc(requireDb(), 'users', uid, 'tasks', found.id), {
        status: 'completed',
        completed: new Date().toISOString(),
        updatedAt: serverTimestamp(),
      })
      return {
        reply: `Marked **${String(found.title)}** as completed.`,
        language: 'en-IN',
        actions: [{ tool: 'complete_task', id: found.id }],
      }
    }
  }

  const wantsAction = /\b(plan|create|add|make|new\s+task|schedule|reschedule|remind|set\s+(?:a\s+|an\s+)?(?:task|reminder)|prepare|build|write|study|submit|finish|review|organize)\b/i.test(message)
  if (wantsAction && message.length >= 4) {
    const { scheduled, due } = parseNaturalSchedule(message)
    if (requireScheduled && !scheduled) {
      return {
        reply: 'What date and time would you like me to schedule it for?',
        language: 'en-IN',
        actions: [],
      }
    }
    const cleanForTitle = message
      .replace(/Original request:\s*/i, '')
      .replace(/\nClarification:\s*.+$/i, '')
      .replace(/^(?:hey\s+(?:taskpilot|bot)[, ]+|can\s+you\s+|could\s+you\s+|please\s+)?(?:plan|create|add|make|schedule|reschedule|remind\s+me\s+to|set\s+(?:a\s+|an\s+|new\s+)?(?:task|reminder)(?:\s+to|\s+for)?|new\s+task(?:\s+to|\s+for|:)?)\s+(?:a\s+task\s+(?:to|for)\s+|a\s+reminder\s+(?:to|for)\s+|my\s+)?/i, '')
      .replace(/\s*\b(?:for\s+|on\s+|at\s+)?(?:today|tonight|tomorrow|sunday|monday|tuesday|wednesday|thursday|friday|saturday)(?:\s+at\s+\d{1,2}(?::\d{2})?\s*(?:am|pm)?)?\b/ig, '')
      .replace(/\s*\bat\s+\d{1,2}(?::\d{2})?\s*(?:am|pm)?\b/ig, '')
      .replace(/[.!?]+$/, '')
      .trim()
      .slice(0, 120) || message.slice(0, 120)

    if (/^reschedule\b/i.test(message) && scheduled) {
      const items = await listOwnerDocs(uid, 'tasks', 200)
      const needle = cleanForTitle.toLowerCase()
      const existing = items.find(t => t.status === 'pending' && needle && String(t.title || '').toLowerCase().includes(needle))
      if (existing) {
        await updateDoc(doc(requireDb(), 'users', uid, 'tasks', existing.id), {
          scheduled,
          due: due || existing.due || null,
          reschedules: Math.trunc(Number(existing.reschedules) || 0) + 1,
          updatedAt: serverTimestamp(),
        })
        return {
          reply: `Rescheduled **${String(existing.title)}** for **${new Date(scheduled).toLocaleString()}**.`,
          language: 'en-IN',
          actions: [{ tool: 'schedule_task', id: existing.id }],
        }
      }
    }

    const priority = /\b(urgent|asap|high|critical|important|exam|deadline)\b/i.test(message)
      ? 'high'
      : /\b(low|later|optional|someday)\b/i.test(message) ? 'low' : 'medium'
    const steps = [
      'Clarify the goal and acceptance criteria',
      'Work through the core deliverable in a focused block',
      'Review progress and wrap up remaining details',
    ]
    const created = await createTaskInFirestore(uid, { title: cleanForTitle, priority, due, scheduled, steps })
    const reply = [
      `Created **${cleanForTitle}** (${priority} priority) and saved it to Firebase.`,
      scheduled ? `Scheduled for **${new Date(scheduled).toLocaleString()}**.` : '',
      due ? `Due **${new Date(due).toLocaleDateString()}**.` : '',
    ].filter(Boolean).join('\n')
    return { reply, language: 'en-IN', actions: [{ tool: 'create_task', id: created.id }] }
  }

  return {
    reply: 'Your Firebase workspace is connected. Ask me to create or schedule a task (for example: "Create a task to review notes" or "Schedule study tomorrow at 5 PM").',
    language: 'en-IN',
    actions: [],
  }
}

export async function firestoreRequest(
  path: string,
  body: unknown,
  verb: string,
): Promise<{ handled: boolean; data?: unknown }> {
  const user = auth?.currentUser
  if (!user || !db) return { handled: false }
  const uid = user.uid
  const upperVerb = verb.toUpperCase()
  const [rawPath, rawQuery = ''] = path.split('?')
  const params = new URLSearchParams(rawQuery)
  const data = (body && typeof body === 'object' && !(body instanceof FormData)) ? (body as Record<string, unknown>) : {}

  // Agent (direct Firestore execution for preview mode)
  if (rawPath === '/agent' && upperVerb === 'POST') {
    const result = await runClientAgentCommand(uid, String(data.message || ''), {
      requireScheduled: Boolean(data.require_scheduled),
    })
    return { handled: true, data: result }
  }

  // Tasks
  if (rawPath === '/tasks' && upperVerb === 'GET') {
    const items = await listOwnerDocs(uid, 'tasks', 200)
    return { handled: true, data: sortByCreatedDesc(items) }
  }
  if (rawPath === '/tasks' && upperVerb === 'POST') {
    const created = await createTaskInFirestore(uid, {
      title: String(data.title || ''),
      priority: typeof data.priority === 'string' ? data.priority : 'medium',
      due: typeof data.due === 'string' ? data.due : null,
      scheduled: typeof data.scheduled === 'string' ? data.scheduled : null,
      steps: Array.isArray(data.steps) ? data.steps.map(String) : [],
    })
    return { handled: true, data: created }
  }
  const taskMatch = rawPath.match(/^\/tasks\/([A-Za-z0-9_-]+)$/)
  if (taskMatch && upperVerb === 'PATCH') {
    const taskId = taskMatch[1]
    const docPath = `users/${uid}/tasks/${taskId}`
    try {
      const ref = doc(requireDb(), 'users', uid, 'tasks', taskId)
      const updates: Record<string, unknown> = { updatedAt: serverTimestamp() }
      if ('status' in data) {
        const nextStatus = safeStatus(data.status)
        updates.status = nextStatus
        updates.completed = nextStatus === 'completed' ? new Date().toISOString() : null
      } else if ('steps_done' in data && Array.isArray(data.steps_done)) {
        updates.steps_done = data.steps_done.filter(i => Number.isInteger(i) && Number(i) >= 0 && Number(i) < 30).slice(0, 30)
      } else if ('priority' in data && !('title' in data)) {
        updates.priority = safePriority(data.priority)
      } else {
        if ('title' in data) updates.title = safeStr(data.title, 300)
        if ('priority' in data) updates.priority = safePriority(data.priority)
        if ('due' in data) updates.due = safeIso(data.due)
        if ('scheduled' in data) updates.scheduled = safeIso(data.scheduled)
        if ('reschedules' in data) updates.reschedules = Math.min(10000, Math.max(0, Math.trunc(Number(data.reschedules) || 0)))
      }
      await updateDoc(ref, updates)
      return { handled: true, data: { ok: true, id: taskId } }
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, docPath)
    }
  }
  const triageMatch = rawPath.match(/^\/tasks\/([A-Za-z0-9_-]+)\/triage$/)
  if (triageMatch && upperVerb === 'POST') {
    const taskId = triageMatch[1]
    const docPath = `users/${uid}/tasks/${taskId}`
    try {
      const snap = await getDoc(doc(requireDb(), 'users', uid, 'tasks', taskId))
      const t = snap.exists() ? snap.data() : {}
      const title = String(t.title || '').toLowerCase()
      const dueSoon = typeof t.due === 'string' && new Date(t.due).getTime() - Date.now() < 48 * 3600 * 1000
      if (dueSoon || /\b(urgent|deadline|exam|submit|bug|fix|critical)\b/.test(title)) {
        return { handled: true, data: { priority: 'high', probabilities: { high: 0.78, medium: 0.17, low: 0.05 } } }
      }
      if (/\b(read|optional|clean|someday|later|explore)\b/.test(title)) {
        return { handled: true, data: { priority: 'low', probabilities: { high: 0.08, medium: 0.29, low: 0.63 } } }
      }
      return { handled: true, data: { priority: 'medium', probabilities: { high: 0.22, medium: 0.61, low: 0.17 } } }
    } catch (error) {
      handleFirestoreError(error, OperationType.GET, docPath)
    }
  }

  // Focus & Activity
  if (rawPath === '/focus' && upperVerb === 'POST') {
    const id = makeId('f_')
    const docPath = `users/${uid}/focus/${id}`
    const seconds = Math.min(86400, Math.max(1, Math.trunc(Number(data.seconds) || 0)))
    try {
      await setDoc(doc(requireDb(), 'users', uid, 'focus', id), {
        ownerId: uid,
        seconds,
        created: new Date().toISOString(),
        task_id: typeof data.task_id === 'string' ? safeStr(data.task_id, 128) : null,
        createdAt: serverTimestamp(),
      })
      return { handled: true, data: { ok: true } }
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, docPath)
    }
  }
  if (rawPath === '/activity' && upperVerb === 'GET') {
    const items = await listOwnerDocs(uid, 'focus', 500)
    return { handled: true, data: sortByCreatedDesc(items) }
  }

  // Reminders & Sync
  if (rawPath === '/reminders' && upperVerb === 'GET') {
    const items = await listOwnerDocs(uid, 'reminders', 10)
    return { handled: true, data: sortByCreatedDesc(items) }
  }
  if (rawPath === '/sync' && upperVerb === 'POST') {
    const timezone = safeStr(data.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC', 100)
    await ensureUserProfile(user, timezone)
    const settings = await getSettingsDoc(uid)
    const now = new Date()
    const todayKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
    await upsertSettingsDoc(uid, { timezone })
    if (now.getHours() >= 9 && settings.remindedDay !== todayKey) {
      const tasks = await listOwnerDocs<Record<string, unknown>>(uid, 'tasks', 200)
      const pendingCount = tasks.filter(t => t.status === 'pending').length
      if (pendingCount > 0) {
        const remPath = `users/${uid}/reminders/${todayKey}`
        try {
          await setDoc(doc(requireDb(), 'users', uid, 'reminders', todayKey), {
            ownerId: uid,
            message: `You have ${pendingCount} pending task${pendingCount === 1 ? '' : 's'} ready for focus today.`,
            created: now.toISOString(),
            createdAt: serverTimestamp(),
          })
          await upsertSettingsDoc(uid, { remindedDay: todayKey })
        } catch (error) {
          handleFirestoreError(error, OperationType.CREATE, remPath)
        }
      }
    }
    return { handled: true, data: { ok: true } }
  }

  // Import guest data into Firestore
  if (rawPath === '/api/import-guest' && upperVerb === 'POST') {
    const srcTasks = Array.isArray(data.tasks) ? data.tasks.slice(0, 50) : []
    const srcFocus = Array.isArray(data.focus) ? data.focus.slice(0, 50) : []
    let importedTasks = 0
    let importedFocus = 0
    const batch = writeBatch(requireDb())
    for (const raw of srcTasks) {
      const item = raw as Record<string, unknown>
      const title = safeStr(item?.title, 300)
      if (!title) continue
      const id = makeId('t_')
      const steps = Array.isArray(item.steps) ? item.steps.map(s => safeStr(s, 300)).filter(Boolean).slice(0, 30) : []
      const stepsDone = Array.isArray(item.steps_done) ? item.steps_done.filter(i => Number.isInteger(i) && Number(i) >= 0 && Number(i) < steps.length).slice(0, 30) : []
      const status = safeStatus(item.status)
      batch.set(doc(requireDb(), 'users', uid, 'tasks', id), {
        ownerId: uid,
        title,
        priority: safePriority(item.priority),
        status,
        due: safeIso(item.due),
        scheduled: safeIso(item.scheduled),
        steps,
        steps_done: stepsDone,
        created: safeIso(item.created) || new Date().toISOString(),
        completed: status === 'completed' ? (safeIso(item.completed) || new Date().toISOString()) : null,
        reschedules: Math.min(10000, Math.max(0, Math.trunc(Number(item.reschedules) || 0))),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
      importedTasks++
    }
    for (const raw of srcFocus) {
      const item = raw as Record<string, unknown>
      const seconds = Math.trunc(Number(item?.seconds) || 0)
      if (seconds < 1 || seconds > 86400) continue
      const id = makeId('f_')
      batch.set(doc(requireDb(), 'users', uid, 'focus', id), {
        ownerId: uid,
        seconds,
        created: safeIso(item.created) || new Date().toISOString(),
        task_id: null,
        createdAt: serverTimestamp(),
      })
      importedFocus++
    }
    try {
      await batch.commit()
      return { handled: true, data: { imported_tasks: importedTasks, imported_focus: importedFocus } }
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, `users/${uid}`)
    }
  }

  // Digital Twin
  if (rawPath === '/digital-twin/state' && upperVerb === 'GET') {
    return { handled: true, data: await computeAndListTwinState(uid) }
  }
  const twinRunMatch = rawPath.match(/^\/digital-twin\/runs\/([A-Za-z0-9_-]+)$/)
  if (twinRunMatch && upperVerb === 'GET') {
    const docPath = `users/${uid}/twinRuns/${twinRunMatch[1]}`
    try {
      const snap = await getDoc(doc(requireDb(), 'users', uid, 'twinRuns', twinRunMatch[1]))
      if (!snap.exists()) throw new Error('Simulation not found.')
      const d = snap.data()
      return { handled: true, data: { ...(d.payload as Record<string, unknown>), id: snap.id, applied: Boolean(d.applied) } }
    } catch (error) {
      handleFirestoreError(error, OperationType.GET, docPath)
    }
  }
  if (rawPath === '/digital-twin/simulate' && upperVerb === 'POST') {
    const state = await computeAndListTwinState(uid)
    const scenario = safeStr(data.scenario, 2000)
    const weeklyHours = Math.min(168, Math.max(0.5, Number(data.weekly_focus_hours) || 10))
    const deadlineChanges = Array.isArray(data.deadline_changes) ? data.deadline_changes.slice(0, 30) : []
    const prismChoice = state.facts.overdue > 0 || state.facts.same_start_time_conflicts > 0 ? 'proposed_with_buffer' : 'proposed'
    const id = makeId('twin_')
    const created = new Date().toISOString()
    const summary = safeStr(`Based on ${state.facts.pending} pending task(s) and ${state.facts.focus_hours_last_30_days}h logged in the last 30 days, a ${weeklyHours}h/week capacity gives a ${state.facts.overdue > 0 ? 'tight' : 'manageable'} runway.`, 2000)
    const payload = {
      id,
      scenario,
      facts: state.facts,
      weekly_focus_hours: weeklyHours,
      deadline_changes: deadlineChanges.map(item => {
        const obj = item as Record<string, unknown>
        return {
          task_id: String(obj.task_id || ''),
          title: String(state.tasks.find(t => t.id === obj.task_id)?.title || 'Task'),
          due: String(obj.due || ''),
        }
      }),
      analysis: {
        summary,
        workload_level: state.facts.overdue > 1 ? 'high' : state.facts.pending > 6 ? 'moderate' : 'balanced',
        workload_reason: `${state.facts.due_next_7_days} task(s) due in 7 days and ${state.facts.same_start_time_conflicts} schedule conflict(s).`,
        comparisons: [
          { option: 'current', outcome: `Keep ${state.facts.pending} active task(s) on current deadlines.`, confidence: 'medium' },
          { option: 'proposed', outcome: `Re-balance toward ${weeklyHours}h/week focus capacity.`, confidence: 'high' },
          { option: 'proposed_with_buffer', outcome: 'Add 20% buffer ahead of high-priority deadlines.', confidence: 'high' },
        ],
        recommendations: deadlineChanges.map(item => {
          const obj = item as Record<string, unknown>
          return {
            title: String(state.tasks.find(t => t.id === obj.task_id)?.title || 'Updated deadline'),
            reason: 'Requested scenario deadline adjustment.',
            task_id: String(obj.task_id || ''),
            due: String(obj.due || ''),
            scheduled: null,
          }
        }),
        assumptions: ['Calculated from your Firestore workspace records. Configure SARVAM_API_KEY on the backend for full multi-model analysis.'],
      },
      managed_assessment: 'Saved in Firestore. Connect SARVAM_API_KEY and SARVAM_MANAGED_AGENT_ID on the server to include Managed Agent team critique.',
      specialists: ['planning-agent'],
      prism_choice: prismChoice,
      prism_probabilities: prismChoice === 'proposed_with_buffer'
        ? { current: 0.14, proposed: 0.34, proposed_with_buffer: 0.52 }
        : { current: 0.18, proposed: 0.56, proposed_with_buffer: 0.26 },
    }
    const docPath = `users/${uid}/twinRuns/${id}`
    try {
      await setDoc(doc(requireDb(), 'users', uid, 'twinRuns', id), {
        ownerId: uid,
        scenario,
        prism_choice: prismChoice,
        summary,
        payload,
        applied: false,
        created,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
      return { handled: true, data: { ...payload, applied: false } }
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, docPath)
    }
  }
  if (rawPath === '/digital-twin/apply' && upperVerb === 'POST') {
    const runId = safeStr(params.get('run_id'), 128)
    const docPath = `users/${uid}/twinRuns/${runId}`
    try {
      const ref = doc(requireDb(), 'users', uid, 'twinRuns', runId)
      const snap = await getDoc(ref)
      if (!snap.exists()) throw new Error('Simulation not found.')
      const run = snap.data()
      const payload = run.payload as { weekly_focus_hours?: number; analysis?: { recommendations?: { task_id?: string; due?: string }[] } }
      let updated = 0
      for (const rec of payload.analysis?.recommendations || []) {
        if (!rec.task_id || !rec.due) continue
        await updateDoc(doc(requireDb(), 'users', uid, 'tasks', rec.task_id), {
          due: safeIso(rec.due),
          reschedules: 1,
          scheduled: null,
          updatedAt: serverTimestamp(),
        })
        updated++
      }
      if (typeof payload.weekly_focus_hours === 'number') {
        await upsertSettingsDoc(uid, { weeklyFocusHours: payload.weekly_focus_hours })
      }
      await updateDoc(ref, { applied: true, updatedAt: serverTimestamp() })
      return { handled: true, data: { updated_tasks: updated, weekly_focus_hours: payload.weekly_focus_hours } }
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, docPath)
    }
  }

  // Cowork Command Center
  if (rawPath === '/work/runs' && upperVerb === 'GET') {
    return { handled: true, data: sortByCreatedDesc(await listOwnerDocs(uid, 'workRuns', 50)) }
  }
  const workCtrlMatch = rawPath.match(/^\/work\/runs\/([A-Za-z0-9_-]+)\/control$/)
  if (workCtrlMatch && upperVerb === 'POST') {
    const id = workCtrlMatch[1]
    const action = String(data.action || '')
    const status = action === 'pause' ? 'paused' : action === 'cancel' ? 'cancelled' : 'awaiting_approval'
    const docPath = `users/${uid}/workRuns/${id}`
    try {
      await updateDoc(doc(requireDb(), 'users', uid, 'workRuns', id), { status, updatedAt: serverTimestamp() })
      return { handled: true, data: { ok: true } }
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, docPath)
    }
  }
  const workExecMatch = rawPath.match(/^\/work\/runs\/([A-Za-z0-9_-]+)\/execute$/)
  if (workExecMatch && upperVerb === 'POST') {
    const id = workExecMatch[1]
    const docPath = `users/${uid}/workRuns/${id}`
    try {
      const ref = doc(requireDb(), 'users', uid, 'workRuns', id)
      const snap = await getDoc(ref)
      if (!snap.exists()) throw new Error('Run not found.')
      const run = snap.data()
      const planned = Array.isArray(run.tasks) ? run.tasks : []
      const taskIds: string[] = []
      for (const pt of planned) {
        const obj = pt as { title?: string; steps?: string[] }
        const created = await createTaskInFirestore(uid, { title: String(obj.title || run.goal), steps: Array.isArray(obj.steps) ? obj.steps : [] })
        taskIds.push(created.id)
      }
      const events = Array.isArray(run.events) ? [...run.events.slice(-48)] : []
      events.push({ id: makeId('e_'), kind: 'approved', summary: `Created ${taskIds.length} task(s).`, created: new Date().toISOString() })
      await updateDoc(ref, { status: 'completed', task_ids: taskIds, events, updatedAt: serverTimestamp() })
      return { handled: true, data: { ok: true, task_ids: taskIds } }
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, docPath)
    }
  }
  if (rawPath === '/work/analytics' && upperVerb === 'GET') {
    const runs = await listOwnerDocs<Record<string, unknown>>(uid, 'workRuns', 50)
    return {
      handled: true,
      data: {
        runs: runs.length,
        completed_runs: runs.filter(r => r.status === 'completed').length,
        input_tokens: 0,
        output_tokens: 0,
        estimated_cost_inr: 0,
        average_latency_ms: 0,
        model_usage: {},
      },
    }
  }
  if (rawPath === '/work/skills' && upperVerb === 'GET') return { handled: true, data: await listOwnerDocs(uid, 'workSkills', 50) }
  if (rawPath === '/work/skills' && upperVerb === 'POST') {
    const id = makeId('sk_')
    const docPath = `users/${uid}/workSkills/${id}`
    const payload = { ownerId: uid, name: safeStr(data.name, 120), trigger: safeStr(data.trigger, 300), instructions: safeStr(data.instructions, 4000), createdAt: serverTimestamp() }
    try { await setDoc(doc(requireDb(), 'users', uid, 'workSkills', id), payload); return { handled: true, data: { id, name: payload.name, trigger: payload.trigger, instructions: payload.instructions } } }
    catch (error) { handleFirestoreError(error, OperationType.CREATE, docPath) }
  }
  const skillDelMatch = rawPath.match(/^\/work\/skills\/([A-Za-z0-9_-]+)$/)
  if (skillDelMatch && upperVerb === 'DELETE') {
    const docPath = `users/${uid}/workSkills/${skillDelMatch[1]}`
    try { await deleteDoc(doc(requireDb(), 'users', uid, 'workSkills', skillDelMatch[1])); return { handled: true, data: { ok: true } } }
    catch (error) { handleFirestoreError(error, OperationType.DELETE, docPath) }
  }
  if (rawPath === '/work/knowledge' && upperVerb === 'GET') return { handled: true, data: await listOwnerDocs(uid, 'workKnowledge', 50) }
  if (rawPath === '/work/knowledge' && upperVerb === 'POST') {
    const id = makeId('kn_')
    const docPath = `users/${uid}/workKnowledge/${id}`
    const payload = { ownerId: uid, title: safeStr(data.title, 200), source: safeStr(data.source || 'user note', 120), body: safeStr(data.body, 10000), createdAt: serverTimestamp() }
    try { await setDoc(doc(requireDb(), 'users', uid, 'workKnowledge', id), payload); return { handled: true, data: { id, title: payload.title, source: payload.source, body: payload.body } } }
    catch (error) { handleFirestoreError(error, OperationType.CREATE, docPath) }
  }
  const knowDelMatch = rawPath.match(/^\/work\/knowledge\/([A-Za-z0-9_-]+)$/)
  if (knowDelMatch && upperVerb === 'DELETE') {
    const docPath = `users/${uid}/workKnowledge/${knowDelMatch[1]}`
    try { await deleteDoc(doc(requireDb(), 'users', uid, 'workKnowledge', knowDelMatch[1])); return { handled: true, data: { ok: true } } }
    catch (error) { handleFirestoreError(error, OperationType.DELETE, docPath) }
  }
  if (rawPath === '/work/schedules' && upperVerb === 'GET') return { handled: true, data: await listOwnerDocs(uid, 'workSchedules', 50) }
  if (rawPath === '/work/schedules' && upperVerb === 'POST') {
    const id = makeId('ws_')
    const docPath = `users/${uid}/workSchedules/${id}`
    const weekdays = Array.isArray(data.weekdays) ? data.weekdays.map(Number).filter(n => Number.isInteger(n) && n >= 0 && n <= 6).slice(0, 7) : [0, 1, 2, 3, 4]
    const payload = { ownerId: uid, name: safeStr(data.name, 160), goal: safeStr(data.goal, 1500), time: safeStr(data.time || '09:00', 10), weekdays, timezone: safeStr(data.timezone || 'UTC', 100), enabled: data.enabled !== false, last_run_key: null, createdAt: serverTimestamp(), updatedAt: serverTimestamp() }
    try { await setDoc(doc(requireDb(), 'users', uid, 'workSchedules', id), payload); return { handled: true, data: { id, ...payload } } }
    catch (error) { handleFirestoreError(error, OperationType.CREATE, docPath) }
  }
  const wsMatch = rawPath.match(/^\/work\/schedules\/([A-Za-z0-9_-]+)$/)
  if (wsMatch && upperVerb === 'PATCH') {
    const docPath = `users/${uid}/workSchedules/${wsMatch[1]}`
    try { await updateDoc(doc(requireDb(), 'users', uid, 'workSchedules', wsMatch[1]), { enabled: params.get('enabled') === 'true', updatedAt: serverTimestamp() }); return { handled: true, data: { ok: true } } }
    catch (error) { handleFirestoreError(error, OperationType.UPDATE, docPath) }
  }
  if (wsMatch && upperVerb === 'DELETE') {
    const docPath = `users/${uid}/workSchedules/${wsMatch[1]}`
    try { await deleteDoc(doc(requireDb(), 'users', uid, 'workSchedules', wsMatch[1])); return { handled: true, data: { ok: true } } }
    catch (error) { handleFirestoreError(error, OperationType.DELETE, docPath) }
  }
  if (rawPath === '/work/memory' && upperVerb === 'GET') {
    const settings = await getSettingsDoc(uid)
    return { handled: true, data: { body: settings.workMemory } }
  }
  if (rawPath === '/work/memory' && upperVerb === 'PUT') {
    const memory = safeStr(data.body, 10000)
    await upsertSettingsDoc(uid, { workMemory: memory })
    return { handled: true, data: { body: memory } }
  }

  // Research Reports
  if (rawPath === '/research/reports' && upperVerb === 'GET') {
    return { handled: true, data: sortByCreatedDesc(await listOwnerDocs(uid, 'researchReports', 50)) }
  }
  if (rawPath === '/research/reports' && upperVerb === 'POST') {
    const id = makeId('rep_')
    const docPath = `users/${uid}/researchReports/${id}`
    const topic = safeStr(data.topic, 1500)
    if (topic.length < 5) throw new Error('Enter a research topic with at least five characters.')
    try {
      await setDoc(doc(requireDb(), 'users', uid, 'researchReports', id), {
        ownerId: uid,
        topic,
        status: 'needs_review',
        error: 'Configure SARVAM_MANAGED_AGENT_ID and SARVAM_API_KEY on the backend to run live web research.',
        sources: [],
        created: new Date().toISOString(),
        createdAt: serverTimestamp(),
      })
      return { handled: true, data: { id } }
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, docPath)
    }
  }
  if (rawPath === '/research/schedules' && upperVerb === 'GET') {
    return { handled: true, data: await listOwnerDocs(uid, 'researchSchedules', 50) }
  }
  if (rawPath === '/research/schedules' && upperVerb === 'POST') {
    const id = makeId('rs_')
    const docPath = `users/${uid}/researchSchedules/${id}`
    const payload = { ownerId: uid, topic: safeStr(data.topic, 1500), time: safeStr(data.time || '09:00', 10), timezone: safeStr(data.timezone || 'UTC', 100), enabled: true, last_run: null, createdAt: serverTimestamp(), updatedAt: serverTimestamp() }
    try { await setDoc(doc(requireDb(), 'users', uid, 'researchSchedules', id), payload); return { handled: true, data: { id, ...payload } } }
    catch (error) { handleFirestoreError(error, OperationType.CREATE, docPath) }
  }
  const rsMatch = rawPath.match(/^\/research\/schedules\/([A-Za-z0-9_-]+)$/)
  if (rsMatch && upperVerb === 'PATCH') {
    const docPath = `users/${uid}/researchSchedules/${rsMatch[1]}`
    try { await updateDoc(doc(requireDb(), 'users', uid, 'researchSchedules', rsMatch[1]), { enabled: params.get('enabled') === 'true', updatedAt: serverTimestamp() }); return { handled: true, data: { ok: true } } }
    catch (error) { handleFirestoreError(error, OperationType.UPDATE, docPath) }
  }
  if (rsMatch && upperVerb === 'DELETE') {
    const docPath = `users/${uid}/researchSchedules/${rsMatch[1]}`
    try { await deleteDoc(doc(requireDb(), 'users', uid, 'researchSchedules', rsMatch[1])); return { handled: true, data: { ok: true } } }
    catch (error) { handleFirestoreError(error, OperationType.DELETE, docPath) }
  }

  return { handled: false }
}

export async function saveWorkRunInFirestore(uid: string, goal: string, specialist: string): Promise<{ id: string; reply: string }> {
  const id = makeId('run_')
  const docPath = `users/${uid}/workRuns/${id}`
  const safeGoal = safeStr(goal, 2000)
  const reply = `Drafted execution plan for "${safeGoal}". Approve to create the planned task in Firestore.`
  try {
    await setDoc(doc(requireDb(), 'users', uid, 'workRuns', id), {
      ownerId: uid,
      goal: safeGoal,
      status: 'awaiting_approval',
      specialist: safeStr(specialist || 'auto', 80),
      reply,
      tasks: [{ id: makeId('pt_'), title: safeGoal.slice(0, 120), status: 'pending', steps: ['Break down deliverables', 'Complete primary focus session', 'Review and finish'] }],
      events: [{ id: makeId('e_'), kind: 'plan_ready', summary: 'Plan ready for approval.', created: new Date().toISOString() }],
      created: new Date().toISOString(),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    })
    return { id, reply }
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, docPath)
  }
}
