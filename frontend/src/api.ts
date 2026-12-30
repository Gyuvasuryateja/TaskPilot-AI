import { auth, firebaseConfigured, firebaseUsageUrl, firestoreRequest, resolvedApiUrl, runClientAgentCommand, saveWorkRunInFirestore, useClientFirestore } from './firebase'
export { auth, firebaseUsageUrl }

export const configured = firebaseConfigured
const base = resolvedApiUrl
export const apiBase = base
export const voiceAgentProxyBase = `${base}/voice-agent/`
if (typeof window !== 'undefined' && /^https?:\/\//i.test(base)) {
  try {
    void fetch(`${base}/health`, { method: 'GET', cache: 'no-store', keepalive: true }).catch(() => undefined)
  } catch { /* Non-blocking warm-up only. */ }
}
const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))
const GUEST_ID_KEY = 'taskpilot_guest_id'
const GUEST_TASKS_KEY = 'taskpilot_guest_tasks'
const GUEST_FOCUS_KEY = 'taskpilot_guest_focus'
let guestId = ''
let localSessionToken = ''
let guestModeEnabled = false

function validGuestId(value: string) { return /^[a-f0-9-]{16,64}$/i.test(value) }
function createGuestId() {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID()
  return Array.from(crypto.getRandomValues(new Uint8Array(24)), byte => byte.toString(16).padStart(2, '0')).join('')
}
export function ensureGuestId() {
  if (guestId) return guestId
  try {
    const existing = localStorage.getItem(GUEST_ID_KEY) || ''
    guestId = validGuestId(existing) ? existing : createGuestId()
    localStorage.setItem(GUEST_ID_KEY, guestId)
  } catch { guestId = createGuestId() }
  return guestId
}
let storageRetryAt = 0
function storageWaitMessage() {
  return 'Workspace storage quota is exhausted. Check Firebase Firestore usage or try again after the quota resets.'
}
let guestRequests = new AbortController()
let pendingWork = 0
export function hasPendingWork() { return pendingWork > 0 }
export function pauseGuestWork() {
  guestRequests.abort()
  window.dispatchEvent(new Event('taskpilot:stop-voice'))
  window.dispatchEvent(new Event('taskpilot:guest-paused'))
}
export function setGuestWorkspace(id: string) {
  guestId = validGuestId(id) ? id : ensureGuestId()
  guestModeEnabled = true
  if (guestRequests.signal.aborted) guestRequests = new AbortController()
  try { localStorage.setItem(GUEST_ID_KEY, guestId) } catch { /* Keep this session usable without browser storage. */ }
}
export function setUserWorkspace() {
  guestModeEnabled = false
  storageRetryAt = 0
  if (guestRequests.signal.aborted) guestRequests = new AbortController()
}
export function setLocalSession(token: string) {
  localSessionToken = token
  guestModeEnabled = false
  if (guestRequests.signal.aborted) guestRequests = new AbortController()
}
export function clearLocalSession() {
  localSessionToken = ''
  guestModeEnabled = false
  if (guestRequests.signal.aborted) guestRequests = new AbortController()
}
export function guestCache() {
  try {
    const parse = (key: string, cap: number) => {
      const value = JSON.parse(localStorage.getItem(key) || '[]')
      return Array.isArray(value) ? value.slice(-cap) : []
    }
    return { tasks: parse(GUEST_TASKS_KEY, 200), focus: parse(GUEST_FOCUS_KEY, 500) }
  } catch { return { tasks: [], focus: [] } }
}
function mirrorGuest(path: string, value: unknown) {
  if (!guestModeEnabled || !guestId) return
  const cacheKey = path === '/tasks' ? GUEST_TASKS_KEY : path === '/activity' ? GUEST_FOCUS_KEY : ''
  if (!cacheKey || !Array.isArray(value)) return
  try { localStorage.setItem(cacheKey, JSON.stringify(value.slice(- (path === '/tasks' ? 200 : 500)))) } catch { /* Server copy remains available during this tab session. */ }
}
export async function getActorHeaders(): Promise<Record<string, string>> {
  if (guestModeEnabled && guestId) return { 'X-Guest-Id': guestId }
  let token: string | undefined
  try { token = await auth?.currentUser?.getIdToken() }
  catch { throw new Error('Could not refresh your sign-in. Check your connection and sign in again.') }
  if (token) return { Authorization: 'Bearer ' + token }
  if (localSessionToken) return { Authorization: 'Bearer ' + localSessionToken }
  throw new Error('Open a guest workspace or sign in first.')
}
export async function publicRequest<T>(path: string, body?: unknown, method?: string): Promise<T> {
  const isForm = body instanceof FormData
  const response = await fetch(base + path, {
    method: method || (body ? 'POST' : 'GET'),
    headers: body && !isForm ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? isForm ? body : JSON.stringify(body) : undefined,
  })
  const result = await response.json().catch(() => ({}))
  if (!response.ok) {
    const detail = typeof result.detail === 'string' ? result.detail : 'Request failed. Please try again.'
    const retryAfter = response.headers.get('Retry-After')
    throw new Error(response.status === 429 && retryAfter ? `${detail} Try again in ${retryAfter} seconds.` : detail)
  }
  return result as T
}

