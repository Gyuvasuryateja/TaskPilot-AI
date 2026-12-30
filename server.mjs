import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import express from 'express'

const rootDir = path.dirname(fileURLToPath(import.meta.url))
const frontendDir = path.join(rootDir, 'frontend')
const distDir = path.join(frontendDir, 'dist')
const PORT = Number(process.env.PORT) || 3000
const isProd = process.env.NODE_ENV === 'production' && fs.existsSync(path.join(distDir, 'index.html'))

const SARVAM_VOICE_APP = {
  orgId: process.env.SARVAM_VOICE_AGENT_ORG_ID || '01a2a7e5-dd83-7367-8c42-d9c358224923',
  workspaceId: process.env.SARVAM_VOICE_AGENT_WORKSPACE_ID || '01a2a7e5-dd88-7257-91ea-1bc1fc391f07',
  appId: process.env.SARVAM_VOICE_AGENT_APP_ID || 'Conversatio-8bd4cb55-be30',
}
const SARVAM_MANAGED_AGENT_ID = process.env.SARVAM_MANAGED_AGENT_ID || '01MAS94PTKQYX460ASQ9VFKM4N'

const SESSION_LIMIT_SECONDS = 10 * 60
const GUEST_TRIAL_SECONDS = SESSION_LIMIT_SECONDS
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000

// In-memory store (ephemeral runtime migration from FastAPI + Firestore/SQLite)
const localAccounts = new Map() // username -> { uid, salt: Buffer, digest: Buffer, created }
const localSessions = new Map() // token -> { uid, expiresAt }
const guestUsage = new Map() // actorId -> seconds (guests and local signed-in users)
const connectorKeys = new Map() // hash -> uid
const workspaces = new Map() // uid -> workspace state

function nowIso() {
  return new Date().toISOString()
}

function makeId(prefix = '') {
  return prefix + crypto.randomBytes(12).toString('hex')
}

function hashKey(value) {
  return crypto.createHash('sha256').update(value).digest('hex')
}

function getWorkspace(uid) {
  if (!workspaces.has(uid)) {
    workspaces.set(uid, {
      uid,
      timezone: 'UTC',
      tasks: [],
      focus: [],
      reminders: [],
      remindedDay: '',
      sarvamKey: null, // { masked, configured }
      twinWeeklyHours: null,
      twinRuns: [],
      workRuns: [],
      workSkills: [],
      workKnowledge: [],
      workSchedules: [],
      workMemory: '',
      researchReports: [],
      researchSchedules: [],
      connectorKeyHash: null,
    })
  }
  return workspaces.get(uid)
}

function resolveActor(req) {
  const guestId = String(req.headers['x-guest-id'] || '').trim()
  if (/^[a-f0-9-]{16,64}$/i.test(guestId)) {
    return { uid: `guest_${guestId.toLowerCase()}`, kind: 'guest', guestId: guestId.toLowerCase() }
  }
  const authHeader = String(req.headers.authorization || '')
  if (authHeader.startsWith('Bearer ')) {
    const token = authHeader.slice(7).trim()
    const session = localSessions.get(token)
    if (session) {
      if (Date.now() > session.expiresAt) {
        localSessions.delete(token)
      } else {
        return { uid: session.uid, kind: 'local', token }
      }
    }
  }
  return null
}

function usageKey(actor) {
  return actor?.kind === 'guest' ? actor.guestId : actor?.uid || ''
}

function isActorExpired(actor) {
  return actor?.kind === 'guest' && (guestUsage.get(actor.guestId) || 0) >= SESSION_LIMIT_SECONDS
}

function isGuestExpired(actor) {
  return isActorExpired(actor)
}

function expiredMessage() {
  return 'Guest trial has ended. Sign in with Google to continue.'
}

function requireActor(req, res, next) {
  const actor = resolveActor(req)
  if (!actor) {
    return res.status(401).json({ detail: 'Open a guest workspace or sign in first.' })
  }
  if (isActorExpired(actor) && req.path !== '/api/usage' && req.path !== '/api/guest-usage' && req.path !== '/api/guest-data') {
    return res.status(403).json({ detail: expiredMessage() })
  }
  req.actor = actor
  next()
}

function requireSignedIn(req, res, next) {
  const actor = resolveActor(req)
  if (!actor || actor.kind === 'guest') {
    return res.status(401).json({ detail: 'Please sign in to access this feature.' })
  }
  req.actor = actor
  next()
}

function requireGuest(req, res, next) {
  const actor = resolveActor(req)
  if (!actor || actor.kind !== 'guest') {
    return res.status(401).json({ detail: 'Guest workspace header is required.' })
  }
  if (isGuestExpired(actor) && req.path !== '/api/guest-usage' && req.path !== '/api/usage' && req.path !== '/api/guest-data') {
    return res.status(403).json({ detail: expiredMessage(actor) })
  }
  req.actor = actor
  next()
}

function parseIsoOrNull(value) {
  if (!value || typeof value !== 'string') return null
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? null : date.toISOString()
}

function sanitizePriority(value) {
  return value === 'high' || value === 'low' || value === 'medium' ? value : 'medium'
}

