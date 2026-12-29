import { useCallback, useEffect, useState } from 'react'
import { Download, ExternalLink, FileText, Play, Pause, RefreshCw, Trash2 } from 'lucide-react'
import { request } from './api'

type Source = { title: string; url: string }
type Report = { id: string; topic: string; status: string; created: string; report?: string; sources?: Source[]; error?: string }
type Schedule = { id: string; topic: string; time: string; timezone: string; enabled: boolean; last_run?: string }

export function ResearchReports({ timezone, language, guest, onSignIn }: { timezone: string; language: string; guest: boolean; onSignIn: () => void }) {
  const [topic, setTopic] = useState('')
  const [time, setTime] = useState('09:00')
  const [reports, setReports] = useState<Report[]>([])
  const [schedules, setSchedules] = useState<Schedule[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [selected, setSelected] = useState('')
  const refreshReports = useCallback(async () => {
    setReports(await request<Report[]>('/research/reports'))
  }, [])
  const refreshSchedules = useCallback(async () => {
    setSchedules(await request<Schedule[]>('/research/schedules'))
  }, [])
  const refresh = useCallback(async () => {
    const [r, s] = await Promise.all([request<Report[]>('/research/reports'), request<Schedule[]>('/research/schedules')])
    setReports(r); setSchedules(s)
  }, [])
  useEffect(() => {
    if (!guest) void refresh().catch(e => setError(e.message))
  }, [guest, refresh])
  const running = reports.some(r => r.status === 'running' || r.status === 'starting')
  useEffect(() => {
    if (!running || guest) return
    let polls = 0
    let timer = 0
    let cancelled = false
    const schedule = () => {
      if (cancelled) return
      const delay = polls < 12 ? 5000 : 15000
      timer = window.setTimeout(() => {
        polls++
        void refreshReports().catch(e => setError(e.message)).finally(schedule)
      }, delay)
    }
    schedule()
    return () => { cancelled = true; window.clearTimeout(timer) }
  }, [running, guest, refreshReports])
  async function submit(daily: boolean) {
    if (topic.trim().length < 5) { setError('Enter a research topic with at least five characters.'); return }
    setBusy(true); setError(''); setNotice('')
    try {
      if (daily) {
        await request('/research/schedules', { topic: topic.trim(), time, timezone, language })
        setNotice('Daily research schedule saved.')
        setTopic(''); await refreshSchedules()
      } else {
        const result = await request<{ id: string; status?: string }>('/research/reports', { topic: topic.trim(), language })
        setSelected(result.id)
        setNotice(
          result.status === 'needs_review'
            ? 'Research report ready (generated via Sarvam 105B without live web citations). Review it below.'
            : 'Research started. The report will appear here when it is ready.',
        )
        setTopic(''); await refreshReports()
      }
    } catch (e) { setError((e as Error).message) } finally { setBusy(false) }
  }
  async function changeSchedule(item: Schedule, remove = false) {
    setError('')
    try {
      await request(`/research/schedules/${item.id}${remove ? '' : '?enabled=' + !item.enabled}`, undefined, remove ? 'DELETE' : 'PATCH')
      await refreshSchedules()
    } catch (e) { setError((e as Error).message) }
  }
  function download(item: Report) {
    const text = `# ${item.topic}\n\n${item.report || ''}\n\n## Sources\n${(item.sources || []).map(s => `- ${s.title}: ${s.url}`).join('\n')}\n`
    const url = URL.createObjectURL(new Blob([text], { type: 'text/markdown;charset=utf-8' }))
    const a = document.createElement('a'); a.href = url; a.download = `research-${item.id}.md`; a.click(); URL.revokeObjectURL(url)
  }
  const current = reports.find(r => r.id === selected)
  return <>
    <div className="heading"><div><div className="eyebrow">RESEARCH WORKSPACE</div><h1>Research reports</h1><p>Research public sources and save a report now or every day.</p></div></div>
    {guest ? <section className="panel"><p>Sign in to save reports and run daily research.</p><button className="primary" onClick={onSignIn}>Sign in</button></section> : <>
      <section className="panel research-panel"><h2>New research</h2>
        <form onSubmit={e => { e.preventDefault(); void submit(false) }}>
          <label htmlFor="research-topic">Research topic</label>
          <textarea id="research-topic" required minLength={5} maxLength={1500} rows={3} value={topic} onChange={e => setTopic(e.target.value)} placeholder="Compare recent developments in Indian solar energy, with sources…" />
          <div className="research-actions"><button className="primary" disabled={busy || topic.trim().length < 5}><Play size={16} /> Research now</button>
            <label>Daily time · {timezone}<input type="time" required value={time} onChange={e => setTime(e.target.value)} /></label>
            <button type="button" className="secondary" disabled={busy || topic.trim().length < 5 || !time} onClick={() => void submit(true)}>Schedule daily</button></div>
          <small>Research uses your selected workspace language and may consume Sarvam credits. Scheduled runs need the hosted scheduler configured.</small>
        </form>
      </section>
      {error && <div className="error" role="alert">{error}</div>}{notice && <div className="notice" role="status">{notice}</div>}
      <section className="panel research-panel"><h2>Daily schedules</h2>
        {!schedules.length && <p>No daily schedules yet.</p>}
        {schedules.map(s => <article className="research-row" key={s.id}><div><strong>{s.topic}</strong><small>{s.time} · {s.timezone} · {s.enabled ? 'Enabled' : 'Paused'}{s.last_run ? ` · Last run ${new Date(s.last_run).toLocaleString()}` : ''}</small></div>
          <button className="secondary" onClick={() => void changeSchedule(s)}>{s.enabled ? <Pause size={15} /> : <Play size={15} />}{s.enabled ? 'Pause' : 'Resume'}</button>
          <button className="icon-btn" aria-label="Delete schedule" onClick={() => void changeSchedule(s, true)}><Trash2 size={16} /></button></article>)}
      </section>
      <section className="panel research-panel"><div className="panel-head"><h2>Saved reports</h2><button className="icon-btn" aria-label="Refresh reports" onClick={() => void refresh().catch(e => setError(e.message))}><RefreshCw size={16} /></button></div>
        {!reports.length && <p>No reports yet.</p>}
        {reports.map(r => <button className="research-row research-select" key={r.id} onClick={() => setSelected(r.id)}><FileText size={18} /><span><strong>{r.topic}</strong><small>{r.status.replaceAll('_', ' ')} · {new Date(r.created).toLocaleString()}</small></span></button>)}
        {current && <div className="research-detail"><h3>{current.topic}</h3>{current.error && <p className="error">{current.error}</p>}
          {current.status === 'needs_review' && <p className="notice">Sarvam returned no source citations. Review this report before relying on it.</p>}
          {current.report ? <><div className="research-text">{current.report}</div>{(current.sources || []).length > 0 && <><h4>Sources</h4>{(current.sources || []).map(s => <a key={s.url} href={s.url} target="_blank" rel="noopener noreferrer">{s.title} <ExternalLink size={14} /></a>)}</>}
            <button className="secondary" onClick={() => download(current)}><Download size={16} /> Download report</button></> : !current.error && <p>Research is still running. Refresh to check progress.</p>}
        </div>}
      </section>
    </>}
  </>
}