const inFlightGets = new Map<string, Promise<unknown>>()

export async function request<T>(path: string, body?: unknown, method?: string, timeoutMs = 120000): Promise<T> {
  const verb = (method || (body ? 'POST' : 'GET')).toUpperCase()
  const isDedupable = verb === 'GET' && !body && !useClientFirestore
  const dedupeKey = isDedupable ? `${guestModeEnabled ? `g:${guestId}` : `u:${auth?.currentUser?.uid || localSessionToken}`}:${path}` : ''
  if (dedupeKey) {
    const existing = inFlightGets.get(dedupeKey)
    if (existing) return existing as Promise<T>
  }
  const track = guestModeEnabled && path !== '/api/guest-usage'
  if (track) pendingWork++
  const promise = requestImpl<T>(path, body, method, timeoutMs).finally(() => {
    if (track) pendingWork--
    if (dedupeKey) inFlightGets.delete(dedupeKey)
  })
  if (dedupeKey) inFlightGets.set(dedupeKey, promise)
  return promise
}

async function requestImpl<T>(path: string, body?: unknown, method?: string, timeoutMs = 120000): Promise<T> {
  const form = body instanceof FormData
  const verb = method || (body ? 'POST' : 'GET')
  if (useClientFirestore && !guestModeEnabled && auth?.currentUser) {
    const handled = await firestoreRequest(path, body, verb)
    if (handled.handled) return handled.data as T
  }
  if (!useClientFirestore && !guestModeEnabled && !base && auth?.currentUser) {
    const handled = localWorkspaceRequest(auth.currentUser.uid, path, body, verb)
    if (handled.handled) return handled.data as T
  }
  const actor = await getActorHeaders()
  if (!guestModeEnabled && Date.now() < storageRetryAt) throw new Error(storageWaitMessage())
  const attempts = verb.toUpperCase() === 'GET' ? 2 : 1
  for (let attempt = 0; attempt < attempts; attempt++) {
    const controller = new AbortController()
    const sessionSignal = !guestModeEnabled || path === '/api/guest-usage' || path === '/api/usage' ? null : guestRequests.signal
    const stop = () => controller.abort()
    if (sessionSignal?.aborted) throw new Error('Guest access is paused.')
    sessionSignal?.addEventListener('abort', stop)
    const timer = setTimeout(() => controller.abort(), verb.toUpperCase() === 'GET' ? Math.min(timeoutMs, 20000) : timeoutMs)
    try {
      const response = await fetch(base + path, {
        method: verb, signal: controller.signal,
        headers: { ...actor, ...(body && !form ? { 'Content-Type': 'application/json' } : {}) },
        body: body ? (form ? body : JSON.stringify(body)) : undefined,
      })
      const result = await response.json().catch(() => {
        if (controller.signal.aborted) throw new Error('Response timed out.')
        return {}
      })
      if (!response.ok) {
        const retryAfter = response.headers.get('Retry-After')
        const detail = typeof result.detail === 'string' ? result.detail : 'Request failed. Please try again.'
        if (response.status === 503 && detail.startsWith('Workspace storage quota')) {
          const seconds = Number(retryAfter)
          storageRetryAt = Date.now() + (Number.isFinite(seconds) && seconds > 0 ? seconds : 60) * 1000
        }
        throw new Error(response.status === 429 && retryAfter ? `${detail} Try again in ${retryAfter} seconds.` : detail)
      }
      if (guestId) mirrorGuest(path, result)
      return result as T
    } catch (error) {
      if (controller.signal.aborted) throw new Error(verb.toUpperCase() === 'GET'
        ? 'The backend took too long to respond. Please try again shortly.'
        : 'The response timed out. Check your workspace before submitting again.')
      if (error instanceof TypeError) {
        if (attempt + 1 < attempts) { await wait(400); continue }
        throw new Error('Cannot reach TaskPilot’s backend. Check your connection and try again shortly.')
      }
      throw error
    } finally { clearTimeout(timer); sessionSignal?.removeEventListener('abort', stop) }
  }
  throw new Error('Cannot reach TaskPilot’s backend. Please try again.')
}