function normalizeTask(input, existing = null) {
  const title = typeof input.title === 'string' ? input.title.trim().slice(0, 300) : existing?.title || ''
  const steps = Array.isArray(input.steps)
    ? input.steps.map(s => String(s || '').trim().slice(0, 300)).filter(Boolean).slice(0, 30)
    : existing?.steps || []
  const rawDone = Array.isArray(input.steps_done) ? input.steps_done : existing?.steps_done || []
  const steps_done = rawDone
    .filter(i => Number.isInteger(i) && i >= 0 && i < steps.length)
    .slice(0, 30)
  const status = input.status === 'completed' || input.status === 'pending'
    ? input.status
    : existing?.status || 'pending'
  const created = existing?.created || parseIsoOrNull(input.created) || nowIso()
  const completed = status === 'completed'
    ? (existing?.status === 'completed' && existing?.completed ? existing.completed : parseIsoOrNull(input.completed) || nowIso())
    : null
  return {
    id: existing?.id || (typeof input.id === 'string' && /^[A-Za-z0-9]{1,80}$/.test(input.id) ? input.id : makeId()),
    title,
    priority: sanitizePriority(input.priority ?? existing?.priority),
    status,
    due: 'due' in input ? parseIsoOrNull(input.due) : existing?.due ?? null,
    scheduled: 'scheduled' in input ? parseIsoOrNull(input.scheduled) : existing?.scheduled ?? null,
    steps,
    steps_done,
    created,
    completed,
    reschedules: Number.isFinite(Number(input.reschedules))
      ? Math.min(10000, Math.max(0, Math.trunc(Number(input.reschedules))))
      : existing?.reschedules || 0,
  }
}

function computeTwinFacts(ws) {
  const now = Date.now()
  const dayMs = 24 * 60 * 60 * 1000
  const sevenDays = now + 7 * dayMs
  const thirtyDaysAgo = now - 30 * dayMs
  const sixtyDaysAgo = now - 60 * dayMs

  const pending = ws.tasks.filter(t => t.status === 'pending')
  const completed = ws.tasks.filter(t => t.status === 'completed')
  const overdue = pending.filter(t => t.due && new Date(t.due).getTime() < now)
  const dueNext7 = pending.filter(t => t.due && new Date(t.due).getTime() >= now && new Date(t.due).getTime() <= sevenDays)

  const scheduledSlots = new Map()
  let conflicts = 0
  for (const t of pending) {
    if (!t.scheduled) continue
    const key = t.scheduled.slice(0, 16)
    const count = (scheduledSlots.get(key) || 0) + 1
    scheduledSlots.set(key, count)
    if (count > 1) conflicts++
  }

  let focusTotal = 0
  let focusLast30Count = 0
  let focusLast30Sec = 0
  let focusPrev30Count = 0
  let focusPrev30Sec = 0
  for (const f of ws.focus) {
    const ts = new Date(f.created).getTime()
    const sec = Number(f.seconds) || 0
    focusTotal += sec
    if (ts >= thirtyDaysAgo) {
      focusLast30Count++
      focusLast30Sec += sec
    } else if (ts >= sixtyDaysAgo) {
      focusPrev30Count++
      focusPrev30Sec += sec
    }
  }

  return {
    task_total: ws.tasks.length,
    pending: pending.length,
    completed: completed.length,
    overdue: overdue.length,
    due_next_7_days: dueNext7.length,
    same_start_time_conflicts: conflicts,
    focus_sessions_total: ws.focus.length,
    focus_hours_total: Number((focusTotal / 3600).toFixed(1)),
    focus_sessions_last_30_days: focusLast30Count,
    focus_hours_last_30_days: Number((focusLast30Sec / 3600).toFixed(1)),
    focus_sessions_previous_30_days: focusPrev30Count,
    focus_hours_previous_30_days: Number((focusPrev30Sec / 3600).toFixed(1)),
    rescheduled_pending: pending.filter(t => t.reschedules > 0).length,
  }
}

function keyStatus(ws) {
  if (ws.sarvamKey?.configured) {
    return { configured: true, source: 'personal', masked: ws.sarvamKey.masked, embedding_access: null }
  }
  return { configured: false, source: 'none', masked: null, embedding_access: null }
}

function runLocalAgentPlan(ws, message) {
  const text = String(message || '').trim()
  const lower = text.toLowerCase()
  const actions = []

  const completeMatch = lower.match(/\b(?:complete|finish|done with|mark done)\s+(.+)/)
  if (completeMatch) {
    const query = completeMatch[1].replace(/[.!?]+$/, '').trim()
    const found = ws.tasks.find(t => t.status === 'pending' && t.title.toLowerCase().includes(query))
    if (found) {
      found.status = 'completed'
      found.completed = nowIso()
      actions.push({ tool: 'complete_task', id: found.id })
      return {
        reply: `Marked **${found.title}** as completed.`,
        language: 'en-IN',
        actions,
      }
    }
  }

  const wantsCreate = /\b(plan|create|add|schedule|prepare|build|write|study|submit|finish|review|organize)\b/i.test(text)
  if (wantsCreate && text.length >= 4) {
    const priority = /\b(urgent|asap|high|critical|important|exam|deadline)\b/i.test(text)
      ? 'high'
      : /\b(low|later|optional|someday)\b/i.test(text)
        ? 'low'
        : 'medium'
    const tomorrow = new Date(Date.now() + 24 * 60 * 60 * 1000)
    let scheduled = null
    let due = null
    if (/\btomorrow\b/i.test(text)) {
      const slot = new Date(tomorrow)
      slot.setHours(10, 0, 0, 0)
      scheduled = slot.toISOString()
    } else if (/\btoday\b/i.test(text)) {
      const slot = new Date(Date.now() + 60 * 60 * 1000)
      scheduled = slot.toISOString()
    }
    if (/\bfriday\b/i.test(text)) {
      const d = new Date()
      const delta = (5 - d.getDay() + 7) % 7 || 7
      d.setDate(d.getDate() + delta)
      d.setHours(23, 59, 0, 0)
      due = d.toISOString()
    } else if (/\btomorrow\b/i.test(text)) {
      const d = new Date(tomorrow)
      d.setHours(23, 59, 0, 0)
      due = d.toISOString()
    }
    const cleanTitle = text
      .replace(/^(please\s+)?(plan|create|add|schedule)\s+(a\s+task\s+(to|for)\s+|my\s+)?/i, '')
      .replace(/[.!?]+$/, '')
      .trim()
      .slice(0, 120) || text.slice(0, 120)
    const steps = [
      'Clarify the goal and acceptance criteria',
      'Work through the core deliverable in a focused block',
      'Review progress and wrap up remaining details',
    ]
    const task = normalizeTask({ title: cleanTitle, priority, due, scheduled, steps })
    ws.tasks.push(task)
    actions.push({ tool: 'create_task', id: task.id })
    const summary = [
      `Created **${task.title}** (${priority} priority).`,
      scheduled ? `Scheduled a focus slot for **${new Date(scheduled).toLocaleString()}**.` : '',
      due ? `Due **${new Date(due).toLocaleDateString()}**.` : '',
      '',
      'Added steps:',
      ...steps.map(s => `- ${s}`),
      '',
      '*Running in local workspace mode. Configure `SARVAM_API_KEY` on the server to enable Sarvam 105B reasoning and multilingual responses.*',
    ].filter(Boolean).join('\n')
    return { reply: summary, language: 'en-IN', actions }
  }

  const pending = ws.tasks.filter(t => t.status === 'pending')
  if (!pending.length) {
    return {
      reply: 'Your workspace is empty right now. Ask me to plan or create a task (for example: "Plan my hackathon submission for Friday") or add one from **Tasks**.\n\n*Configure `SARVAM_API_KEY` on the server to enable Sarvam 105B AI planning.*',
      language: 'en-IN',
      actions: [],
    }
  }
  return {
    reply: `You have **${pending.length}** pending task${pending.length === 1 ? '' : 's'}:\n${pending.slice(0, 6).map(t => `- **${t.title}** (${t.priority})`).join('\n')}\n\nTell me to create, schedule, or complete a task.`,
    language: 'en-IN',
    actions: [],
  }
}

