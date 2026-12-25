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
const base = (env.VITE_API_URL || 'http://localhost:8000').replace(/\/$/, '')
export async function request<T>(path: string, body?: unknown, method?: string): Promise<T> {
  const token = await auth?.currentUser?.getIdToken()
  if (!token) throw new Error('Please sign in first.')
  const form = body instanceof FormData
  const response = await fetch(base + path, {
    method: method || (body ? 'POST' : 'GET'),
    headers: { Authorization: 'Bearer ' + token, ...(body && !form ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? (form ? body : JSON.stringify(body)) : undefined,
  })
  const result = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(typeof result.detail === 'string' ? result.detail : 'Request failed. Please try again.')
  return result as T
}
export type Task = {
  id: string; title: string; priority: 'low' | 'medium' | 'high'; status: 'pending' | 'completed'
  due: string | null; scheduled: string | null; steps: string[]; steps_done: number[]
  created: string; completed: string | null; reschedules: number
}
export type FocusLog = { seconds: number; created: string }
export type AgentReply = { reply: string; language?: 'en-IN' | 'bn-IN' | 'gu-IN' | 'hi-IN' | 'kn-IN' | 'ml-IN' | 'mr-IN' | 'od-IN' | 'pa-IN' | 'ta-IN' | 'te-IN'; actions: { tool: string; id: string }[] }