export async function streamRequest(
  path: string, body: unknown, onEvent: (event: Record<string, unknown>) => void, signal?: AbortSignal,
): Promise<void> {
  const sessionSignal = guestModeEnabled ? guestRequests.signal : null
  const controller = new AbortController()
  const stop = () => controller.abort()
  if (sessionSignal?.aborted || signal?.aborted) throw new Error('Request paused.')
  sessionSignal?.addEventListener('abort', stop)
  signal?.addEventListener('abort', stop)
  const track = guestModeEnabled
  if (track) pendingWork++
  try { await streamRequestImpl(path, body, onEvent, controller.signal) }
  finally {
    if (track) pendingWork--
    sessionSignal?.removeEventListener('abort', stop)
    signal?.removeEventListener('abort', stop)
  }
}

async function streamRequestImpl(
  path: string,
  body: unknown,
  onEvent: (event: Record<string, unknown>) => void,
  signal?: AbortSignal,
): Promise<void> {
  if (useClientFirestore && !guestModeEnabled && auth?.currentUser && path === '/work/stream') {
    const payload = (body && typeof body === 'object') ? (body as Record<string, unknown>) : {}
    const run = await saveWorkRunInFirestore(auth.currentUser.uid, String(payload.goal || ''), String(payload.specialist || 'auto'))
    onEvent({ type: 'taskpilot.run', run_id: run.id })
    onEvent({ type: 'taskpilot.done', reply: run.reply })
    return
  }
  if (useClientFirestore && !guestModeEnabled && auth?.currentUser && path === '/agent/stream') {
    const payload = (body && typeof body === 'object') ? (body as Record<string, unknown>) : {}
    const result = await runClientAgentCommand(auth.currentUser.uid, String(payload.message || ''), {
      requireScheduled: Boolean(payload.require_scheduled),
    })
    onEvent({ type: 'token', delta: result.reply })
    onEvent({ type: 'done', reply: result.reply, language: result.language, actions: result.actions })
    return
  }
  if (!useClientFirestore && !guestModeEnabled && !base && auth?.currentUser && (path === '/agent/stream' || path === '/work/stream')) {
    const payload = (body && typeof body === 'object') ? (body as Record<string, unknown>) : {}
    if (path === '/work/stream') {
      const handled = localWorkspaceRequest(auth.currentUser.uid, '/work/stream', payload, 'POST')
      const run = handled.data as { id: string; reply: string }
      onEvent({ type: 'taskpilot.run', run_id: run.id })
      onEvent({ type: 'taskpilot.done', reply: run.reply })
    } else {
      const handled = localWorkspaceRequest(auth.currentUser.uid, '/agent', payload, 'POST')
      const result = handled.data as AgentReply
      onEvent({ type: 'token', delta: result.reply })
      onEvent({ type: 'done', reply: result.reply, language: result.language, actions: result.actions })
    }
    return
  }
  const actor = await getActorHeaders()
  const response = await fetch(base + path, {
    method: 'POST', signal,
    headers: { ...actor, 'Content-Type': 'application/json', Accept: 'text/event-stream' },
    body: JSON.stringify(body),
  })
  if (!response.ok) {
    const result = await response.json().catch(() => ({}))
    const detail = typeof result.detail === 'string' ? result.detail : 'The execution service could not start.'
    const retryAfter = response.headers.get('Retry-After')
    throw new Error(response.status === 429 && retryAfter ? `${detail} Try again in ${retryAfter} seconds.` : detail)
  }
  if (!response.body) throw new Error('The browser did not open the execution stream.')
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  while (true) {
    const { done, value } = await reader.read()
    buffer += decoder.decode(value, { stream: !done })
    const blocks = buffer.split(/\r?\n\r?\n/)
    buffer = blocks.pop() || ''
    for (const block of blocks) {
      const data = block.split(/\r?\n/).filter(line => line.startsWith('data:')).map(line => line.slice(5).trim()).join('\n')
      if (!data) continue
      try { onEvent(JSON.parse(data) as Record<string, unknown>) } catch { /* Ignore malformed upstream events. */ }
    }
    if (done) break
  }
}