const app = express()
app.use((_req, res, next) => {
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups')
  next()
})
app.use(express.json({ limit: '5mb' }))

// --- Public Config & Health ---
app.all('/health', (req, res, next) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') return next()
  res.set('Cache-Control', 'no-store')
  if (req.method === 'HEAD') return res.status(200).end()
  return res.json({
    status: 'ok',
    mode: 'nodejs-firebase',
    sarvamManagedAgentId: SARVAM_MANAGED_AGENT_ID,
    sarvamVoiceApp: SARVAM_VOICE_APP,
  })
})

app.all('/ping', (req, res, next) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') return next()
  res.set('Cache-Control', 'no-store')
  if (req.method === 'HEAD') return res.status(200).end()
  return res.json({ status: 'ok' })
})

app.get('/api/config', (_req, res) => {
  res.json({ guestMode: true, firebaseConfigured: Boolean(process.env.FIREBASE_PROJECT_ID) })
})

// --- Local Auth & Guest Sessions ---
app.post('/api/local-auth', (req, res) => {
  const action = String(req.body?.action || '')
  const username = String(req.body?.username || '').trim().toLowerCase()
  const password = String(req.body?.password || '')

  if (!/^[a-z0-9_]{7,25}$/.test(username)) {
    return res.status(422).json({ detail: 'Enter the complete username, including its four-character suffix.' })
  }
  if (password.length < 6) {
    return res.status(422).json({ detail: 'Password must be at least 6 characters.' })
  }

  const existing = localAccounts.get(username)
  let uid
  if (action === 'register') {
    if (existing) {
      return res.status(409).json({ detail: 'That username is already in use. Please try again.' })
    }
    const salt = crypto.randomBytes(16)
    const digest = crypto.scryptSync(password, salt, 32)
    uid = `local_${crypto.randomBytes(12).toString('hex')}`
    localAccounts.set(username, { uid, salt, digest, created: nowIso() })
    getWorkspace(uid)
  } else if (action === 'login') {
    if (!existing) {
      return res.status(401).json({ detail: 'Username or password is incorrect.' })
    }
    const candidate = crypto.scryptSync(password, existing.salt, 32)
    if (!crypto.timingSafeEqual(candidate, existing.digest)) {
      return res.status(401).json({ detail: 'Username or password is incorrect.' })
    }
    uid = existing.uid
  } else {
    return res.status(400).json({ detail: 'Invalid auth action.' })
  }

  const token = crypto.randomBytes(36).toString('base64url')
  localSessions.set(token, { uid, expiresAt: Date.now() + SESSION_TTL_MS })
  res.json({ token, uid, username, displayName: username })
})

app.post('/api/local-logout', (req, res) => {
  const authHeader = String(req.headers.authorization || '')
  if (authHeader.startsWith('Bearer ')) {
    localSessions.delete(authHeader.slice(7).trim())
  }
  res.json({ ok: true })
})

function recordActorUsage(actor, rawSeconds) {
  const key = usageKey(actor)
  const seconds = Math.min(5, Math.max(0, Number(rawSeconds) || 0))
  const used = Math.min(SESSION_LIMIT_SECONDS, (guestUsage.get(key) || 0) + seconds)
  guestUsage.set(key, used)
  return {
    paused: used >= SESSION_LIMIT_SECONDS,
    used: Number(used.toFixed(2)),
    remaining: Number(Math.max(0, SESSION_LIMIT_SECONDS - used).toFixed(2)),
    limit: SESSION_LIMIT_SECONDS,
  }
}

app.post('/api/usage', requireActor, (req, res) => {
  if (req.actor.kind !== 'guest') {
    return res.json({ paused: false, used: 0, remaining: null, limit: null, unlimited: true })
  }
  res.json(recordActorUsage(req.actor, req.body?.seconds))
})

