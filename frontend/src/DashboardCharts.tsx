import React, { useMemo } from 'react'
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import type { FocusLog, Task } from './api'

const dayKey = (v: string | Date) => {
  const d = new Date(v)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

function ChartTooltip({
  active,
  payload,
  label,
}: {
  active?: boolean
  payload?: Array<{ name?: string; value?: number; color?: string; unit?: string }>
  label?: string
}) {
  if (!active || !payload?.length) return null
  return (
    <div className="tp-chart-tooltip">
      {label && <div className="tp-chart-tooltip-label">{label}</div>}
      {payload.map((entry, idx) => (
        <div className="tp-chart-tooltip-row" key={idx}>
          <span className="tp-chart-tooltip-dot" style={{ background: entry.color || 'var(--accent)' }} />
          <span>{entry.name}</span>
          <strong>
            {entry.value ?? 0}
            {entry.unit || ''}
          </strong>
        </div>
      ))}
    </div>
  )
}

export function useWeeklySeries(tasks: Task[], logs: FocusLog[]) {
  return useMemo(() => {
    const today = new Date()
    return Array.from({ length: 7 }, (_, i) => {
      const d = new Date(today)
      d.setDate(today.getDate() - 6 + i)
      const key = dayKey(d)
      const completed = tasks.filter(t => t.completed && dayKey(t.completed) === key).length
      const focusMin = Math.round(
        logs.filter(l => dayKey(l.created) === key).reduce((sum, l) => sum + (Number(l.seconds) || 0), 0) / 60,
      )
      return {
        label: d.toLocaleDateString([], { weekday: 'short' }),
        fullDate: d.toLocaleDateString([], { month: 'short', day: 'numeric' }),
        completed,
        focusMin,
      }
    })
  }, [tasks, logs])
}

export function OverviewActivityChart({ tasks, logs }: { tasks: Task[]; logs: FocusLog[] }) {
  const data = useWeeklySeries(tasks, logs)
  const totalCompleted = data.reduce((sum, d) => sum + d.completed, 0)
  const totalFocus = data.reduce((sum, d) => sum + d.focusMin, 0)

  return (
    <div className="tp-chart-wrap">
      <div className="tp-chart-meta">
        <div>
          <span className="tp-chart-stat-label">7-day completed</span>
          <strong>{totalCompleted}</strong>
        </div>
        <div>
          <span className="tp-chart-stat-label">7-day focus</span>
          <strong>{totalFocus} min</strong>
        </div>
      </div>
      <div className="tp-chart-box" role="img" aria-label="7-day task completion and focus activity chart">
        <ResponsiveContainer width="100%" height={220}>
          <AreaChart data={data} margin={{ top: 10, right: 8, left: -20, bottom: 0 }}>
            <defs>
              <linearGradient id="tpAccentArea" x1="0" y1="0" x2="0" y2="1">
                <stop offset="5%" stopColor="var(--accent)" stopOpacity={0.35} />
                <stop offset="95%" stopColor="var(--accent)" stopOpacity={0.02} />
              </linearGradient>
              <linearGradient id="tpTealArea" x1="0" y1="0" x2="0" y2="1">
                <stop offset="5%" stopColor="var(--teal)" stopOpacity={0.28} />
                <stop offset="95%" stopColor="var(--teal)" stopOpacity={0.02} />
              </linearGradient>
            </defs>
            <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" vertical={false} />
            <XAxis
              dataKey="label"
              axisLine={false}
              tickLine={false}
              tick={{ fill: 'var(--ink-muted)', fontSize: 12 }}
              dy={8}
            />
            <YAxis
              allowDecimals={false}
              axisLine={false}
              tickLine={false}
              tick={{ fill: 'var(--ink-muted)', fontSize: 11 }}
            />
            <Tooltip content={<ChartTooltip />} cursor={{ stroke: 'var(--border-strong)', strokeDasharray: '4 4' }} />
            <Area
              type="monotone"
              dataKey="completed"
              name="Completed tasks"
              stroke="var(--accent)"
              strokeWidth={2}
              fill="url(#tpAccentArea)"
              activeDot={{ r: 4, strokeWidth: 0, fill: 'var(--accent)' }}
            />
            <Area
              type="monotone"
              dataKey="focusMin"
              name="Focus"
              unit=" min"
              stroke="var(--teal)"
              strokeWidth={2}
              fill="url(#tpTealArea)"
              activeDot={{ r: 4, strokeWidth: 0, fill: 'var(--teal)' }}
            />
          </AreaChart>
        </ResponsiveContainer>
      </div>
    </div>
  )
}

export function AnalyticsChartsGrid({ tasks, logs }: { tasks: Task[]; logs: FocusLog[] }) {
  const weekly = useWeeklySeries(tasks, logs)

  const priorityData = useMemo(() => {
    const counts = { high: 0, medium: 0, low: 0 }
    for (const t of tasks) {
      if (t.priority === 'high') counts.high++
      else if (t.priority === 'low') counts.low++
      else counts.medium++
    }
    return [
      { name: 'High', value: counts.high, color: 'var(--rose)' },
      { name: 'Medium', value: counts.medium, color: 'var(--amber)' },
      { name: 'Low', value: counts.low, color: 'var(--teal)' },
    ].filter(item => item.value > 0)
  }, [tasks])

  const totalTasks = tasks.length
  const completedCount = tasks.filter(t => t.status === 'completed').length
  const completionPct = totalTasks ? Math.round((completedCount / totalTasks) * 100) : 0

  return (
    <div className="tp-analytics-grid">
      <section className="panel tp-chart-card tp-chart-wide">
        <div className="panel-head">
          <div>
            <div className="eyebrow">LAST 7 DAYS</div>
            <h2>Completed tasks</h2>
          </div>
          <span className="tp-subtle-metric">{weekly.reduce((s, d) => s + d.completed, 0)} total</span>
        </div>
        <div className="tp-chart-box" role="img" aria-label="Completed tasks bar chart over the last 7 days">
          <ResponsiveContainer width="100%" height={240}>
            <BarChart data={weekly} margin={{ top: 10, right: 8, left: -20, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" vertical={false} />
              <XAxis dataKey="label" axisLine={false} tickLine={false} tick={{ fill: 'var(--ink-muted)', fontSize: 12 }} dy={6} />
              <YAxis allowDecimals={false} axisLine={false} tickLine={false} tick={{ fill: 'var(--ink-muted)', fontSize: 11 }} />
              <Tooltip content={<ChartTooltip />} cursor={{ fill: 'var(--bg-surface-soft)' }} />
              <Bar dataKey="completed" name="Completed" fill="var(--accent)" radius={[6, 6, 0, 0]} maxBarSize={44} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </section>

      <section className="panel tp-chart-card">
        <div className="panel-head">
          <div>
            <div className="eyebrow">BREAKDOWN</div>
            <h2>Priority mix</h2>
          </div>
          <span className="tp-subtle-metric">{completionPct}% done</span>
        </div>
        {priorityData.length > 0 ? (
          <div className="tp-donut-wrap">
            <div className="tp-donut-box">
              <ResponsiveContainer width="100%" height={190}>
                <PieChart>
                  <Pie
                    data={priorityData}
                    dataKey="value"
                    nameKey="name"
                    innerRadius={56}
                    outerRadius={80}
                    paddingAngle={3}
                    stroke="none"
                  >
                    {priorityData.map(item => (
                      <Cell key={item.name} fill={item.color} />
                    ))}
                  </Pie>
                  <Tooltip content={<ChartTooltip />} />
                </PieChart>
              </ResponsiveContainer>
              <div className="tp-donut-center">
                <strong>{totalTasks}</strong>
                <span>tasks</span>
              </div>
            </div>
            <div className="tp-donut-legend">
              {priorityData.map(item => (
                <div className="tp-donut-legend-row" key={item.name}>
                  <span className="tp-chart-tooltip-dot" style={{ background: item.color }} />
                  <span>{item.name}</span>
                  <strong>{item.value}</strong>
                </div>
              ))}
            </div>
          </div>
        ) : (
          <div className="empty">
            <strong>No tasks yet</strong>
            <span>Add tasks to see priority distribution.</span>
          </div>
        )}
      </section>

      <section className="panel tp-chart-card tp-chart-span-all">
        <div className="panel-head">
          <div>
            <div className="eyebrow">DEEP WORK</div>
            <h2>Focus minutes trend</h2>
          </div>
          <span className="tp-subtle-metric">{weekly.reduce((s, d) => s + d.focusMin, 0)} min</span>
        </div>
        <div className="tp-chart-box" role="img" aria-label="Focus minutes trend over the last 7 days">
          <ResponsiveContainer width="100%" height={220}>
            <AreaChart data={weekly} margin={{ top: 10, right: 8, left: -16, bottom: 0 }}>
              <defs>
                <linearGradient id="tpFocusFill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="var(--teal)" stopOpacity={0.34} />
                  <stop offset="95%" stopColor="var(--teal)" stopOpacity={0.02} />
                </linearGradient>
              </defs>
              <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" vertical={false} />
              <XAxis dataKey="label" axisLine={false} tickLine={false} tick={{ fill: 'var(--ink-muted)', fontSize: 12 }} dy={6} />
              <YAxis allowDecimals={false} axisLine={false} tickLine={false} tick={{ fill: 'var(--ink-muted)', fontSize: 11 }} />
              <Tooltip content={<ChartTooltip />} cursor={{ stroke: 'var(--border-strong)', strokeDasharray: '4 4' }} />
              <Area
                type="monotone"
                dataKey="focusMin"
                name="Focus"
                unit=" min"
                stroke="var(--teal)"
                strokeWidth={2}
                fill="url(#tpFocusFill)"
                activeDot={{ r: 4, strokeWidth: 0, fill: 'var(--teal)' }}
              />
            </AreaChart>
          </ResponsiveContainer>
        </div>
      </section>
    </div>
  )
}
