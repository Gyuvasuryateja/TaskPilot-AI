import { useCallback, useEffect, useRef, useState } from 'react'
import { Activity, ArrowDownToLine, BookOpen, Check, CircleAlert, Clock3, Link2, LoaderCircle, Pause, Play, Plus, RefreshCw, Send, Sparkles, Trash2, Users, X } from 'lucide-react'
import { apiBase, request, streamRequest } from './api'
import './cowork.css'

type Run = {
  id: string; goal: string; status: string; reply?: string; error?: string; specialist?: string
  created?: string; tokens_input?: number; tokens_output?: number; estimated_cost_inr?: number
  task_ids?: string[]; events?: { id: string; summary: string; kind: string; created?: string }[]
  tasks?: { id: string; title: string; status: string; steps?: string[] }[]
}
type Skill = { id: string; name: string; trigger: string; instructions: string }
type Knowledge = { id: string; title: string; source: string; body: string }
type Schedule = { id: string; name: string; goal: string; time: string; weekdays: number[]; timezone: string; enabled: boolean; last_run_key?: string | null }
type Stats = { runs: number; completed_runs: number; input_tokens: number; output_tokens: number; estimated_cost_inr: number; average_latency_ms: number; model_usage: Record<string, { requests: number; input_tokens: number; output_tokens: number; estimated_cost_inr: number; latency_ms_total: number }> }
const specialists = [
  ['auto', 'Lead orchestrator'], ['research-agent', 'Research Agent'], ['coding-agent', 'Coding Agent'],
  ['planning-agent', 'Planning Agent'], ['document-agent', 'Document Agent'], ['personal-assistant', 'Personal Assistant'],
]
const days = [['Mon', 0], ['Tue', 1], ['Wed', 2], ['Thu', 3], ['Fri', 4], ['Sat', 5], ['Sun', 6]] as const
const when = (v?: string) => v ? new Date(v).toLocaleString() : 'Just now'