app.post('/api/guest-usage', requireGuest, (req, res) => {
  res.json(recordActorUsage(req.actor, req.body?.seconds))
})

app.post('/api/hydrate', requireGuest, (req, res) => {
  const ws = getWorkspace(req.actor.uid)
  if (typeof req.body?.timezone === 'string' && req.body.timezone) {
    ws.timezone = req.body.timezone
  }
  if (ws.tasks.length > 0 || ws.focus.length > 0) {
    return res.json({ restored: false, tasks: ws.tasks.length, focus: ws.focus.length })
  }
  const incomingTasks = Array.isArray(req.body?.tasks) ? req.body.tasks.slice(0, 200) : []
  const incomingFocus = Array.isArray(req.body?.focus) ? req.body.focus.slice(0, 500) : []
  for (const raw of incomingTasks) {
    if (raw && typeof raw.title === 'string' && raw.title.trim()) {
      ws.tasks.push(normalizeTask(raw))
    }
  }
  for (const raw of incomingFocus) {
    const seconds = Math.trunc(Number(raw?.seconds) || 0)
    if (seconds >= 1 && seconds <= 86400) {
      ws.focus.push({ seconds, created: parseIsoOrNull(raw?.created) || nowIso(), task_id: null })
    }
  }
  res.json({ restored: true, tasks: ws.tasks.length, focus: ws.focus.length })
})

app.delete('/api/guest-data', requireGuest, (req, res) => {
  workspaces.delete(req.actor.uid)
  guestUsage.delete(req.actor.guestId)
  res.json({ ok: true })
})

app.post('/api/import-guest', requireSignedIn, (req, res) => {
  const guestId = String(req.body?.guest_id || '').trim().toLowerCase()
  const guestWs = /^[a-f0-9-]{16,64}$/.test(guestId) ? workspaces.get(`guest_${guestId}`) : null
  const target = getWorkspace(req.actor.uid)

  const srcTasks = guestWs?.tasks?.length ? guestWs.tasks : (Array.isArray(req.body?.tasks) ? req.body.tasks.slice(0, 200) : [])
  const srcFocus = guestWs?.focus?.length ? guestWs.focus : (Array.isArray(req.body?.focus) ? req.body.focus.slice(0, 500) : [])

  let importedTasks = 0
  for (const raw of srcTasks) {
    if (raw && typeof raw.title === 'string' && raw.title.trim()) {
      target.tasks.push(normalizeTask({ ...raw, id: makeId() }))
      importedTasks++
    }
  }
  let importedFocus = 0
  for (const raw of srcFocus) {
    const seconds = Math.trunc(Number(raw?.seconds) || 0)
    if (seconds >= 1 && seconds <= 86400) {
      target.focus.push({ seconds, created: parseIsoOrNull(raw?.created) || nowIso(), task_id: null })
      importedFocus++
    }
  }
  res.json({ imported_tasks: importedTasks, imported_focus: importedFocus })
})

// --- Sync & Reminders ---
app.post('/sync', requireActor, (req, res) => {
  const ws = getWorkspace(req.actor.uid)
  const tz = typeof req.body?.timezone === 'string' && req.body.timezone ? req.body.timezone : ws.timezone
  ws.timezone = tz

  const now = new Date()
  let missedMoved = 0
  for (const t of ws.tasks) {
    if (t.status === 'pending' && t.scheduled && new Date(t.scheduled).getTime() < now.getTime() - 3600 * 1000) {
      const next = new Date(now.getTime() + 24 * 60 * 60 * 1000)
      t.scheduled = next.toISOString()
      t.reschedules = (t.reschedules || 0) + 1
      missedMoved++
    }
  }
  const todayKey = now.toISOString().slice(0, 10)
  if (now.getHours() >= 9 && ws.remindedDay !== todayKey) {
    const pendingCount = ws.tasks.filter(t => t.status === 'pending').length
    if (pendingCount > 0) {
      ws.remindedDay = todayKey
      ws.reminders.unshift({
        id: makeId('rem_'),
        message: `You have ${pendingCount} pending task${pendingCount === 1 ? '' : 's'} ready for focus today.${missedMoved ? ` ${missedMoved} missed slot${missedMoved === 1 ? '' : 's'} moved forward.` : ''}`,
        created: nowIso(),
      })
      ws.reminders = ws.reminders.slice(0, 10)
    }
  }
  res.json({ ok: true })
})

app.get('/reminders', requireActor, (req, res) => {
  res.json(getWorkspace(req.actor.uid).reminders)
})

// --- Tasks & Focus ---
app.get('/tasks', requireActor, (req, res) => {
  res.json(getWorkspace(req.actor.uid).tasks)
})

app.post('/tasks', requireActor, (req, res) => {
  const ws = getWorkspace(req.actor.uid)
  const title = String(req.body?.title || '').trim()
  if (!title) {
    return res.status(422).json({ detail: 'Task title is required.' })
  }
  const task = normalizeTask(req.body)
  ws.tasks.push(task)
  res.json({ id: task.id })
})

app.patch('/tasks/:taskId', requireActor, (req, res) => {
  const ws = getWorkspace(req.actor.uid)
  const taskId = req.params.taskId
  if (!/^[A-Za-z0-9_-]{1,80}$/.test(taskId)) {
    return res.status(400).json({ detail: 'Invalid task ID' })
  }
  const index = ws.tasks.findIndex(t => t.id === taskId)
  if (index === -1) {
    return res.status(404).json({ detail: 'Task not found' })
  }
  const existing = ws.tasks[index]
  const updated = normalizeTask({ ...existing, ...req.body }, existing)
  ws.tasks[index] = updated
  res.json(updated)
})

