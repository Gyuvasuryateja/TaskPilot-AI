import { initializeApp } from 'firebase/app'
import { getAuth } from 'firebase/auth'

const env = import.meta.env
export const configured = Boolean(env.VITE_FIREBASE_API_KEY && env.VITE_FIREBASE_PROJECT_ID && env.VITE_FIREBASE_AUTH_DOMAIN)
export const auth = configured ? getAuth(initializeApp({
  apiKey: env.VITE_FIREBASE_API_KEY,
  authDomain: env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: env.VITE_FIREBASE_PROJECT_ID,
  appId: env.VITE_FIREBASE_APP_ID,
})) : null
const base = (env.VITE_API_URL || (env.DEV ? 'http://localhost:8000' : '')).replace(/\/$/, '')
export const apiBase = base
export const voiceAgentProxyBase = `${base}/voice-agent/`
const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

export async function request<T>(path: string, body?: unknown, method?: string): Promise<T> {
  if (!base) throw new Error('The backend URL is not configured. Please contact the app owner.')
  let token: string | undefined
  try { token = await auth?.currentUser?.getIdToken() }
  catch { throw new Error('Could not refresh your sign-in. Check your connection and sign in again.') }
  if (!token) throw new Error('Please sign in first.')
  const form = body instanceof FormData
  const verb = method || (body ? 'POST' : 'GET')
  const attempts = verb.toUpperCase() === 'GET' ? 2 : 1
  for (let attempt = 0; attempt < attempts; attempt++) {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 120000)
    try {
      const response = await fetch(base + path, {
        method: verb, signal: controller.signal,
        headers: { Authorization: 'Bearer ' + token, ...(body && !form ? { 'Content-Type': 'application/json' } : {}) },
        body: body ? (form ? body : JSON.stringify(body)) : undefined,
      })
      const result = await response.json().catch(() => {
        if (controller.signal.aborted) throw new Error('Response timed out.')
        return {}
      })
      if (!response.ok) throw new Error(typeof result.detail === 'string' ? result.detail : 'Request failed. Please try again.')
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
    } finally { clearTimeout(timer) }
  }
  throw new Error('Cannot reach TaskPilot’s backend. Please try again.')
}

export async function streamRequest(
  path: string,
  body: unknown,
  onEvent: (event: Record<string, unknown>) => void,
  signal?: AbortSignal,
): Promise<void> {
  if (!base) throw new Error('The backend URL is not configured. Please contact the app owner.')
  const token = await auth?.currentUser?.getIdToken()
  if (!token) throw new Error('Please sign in first.')
  const response = await fetch(base + path, {
    method: 'POST', signal,
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json', Accept: 'text/event-stream' },
    body: JSON.stringify(body),
  })
  if (!response.ok) {
    const result = await response.json().catch(() => ({}))
    throw new Error(typeof result.detail === 'string' ? result.detail : 'The execution service could not start.')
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
export type Task = {
  id: string; title: string; priority: 'low' | 'medium' | 'high'; status: 'pending' | 'completed'
  due: string | null; scheduled: string | null; steps: string[]; steps_done: number[]
  created: string; completed: string | null; reschedules: number
}
export type FocusLog = { seconds: number; created: string }
export type AgentReply = { reply: string; language?: 'en-IN' | 'bn-IN' | 'gu-IN' | 'hi-IN' | 'kn-IN' | 'ml-IN' | 'mr-IN' | 'od-IN' | 'pa-IN' | 'ta-IN' | 'te-IN'; actions: { tool: string; id: string }[] }