export function CoworkCommandCenter({ timezone, language }: { timezone: string; language: string }) {
  const [goal, setGoal] = useState('')
  const [specialist, setSpecialist] = useState('auto')
  const [runs, setRuns] = useState<Run[]>([])
  const [skills, setSkills] = useState<Skill[]>([])
  const [knowledge, setKnowledge] = useState<Knowledge[]>([])
  const [schedules, setSchedules] = useState<Schedule[]>([])
  const [stats, setStats] = useState<Stats | null>(null)
  const [busy, setBusy] = useState(false)
  const [activeRunId, setActiveRunId] = useState('')
  const [error, setError] = useState('')
  const [loadError, setLoadError] = useState('')
  const [runsLoaded, setRunsLoaded] = useState(false)
  const [live, setLive] = useState('')
  const [open, setOpen] = useState<'skills' | 'knowledge' | 'memory' | 'schedules' | 'cowork' | ''>('')
  const [memory, setMemory] = useState('')
  const [connectorKey, setConnectorKey] = useState('')
  const [copied, setCopied] = useState(false)
  const [skillName, setSkillName] = useState('')
  const [skillTrigger, setSkillTrigger] = useState('')
  const [skillInstructions, setSkillInstructions] = useState('')
  const [knowledgeTitle, setKnowledgeTitle] = useState('')
  const [knowledgeBody, setKnowledgeBody] = useState('')
  const [scheduleName, setScheduleName] = useState('')
  const [scheduleGoal, setScheduleGoal] = useState('')
  const [scheduleTime, setScheduleTime] = useState('09:00')
  const [scheduleDays, setScheduleDays] = useState<number[]>([0, 1, 2, 3, 4])
  const delegationCalls = useRef(new Set<string>())

  const refreshRuns = useCallback(async () => {
    const [r, a] = await Promise.all([request<Run[]>('/work/runs'), request<Stats>('/work/analytics')])
    setRuns(r); setStats(a); setRunsLoaded(true)
  }, [])
  const refreshSkills = useCallback(async () => { setSkills(await request<Skill[]>('/work/skills')) }, [])
  const refreshKnowledge = useCallback(async () => { setKnowledge(await request<Knowledge[]>('/work/knowledge')) }, [])
  const refreshSchedules = useCallback(async () => { setSchedules(await request<Schedule[]>('/work/schedules')) }, [])

  const refresh = useCallback(async () => {
    try {
      const [r, s, k, m, a, sch] = await Promise.all([
        request<Run[]>('/work/runs'), request<Skill[]>('/work/skills'), request<Knowledge[]>('/work/knowledge'),
        request<{ body: string }>('/work/memory'), request<Stats>('/work/analytics'),
        request<Schedule[]>('/work/schedules').catch(() => [] as Schedule[]),
      ])
      setRuns(r); setSkills(s); setKnowledge(k); setMemory(m.body); setStats(a); setSchedules(sch)
      setRunsLoaded(true); setLoadError('')
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'Unable to load execution history.'
      setLoadError(msg)
      throw e
    }
  }, [])
  useEffect(() => { void refresh().catch(e => setError(e.message)) }, [refresh])

  async function plan(e: React.FormEvent) {
    e.preventDefault()
    if (!goal.trim() || busy) return
    setBusy(true); setError(''); setLive('Connecting to the lead agent…')
    let failure = ''
    try {
      await streamRequest('/work/stream', { goal: goal.trim(), specialist, timezone, response_language: language }, event => {
        if (event.type === 'taskpilot.run') { setActiveRunId(String(event.run_id || '')); setLive('Lead agent started. Specialists may work in parallel…') }
        if (event.type === 'sarvam.event') {
          const upstream = event.event as Record<string, unknown> | undefined
          const kind = String(upstream?.type || '')
          if (kind === 'tool-input-available' && upstream?.toolName === 'delegate_task') {
            const input = upstream.input as Record<string, unknown> | undefined
            if (typeof upstream.toolCallId === 'string') delegationCalls.current.add(upstream.toolCallId)
            setLive(`Delegating to ${String(input?.agent || 'a specialist')}…`)
          }
          if (kind === 'tool-output-available' && typeof upstream?.toolCallId === 'string' && delegationCalls.current.has(upstream.toolCallId)) setLive('A specialist returned a result. The lead is combining the plan…')
          if (kind.includes('subagent')) setLive('A specialist teammate is working…')
          if (kind === 'data-turn-limit') setLive('The agent reached a turn limit. It is returning the plan it has so far…')
          if (kind === 'text-delta' && typeof upstream?.delta === 'string') setLive(current => current + upstream.delta)
        }
        if (event.type === 'taskpilot.done') { setLive(String(event.reply || '')); setGoal('') }
        if (event.type === 'taskpilot.error') failure = String(event.message || 'Planning failed.')
      })
      if (failure) throw new Error(failure)
      setActiveRunId(''); await refreshRuns()
    } catch (e) {
      setLive('')
      setError((e as Error).message)
      await refreshRuns().catch(() => undefined)
    }
    finally { setActiveRunId(''); setBusy(false) }
  }
  async function control(run: Run, action: string) {
    setError('')
    try { await request(`/work/runs/${run.id}/control`, { action }); await refreshRuns() }
    catch (e) { setError((e as Error).message) }
  }
  async function approve(run: Run) {
    setError(''); setBusy(true)
    try { await request(`/work/runs/${run.id}/execute`, { timezone, response_language: language }); await refreshRuns() }
    catch (e) { setError((e as Error).message); await refreshRuns().catch(() => undefined) }
    finally { setBusy(false) }
  }
  async function createConnector() {
    setError('')
    try { const result = await request<{ api_key: string }>('/cowork/connector-key'); setConnectorKey(result.api_key) }
    catch (e) { setError((e as Error).message) }
  }
  async function saveSkill(e: React.FormEvent) {
    e.preventDefault(); setError('')
    try { await request('/work/skills', { name: skillName, trigger: skillTrigger, instructions: skillInstructions }); setSkillName(''); setSkillTrigger(''); setSkillInstructions(''); await refreshSkills() }
    catch (e) { setError((e as Error).message) }
  }
  async function saveKnowledge(e: React.FormEvent) {
    e.preventDefault(); setError(''); setBusy(true)
    try { await request('/work/knowledge', { title: knowledgeTitle, body: knowledgeBody, source: 'user note' }); setKnowledgeTitle(''); setKnowledgeBody(''); await refreshKnowledge() }
    catch (e) { setError((e as Error).message) }
    finally { setBusy(false) }
  }
  async function saveMemory(e: React.FormEvent) {
    e.preventDefault(); setError('')
    try { await request('/work/memory', { body: memory }, 'PUT'); setLive('Persistent memory saved.'); setOpen('') }
    catch (e) { setError((e as Error).message) }
  }
  async function saveSchedule(e: React.FormEvent) {
    e.preventDefault(); setError('')
    try { await request('/work/schedules', { name: scheduleName, goal: scheduleGoal, time: scheduleTime, weekdays: scheduleDays, timezone, enabled: true }); setScheduleName(''); setScheduleGoal(''); await refreshSchedules() }
    catch (e) { setError((e as Error).message) }
  }
  async function remove(path: string) {
    try {
      await request(path, undefined, 'DELETE')
      if (path.startsWith('/work/skills/')) await refreshSkills()
      else if (path.startsWith('/work/knowledge/')) await refreshKnowledge()
      else if (path.startsWith('/work/schedules/')) await refreshSchedules()
      else await refresh()
    } catch (e) { setError((e as Error).message) }
  }
  async function setScheduleEnabled(item: Schedule) {
    setError('')
    try { await request(`/work/schedules/${item.id}?enabled=${!item.enabled}`, undefined, 'PATCH'); await refreshSchedules() }
    catch (e) { setError((e as Error).message) }
  }
  function download(run: Run) {
    const blob = new Blob([`TaskPilot execution plan\n\nOutcome\n${run.goal}\n\nPlan\n${run.reply || ''}\n`], { type: 'text/markdown;charset=utf-8' })
    const url = URL.createObjectURL(blob); const link = document.createElement('a')
    link.href = url; link.download = `taskpilot-plan-${run.id.slice(0, 8)}.md`; link.click(); URL.revokeObjectURL(url)
  }

  return <div className="cowork">
    <section className="cowork-hero"><div><div className="eyebrow">SARVAM MANAGED AGENTS · TOKEN FACTORY</div><h2>Execution command center</h2><p>Describe the outcome. The lead coordinates specialist teammates, then asks before creating tasks.</p></div>
      <div className="cowork-lead"><span className="cowork-lead-icon"><Users size={20} /></span><div><strong>Lead orchestrator</strong><small>Sarvam 105B · persistent session</small></div><span className="live-dot" />Active</div></section>
    {error && <div className="cowork-error"><CircleAlert size={17} />{error}<button onClick={() => setError('')} aria-label="Dismiss"><X size={15} /></button></div>}
    <div className="cowork-layout">
      <section className="panel cowork-planner"><div className="cowork-section-head"><div><div className="eyebrow">NEW EXECUTION</div><h3>What outcome do you want?</h3></div><Sparkles size={19} /></div>
        <form onSubmit={plan}><label htmlFor="cowork-goal">Outcome</label><textarea id="cowork-goal" value={goal} onChange={e => setGoal(e.target.value)} maxLength={4000} rows={4} placeholder="For example: Prepare my hackathon demo by Friday, including a tested flow, short script and release checklist." />
          <div className="cowork-plan-options"><label>Teammate focus<select value={specialist} onChange={e => setSpecialist(e.target.value)}>{specialists.map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select></label><span title="Applies to generated AI replies only. The interface stays in English.">AI reply language: {language === 'auto' ? 'auto-detect' : language} · UI stays English</span></div>
          <button className="primary" disabled={busy || !goal.trim()}>{busy ? <><LoaderCircle className="spin" size={17} /> Building your plan…</> : <><Send size={16} /> Generate execution plan</>}</button>
        </form>{(busy || live) && <div className="cowork-live"><Activity size={16} /><span>{live || 'Waiting for the planner…'}</span>{activeRunId && <button className="secondary" onClick={() => void control({ id: activeRunId, status: 'planning', goal: '' }, 'cancel')}><X size={14} /> Cancel plan</button>}</div>}
        <div className="cowork-roster">{specialists.slice(1).map(([id, name]) => <span key={id}><i />{name}</span>)}</div>
      </section>
      <section className="panel cowork-metrics"><div className="cowork-section-head"><div><div className="eyebrow">TOKEN FACTORY</div><h3>Usage snapshot</h3></div><Activity size={18} /></div>
        <div className="cowork-stat-grid"><div><small>Plans</small><strong>{stats?.runs ?? '—'}</strong></div><div><small>Completed</small><strong>{stats?.completed_runs ?? '—'}</strong></div><div><small>Input tokens</small><strong>{stats ? stats.input_tokens.toLocaleString() : '—'}</strong></div><div><small>Output tokens</small><strong>{stats ? stats.output_tokens.toLocaleString() : '—'}</strong></div><div><small>Average latency</small><strong>{stats?.average_latency_ms ? `${(stats.average_latency_ms / 1000).toFixed(1)} s` : '—'}</strong></div></div>
        <div className="cowork-cost"><span>Estimated tracked cost</span><strong>₹{(stats?.estimated_cost_inr ?? 0).toFixed(4)}</strong></div><small className="cowork-note">Uses lead-model rates and tokens returned by observed calls. Specialist subagent usage is not exposed in the stream response.</small>
        {stats && Object.keys(stats.model_usage).length > 0 && <div className="cowork-model-list">{Object.entries(stats.model_usage).map(([model, usage]) => <div key={model}><span>{model}</span><small>{usage.requests} calls · {(usage.input_tokens + usage.output_tokens).toLocaleString()} tokens</small></div>)}</div>}
      </section>
    </div>
    <div className="cowork-tools">{([
      ['skills', 'Reusable skills', skills.length, Sparkles], ['knowledge', 'Knowledge base', knowledge.length, BookOpen],
      ['memory', 'Persistent memory', memory.trim() ? 1 : 0, Activity], ['schedules', 'Scheduled tasks', schedules.length, Clock3], ['cowork', 'Connect Sarvam Cowork', connectorKey ? 'Ready' : 'Setup', Link2],
    ] as const).map(([id, label, count, Icon]) => <button key={id} className={'cowork-tool ' + (open === id ? 'selected' : '')} onClick={() => setOpen(open === id ? '' : id)}><Icon size={18} /><span>{label}</span><strong>{count}</strong></button>)}</div>
    {open === 'skills' && <section className="panel cowork-detail"><div className="cowork-section-head"><div><div className="eyebrow">REUSABLE INSTRUCTIONS</div><h3>Skills</h3></div></div><form className="cowork-form-grid" onSubmit={saveSkill}><label>Name<input required value={skillName} onChange={e => setSkillName(e.target.value)} placeholder="Weekly planning" /></label><label>Use when<input required value={skillTrigger} onChange={e => setSkillTrigger(e.target.value)} placeholder="Planning my upcoming week" /></label><label className="full">Instructions<textarea required value={skillInstructions} onChange={e => setSkillInstructions(e.target.value)} placeholder="How should the teammates handle this kind of work?" /></label><button className="secondary"><Plus size={15} /> Save skill</button></form><div className="cowork-saved-list">{skills.map(item => <article key={item.id}><div><strong>{item.name}</strong><small>{item.trigger}</small></div><button className="icon-btn" onClick={() => void remove('/work/skills/' + item.id)} aria-label={'Delete ' + item.name}><Trash2 size={15} /></button></article>)}</div></section>}
    {open === 'knowledge' && <section className="panel cowork-detail"><div className="cowork-section-head"><div><div className="eyebrow">USER-SCOPED RETRIEVAL</div><h3>Shared knowledge</h3></div><span>EmbeddingGemma 2</span></div><form className="cowork-form-grid" onSubmit={saveKnowledge}><label>Title<input required value={knowledgeTitle} onChange={e => setKnowledgeTitle(e.target.value)} /></label><label className="full">Source text<textarea required minLength={20} value={knowledgeBody} onChange={e => setKnowledgeBody(e.target.value)} placeholder="Reference details that the agent can retrieve while planning…" /></label><button className="secondary" disabled={busy}><Plus size={15} /> Index knowledge</button></form><div className="cowork-saved-list">{knowledge.map(item => <article key={item.id}><div><strong>{item.title}</strong><small>{item.source}</small></div><button className="icon-btn" onClick={() => void remove('/work/knowledge/' + item.id)} aria-label={'Delete ' + item.title}><Trash2 size={15} /></button></article>)}</div></section>}
    {open === 'memory' && <section className="panel cowork-detail"><div className="cowork-section-head"><div><div className="eyebrow">USER-SCOPED CONTEXT</div><h3>Persistent memory</h3></div></div><form onSubmit={saveMemory}><label htmlFor="cowork-memory">What should TaskPilot remember across plans?</label><textarea id="cowork-memory" rows={4} maxLength={5000} value={memory} onChange={e => setMemory(e.target.value)} placeholder="Preferences, ongoing goals, constraints…" /><button className="secondary"><Check size={15} /> Save memory</button></form></section>}
    {open === 'schedules' && <section className="panel cowork-detail"><div className="cowork-section-head"><div><div className="eyebrow">BACKEND SCHEDULER</div><h3>Scheduled tasks</h3></div></div><form className="cowork-form-grid" onSubmit={saveSchedule}><label>Name<input required value={scheduleName} onChange={e => setScheduleName(e.target.value)} /></label><label>Time<input type="time" required value={scheduleTime} onChange={e => setScheduleTime(e.target.value)} /></label><label className="full">Goal<input required value={scheduleGoal} onChange={e => setScheduleGoal(e.target.value)} placeholder="Review my overdue tasks and suggest what to do next" /></label><fieldset className="full"><legend>Repeat on</legend>{days.map(([label, n]) => <label className="day-check" key={n}><input type="checkbox" checked={scheduleDays.includes(n)} onChange={e => setScheduleDays(e.target.checked ? [...scheduleDays, n] : scheduleDays.filter(d => d !== n))} />{label}</label>)}</fieldset><button className="secondary"><Plus size={15} /> Add schedule</button></form><p className="cowork-note">At the selected time, TaskPilot asks Sarvam to create real tasks in your workspace. Hosted scheduling checks for due runs every five minutes and catches up for up to fifteen minutes.</p><div className="cowork-saved-list">{schedules.map(item => <article key={item.id}><div><strong>{item.name} · {item.time} · {item.timezone}</strong><small>{item.goal} · {item.enabled ? 'Enabled' : 'Paused'} · Repeat: {item.weekdays.map(n => days.find(([, value]) => value === n)?.[0]).filter(Boolean).join(', ') || 'None'} · {item.last_run_key ? 'Last run: ' + item.last_run_key.replaceAll('-', ' ').replace(/ (\d{2}) (\d{2})$/, ' at $1:$2') : 'No completed run recorded'}</small></div><button className="secondary" onClick={() => void setScheduleEnabled(item)} aria-label={(item.enabled ? 'Pause ' : 'Resume ') + item.name}>{item.enabled ? <Pause size={14} /> : <Play size={14} />}{item.enabled ? 'Pause' : 'Resume'}</button><button className="icon-btn" onClick={() => void remove('/work/schedules/' + item.id)} aria-label={'Delete ' + item.name}><Trash2 size={15} /></button></article>)}</div></section>}
    {open === 'cowork' && <section className="panel cowork-detail"><div className="cowork-section-head"><div><div className="eyebrow">OFFICIAL COWORK INTEROPERABILITY</div><h3>Connect this workspace to Sarvam Cowork</h3></div><Link2 size={18} /></div><p className="cowork-copy">Generate a TaskPilot connector key, then add a remote MCP connector in Cowork. The key is shown once and stored only as a hash.</p><button className="secondary" onClick={() => void createConnector()}><Link2 size={15} /> Generate connector key</button>{connectorKey && <div className="connector-once"><label>Copy this key now</label><code>{connectorKey}</code><button className="secondary" onClick={() => { void navigator.clipboard.writeText(connectorKey); setCopied(true) }}>{copied ? <Check size={15} /> : <Link2 size={15} />}{copied ? 'Copied' : 'Copy key'}</button></div>}<div className="cowork-endpoint"><span>Remote MCP endpoint</span><code>{apiBase ? `${apiBase}/mcp` : 'Set VITE_API_URL before deployment'}</code></div><button className="text-btn" onClick={() => { void request('/cowork/connector-key', undefined, 'DELETE').then(() => { setConnectorKey(''); setCopied(false) }).catch(e => setError(e.message)) }}><X size={14} /> Revoke current connector key</button><ol className="cowork-steps"><li>In Cowork, open custom connectors and add a remote MCP server.</li><li>Use the endpoint shown above.</li><li>Choose bearer token authentication and paste the generated key.</li><li>Enable the listed TaskPilot task tools.</li></ol><p className="cowork-note">Cowork’s own workspace and agents cannot be created or controlled through Managed Agents APIs. This connector gives Cowork authenticated access to these TaskPilot task tools.</p></section>}

    <section className="cowork-run-list"><div className="cowork-section-head"><div><div className="eyebrow">PERSISTENT RUN HISTORY</div><h3>Plans and task execution</h3></div><button className="icon-btn" onClick={() => void refresh()} aria-label="Refresh"><RefreshCw size={16} /></button></div>
      {!runs.length && (loadError && !runsLoaded
        ? <div className="empty"><CircleAlert size={24} /><strong>Unable to load execution history</strong><span>{loadError}</span><button className="text-btn" onClick={() => { setError(''); void refresh().catch(e => setError(e.message)) }}>Retry</button></div>
        : <div className="empty"><Users size={24} /><strong>No execution runs yet</strong><span>Describe an outcome above to start your specialist team.</span></div>)}
      {runs.map(run => <article className="panel cowork-run" key={run.id}><div className="cowork-run-top"><div><span className={'run-status ' + run.status}>{run.status.replaceAll('_', ' ')}</span><h4>{run.goal}</h4><small>{when(run.created)} · {specialists.find(([id]) => id === run.specialist)?.[1] || 'Lead orchestrator'}</small></div><div className="cowork-run-actions">{run.reply && <button className="secondary" onClick={() => download(run)}><ArrowDownToLine size={15} /> Download plan</button>}{run.status === 'awaiting_approval' && <button className="primary" disabled={busy} onClick={() => void approve(run)}><Check size={15} /> Approve & create tasks</button>}{run.status === 'running' && <button className="secondary" onClick={() => void control(run, 'pause')}><Pause size={15} /> Pause</button>}{run.status === 'paused' && <button className="secondary" onClick={() => void control(run, 'resume')}><Play size={15} /> Resume</button>}{['running', 'paused', 'planning', 'awaiting_approval', 'failed'].includes(run.status) && <button className="icon-btn" onClick={() => void control(run, 'cancel')} title="Cancel run"><X size={16} /></button>}{run.status === 'failed' && <button className="secondary" onClick={() => void control(run, 'retry')}><RefreshCw size={15} /> Retry approval</button>}</div></div>
        {run.reply && <div className="cowork-plan-text">{run.reply}<button className="text-btn" onClick={() => download(run)}><ArrowDownToLine size={15} /> Download as Markdown</button></div>}
        {run.error && <div className="cowork-error"><CircleAlert size={15} />{run.error}</div>}
        <div className="cowork-run-lower"><div className="cowork-timeline">{(run.events || []).map(event => <div key={event.id}><i /><span>{event.summary}</span><small>{when(event.created)}</small></div>)}</div>{Boolean(run.tasks?.length) && <div className="cowork-child-tasks"><strong>Created tasks</strong>{run.tasks?.map(task => <div key={task.id}><span className={task.status === 'completed' ? 'done' : ''}>{task.title}</span><small>{task.status}</small></div>)}</div>}</div>
        <div className="cowork-run-meta">{run.tokens_input || 0} input · {run.tokens_output || 0} output tokens · agent work and task actions are recorded</div>
      </article>)}
    </section>
  </div>
}