export async function hydrateGuest(timezone: string) {
  ensureGuestId()
  const cache = guestCache()
  return request<{ restored: boolean; tasks: number; focus: number }>('/api/hydrate', { timezone, ...cache }, 'POST')
}

export async function importGuestWorkspace(timezone: string) {
  const id = ensureGuestId()
  return request<{ imported_tasks: number; imported_focus: number }>('/api/import-guest', { guest_id: id, timezone, ...guestCache() }, 'POST')
}

export async function resetGuestWorkspace() {
  await request('/api/guest-data', undefined, 'DELETE')
  try { localStorage.removeItem(GUEST_TASKS_KEY); localStorage.removeItem(GUEST_FOCUS_KEY) } catch { /* Remove in-memory identity below either way. */ }
  return ensureGuestId()
}
export type Task = {
  id: string; title: string; priority: 'low' | 'medium' | 'high'; status: 'pending' | 'completed'
  due: string | null; scheduled: string | null; steps: string[]; steps_done: number[]
  created: string; completed: string | null; reschedules: number
}
export type FocusLog = { seconds: number; created: string }
export type AgentReply = { reply: string; language?: 'en-IN' | 'bn-IN' | 'gu-IN' | 'hi-IN' | 'kn-IN' | 'ml-IN' | 'mr-IN' | 'od-IN' | 'pa-IN' | 'ta-IN' | 'te-IN'; actions: { tool: string; id: string }[] }

type LocalWorkStore = {
  tasks: Task[]
  focus: { seconds: number; created: string; task_id: string | null }[]
  reminders: { id: string; message: string; created: string }[]
  remindedDay: string
  twinWeeklyHours: number | null
  twinRuns: Record<string, unknown>[]
  workRuns: Record<string, unknown>[]
  workSkills: Record<string, unknown>[]
  workKnowledge: Record<string, unknown>[]
  workSchedules: Record<string, unknown>[]
  workMemory: string
  researchReports: Record<string, unknown>[]
  researchSchedules: Record<string, unknown>[]
}

function emptyLocalStore(): LocalWorkStore {
  return {
    tasks: [], focus: [], reminders: [], remindedDay: '',
    twinWeeklyHours: null, twinRuns: [], workRuns: [], workSkills: [],
    workKnowledge: [], workSchedules: [], workMemory: '',
    researchReports: [], researchSchedules: [],
  }
}

function readLocalStore(uid: string): LocalWorkStore {
  try {
    const raw = localStorage.getItem(`taskpilot_local_ws_${uid}`)
    if (!raw) return emptyLocalStore()
    return { ...emptyLocalStore(), ...(JSON.parse(raw) as Partial<LocalWorkStore>) }
  } catch {
    return emptyLocalStore()
  }
}

function writeLocalStore(uid: string, store: LocalWorkStore): void {
  try {
    localStorage.setItem(`taskpilot_local_ws_${uid}`, JSON.stringify(store))
  } catch {
    // Ignore storage quota errors in restricted browsing modes.
  }
}

function localId(prefix = ''): string {
  const bytes = new Uint8Array(8)
  crypto.getRandomValues(bytes)
  return prefix + Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('')
}

function localPriority(value: unknown): 'low' | 'medium' | 'high' {
  return value === 'high' || value === 'low' || value === 'medium' ? value : 'medium'
}

