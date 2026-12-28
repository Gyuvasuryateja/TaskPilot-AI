import { auth, createTaskInFirestore, firebaseConfigured, firebaseUsageUrl, firestoreRequest, saveWorkRunInFirestore, useClientFirestore } from './firebase'
export { auth, firebaseUsageUrl }

const env = import.meta.env
export const configured = firebaseConfigured
const base = (env.VITE_API_URL || '').replace(/\/$/, '')
export const apiBase = base
export const voiceAgentProxyBase = `${base}/voice-agent/`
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
export function setUserWorkspace() { guestModeEnabled = false; storageRetryAt = 0 }
export function setLocalSession(token: string) { localSessionToken = token; guestModeEnabled = false }
export function clearLocalSession() { localSessionToken = ''; guestModeEnabled = false }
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

export async function request<T>(path: string, body?: unknown, method?: string, timeoutMs = 120000): Promise<T> {
  const track = guestModeEnabled && path !== '/api/guest-usage'
  if (track) pendingWork++
  try { return await requestImpl<T>(path, body, method, timeoutMs) }
  finally { if (track) pendingWork-- }
}

async function requestImpl<T>(path: string, body?: unknown, method?: string, timeoutMs = 120000): Promise<T> {
  const form = body instanceof FormData
  const verb = method || (body ? 'POST' : 'GET')
  if (useClientFirestore && !guestModeEnabled && auth?.currentUser) {
    const handled = await firestoreRequest(path, body, verb)
    if (handled.handled) return handled.data as T
  }
  const actor = await getActorHeaders()
  if (!guestModeEnabled && Date.now() < storageRetryAt) throw new Error(storageWaitMessage())
  const attempts = verb.toUpperCase() === 'GET' ? 2 : 1
  for (let attempt = 0; attempt < attempts; attempt++) {
    const controller = new AbortController()
    const guestSignal = guestModeEnabled ? guestRequests.signal : null
    const stop = () => controller.abort()
    if (guestSignal?.aborted) throw new Error('Guest access is paused.')
    guestSignal?.addEventListener('abort', stop)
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
        if (attempt + 1 < attempts) { await wait(1200); continue }
        throw new Error('Cannot reach TaskPilot’s backend. Check your connection and try again shortly.')
      }
      throw error
    } finally { clearTimeout(timer); guestSignal?.removeEventListener('abort', stop) }
  }
  throw new Error('Cannot reach TaskPilot’s backend. Please try again.')
}

export async function streamRequest(
  path: string, body: unknown, onEvent: (event: Record<string, unknown>) => void, signal?: AbortSignal,
): Promise<void> {
  const guestSignal = guestModeEnabled ? guestRequests.signal : null
  const controller = new AbortController()
  const stop = () => controller.abort()
  if (guestSignal?.aborted || signal?.aborted) throw new Error('Request paused.')
  guestSignal?.addEventListener('abort', stop)
  signal?.addEventListener('abort', stop)
  const track = guestModeEnabled
  if (track) pendingWork++
  try { await streamRequestImpl(path, body, onEvent, controller.signal) }
  finally {
    if (track) pendingWork--
    guestSignal?.removeEventListener('abort', stop)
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
    const message = String(payload.message || '').trim()
    const wantsCreate = /\b(plan|create|add|schedule|prepare|build|write|study|submit|finish|review|organize)\b/i.test(message)
    if (wantsCreate && message.length >= 4) {
      const priority = /\b(urgent|asap|high|critical|important|exam|deadline)\b/i.test(message)
        ? 'high'
        : /\b(low|later|optional|someday)\b/i.test(message) ? 'low' : 'medium'
      const cleanTitle = message
        .replace(/^(please\s+)?(plan|create|add|schedule)\s+(a\s+task\s+(to|for)\s+|my\s+)?/i, '')
        .replace(/[.!?]+$/, '')
        .trim()
        .slice(0, 120) || message.slice(0, 120)
      const steps = [
        'Clarify the goal and acceptance criteria',
        'Work through the core deliverable in a focused block',
        'Review progress and wrap up remaining details',
      ]
      let scheduled: string | null = null
      let due: string | null = null
      if (/\btomorrow\b/i.test(message)) {
        const slot = new Date(Date.now() + 86400000); slot.setHours(10, 0, 0, 0); scheduled = slot.toISOString()
        const d = new Date(Date.now() + 86400000); d.setHours(23, 59, 0, 0); due = d.toISOString()
      } else if (/\bfriday\b/i.test(message)) {
        const d = new Date(); const delta = (5 - d.getDay() + 7) % 7 || 7; d.setDate(d.getDate() + delta); d.setHours(23, 59, 0, 0); due = d.toISOString()
      }
      const created = await createTaskInFirestore(auth.currentUser.uid, { title: cleanTitle, priority, due, scheduled, steps })
      const reply = [
        `Created **${cleanTitle}** (${priority} priority) and saved it to Firebase.`,
        scheduled ? `Scheduled a focus slot for **${new Date(scheduled).toLocaleString()}**.` : '',
        due ? `Due **${new Date(due).toLocaleDateString()}**.` : '',
        '',
        'Added steps:',
        ...steps.map(s => `- ${s}`),
      ].filter(Boolean).join('\n')
      onEvent({ type: 'token', delta: reply })
      onEvent({ type: 'done', reply, language: 'en-IN', actions: [{ tool: 'create_task', id: created.id }] })
      return
    }
    const reply = 'Your Firebase workspace is connected. Ask me to plan or create a task (for example: "Plan my hackathon submission for Friday") and I will save it directly to Firestore.'
    onEvent({ type: 'token', delta: reply })
    onEvent({ type: 'done', reply, language: 'en-IN', actions: [] })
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