app.post('/tasks/:taskId/triage', requireActor, (req, res) => {
  const ws = getWorkspace(req.actor.uid)
  const task = ws.tasks.find(t => t.id === req.params.taskId)
  if (!task) {
    return res.status(404).json({ detail: 'Task not found' })
  }
  const text = task.title.toLowerCase()
  const dueSoon = task.due && new Date(task.due).getTime() - Date.now() < 48 * 3600 * 1000
  let priority = 'medium'
  let probabilities = { high: 0.22, medium: 0.61, low: 0.17 }
  if (dueSoon || /\b(urgent|deadline|exam|submit|bug|fix|critical)\b/.test(text)) {
    priority = 'high'
    probabilities = { high: 0.78, medium: 0.17, low: 0.05 }
  } else if (/\b(read|optional|clean|someday|later|explore)\b/.test(text)) {
    priority = 'low'
    probabilities = { high: 0.08, medium: 0.29, low: 0.63 }
  }
  res.json({ priority, probabilities })
})

app.post('/focus', requireActor, (req, res) => {
  const ws = getWorkspace(req.actor.uid)
  const seconds = Math.trunc(Number(req.body?.seconds) || 0)
  if (seconds < 1 || seconds > 86400) {
    return res.status(422).json({ detail: 'Focus session must be between 1 and 86400 seconds.' })
  }
  const entry = { seconds, created: nowIso(), task_id: req.body?.task_id || null }
  ws.focus.push(entry)
  res.json({ ok: true })
})

app.get('/activity', requireActor, (req, res) => {
  res.json(getWorkspace(req.actor.uid).focus)
})

// --- Settings (Sarvam BYOK) ---
app.get('/settings/sarvam-key', requireSignedIn, (req, res) => {
  res.json(keyStatus(getWorkspace(req.actor.uid)))
})

app.put('/settings/sarvam-key', requireSignedIn, (req, res) => {
  const key = String(req.body?.key || '').trim()
  if (key.length < 12) {
    return res.status(422).json({ detail: 'Enter a valid Sarvam API key.' })
  }
  const ws = getWorkspace(req.actor.uid)
  ws.sarvamKey = {
    configured: true,
    masked: `${key.slice(0, 4)}…${key.slice(-4)}`,
  }
  res.json(keyStatus(ws))
})

app.delete('/settings/sarvam-key', requireSignedIn, (req, res) => {
  const ws = getWorkspace(req.actor.uid)
  ws.sarvamKey = null
  res.json(keyStatus(ws))
})

// --- AI Agent ---
app.post('/agent', requireActor, (req, res) => {
  const ws = getWorkspace(req.actor.uid)
  const result = runLocalAgentPlan(ws, req.body?.message)
  res.json(result)
})

app.post('/agent/stream', requireActor, (req, res) => {
  const ws = getWorkspace(req.actor.uid)
  const result = runLocalAgentPlan(ws, req.body?.message)

  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8')
  res.setHeader('Cache-Control', 'no-cache, no-transform')
  res.setHeader('Connection', 'keep-alive')
  res.flushHeaders()

  res.write(`data: ${JSON.stringify({ type: 'token', delta: result.reply })}\n\n`)
  res.write(`data: ${JSON.stringify({ type: 'done', reply: result.reply, language: result.language, actions: result.actions })}\n\n`)
  res.end()
})

// --- Digital Twin (computed from real workspace records) ---
app.get('/digital-twin/state', requireActor, (req, res) => {
  const ws = getWorkspace(req.actor.uid)
  res.json({
    tasks: ws.tasks,
    facts: computeTwinFacts(ws),
    weekly_focus_hours: ws.twinWeeklyHours,
    history: ws.twinRuns.map(r => ({
      id: r.id,
      created: r.created,
      scenario: r.scenario,
      prism_choice: r.prism_choice,
      summary: r.analysis.summary,
    })),
  })
})

app.get('/digital-twin/runs/:runId', requireActor, (req, res) => {
  const ws = getWorkspace(req.actor.uid)
  const run = ws.twinRuns.find(r => r.id === req.params.runId)
  if (!run) return res.status(404).json({ detail: 'Simulation not found.' })
  res.json(run)
})

app.post('/digital-twin/simulate', requireActor, (req, res) => {
  const ws = getWorkspace(req.actor.uid)
  const scenario = String(req.body?.scenario || '').trim()
  const weeklyHours = Number(req.body?.weekly_focus_hours)
  if (!scenario || !Number.isFinite(weeklyHours) || weeklyHours <= 0) {
    return res.status(422).json({ detail: 'Scenario description and positive weekly hours are required.' })
  }
  const facts = computeTwinFacts(ws)
  const deadlineChanges = Array.isArray(req.body?.deadline_changes) ? req.body.deadline_changes : []
  const recommendedChoice = facts.overdue > 0 || facts.same_start_time_conflicts > 0
    ? 'proposed_with_buffer'
    : 'proposed'
  const run = {
    id: makeId('twin_'),
    created: nowIso(),
    scenario,
    facts,
    weekly_focus_hours: weeklyHours,
    deadline_changes: deadlineChanges.map(item => ({
      task_id: String(item.task_id || ''),
      title: ws.tasks.find(t => t.id === item.task_id)?.title || 'Task',
      due: String(item.due || ''),
    })),
    analysis: {
      summary: `Based on ${facts.pending} pending task(s) and ${facts.focus_hours_last_30_days}h logged in the last 30 days, a ${weeklyHours}h/week capacity gives you a ${facts.overdue > 0 ? 'tight' : 'manageable'} runway.`,
      workload_level: facts.overdue > 1 ? 'high' : facts.pending > 6 ? 'moderate' : 'balanced',
      workload_reason: `${facts.due_next_7_days} task(s) due in the next 7 days and ${facts.same_start_time_conflicts} scheduling conflict(s).`,
      comparisons: [
        { option: 'current', outcome: `Keep ${facts.pending} active task(s) under existing deadlines.`, confidence: 'medium' },
        { option: 'proposed', outcome: `Re-balance toward ${weeklyHours}h/week focus capacity.`, confidence: 'high' },
        { option: 'proposed_with_buffer', outcome: 'Add 20% buffer ahead of high-priority deadlines.', confidence: 'high' },
      ],
      recommendations: deadlineChanges.map(item => ({
        title: ws.tasks.find(t => t.id === item.task_id)?.title || 'Updated deadline',
        reason: 'Requested scenario deadline adjustment.',
        task_id: item.task_id,
        due: item.due,
        scheduled: null,
      })),
      assumptions: ['Calculated locally from your current in-memory workspace records.'],
    },
    managed_assessment: 'Local workload estimate completed. Configure SARVAM_API_KEY and SARVAM_MANAGED_AGENT_ID for full multi-model simulation.',
    specialists: ['planning-agent'],
    prism_choice: recommendedChoice,
    prism_probabilities: recommendedChoice === 'proposed_with_buffer'
      ? { current: 0.14, proposed: 0.34, proposed_with_buffer: 0.52 }
      : { current: 0.18, proposed: 0.56, proposed_with_buffer: 0.26 },
    applied: false,
  }
  ws.twinRuns.unshift(run)
  res.json(run)
})