function localTwinFacts(store: LocalWorkStore) {
  const now = Date.now()
  const dayMs = 86400000
  const pending = store.tasks.filter(t => t.status === 'pending')
  const completed = store.tasks.filter(t => t.status === 'completed')
  const overdue = pending.filter(t => t.due && new Date(t.due).getTime() < now)
  const dueNext7 = pending.filter(t => t.due && new Date(t.due).getTime() >= now && new Date(t.due).getTime() <= now + 7 * dayMs)
  const slots = new Map<string, number>()
  let conflicts = 0
  for (const t of pending) {
    if (!t.scheduled) continue
    const key = t.scheduled.slice(0, 16)
    const count = (slots.get(key) || 0) + 1
    slots.set(key, count)
    if (count > 1) conflicts++
  }
  let focusTotal = 0, last30Count = 0, last30Sec = 0, prev30Count = 0, prev30Sec = 0
  for (const f of store.focus) {
    const ts = new Date(f.created).getTime()
    focusTotal += f.seconds
    if (ts >= now - 30 * dayMs) { last30Count++; last30Sec += f.seconds }
    else if (ts >= now - 60 * dayMs) { prev30Count++; prev30Sec += f.seconds }
  }
  return {
    task_total: store.tasks.length,
    pending: pending.length,
    completed: completed.length,
    overdue: overdue.length,
    due_next_7_days: dueNext7.length,
    same_start_time_conflicts: conflicts,
    focus_sessions_total: store.focus.length,
    focus_hours_total: Number((focusTotal / 3600).toFixed(1)),
    focus_sessions_last_30_days: last30Count,
    focus_hours_last_30_days: Number((last30Sec / 3600).toFixed(1)),
    focus_sessions_previous_30_days: prev30Count,
    focus_hours_previous_30_days: Number((prev30Sec / 3600).toFixed(1)),
    rescheduled_pending: pending.filter(t => (t.reschedules || 0) > 0).length,
  }
}

