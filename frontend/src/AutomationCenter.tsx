import { useCallback, useEffect, useState } from 'react'
import { Download, Play, RefreshCw, ShieldCheck, X } from 'lucide-react'
import { apiBase, getActorHeaders, request } from './api'
import './automation.css'

type Action = { kind: string; name: string; content: string; to: string; subject: string; url: string; app: string; status: string; result?: string }
type Job = { id: string; goal: string; status: string; actions: Action[]; scheduled_at?: string; created: string }
type Mail = { connected: boolean; address: string }
const labels: Record<string, string> = { create_document: 'Create document', send_email: 'Send email', open_url: 'Open website', open_app: 'Open application', write_file: 'Create desktop file' }
const sensitive = (a: Action) => a.kind !== 'create_document'

export function AutomationCenter({ guest, onSignIn }: { guest: boolean; onSignIn: () => void }) {
  const [goal, setGoal] = useState('')
  const [jobs, setJobs] = useState<Job[]>([])
  const [mail, setMail] = useState<Mail>({ connected: false, address: '' })
  const [provider, setProvider] = useState('gmail')
  const [address, setAddress] = useState('')
  const [password, setPassword] = useState('')
  const [token, setToken] = useState('')
  const [device, setDevice] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [selected, setSelected] = useState<Record<string, number[]>>({})
  const [times, setTimes] = useState<Record<string, string>>({})

  const refresh = useCallback(async () => {
    const [list, mailbox] = await Promise.all([request<Job[]>('/automation/jobs'), request<Mail>('/automation/mail')])
    setJobs(list); setMail(mailbox)
  }, [])
  useEffect(() => {
    if (guest) return
    void refresh().catch(e => setError(e.message))
    const timer = window.setInterval(() => { void refresh().catch(() => undefined) }, 10000)
    return () => window.clearInterval(timer)
  }, [guest, refresh])

  async function run(operation: () => Promise<void>) {
    setBusy(true); setError('')
    try { await operation() } catch (e) { setError(e instanceof Error ? e.message : 'Automation request failed.') }
    finally { setBusy(false) }
  }
  async function download(job: Job, index: number) {
    const response = await fetch(apiBase + '/automation/jobs/' + job.id + '/document/' + index, { headers: await getActorHeaders() })
    if (!response.ok) throw new Error('Document download failed.')
    const url = URL.createObjectURL(await response.blob())
    const link = document.createElement('a')
    link.href = url; link.download = job.actions[index].name; link.click()
    window.setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
  async function start(job: Job, scheduled: boolean) {
    const time = times[job.id]
    if (scheduled && (!time || new Date(time).getTime() <= Date.now())) throw new Error('Choose a future date and time.')
    await request('/automation/jobs/' + job.id + '/start', {
      scheduled_at: scheduled ? new Date(time).toISOString() : null,
      approved_actions: selected[job.id] || [],
    })
    await refresh()
  }

  if (guest) return <section className="panel automation"><h2>Automation center</h2><p>Sign in to connect a mailbox or pair a desktop and keep automation history.</p><button className="primary" onClick={onSignIn}>Sign in</button></section>
  return <section className="panel automation">
    <div className="automation-head"><div><div className="eyebrow">EXECUTION TOOLS</div><h2>Automation center</h2><p>Create documents, send approved emails and run approved actions on a paired computer.</p></div><ShieldCheck size={22} /></div>
    {error && <div role="alert" className="error">{error}</div>}
    <details className="automation-settings"><summary>Connect email and desktop</summary>
      <div className="automation-settings-grid">
        <div><h3>Email connection</h3><p>{mail.connected ? 'Saved mailbox · ' + mail.address : 'Connect a mailbox with SMTP access. Credentials are encrypted on the server.'}</p>
          <form onSubmit={e => { e.preventDefault(); void run(async () => { await request('/automation/mail', { provider, address, password }, 'PUT'); setPassword(''); await refresh() }) }}>
            <label>Provider<select value={provider} onChange={e => setProvider(e.target.value)}><option value="gmail">Gmail</option><option value="outlook">Outlook / Microsoft 365</option></select></label>
            <label>Email address<input type="email" required value={address} onChange={e => setAddress(e.target.value)} autoComplete="email" /></label>
            <label>SMTP app password<input type="password" required minLength={8} value={password} onChange={e => setPassword(e.target.value)} autoComplete="new-password" /></label>
            <button className="secondary" disabled={busy}>Save mailbox</button>
          </form>
          {mail.connected && <button className="text-btn" disabled={busy} onClick={() => void run(async () => { await request('/automation/mail', undefined, 'DELETE'); await refresh() })}>Disconnect mailbox</button>}
          <small>Requires a provider that permits SMTP password authentication. Saving does not verify delivery.</small>
        </div>
        <div><h3>Desktop companion</h3><p>Run the local companion while approved actions are waiting. Pairing replaces the previous token.</p>
          <button className="secondary" disabled={busy} onClick={() => void run(async () => { const r = await request<{ token: string }>('/automation/device-key', {}); setToken(r.token) })}>Generate pairing token</button>
          <button className="text-btn" disabled={busy} onClick={() => void run(async () => { await request('/automation/device-key', undefined, 'DELETE'); setToken(''); setDevice(false) })}>Revoke token</button>
          {token && <div className="automation-token"><small>Copy this token now. It is shown only here.</small><code>{token}</code><button className="secondary" onClick={() => { void navigator.clipboard.writeText(token).catch(() => setError('Copy the token manually.')) }}>Copy token</button></div>}
          <a className="secondary" href="/taskpilot_companion.py" download="taskpilot_companion.py"><Download size={15} /> Download desktop companion</a>
          <small>Run python taskpilot_companion.py with --api set to your backend URL and --folder set to an existing folder. See README for app allowlists.</small>
        </div>
      </div>
    </details>
    <form className="automation-create" onSubmit={e => { e.preventDefault(); void run(async () => { await request('/automation/plan', { goal }); setGoal(''); await refresh() }) }}>
      <label>Describe the outcome<textarea required minLength={5} maxLength={3000} rows={3} value={goal} onChange={e => setGoal(e.target.value)} placeholder="Create a weekly report as a markdown file. Draft an email to name@example.com with the report highlights." /></label>
      <button className="primary" disabled={busy}>Prepare actions</button>
    </form>
    <div className="automation-head"><h3>Execution history</h3><button className="icon-btn" aria-label="Refresh automation" onClick={() => void run(refresh)}><RefreshCw size={16} /></button></div>
    {!jobs.length && <p>No automation plans yet.</p>}
    {jobs.map(job => <article className="automation-job" key={job.id}>
      <div className="automation-head"><strong>{job.goal}</strong><span className="automation-status">{job.status.replaceAll('_', ' ')}</span></div>
      {job.scheduled_at && <small>Scheduled for {new Date(job.scheduled_at).toLocaleString()}</small>}
      {job.actions.map((action, index) => <div className="automation-action" key={index}>
        <strong>{index + 1}. {labels[action.kind] || action.kind}</strong><small>{action.status.replaceAll('_', ' ')}</small>
        {action.name && <p>File · {action.name}</p>}{action.to && <p>To · {action.to}</p>}{action.subject && <p>Subject · {action.subject}</p>}
        {action.url && <p>URL · {action.url}</p>}{action.app && <p>Application · {action.app}</p>}
        {action.content && <details><summary>Review full content</summary><pre>{action.content}</pre></details>}
        {action.result && <p>{action.result}</p>}
        {job.status === 'draft' && sensitive(action) && <label className="automation-check"><input type="checkbox" checked={(selected[job.id] || []).includes(index)} onChange={e => setSelected(prev => ({ ...prev, [job.id]: e.target.checked ? [...(prev[job.id] || []), index] : (prev[job.id] || []).filter(i => i !== index) }))} /> Approve this exact action for unattended execution</label>}
        {action.status === 'awaiting_approval' && job.status === 'awaiting_approval' && <button className="primary" disabled={busy} onClick={() => void run(async () => { await request('/automation/jobs/' + job.id + '/approve/' + index, {}); await refresh() })}>Approve this action</button>}
        {action.kind === 'create_document' && action.status === 'completed' && <button className="secondary" onClick={() => void run(() => download(job, index))}><Download size={15} /> Download</button>}
      </div>)}
      {job.status === 'draft' && <div className="automation-controls">
        <button className="primary" disabled={busy} onClick={() => void run(() => start(job, false))}><Play size={15} /> Start now</button>
        <label>Schedule time<input type="datetime-local" value={times[job.id] || ''} onChange={e => setTimes(prev => ({ ...prev, [job.id]: e.target.value }))} /></label>
        <button className="secondary" disabled={busy || !times[job.id]} onClick={() => void run(() => start(job, true))}>Schedule</button>
      </div>}
      {['draft', 'scheduled', 'awaiting_approval', 'waiting_device'].includes(job.status) && <button className="text-btn" disabled={busy} onClick={() => void run(async () => { await request('/automation/jobs/' + job.id + '/cancel', {}); await refresh() })}><X size={14} /> Cancel remaining actions</button>}
    </article>)}
  </section>
}