app.post('/digital-twin/apply', requireActor, (req, res) => {
  const ws = getWorkspace(req.actor.uid)
  const runId = String(req.query.run_id || '')
  const run = ws.twinRuns.find(r => r.id === runId)
  if (!run) return res.status(404).json({ detail: 'Simulation not found.' })
  let updated = 0
  for (const rec of run.analysis.recommendations) {
    const task = ws.tasks.find(t => t.id === rec.task_id)
    if (!task) continue
    if (rec.due) { task.due = parseIsoOrNull(rec.due); updated++ }
    if (rec.scheduled) { task.scheduled = parseIsoOrNull(rec.scheduled) }
  }
  if (typeof run.weekly_focus_hours === 'number') {
    ws.twinWeeklyHours = run.weekly_focus_hours
  }
  run.applied = true
  res.json({ updated_tasks: updated, weekly_focus_hours: ws.twinWeeklyHours })
})

// --- Cowork Command Center ---
app.get('/work/capabilities', requireActor, (_req, res) => {
  res.json({ managed_agents: false, mode: 'local-in-memory' })
})

app.get('/work/runs', requireActor, (req, res) => res.json(getWorkspace(req.actor.uid).workRuns))
app.get('/work/skills', requireActor, (req, res) => res.json(getWorkspace(req.actor.uid).workSkills))
app.post('/work/skills', requireActor, (req, res) => {
  const ws = getWorkspace(req.actor.uid)
  const skill = {
    id: makeId('skill_'),
    name: String(req.body?.name || '').trim(),
    trigger: String(req.body?.trigger || '').trim(),
    instructions: String(req.body?.instructions || '').trim(),
  }
  ws.workSkills.push(skill)
  res.json(skill)
})
app.delete('/work/skills/:id', requireActor, (req, res) => {
  const ws = getWorkspace(req.actor.uid)
  ws.workSkills = ws.workSkills.filter(s => s.id !== req.params.id)
  res.json({ ok: true })
})

app.get('/work/knowledge', requireActor, (req, res) => res.json(getWorkspace(req.actor.uid).workKnowledge))
app.post('/work/knowledge', requireActor, (req, res) => {
  const ws = getWorkspace(req.actor.uid)
  const doc = {
    id: makeId('doc_'),
    title: String(req.body?.title || '').trim(),
    body: String(req.body?.body || '').trim(),
    source: String(req.body?.source || 'user note'),
  }
  ws.workKnowledge.push(doc)
  res.json(doc)
})
app.delete('/work/knowledge/:id', requireActor, (req, res) => {
  const ws = getWorkspace(req.actor.uid)
  ws.workKnowledge = ws.workKnowledge.filter(k => k.id !== req.params.id)
  res.json({ ok: true })
})

app.get('/work/schedules', requireActor, (req, res) => res.json(getWorkspace(req.actor.uid).workSchedules))
app.post('/work/schedules', requireActor, (req, res) => {
  const ws = getWorkspace(req.actor.uid)
  const schedule = {
    id: makeId('sched_'),
    name: String(req.body?.name || '').trim(),
    goal: String(req.body?.goal || '').trim(),
    time: String(req.body?.time || '09:00'),
    weekdays: Array.isArray(req.body?.weekdays) ? req.body.weekdays : [0, 1, 2, 3, 4],
    timezone: String(req.body?.timezone || ws.timezone),
    enabled: req.body?.enabled !== false,
    last_run_key: null,
  }
  ws.workSchedules.push(schedule)
  res.json(schedule)
})
app.patch('/work/schedules/:id', requireActor, (req, res) => {
  const ws = getWorkspace(req.actor.uid)
  const item = ws.workSchedules.find(s => s.id === req.params.id)
  if (!item) return res.status(404).json({ detail: 'Schedule not found.' })
  if (req.query.enabled !== undefined) item.enabled = req.query.enabled === 'true'
  res.json(item)
})
app.delete('/work/schedules/:id', requireActor, (req, res) => {
  const ws = getWorkspace(req.actor.uid)
  ws.workSchedules = ws.workSchedules.filter(s => s.id !== req.params.id)
  res.json({ ok: true })
})