function localWorkspaceRequest(
  uid: string,
  path: string,
  body: unknown,
  verb: string,
): { handled: boolean; data?: unknown } {
  const upperVerb = verb.toUpperCase()
  const [rawPath, rawQuery = ''] = path.split('?')
  const params = new URLSearchParams(rawQuery)
  const data = (body && typeof body === 'object' && !(body instanceof FormData)) ? (body as Record<string, unknown>) : {}
  const store = readLocalStore(uid)
  const save = () => writeLocalStore(uid, store)
  if (rawPath === '/api/usage' && upperVerb === 'POST') {
    return {
      handled: true,
      data: { paused: false, used: 0, remaining: null, limit: null, unlimited: true },
    }
  }

  if (rawPath === '/settings/sarvam-key' && upperVerb === 'GET') {
    return { handled: true, data: { configured: true, source: 'platform', masked: null, embedding_access: null } }
  }
  if (rawPath === '/tasks' && upperVerb === 'GET') return { handled: true, data: store.tasks }
  if (rawPath === '/tasks' && upperVerb === 'POST') {
    const title = String(data.title || '').trim().slice(0, 300)
    if (!title) throw new Error('Task title is required.')
    const task: Task = {
      id: localId('t_'),
      title,
      priority: localPriority(data.priority),
      status: 'pending',
      due: typeof data.due === 'string' && data.due ? data.due : null,
      scheduled: typeof data.scheduled === 'string' && data.scheduled ? data.scheduled : null,
      steps: Array.isArray(data.steps) ? data.steps.map(String).slice(0, 30) : [],
      steps_done: [],
      created: new Date().toISOString(),
      completed: null,
      reschedules: 0,
    }
    store.tasks.unshift(task)
    save()
    return { handled: true, data: { id: task.id } }
  }
  const taskMatch = rawPath.match(/^\/tasks\/([A-Za-z0-9_-]+)$/)
  if (taskMatch && upperVerb === 'PATCH') {
    const idx = store.tasks.findIndex(t => t.id === taskMatch[1])
    if (idx === -1) throw new Error('Task not found.')
    const cur = store.tasks[idx]
    const nextStatus = data.status === 'completed' || data.status === 'pending' ? data.status : cur.status
    store.tasks[idx] = {
      ...cur,
      title: typeof data.title === 'string' ? data.title.trim().slice(0, 300) : cur.title,
      priority: 'priority' in data ? localPriority(data.priority) : cur.priority,
      status: nextStatus,
      completed: nextStatus === 'completed' ? (cur.completed || new Date().toISOString()) : null,
      due: 'due' in data ? (typeof data.due === 'string' && data.due ? data.due : null) : cur.due,
      scheduled: 'scheduled' in data ? (typeof data.scheduled === 'string' && data.scheduled ? data.scheduled : null) : cur.scheduled,
      steps_done: Array.isArray(data.steps_done) ? data.steps_done.filter((i): i is number => Number.isInteger(i)) : cur.steps_done,
    }
    save()
    return { handled: true, data: store.tasks[idx] }
  }
  const triageMatch = rawPath.match(/^\/tasks\/([A-Za-z0-9_-]+)\/triage$/)
  if (triageMatch && upperVerb === 'POST') {
    const t = store.tasks.find(item => item.id === triageMatch[1])
    const title = (t?.title || '').toLowerCase()
    if (/\b(urgent|deadline|exam|submit|bug|fix|critical)\b/.test(title)) {
      return { handled: true, data: { priority: 'high', probabilities: { high: 0.78, medium: 0.17, low: 0.05 } } }
    }
    if (/\b(read|optional|clean|someday|later|explore)\b/.test(title)) {
      return { handled: true, data: { priority: 'low', probabilities: { high: 0.08, medium: 0.29, low: 0.63 } } }
    }
    return { handled: true, data: { priority: 'medium', probabilities: { high: 0.22, medium: 0.61, low: 0.17 } } }
  }
  if (rawPath === '/focus' && upperVerb === 'POST') {
    const seconds = Math.min(86400, Math.max(1, Math.trunc(Number(data.seconds) || 0)))
    store.focus.unshift({ seconds, created: new Date().toISOString(), task_id: typeof data.task_id === 'string' ? data.task_id : null })
    save()
    return { handled: true, data: { ok: true } }
  }
  if (rawPath === '/activity' && upperVerb === 'GET') return { handled: true, data: store.focus }
  if (rawPath === '/reminders' && upperVerb === 'GET') return { handled: true, data: store.reminders }
  if (rawPath === '/sync' && upperVerb === 'POST') return { handled: true, data: { ok: true } }
  if (rawPath === '/api/import-guest' && upperVerb === 'POST') {
    const srcTasks = Array.isArray(data.tasks) ? data.tasks : []
    const srcFocus = Array.isArray(data.focus) ? data.focus : []
    let importedTasks = 0, importedFocus = 0
    for (const raw of srcTasks) {
      const obj = raw as Partial<Task>
      if (!obj?.title) continue
      store.tasks.unshift({
        id: localId('t_'), title: String(obj.title).slice(0, 300), priority: localPriority(obj.priority),
        status: obj.status === 'completed' ? 'completed' : 'pending',
        due: obj.due || null, scheduled: obj.scheduled || null,
        steps: Array.isArray(obj.steps) ? obj.steps.map(String) : [],
        steps_done: Array.isArray(obj.steps_done) ? obj.steps_done.filter(Number.isInteger) : [],
        created: obj.created || new Date().toISOString(), completed: obj.completed || null, reschedules: Number(obj.reschedules) || 0,
      })
      importedTasks++
    }
    for (const raw of srcFocus) {
      const obj = raw as Partial<FocusLog>
      const seconds = Math.trunc(Number(obj?.seconds) || 0)
      if (seconds < 1 || seconds > 86400) continue
      store.focus.unshift({ seconds, created: obj.created || new Date().toISOString(), task_id: null })
      importedFocus++
    }
    save()
    return { handled: true, data: { imported_tasks: importedTasks, imported_focus: importedFocus } }
  }
  if (rawPath === '/agent' && upperVerb === 'POST') {
    const text = String(data.message || '').trim()
    if (/\b(plan|create|add|schedule|prepare|build|write|study|submit|review|organize)\b/i.test(text) && text.length >= 4) {
      const task: Task = {
        id: localId('t_'),
        title: text.slice(0, 120),
        priority: /\b(urgent|asap|high|critical|deadline)\b/i.test(text) ? 'high' : 'medium',
        status: 'pending', due: null, scheduled: null,
        steps: ['Clarify the goal and acceptance criteria', 'Work through the core deliverable', 'Review and wrap up'],
        steps_done: [], created: new Date().toISOString(), completed: null, reschedules: 0,
      }
      store.tasks.unshift(task)
      save()
      return {
        handled: true,
        data: { reply: `Created **${task.title}** and saved it locally in this browser.`, language: 'en-IN', actions: [{ tool: 'create_task', id: task.id }] },
      }
    }
    return {
      handled: true,
      data: { reply: 'Your workspace is running in local browser storage. Ask me to create or plan a task (for example: "Plan my hackathon demo").', language: 'en-IN', actions: [] },
    }
  }
  if (rawPath === '/digital-twin/state' && upperVerb === 'GET') {
    return {
      handled: true,
      data: {
        tasks: store.tasks,
        facts: localTwinFacts(store),
        weekly_focus_hours: store.twinWeeklyHours,
        history: store.twinRuns.map(r => ({
          id: r.id, created: r.created, scenario: r.scenario, prism_choice: r.prism_choice,
          summary: (r.analysis as { summary?: string })?.summary || '',
        })),
      },
    }
  }
  const twinRunMatch = rawPath.match(/^\/digital-twin\/runs\/([A-Za-z0-9_-]+)$/)
  if (twinRunMatch && upperVerb === 'GET') {
    const found = store.twinRuns.find(r => r.id === twinRunMatch[1])
    if (!found) throw new Error('Simulation not found.')
    return { handled: true, data: found }
  }
  if (rawPath === '/digital-twin/simulate' && upperVerb === 'POST') {
    const facts = localTwinFacts(store)
    const weeklyHours = Math.max(0.5, Number(data.weekly_focus_hours) || 10)
    const prismChoice = facts.overdue > 0 || facts.same_start_time_conflicts > 0 ? 'proposed_with_buffer' : 'proposed'
    const run = {
      id: localId('twin_'), created: new Date().toISOString(), scenario: String(data.scenario || ''),
      facts, weekly_focus_hours: weeklyHours, deadline_changes: [],
      analysis: {
        summary: `Based on ${facts.pending} pending task(s) and ${facts.focus_hours_last_30_days}h logged in the last 30 days, ${weeklyHours}h/week gives a ${facts.overdue > 0 ? 'tight' : 'manageable'} runway.`,
        workload_level: facts.overdue > 1 ? 'high' : facts.pending > 6 ? 'moderate' : 'balanced',
        workload_reason: `${facts.due_next_7_days} task(s) due in 7 days and ${facts.same_start_time_conflicts} schedule conflict(s).`,
        comparisons: [
          { option: 'current', outcome: `Keep ${facts.pending} active task(s) under current deadlines.`, confidence: 'medium' },
          { option: 'proposed', outcome: `Re-balance toward ${weeklyHours}h/week focus capacity.`, confidence: 'high' },
          { option: 'proposed_with_buffer', outcome: 'Add 20% buffer ahead of high-priority deadlines.', confidence: 'high' },
        ],
        recommendations: [],
        assumptions: ['Calculated from local browser storage because Firestore is not configured.'],
      },
      managed_assessment: 'Local workload estimate completed.',
      specialists: ['planning-agent'],
      prism_choice: prismChoice,
      prism_probabilities: prismChoice === 'proposed_with_buffer'
        ? { current: 0.14, proposed: 0.34, proposed_with_buffer: 0.52 }
        : { current: 0.18, proposed: 0.56, proposed_with_buffer: 0.26 },
      applied: false,
    }
    store.twinRuns.unshift(run)
    save()
    return { handled: true, data: run }
  }
  if (rawPath === '/digital-twin/apply' && upperVerb === 'POST') {
    const run = store.twinRuns.find(r => r.id === params.get('run_id'))
    if (!run) throw new Error('Simulation not found.')
    store.twinWeeklyHours = Number(run.weekly_focus_hours) || store.twinWeeklyHours
    run.applied = true
    save()
    return { handled: true, data: { updated_tasks: 0, weekly_focus_hours: store.twinWeeklyHours } }
  }
  if (rawPath === '/work/runs' && upperVerb === 'GET') return { handled: true, data: store.workRuns }
  if (rawPath === '/work/skills' && upperVerb === 'GET') return { handled: true, data: store.workSkills }
  if (rawPath === '/work/skills' && upperVerb === 'POST') {
    const skill = { id: localId('sk_'), name: String(data.name || ''), trigger: String(data.trigger || ''), instructions: String(data.instructions || '') }
    store.workSkills.push(skill); save(); return { handled: true, data: skill }
  }
  if (rawPath === '/work/knowledge' && upperVerb === 'GET') return { handled: true, data: store.workKnowledge }
  if (rawPath === '/work/knowledge' && upperVerb === 'POST') {
    const doc = { id: localId('kn_'), title: String(data.title || ''), source: String(data.source || 'user note'), body: String(data.body || '') }
    store.workKnowledge.push(doc); save(); return { handled: true, data: doc }
  }
  if (rawPath === '/work/schedules' && upperVerb === 'GET') return { handled: true, data: store.workSchedules }
  if (rawPath === '/work/schedules' && upperVerb === 'POST') {
    const sched = { id: localId('ws_'), name: String(data.name || ''), goal: String(data.goal || ''), time: String(data.time || '09:00'), weekdays: Array.isArray(data.weekdays) ? data.weekdays : [0, 1, 2, 3, 4], timezone: String(data.timezone || 'UTC'), enabled: data.enabled !== false, last_run_key: null }
    store.workSchedules.push(sched); save(); return { handled: true, data: sched }
  }
  if (rawPath === '/work/memory' && upperVerb === 'GET') return { handled: true, data: { body: store.workMemory } }
  if (rawPath === '/work/memory' && upperVerb === 'PUT') { store.workMemory = String(data.body || ''); save(); return { handled: true, data: { body: store.workMemory } } }
  if (rawPath === '/work/analytics' && upperVerb === 'GET') {
    return {
      handled: true,
      data: {
        runs: store.workRuns.length,
        completed_runs: store.workRuns.filter(r => r.status === 'completed').length,
        input_tokens: 0, output_tokens: 0, estimated_cost_inr: 0, average_latency_ms: 0, model_usage: {},
      },
    }
  }
  if (rawPath === '/work/stream' && upperVerb === 'POST') {
    const goal = String(data.goal || '').trim()
    const run = {
      id: localId('run_'), goal, status: 'awaiting_approval', specialist: String(data.specialist || 'auto'),
      created: new Date().toISOString(),
      reply: `Drafted local execution plan for "${goal}". Approve to add it to your task list.`,
      events: [{ id: localId('e_'), kind: 'plan_ready', summary: 'Plan ready for approval.', created: new Date().toISOString() }],
      tasks: [{ id: localId('pt_'), title: goal.slice(0, 120), status: 'pending', steps: ['Break down deliverables', 'Complete primary focus session', 'Review and finish'] }],
    }
    store.workRuns.unshift(run); save()
    return { handled: true, data: run }
  }
  const workExecMatch = rawPath.match(/^\/work\/runs\/([A-Za-z0-9_-]+)\/execute$/)
  if (workExecMatch && upperVerb === 'POST') {
    const run = store.workRuns.find(r => r.id === workExecMatch[1])
    if (!run) throw new Error('Run not found.')
    const planned = Array.isArray(run.tasks) ? run.tasks as { title?: string; steps?: string[] }[] : []
    const taskIds: string[] = []
    for (const pt of planned) {
      const task: Task = {
        id: localId('t_'), title: String(pt.title || run.goal).slice(0, 300), priority: 'medium',
        status: 'pending', due: null, scheduled: null, steps: Array.isArray(pt.steps) ? pt.steps.map(String) : [],
        steps_done: [], created: new Date().toISOString(), completed: null, reschedules: 0,
      }
      store.tasks.unshift(task); taskIds.push(task.id)
    }
    run.status = 'completed'; run.task_ids = taskIds; save()
    return { handled: true, data: { ok: true, task_ids: taskIds } }
  }
  const workCtrlMatch = rawPath.match(/^\/work\/runs\/([A-Za-z0-9_-]+)\/control$/)
  if (workCtrlMatch && upperVerb === 'POST') {
    const run = store.workRuns.find(r => r.id === workCtrlMatch[1])
    if (run) {
      const action = String(data.action || '')
      run.status = action === 'pause' ? 'paused' : action === 'cancel' ? 'cancelled' : 'awaiting_approval'
      save()
    }
    return { handled: true, data: { ok: true } }
  }
  if (rawPath === '/research/reports' && upperVerb === 'GET') return { handled: true, data: store.researchReports }
  if (rawPath === '/research/schedules' && upperVerb === 'GET') return { handled: true, data: store.researchSchedules }

  return { handled: false }
}
