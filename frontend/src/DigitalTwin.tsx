import { useCallback, useEffect, useMemo, useState } from 'react'
import { Activity, AlertTriangle, ArrowRight, CalendarClock, Check, Clock3, GitCompareArrows, LoaderCircle, Orbit, Play, RotateCcw, Sparkles, Target } from 'lucide-react'
import { request } from './api'
import './digital-twin.css'

type TwinTask = { id: string; title: string; status: string; priority: string; due: string | null; scheduled: string | null; completed: string | null; reschedules: number }
type Facts = { task_total: number; pending: number; completed: number; overdue: number; due_next_7_days: number; same_start_time_conflicts: number; focus_sessions_total: number; focus_hours_total: number; focus_sessions_last_30_days: number; focus_hours_last_30_days: number; focus_sessions_previous_30_days: number; focus_hours_previous_30_days: number; rescheduled_pending: number }
type TwinState = { tasks: TwinTask[]; facts: Facts; weekly_focus_hours?: number | null; history: { id: string; created?: string; scenario: string; prism_choice?: string; summary: string }[] }
type Recommendation = { title: string; reason: string; task_id: string | null; scheduled: string | null; due: string | null }
type Simulation = { id: string; scenario: string; facts: Facts; weekly_focus_hours?: number; deadline_changes?: { task_id: string; title: string; due: string }[]; analysis: { summary: string; workload_level: string; workload_reason: string; comparisons: { option: string; outcome: string; risks?: string[]; confidence?: string }[]; recommendations: Recommendation[]; assumptions: string[] }; managed_assessment: string; specialists: string[]; prism_choice: string; prism_probabilities: Record<string, number>; retrieved_history?: { score: number; text: string; source: string }[] }

const optionTitle: Record<string, string> = { current: 'Keep current plan', proposed: 'Apply this scenario', proposed_with_buffer: 'Scenario with more buffer' }
const localDay = (value?: string | null) => value ? new Date(value).toLocaleDateString([], { month: 'short', day: 'numeric' }) : 'No date'