app.get('/work/memory', requireActor, (req, res) => {
  res.json({ body: getWorkspace(req.actor.uid).workMemory })
})
app.put('/work/memory', requireActor, (req, res) => {
  const ws = getWorkspace(req.actor.uid)
  ws.workMemory = String(req.body?.body || '')
  res.json({ body: ws.workMemory })
})

app.get('/work/analytics', requireActor, (req, res) => {
  const ws = getWorkspace(req.actor.uid)
  res.json({
    runs: ws.workRuns.length,
    completed_runs: ws.workRuns.filter(r => r.status === 'completed').length,
    input_tokens: 0,
    output_tokens: 0,
    estimated_cost_inr: 0,
    average_latency_ms: 0,
    model_usage: {},
  })
})

app.post('/work/stream', requireActor, (req, res) => {
  const ws = getWorkspace(req.actor.uid)
  const goal = String(req.body?.goal || '').trim()
  const run = {
    id: makeId('run_'),
    goal,
    status: 'awaiting_approval',
    specialist: String(req.body?.specialist || 'auto'),
    created: nowIso(),
    reply: `Drafted local execution plan for "${goal}". Approve to add it to your task list.`,
    events: [{ id: makeId('evt_'), kind: 'plan_ready', summary: 'Plan ready for review.', created: nowIso() }],
    tasks: [{ id: makeId('pt_'), title: goal.slice(0, 120), status: 'pending', steps: ['Break down deliverables', 'Complete primary focus session', 'Review and finish'] }],
  }
  ws.workRuns.unshift(run)
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8')
  res.setHeader('Cache-Control', 'no-cache, no-transform')
  res.flushHeaders()
  res.write(`data: ${JSON.stringify({ type: 'taskpilot.run', run_id: run.id })}\n\n`)
  res.write(`data: ${JSON.stringify({ type: 'taskpilot.done', reply: run.reply })}\n\n`)
  res.end()
})

app.post('/work/runs/:id/control', requireActor, (req, res) => {
  const ws = getWorkspace(req.actor.uid)
  const run = ws.workRuns.find(r => r.id === req.params.id)
  if (!run) return res.status(404).json({ detail: 'Run not found.' })
  const action = String(req.body?.action || '')
  if (action === 'pause') run.status = 'paused'
  else if (action === 'resume') run.status = 'awaiting_approval'
  else if (action === 'cancel') run.status = 'cancelled'
  res.json(run)
})

app.post('/work/runs/:id/execute', requireActor, (req, res) => {
  const ws = getWorkspace(req.actor.uid)
  const run = ws.workRuns.find(r => r.id === req.params.id)
  if (!run) return res.status(404).json({ detail: 'Run not found.' })
  const createdIds = []
  for (const pt of run.tasks || []) {
    const t = normalizeTask({ title: pt.title, priority: 'medium', steps: pt.steps || [] })
    ws.tasks.push(t)
    createdIds.push(t.id)
  }
  run.task_ids = createdIds
  run.status = 'completed'
  res.json({ ok: true, task_ids: createdIds })
})

app.post('/cowork/connector-key', requireSignedIn, (req, res) => {
  const ws = getWorkspace(req.actor.uid)
  if (ws.connectorKeyHash) connectorKeys.delete(ws.connectorKeyHash)
  const rawKey = `tp_${crypto.randomBytes(24).toString('base64url')}`
  const hashed = hashKey(rawKey)
  ws.connectorKeyHash = hashed
  connectorKeys.set(hashed, req.actor.uid)
  res.json({ api_key: rawKey })
})
app.get('/cowork/connector-key', requireSignedIn, (req, res) => {
  const ws = getWorkspace(req.actor.uid)
  if (ws.connectorKeyHash) connectorKeys.delete(ws.connectorKeyHash)
  const rawKey = `tp_${crypto.randomBytes(24).toString('base64url')}`
  const hashed = hashKey(rawKey)
  ws.connectorKeyHash = hashed
  connectorKeys.set(hashed, req.actor.uid)
  res.json({ api_key: rawKey })
})
app.delete('/cowork/connector-key', requireSignedIn, (req, res) => {
  const ws = getWorkspace(req.actor.uid)
  if (ws.connectorKeyHash) connectorKeys.delete(ws.connectorKeyHash)
  ws.connectorKeyHash = null
  res.json({ ok: true })
})
app.post('/mcp', (_req, res) => {
  res.status(501).json({ detail: 'Remote MCP connector requires a persistent external backend deployment.' })
})

// --- Research Reports ---
app.get('/research/reports', requireSignedIn, (req, res) => {
  res.json(getWorkspace(req.actor.uid).researchReports)
})
app.post('/research/reports', requireSignedIn, (req, res) => {
  const ws = getWorkspace(req.actor.uid)
  const topic = String(req.body?.topic || '').trim()
  if (topic.length < 5) return res.status(422).json({ detail: 'Enter a research topic with at least five characters.' })
  const report = {
    id: makeId('rep_'),
    topic,
    status: 'needs_review',
    created: nowIso(),
    error: 'Configure SARVAM_MANAGED_AGENT_ID and SARVAM_API_KEY on the server to run live web research.',
    sources: [],
  }
  ws.researchReports.unshift(report)
  res.json({ id: report.id })
})
app.get('/research/schedules', requireSignedIn, (req, res) => {
  res.json(getWorkspace(req.actor.uid).researchSchedules)
})
app.post('/research/schedules', requireSignedIn, (req, res) => {
  const ws = getWorkspace(req.actor.uid)
  const item = {
    id: makeId('rs_'),
    topic: String(req.body?.topic || '').trim(),
    time: String(req.body?.time || '09:00'),
    timezone: String(req.body?.timezone || ws.timezone),
    enabled: true,
    last_run: null,
  }
  ws.researchSchedules.push(item)
  res.json(item)
})
app.patch('/research/schedules/:id', requireSignedIn, (req, res) => {
  const ws = getWorkspace(req.actor.uid)
  const item = ws.researchSchedules.find(s => s.id === req.params.id)
  if (!item) return res.status(404).json({ detail: 'Schedule not found.' })
  if (req.query.enabled !== undefined) item.enabled = req.query.enabled === 'true'
  res.json(item)
})
app.delete('/research/schedules/:id', requireSignedIn, (req, res) => {
  const ws = getWorkspace(req.actor.uid)
  ws.researchSchedules = ws.researchSchedules.filter(s => s.id !== req.params.id)
  res.json({ ok: true })
})

// --- External AI media/speech/book/website routes (require API keys) ---
const missingSarvam = (_req, res) =>
  res.status(503).json({ detail: 'This feature requires SARVAM_API_KEY to be configured on the server.' })

app.post('/transcribe', requireActor, missingSarvam)
app.post('/dictate', requireActor, missingSarvam)
app.post('/speak', requireActor, missingSarvam)
app.post('/translate', requireActor, missingSarvam)
app.post('/document-intake', requireActor, missingSarvam)
app.get('/document-intake/:jobId', requireActor, missingSarvam)
app.post('/dubbing/start', requireActor, missingSarvam)
app.get('/dubbing/:jobId', requireActor, missingSarvam)
app.post('/books/link', requireActor, missingSarvam)
app.post('/books/pdf', requireActor, missingSarvam)
app.post('/books/explain', requireActor, missingSarvam)
app.post('/website/start', requireActor, (_req, res) =>
  res.status(503).json({ detail: 'Website Assistant requires GEMINI_API_KEY to be configured on the server.' }))
app.get('/website/:jobId', requireActor, (_req, res) =>
  res.status(503).json({ detail: 'Website Assistant requires GEMINI_API_KEY to be configured on the server.' }))
app.get('/voice-agent/orgs/:orgId/workspaces/:workspaceId/apps/:appId/url', async (req, res) => {
  const actor = resolveActor(req)
  const hasBearer = String(req.headers.authorization || '').startsWith('Bearer ') && String(req.headers.authorization).length > 20
  if (!actor && !hasBearer) {
    return res.status(401).json({ detail: 'Open a guest workspace or sign in first.' })
  }
  if (isGuestExpired(actor)) {
    return res.status(403).json({ detail: 'Guest trial has ended. Sign in with Google to continue.' })
  }
  const { orgId, workspaceId, appId } = req.params
  if (
    orgId !== SARVAM_VOICE_APP.orgId ||
    workspaceId !== SARVAM_VOICE_APP.workspaceId ||
    appId !== SARVAM_VOICE_APP.appId
  ) {
    return res.status(404).json({ detail: 'Voice agent not found.' })
  }
  const interactionType = String(req.query.interaction_type || 'call')
  if (interactionType !== 'call') {
    return res.status(422).json({ detail: 'Only voice calls are supported.' })
  }
  if (actor?.kind !== 'guest') {
    return res.status(403).json({
      detail: 'Signed-in accounts use their personal Sarvam API key saved in Settings via your live backend. Make sure that key has Voice Agents access enabled for app Conversatio-8bd4cb55-be30 (EmbeddingGemma 2 verification alone does not grant Voice Agents access).',
    })
  }
  const key = String(process.env.SARVAM_VOICE_AGENT_API_KEY || '').trim()
  if (!key) {
    return res.status(503).json({ detail: 'Live Voice Agents require SARVAM_VOICE_AGENT_API_KEY to be configured on the server.' })
  }
  const qs = new URLSearchParams({ interaction_type: interactionType })
  if (typeof req.query.version === 'string' && /^\d+$/.test(req.query.version)) {
    qs.set('version', req.query.version)
  }
  const upstream = `https://apps.sarvam.ai/api/app-runtime/orgs/${encodeURIComponent(orgId)}/workspaces/${encodeURIComponent(workspaceId)}/apps/${encodeURIComponent(appId)}/url?${qs.toString()}`
  try {
    const response = await fetch(upstream, { method: 'GET', headers: { 'X-API-Key': key } })
    const text = await response.text()
    if (!response.ok) {
      return res.status(response.status >= 400 && response.status < 500 ? response.status : 502).json({
        detail: text.slice(0, 500) || 'Sarvam Voice Agent could not start.',
      })
    }
    return res.json(JSON.parse(text))
  } catch {
    return res.status(502).json({ detail: 'Could not connect to Sarvam Voice Agents.' })
  }
})
app.all('/voice-agent/*', (_req, res) =>
  res.status(503).json({ detail: 'Live Voice Agents require SARVAM_VOICE_AGENT_API_KEY to be configured on the server.' }))

// --- Frontend Serving (Vite dev middleware in dev, static dist in prod) ---
async function start() {
  if (isProd) {
    app.use('/assets', express.static(path.join(distDir, 'assets'), { maxAge: '1y', immutable: true }))
    app.use(express.static(distDir, { maxAge: '1h' }))
    app.get('*', (_req, res) => {
      res.setHeader('Cache-Control', 'no-cache')
      res.sendFile(path.join(distDir, 'index.html'))
    })
  } else {
    const { createServer } = await import('vite')
    const vite = await createServer({
      configFile: path.join(frontendDir, 'vite.config.ts'),
      server: {
        middlewareMode: true,
        allowedHosts: true,
      },
      appType: 'spa',
    })
    app.use(vite.middlewares)
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`TaskPilot AI running on http://0.0.0.0:${PORT} (${isProd ? 'production' : 'development'})`)
  })
}

start().catch(err => {
  console.error('Failed to start TaskPilot AI server:', err)
  process.exit(1)
})