export function DigitalTwin({ timezone, onCreateTask }: { timezone: string; onCreateTask?: () => void }) {
  const [state, setState] = useState<TwinState | null>(null)
  const [scenario, setScenario] = useState('')
  const [weeklyHours, setWeeklyHours] = useState('')
  const [deadlineDates, setDeadlineDates] = useState<Record<string, string>>({})
  const [result, setResult] = useState<(Simulation & { applied?: boolean }) | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  const refresh = useCallback(async () => {
    const value = await request<TwinState>('/digital-twin/state')
    setState(value)
    return value
  }, [])
  useEffect(() => { void refresh().then(value => { if (typeof value.weekly_focus_hours === 'number') setWeeklyHours(String(value.weekly_focus_hours)) }).catch(e => setError(e.message)) }, [refresh])

  const pending = useMemo(() => (state?.tasks || []).filter(task => !['completed', 'cancelled'].includes(task.status)), [state])
  const simulate = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!scenario.trim() || !weeklyHours || busy) return
    setBusy(true); setError(''); setNotice('')
    try {
      const deadline_changes = Object.entries(deadlineDates).filter(([, value]) => value).map(([task_id, value]) => ({
        task_id, due: new Date(`${value}T23:59:00`).toISOString(),
      }))
      const value = await request<Simulation>('/digital-twin/simulate', {
        scenario: scenario.trim(), weekly_focus_hours: Number(weeklyHours), deadline_changes,
      }, undefined, 600000)
      setResult(value)
      await refresh()
    } catch (e) { setError(e instanceof Error ? e.message : 'The simulation could not be completed.') }
    finally { setBusy(false) }
  }
  const apply = async () => {
    if (!result || busy || result.applied) return
    setBusy(true); setError(''); setNotice('')
    try {
      const applied = await request<{ updated_tasks: number; weekly_focus_hours?: number }>('/digital-twin/apply?run_id=' + encodeURIComponent(result.id), undefined, 'POST')
      setNotice(`Applied scenario settings and recommendations to ${applied.updated_tasks} task${applied.updated_tasks === 1 ? '' : 's'}.`)
      setResult(current => current ? { ...current, applied: true } : current)
      await refresh()
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not apply the recommendations.') }
    finally { setBusy(false) }
  }
  const facts = state?.facts
  const savedChanges = result?.analysis.recommendations.filter(item => item.task_id && (item.due || item.scheduled)) || []
  const scenarioHasChanges = Boolean(result?.deadline_changes?.length || result?.weekly_focus_hours)
  const metricCards = facts ? [
    { Icon: Target, label: 'Pending tasks', value: facts.pending },
    { Icon: AlertTriangle, label: 'Past due', value: facts.overdue },
    { Icon: CalendarClock, label: 'Due in 7 days', value: facts.due_next_7_days },
    { Icon: Clock3, label: 'Focus · last 30 days', value: `${facts.focus_hours_last_30_days} h` },
  ] : []

  return <div className="digital-twin">
    <header className="twin-heading"><div><div className="eyebrow"><Orbit size={15} /> WORKLOAD SIMULATOR</div><h1>Digital Twin</h1><p>Test a change against your tasks and focus history before you update your schedule.</p></div><span className="twin-live-label"><span /> Uses your workspace records</span></header>
    <section className="panel twin-intro"><div className="twin-intro-icon"><Orbit size={25} /></div><div><strong>Explore a what-if plan</strong><p>TaskPilot reads your saved tasks, deadlines, schedules and focus sessions. It does not change any task during a simulation.</p></div><div className="twin-models"><span>Sarvam 105B</span><span>EmbeddingGemma 2</span><span>Prism</span><span>Managed Agents</span></div></section>

    {facts && <section className="twin-metrics" aria-label="Current workload facts">
      {metricCards.map(({ Icon, label, value }, index) => <article className="panel twin-metric" key={label}><span className={'twin-metric-icon tint-' + index}><Icon size={18} /></span><small>{label}</small><strong>{value}</strong></article>)}
    </section>}

    <div className="twin-columns">
      <section className="panel twin-editor"><div className="twin-section-title"><div><span className="eyebrow">SCENARIO INPUT</span><h2>Change the plan</h2></div><GitCompareArrows size={20} /></div>
        <form onSubmit={simulate}>
          <label>What do you want to test?<textarea required minLength={3} maxLength={2000} value={scenario} onChange={event => setScenario(event.target.value)} placeholder="Example: I can study more on weekdays, but I want to keep Sunday free. Which deadlines become risky?" /></label>
          <label className="twin-hours-label">Available study or focus hours each week<input required type="number" min="1" max="112" step="0.5" value={weeklyHours} onChange={event => setWeeklyHours(event.target.value)} placeholder="Set your weekly hours" /><small>When applied, this becomes your future Twin baseline; it does not rewrite existing focus history.</small></label>
          <div className="twin-deadline-editor"><div><strong>Try deadline changes</strong><small>Optional. Leave a task unchanged to keep its current deadline.</small></div>{pending.length ? pending.slice(0, 30).map(task => <label className="twin-deadline-row" key={task.id}><span><strong>{task.title}</strong><small>Current: {localDay(task.due)}</small></span><input aria-label={'Scenario deadline for ' + task.title} type="date" value={deadlineDates[task.id] || ''} onChange={event => setDeadlineDates(current => ({ ...current, [task.id]: event.target.value }))} /></label>) : <p className="twin-empty-inline">No active tasks are saved in this workspace yet.</p>}</div>
          {(() => {
            const noHistory = Boolean(facts && facts.task_total === 0 && facts.focus_sessions_total === 0)
            const hoursValid = Boolean(weeklyHours && Number(weeklyHours) > 0)
            const disabled = !state || busy || !scenario.trim() || !hoursValid || noHistory
            const reason = busy ? '' : !state && error
              ? 'Unable to load workspace records. Refresh to try again.'
              : !state ? 'Loading your saved workspace records…'
              : noHistory ? 'Add at least one task or complete a focus session before simulating.'
              : !scenario.trim() ? 'Describe a scenario above to enable simulation.'
              : !hoursValid ? 'Enter your available weekly focus hours (at least 1).' : ''
            return <div className="twin-run-row">
              <button className="primary twin-run-button" disabled={disabled}>{busy ? <><LoaderCircle className="twin-spin" size={17} /> Running four Sarvam analyses…</> : <><Play size={17} /> Simulate workload</>}</button>
              {reason && <div className="twin-run-hint" role="status">
                <span>{reason}</span>
                {noHistory && onCreateTask && <button type="button" className="text-btn" onClick={onCreateTask}>Create a task <ArrowRight size={14} /></button>}
                {!state && error && <button type="button" className="text-btn" onClick={() => { setError(''); void refresh().catch(e => setError(e.message)) }}>Retry</button>}
              </div>}
            </div>
          })()}
          <p className="twin-privacy-note">The simulation is saved to your user-scoped workspace history. Tasks change only after you select Apply recommendations.</p>
        </form>
      </section>

      <section className="panel twin-history"><div className="twin-section-title"><div><span className="eyebrow">YOUR RECORDS</span><h2>Recent simulations</h2></div><button className="icon-btn" title="Refresh records" onClick={() => void refresh().catch(e => setError(e.message))}><RotateCcw size={16} /></button></div>
        {state?.history.length ? <div className="twin-history-list">{state.history.map(item => <button key={item.id} onClick={() => { setBusy(true); setError(''); void request<Simulation & { applied?: boolean }>('/digital-twin/runs/' + encodeURIComponent(item.id)).then(setResult).catch(e => setError(e.message)).finally(() => setBusy(false)) }}><span>{item.scenario}</span><small>{item.created ? new Date(item.created).toLocaleString() : ''}</small><strong>{item.prism_choice ? optionTitle[item.prism_choice] || item.prism_choice : 'Saved analysis'} <ArrowRight size={13} /></strong></button>)}</div> : <div className="twin-empty"><Activity size={21} /><strong>No simulations yet</strong><span>Your saved analysis history will appear here.</span></div>}
      </section>
    </div>

    {error && <div className="twin-message is-error" role="alert">{error}</div>}
    {notice && <div className="twin-message is-success" role="status">{notice}</div>}

    {result && <section className="twin-results">
      <div className="twin-results-head"><div><div className="eyebrow">SIMULATION RESULT</div><h2>What could change</h2><p>{result.analysis.summary}</p></div><div className="twin-prism-choice"><small>Prism recommends</small><strong>{optionTitle[result.prism_choice] || result.prism_choice}</strong><span>{Math.round((result.prism_probabilities?.[result.prism_choice] || 0) * 100)}% decision score</span></div></div>
      <div className="twin-result-facts"><span>Workload: <strong>{result.analysis.workload_level}</strong></span><span>{result.analysis.workload_reason}</span></div>
      <div className="twin-comparison-grid">{result.analysis.comparisons.map((item, index) => <article className={'panel twin-comparison ' + (item.option === result.prism_choice ? 'is-recommended' : '')} key={item.option + index}><div className="twin-comparison-top"><h3>{optionTitle[item.option] || item.option}</h3>{item.option === result.prism_choice && <span><Check size={14} /> Prism pick</span>}</div><p>{item.outcome}</p>{item.risks?.length ? <ul>{item.risks.map((risk, i) => <li key={i}>{risk}</li>)}</ul> : null}<small>Confidence: {item.confidence || 'not provided'}</small></article>)}</div>
      <div className="panel twin-recommendations"><div className="twin-section-title"><div><span className="eyebrow">REVIEW BEFORE APPLYING</span><h2>Suggested next steps</h2></div><Sparkles size={18} /></div>{result.analysis.recommendations.length ? result.analysis.recommendations.map((item, index) => <article key={item.task_id || index}><div><strong>{item.title}</strong><p>{item.reason}</p></div>{item.task_id && <small>{item.scheduled ? 'Schedule · ' + localDay(item.scheduled) : ''}{item.scheduled && item.due ? ' · ' : ''}{item.due ? 'Deadline · ' + localDay(item.due) : ''}</small>}</article>) : <p className="twin-no-recommendations">The models did not return a concrete task date change for this scenario.</p>}{(savedChanges.length > 0 || scenarioHasChanges) && <button className="primary" disabled={busy || result.applied} onClick={() => void apply()}>{result.applied ? <Check size={16} /> : <Check size={16} />} {result.applied ? 'Applied' : 'Apply scenario and recommendations'}</button>}</div>
      {!!result.analysis.assumptions.length && <details className="panel twin-assumptions"><summary>Assumptions and limits</summary><ul>{result.analysis.assumptions.map((item, index) => <li key={index}>{item}</li>)}</ul></details>}
      <details className="panel twin-specialist"><summary>Managed Agent review{result.specialists.length ? ` · ${result.specialists.join(', ')}` : ''}</summary><p>{result.managed_assessment}</p></details>
      {!!result.retrieved_history?.length && <details className="panel twin-assumptions"><summary>Historical records retrieved with EmbeddingGemma 2 ({result.retrieved_history.length})</summary><ul>{result.retrieved_history.map((item, index) => <li key={index}><strong>{item.source}</strong> · {item.text} <small>Similarity {Math.round(item.score * 100)}%</small></li>)}</ul></details>}
      <div className="twin-services-footnote">Sarvam 105B reasoning · EmbeddingGemma 2 retrieval · Sarvam Prism decision scoring · Managed Agent specialist review · {timezone}</div>
    </section>}

    {!result && !state && error && <div className="twin-empty-data"><AlertTriangle size={20} /><div><strong>Workspace records are currently unavailable.</strong><p>{error}</p></div><button type="button" className="secondary" onClick={() => { setError(''); void refresh().catch(e => setError(e.message)) }}>Retry</button></div>}
    {!result && facts && facts.task_total === 0 && facts.focus_sessions_total === 0 && <div className="twin-empty-data"><Activity size={20} /><div><strong>There is not enough workspace history yet.</strong><p>Create tasks or complete focus sessions first. The Twin uses saved records and does not generate sample activity.</p></div>{onCreateTask ? <button type="button" className="secondary" onClick={onCreateTask}>Create a task <ArrowRight size={15} /></button> : <ArrowRight size={17} />}</div>}
  </div>
}
