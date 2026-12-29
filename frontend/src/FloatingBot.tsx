import React, { useEffect, useRef, useState } from 'react'
import {
  ArrowRight,
  Footprints,
  Mic,
  Minus,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Send,
  Square,
  Volume2,
  VolumeX,
  X,
  Zap,
} from 'lucide-react'
import './floating-bot.css'

type BotMood = 'idle' | 'thinking' | 'speaking' | 'listening' | 'celebrate'
type Persona = 'coach' | 'focus' | 'playful'
type PanelTab = 'chat' | 'task' | 'timer' | 'voice'

type BotMessage = {
  id: string
  role: 'bot' | 'user'
  text: string
  language?: string
  liveVoice?: boolean
  action?: { label: string; onClick: () => void }
}
type LiveVoiceLine = { id: string; role: 'bot' | 'user'; text: string }

type QuickAction = {
  label: string
  prompt?: string
  onClick?: () => void
}

export type FloatingBotProps = {
  mode: 'guest' | 'workspace'
  accessMode?: 'guest' | 'user'
  guestSecondsLeft?: number
  pendingCount?: number
  dueTodayCount?: number
  speaking?: boolean
  language?: string
  onOpenWorkspace?: (target?: string) => void
  onNavigate?: (page: string) => void
  onAskAgent?: (text: string) => Promise<{ reply: string; language?: string }>
  onCreateTask?: (task: { title: string; priority: 'low' | 'medium' | 'high' }) => Promise<void>
  onLogFocus?: (seconds: number) => Promise<void>
  onTranscribe?: (blob: Blob, filename: string) => Promise<string>
  onSpeak?: (text: string, language?: string) => Promise<void>
  onStopSpeaking?: () => void
}

const RIG_WIDTH = 68
const RIG_HEIGHT = 78
const FLOOR_MARGIN = 18

function clamp(value: number, min: number, max: number) {
  return Math.max(min, Math.min(max, value))
}

function playSynthHop(kind: 'hop' | 'land' | 'chime' | 'done', enabled: boolean) {
  if (!enabled || typeof window === 'undefined') return
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext
    if (!AudioCtx) return
    const ctx = new AudioCtx()
    const osc = ctx.createOscillator()
    const gain = ctx.createGain()
    osc.connect(gain)
    gain.connect(ctx.destination)
    const now = ctx.currentTime
    if (kind === 'hop') {
      osc.type = 'sine'
      osc.frequency.setValueAtTime(280, now)
      osc.frequency.exponentialRampToValueAtTime(560, now + 0.14)
      gain.gain.setValueAtTime(0.06, now)
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.17)
      osc.start(now)
      osc.stop(now + 0.18)
    } else if (kind === 'land') {
      osc.type = 'triangle'
      osc.frequency.setValueAtTime(190, now)
      osc.frequency.exponentialRampToValueAtTime(95, now + 0.08)
      gain.gain.setValueAtTime(0.05, now)
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.1)
      osc.start(now)
      osc.stop(now + 0.11)
    } else if (kind === 'done' || kind === 'chime') {
      osc.type = 'sine'
      osc.frequency.setValueAtTime(523.25, now)
      osc.frequency.setValueAtTime(659.25, now + 0.09)
      osc.frequency.setValueAtTime(783.99, now + 0.18)
      gain.gain.setValueAtTime(0.07, now)
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.42)
      osc.start(now)
      osc.stop(now + 0.44)
    }
    window.setTimeout(() => void ctx.close(), 600)
  } catch {
    // Audio playback optional
  }
}

function BotMascot({
  mood,
  eyeOffset,
  small = false,
}: {
  mood: BotMood
  eyeOffset: { x: number; y: number }
  small?: boolean
}) {
  const eyeColor =
    mood === 'listening'
      ? '#ff9bb1'
      : mood === 'celebrate'
        ? '#7ef2c9'
        : mood === 'speaking'
          ? '#71d9f5'
          : '#9be8ff'
  const shellId = small ? 'tpJumpShellSm' : 'tpJumpShellLg'
  const visorId = small ? 'tpJumpVisorSm' : 'tpJumpVisorLg'

  return (
    <svg
      className={small ? 'tp-bot-svg tp-bot-svg-sm' : 'tp-bot-svg'}
      viewBox="0 0 64 64"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={shellId} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#c4b5ff" />
          <stop offset="52%" stopColor="#6f58e2" />
          <stop offset="100%" stopColor="#354a9c" />
        </linearGradient>
        <linearGradient id={visorId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#0f172a" />
          <stop offset="100%" stopColor="#070b14" />
        </linearGradient>
      </defs>

      <g className="tp-bot-antenna">
        <line x1="32" y1="14" x2="32" y2="7" stroke="#c4b5ff" strokeWidth="2.5" strokeLinecap="round" />
        <circle
          cx="32"
          cy="6"
          r="3.2"
          fill={mood === 'listening' ? '#ff829e' : mood === 'celebrate' ? '#68dfbb' : '#71d9f5'}
        />
      </g>

      {!small && (
        <g className="tp-bot-feet">
          <rect x="20" y="49" width="8" height="6" rx="3" fill="#71d9f5" opacity="0.88" />
          <rect x="36" y="49" width="8" height="6" rx="3" fill="#71d9f5" opacity="0.88" />
        </g>
      )}

      <rect x="7" y="26" width="6" height="14" rx="3" fill="#5e49c7" />
      <rect x="51" y="26" width="6" height="14" rx="3" fill="#5e49c7" />

      <rect x="12" y="14" width="40" height="36" rx="14" fill={`url(#${shellId})`} />
      <rect x="14" y="16" width="36" height="32" rx="12" fill="none" stroke="rgba(255,255,255,0.28)" strokeWidth="1" />

      <rect
        x="17"
        y="21"
        width="30"
        height="22"
        rx="8"
        fill={`url(#${visorId})`}
        stroke="rgba(113,217,245,0.26)"
        strokeWidth="1"
      />

      <g
        className="tp-bot-eyes"
        style={{ transform: `translate3d(${eyeOffset.x}px, ${eyeOffset.y}px, 0)` }}
      >
        <g className="tp-bot-eyelid">
          {mood === 'celebrate' ? (
            <>
              <path d="M22.5 31.5 Q25.5 27.5 28.5 31.5" fill="none" stroke={eyeColor} strokeWidth="2.4" strokeLinecap="round" />
              <path d="M35.5 31.5 Q38.5 27.5 41.5 31.5" fill="none" stroke={eyeColor} strokeWidth="2.4" strokeLinecap="round" />
            </>
          ) : mood === 'thinking' ? (
            <>
              <rect x="23" y="29" width="5" height="3.2" rx="1.6" fill="#c4b5ff" />
              <rect x="36" y="28" width="5" height="5" rx="2.5" fill={eyeColor} />
            </>
          ) : (
            <>
              <rect x="23" y="26.5" width="5.2" height="7" rx="2.6" fill={eyeColor} />
              <rect x="35.8" y="26.5" width="5.2" height="7" rx="2.6" fill={eyeColor} />
            </>
          )}
        </g>
      </g>

      {mood === 'speaking' ? (
        <g fill="#71d9f5">
          <rect className="tp-bot-eq-bar" x="26.5" y="36" width="2.4" height="4" rx="1.2" />
          <rect className="tp-bot-eq-bar" x="30.8" y="35" width="2.4" height="5" rx="1.2" />
          <rect className="tp-bot-eq-bar" x="35.1" y="36" width="2.4" height="4" rx="1.2" />
        </g>
      ) : mood === 'listening' ? (
        <circle cx="32" cy="38" r="2.2" fill="#ff9bb1" />
      ) : mood === 'celebrate' ? (
        <path d="M26.5 36.8 Q32 42 37.5 36.8" fill="none" stroke="#7ef2c9" strokeWidth="2.2" strokeLinecap="round" />
      ) : (
        <path
          d={mood === 'thinking' ? 'M28.5 38 H35.5' : 'M27.5 37.2 Q32 40.4 36.5 37.2'}
          fill="none"
          stroke={mood === 'thinking' ? '#b8a7ff' : '#8be0fa'}
          strokeWidth="1.9"
          strokeLinecap="round"
        />
      )}
    </svg>
  )
}

export function FloatingBot({
  mode,
  accessMode = 'user',
  guestSecondsLeft,
  pendingCount = 0,
  dueTodayCount = 0,
  speaking = false,
  language = 'en-IN',
  onOpenWorkspace,
  onNavigate,
  onAskAgent,
  onCreateTask,
  onLogFocus,
  onTranscribe,
  onSpeak,
  onStopSpeaking,
}: FloatingBotProps) {
  const [open, setOpen] = useState(false)
  const [tab, setTab] = useState<PanelTab>('voice')
  const [persona, setPersona] = useState<Persona>('playful')
  const [roam, setRoam] = useState(() => typeof window !== 'undefined' && !window.matchMedia('(pointer: coarse)').matches)
  const [soundOn, setSoundOn] = useState(false)
  const [busy, setBusy] = useState(false)
  const [recording, setRecording] = useState(false)
  const [recordSeconds, setRecordSeconds] = useState(0)
  const [celebrating, setCelebrating] = useState(false)
  const [superJumping, setSuperJumping] = useState(false)
  const [burstKey, setBurstKey] = useState(0)
  const [input, setInput] = useState('')
  const [eyeOffset, setEyeOffset] = useState({ x: 0, y: 0 })
  const [isDragging, setIsDragging] = useState(false)
  const [isArcing, setIsArcing] = useState(false)
  const [leapDir, setLeapDir] = useState<'left' | 'right'>('left')
  const [isLanding, setIsLanding] = useState(false)
  const [hovered, setHovered] = useState(false)

  const [taskTitle, setTaskTitle] = useState('')
  const [taskPriority, setTaskPriority] = useState<'low' | 'medium' | 'high'>('medium')
  const [taskBusy, setTaskBusy] = useState(false)
  const [taskFeedback, setTaskFeedback] = useState<{ text: string; error?: boolean } | null>(null)

  const [sprintTotal, setSprintTotal] = useState(300)
  const [sprintLeft, setSprintLeft] = useState(300)
  const [sprintRunning, setSprintRunning] = useState(false)
  const sprintEndRef = useRef(0)

  const floorY = () =>
    typeof window === 'undefined' ? 680 : window.innerHeight - RIG_HEIGHT - FLOOR_MARGIN
  const defaultPos = () => ({
    x: typeof window === 'undefined' ? 1200 : window.innerWidth - RIG_WIDTH - 24,
    y: floorY(),
  })
  const [pos, setPos] = useState(defaultPos)

  useEffect(() => {
    const openVoice = () => {
      setTab('voice')
      setOpen(true)
    }
    const onVoiceStarted = () => {
      voiceCaptureLockedRef.current = true
      setVoiceCaptureLocked(true)
      setVoiceSessionActive(true)
      setVoiceIdleNotice('')
      setLiveVoiceLines([])
      setTab('voice')
      setOpen(true)
    }
    const onVoiceState = (event: Event) => {
      const detail = (event as CustomEvent<{ active: boolean; busy: boolean; error?: string }>).detail
      setVoiceError(detail?.error || '')
      const locked = Boolean(detail?.active || detail?.busy)
      voiceCaptureLockedRef.current = locked
      setVoiceCaptureLocked(locked)
      setVoiceSessionActive(Boolean(detail?.active))
      if (locked && recorderRef.current?.state === 'recording') {
        recorderRef.current.stop()
        setRecording(false)
      }
    }
    const onVoiceTranscript = (event: Event) => {
      const detail = (event as CustomEvent<{ role: string; content: string }>).detail
      const text = detail?.content?.trim()
      if (!text) return
      setTab('voice')
      setOpen(true)
      setLiveVoiceLines(current => [...current.slice(-29), {
        id: `voice-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        role: detail.role === 'assistant' || detail.role === 'agent' ? 'bot' : 'user', text,
      }])
    }
    const onVoiceIdleTimeout = () => {
      setVoiceSessionActive(false)
      setVoiceIdleNotice('Voice session ended after 30 seconds without activity. Start again when you are ready.')
      setTab('voice')
      setOpen(true)
    }
    const onVoiceEndedByUser = () => {
      setVoiceSessionActive(false)
      setVoiceIdleNotice('Voice session ended.')
      setTab('voice')
      setOpen(true)
    }
    window.addEventListener('taskpilot:open-voice', openVoice)
    window.addEventListener('taskpilot:voice-started', onVoiceStarted)
    window.addEventListener('taskpilot:voice-state', onVoiceState)
    window.addEventListener('taskpilot:voice-transcript', onVoiceTranscript)
    window.addEventListener('taskpilot:voice-idle-timeout', onVoiceIdleTimeout)
    window.addEventListener('taskpilot:voice-ended-by-user', onVoiceEndedByUser)
    return () => {
      window.removeEventListener('taskpilot:open-voice', openVoice)
      window.removeEventListener('taskpilot:voice-started', onVoiceStarted)
      window.removeEventListener('taskpilot:voice-state', onVoiceState)
      window.removeEventListener('taskpilot:voice-transcript', onVoiceTranscript)
      window.removeEventListener('taskpilot:voice-idle-timeout', onVoiceIdleTimeout)
      window.removeEventListener('taskpilot:voice-ended-by-user', onVoiceEndedByUser)
    }
  }, [])

  const greetingFor = (p: Persona): BotMessage => {
    if (mode === 'workspace') {
      const taskNote =
        pendingCount > 0
          ? `${pendingCount} pending ${pendingCount === 1 ? 'task' : 'tasks'}${dueTodayCount ? ` (${dueTodayCount} due today)` : ''}`
          : 'no pending tasks yet'
      if (p === 'focus') {
        return { id: 'welcome', role: 'bot', text: `Focus coach active · ${taskNote}. Share one priority and I'll keep it concise.` }
      }
      if (p === 'coach') {
        const accessNote = accessMode === 'guest' ? 'Guest work stays saved in this browser; sign in if you want account sync.' : 'Your account workspace is ready to sync across sessions.'
        return { id: 'welcome', role: 'bot', text: `Ready to build momentum! You have ${taskNote}. ${accessNote} Use Quick task to capture ideas or start a 5-min sprint.` }
      }
      const accessNote = accessMode === 'guest' ? 'You are in guest mode; tasks stay in this browser until you choose to import them after signing in.' : 'Your signed-in workspace is ready.'
      return { id: 'welcome', role: 'bot', text: `Boing! I'm your jumping TaskPilot Bot (${taskNote}). ${accessNote} Double-click me for a flip, toggle Roam to watch me hop around, or ask me anything.` }
    }
    return {
      id: 'welcome',
      role: 'bot',
      text: "Boing! I'm TaskPilot Bot. Try my Focus timer, double-click me to flip-jump, toggle Roam so I hop across the screen, or open the workspace to save tasks.",
    }
  }

  const [messages, setMessages] = useState<BotMessage[]>(() => [greetingFor('playful')])
  const [liveVoiceLines, setLiveVoiceLines] = useState<LiveVoiceLine[]>([])
  const [voiceIdleNotice, setVoiceIdleNotice] = useState('')
  const [voiceError, setVoiceError] = useState('')
  const [voiceSessionActive, setVoiceSessionActive] = useState(false)
  const [voiceCaptureLocked, setVoiceCaptureLocked] = useState(false)
  const voiceCaptureLockedRef = useRef(false)

  const prevPendingRef = useRef(pendingCount)
  const launcherRef = useRef<HTMLButtonElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const dragRef = useRef<{
    pointerId: number
    startX: number
    startY: number
    originX: number
    originY: number
    moved: boolean
  } | null>(null)
  const clickTimerRef = useRef<number | null>(null)
  const recorderRef = useRef<MediaRecorder | null>(null)
  const recordTimerRef = useRef<number | null>(null)

  const mood: BotMood = recording
    ? 'listening'
    : celebrating
      ? 'celebrate'
      : busy
        ? 'thinking'
        : speaking
          ? 'speaking'
          : 'idle'

  function triggerSuperJump(sound: 'hop' | 'chime' | 'done' = 'hop') {
    setSuperJumping(false)
    requestAnimationFrame(() => {
      setSuperJumping(true)
      setCelebrating(true)
      setBurstKey(k => k + 1)
      playSynthHop(sound, soundOn)
      window.setTimeout(() => setSuperJumping(false), 780)
      window.setTimeout(() => setCelebrating(false), 1200)
    })
  }

  useEffect(() => {
    if (mode === 'workspace' && pendingCount < prevPendingRef.current) {
      triggerSuperJump('done')
    }
    prevPendingRef.current = pendingCount
  }, [pendingCount, mode]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const reduced = typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
    if (!roam || open || isDragging || hovered || reduced || persona === 'focus') return

    const id = window.setInterval(() => {
      const vw = window.innerWidth
      const vh = window.innerHeight
      const rigW = vw <= 560 ? 58 : RIG_WIDTH
      const rigH = vw <= 560 ? 68 : RIG_HEIGHT
      const pad = 20
      const minX = pad
      const maxX = Math.max(minX + 10, vw - rigW - pad)
      const minY = pad + 8
      const maxY = Math.max(minY + 10, vh - rigH - FLOOR_MARGIN)
      const midX = Math.round((minX + maxX) / 2)
      const midY = Math.round((minY + maxY) / 2)

      const cornersAndSpots = [
        { x: minX, y: minY },
        { x: maxX, y: minY },
        { x: maxX, y: maxY },
        { x: minX, y: maxY },
        { x: midX, y: minY },
        { x: midX, y: maxY },
        { x: minX, y: midY },
        { x: maxX, y: midY },
        { x: Math.round(minX + Math.random() * (maxX - minX)), y: Math.round(minY + Math.random() * (maxY - minY)) },
      ]

      setPos(prev => {
        const candidates = cornersAndSpots.filter(pt => Math.hypot(pt.x - prev.x, pt.y - prev.y) > 120)
        const target = candidates.length
          ? candidates[Math.floor(Math.random() * candidates.length)]
          : { x: maxX, y: maxY }
        const clampedX = clamp(target.x, minX, maxX)
        const clampedY = clamp(target.y, minY, maxY)
        setLeapDir(clampedX < prev.x ? 'left' : 'right')
        setIsArcing(true)
        playSynthHop('hop', soundOn)
        window.setTimeout(() => {
          setIsArcing(false)
          setIsLanding(true)
          setBurstKey(k => k + 1)
          playSynthHop('land', soundOn)
          window.setTimeout(() => setIsLanding(false), 380)
        }, 790)
        return { x: clampedX, y: clampedY }
      })
    }, persona === 'playful' ? 4200 : 7500)

    return () => window.clearInterval(id)
  }, [roam, open, isDragging, hovered, persona, soundOn])

  useEffect(() => {
    if (!sprintRunning) return
    const id = window.setInterval(() => {
      const left = Math.max(0, Math.ceil((sprintEndRef.current - Date.now()) / 1000))
      setSprintLeft(left)
      if (left === 0) {
        setSprintRunning(false)
        triggerSuperJump('chime')
        if (onLogFocus) void onLogFocus(sprintTotal).catch(() => {})
      }
    }, 250)
    return () => window.clearInterval(id)
  }, [sprintRunning, sprintTotal]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const onResize = () => {
      const rigW = window.innerWidth <= 560 ? 58 : RIG_WIDTH
      const rigH = window.innerWidth <= 560 ? 68 : RIG_HEIGHT
      setPos(prev => ({
        x: clamp(prev.x, 16, window.innerWidth - rigW - 16),
        y: clamp(prev.y, 16, window.innerHeight - rigH - 16),
      }))
    }
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])

  useEffect(() => {
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    if (reduced) return
    let raf = 0
    const onMove = (e: PointerEvent) => {
      if (e.pointerType === 'touch' || raf) return
      raf = requestAnimationFrame(() => {
        raf = 0
        const rect = launcherRef.current?.getBoundingClientRect()
        if (!rect) return
        const dx = e.clientX - (rect.left + rect.width / 2)
        const dy = e.clientY - (rect.top + rect.height / 2)
        const dist = Math.hypot(dx, dy) || 1
        const scale = Math.min(1, dist / 220) * 2.4
        setEyeOffset({ x: (dx / dist) * scale, y: (dy / dist) * scale })
      })
    }
    window.addEventListener('pointermove', onMove, { passive: true })
    return () => {
      window.removeEventListener('pointermove', onMove)
      cancelAnimationFrame(raf)
    }
  }, [])

  useEffect(() => {
    if (open && tab === 'chat' && listRef.current) {
      listRef.current.scrollTop = listRef.current.scrollHeight
    }
  }, [messages, busy, open, tab])

  useEffect(() => {
    if (open) {
      if (tab === 'chat') window.setTimeout(() => inputRef.current?.focus(), 60)
    }
  }, [open, tab])

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open])

  useEffect(() => {
    return () => {
      if (clickTimerRef.current) window.clearTimeout(clickTimerRef.current)
      if (recordTimerRef.current) window.clearInterval(recordTimerRef.current)
      if (recorderRef.current?.state === 'recording') recorderRef.current.stop()
    }
  }, [])

  function handlePointerDown(e: React.PointerEvent<HTMLButtonElement>) {
    if (e.button !== 0 && e.pointerType === 'mouse') return
    setIsArcing(false)
    setIsLanding(false)
    dragRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      originX: pos.x,
      originY: pos.y,
      moved: false,
    }
    e.currentTarget.setPointerCapture(e.pointerId)
  }

  function handlePointerMove(e: React.PointerEvent<HTMLButtonElement>) {
    const drag = dragRef.current
    if (!drag || drag.pointerId !== e.pointerId) return
    const dx = e.clientX - drag.startX
    const dy = e.clientY - drag.startY
    if (!drag.moved && Math.hypot(dx, dy) > 6) {
      drag.moved = true
      setIsDragging(true)
    }
    if (!drag.moved) return
    const rigW = window.innerWidth <= 560 ? 58 : RIG_WIDTH
    const rigH = window.innerWidth <= 560 ? 68 : RIG_HEIGHT
    setPos({
      x: clamp(drag.originX + dx, 12, window.innerWidth - rigW - 12),
      y: clamp(drag.originY + dy, 12, window.innerHeight - rigH - 12),
    })
  }

  function handlePointerUp(e: React.PointerEvent<HTMLButtonElement>) {
    const drag = dragRef.current
    if (!drag || drag.pointerId !== e.pointerId) return
    dragRef.current = null
    setIsDragging(false)

    if (!drag.moved) {
      if (clickTimerRef.current) {
        window.clearTimeout(clickTimerRef.current)
        clickTimerRef.current = null
        triggerSuperJump()
        return
      }
      clickTimerRef.current = window.setTimeout(() => {
        clickTimerRef.current = null
        setOpen(v => !v)
      }, 210)
      return
    }

    setIsLanding(true)
    setBurstKey(k => k + 1)
    playSynthHop('land', soundOn)
    window.setTimeout(() => setIsLanding(false), 380)
  }

  function pushMessage(msg: Omit<BotMessage, 'id'>) {
    setMessages(prev => [...prev, { ...msg, id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}` }])
  }

  async function sendMessage(rawText?: string) {
    const text = (rawText ?? input).trim()
    if (!text || busy) return
    setInput('')
    pushMessage({ role: 'user', text })
    const lower = text.toLowerCase()

    if (/\b(?:end|stop|close|finish|exit|quit)\s+(?:the\s+|this\s+|my\s+)?(?:voice\s+)?(?:session|call|chat|conversation)\b|\b(?:hang\s+up|stop\s+listening|stop\s+talking)\b|సెషన్\s*(?:ఆపు|ముగించు|బంధ్|ఆపండి|ముగించండి)|सेशन\s*(?:बंद|खत्म|समाप्त|रोको|रोकें)/iu.test(text)) {
      if (recorderRef.current?.state === 'recording') {
        recorderRef.current.stop()
        setRecording(false)
      }
      if (recordTimerRef.current) {
        window.clearInterval(recordTimerRef.current)
        recordTimerRef.current = null
      }
      onStopSpeaking?.()
      if (voiceSessionActive || voiceCaptureLockedRef.current) {
        window.dispatchEvent(new Event('taskpilot:stop-voice'))
        setVoiceSessionActive(false)
        setVoiceIdleNotice('Voice session ended.')
      }
      pushMessage({ role: 'bot', text: 'Session ended. Start again anytime you need help!' })
      return
    }

    if (/^(jump|hop|flip|bounce)!?$/.test(lower)) {
      triggerSuperJump()
      pushMessage({ role: 'bot', text: persona === 'focus' ? 'Done.' : 'Boing! How was that flip?' })
      return
    }

    if (mode === 'workspace' && onNavigate) {
      if (/\b(focus|pomodoro|open focus|timer|sprint)\b/.test(lower)) {
        setTab('timer')
        setOpen(true)
        triggerSuperJump()
        pushMessage({ role: 'bot', text: 'Opened the Timer tab. Start a sprint when you are ready.' })
        return
      }
      if (/\b(analytics|stats|streak|progress)\b/.test(lower)) {
        onNavigate('Analytics')
        triggerSuperJump()
        pushMessage({ role: 'bot', text: 'Showing your Productivity analytics and streak.' })
        return
      }
    }

    if (mode === 'guest') {
      setBusy(true)
      await new Promise(resolve => setTimeout(resolve, 320))
      setBusy(false)
      if (/lang|hindi|telugu|tamil|voice|speak|bulbul|saaras/.test(lower)) {
        pushMessage({
          role: 'bot',
          text: 'TaskPilot supports English and 10 Indian languages with Saaras/Dictate transcription and Bulbul v4 Pro speech.',
          action: onOpenWorkspace ? { label: 'Open workspace', onClick: () => onOpenWorkspace('AI agent') } : undefined,
        })
      } else if (/book|pdf|gutenberg/.test(lower)) {
        pushMessage({
          role: 'bot',
          text: 'The Book Assistant summarizes public Project Gutenberg links and text-based PDFs in your chosen language.',
          action: onOpenWorkspace ? { label: 'Try Book Assistant', onClick: () => onOpenWorkspace('Book Assistant') } : undefined,
        })
      } else if (/web|site|url/.test(lower)) {
        pushMessage({
          role: 'bot',
          text: 'The Website Assistant explains public webpages in your preferred Indian language using Gemini URL Context.',
          action: onOpenWorkspace ? { label: 'Try Website Assistant', onClick: () => onOpenWorkspace('Website Assistant') } : undefined,
        })
      } else {
        triggerSuperJump()
        pushMessage({
          role: 'bot',
          text: 'You can try TaskPilot right away as a guest, with tasks saved separately in this browser, or sign in/create an account for a persistent workspace. Guest data is only copied into an account if you choose Import.',
          action: onOpenWorkspace ? { label: 'Try as guest', onClick: () => onOpenWorkspace('AI agent') } : undefined,
        })
      }
      return
    }

    if (onAskAgent) {
      setBusy(true)
      try {
        const result = await onAskAgent(text)
        if (persona !== 'focus') triggerSuperJump()
        pushMessage({
          role: 'bot',
          text: result.reply || 'Done! Your workspace has been updated.',
          language: result.language || language,
        })
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Something went wrong.'
        if (/sarvam is not configured/i.test(message)) {
          pushMessage({
            role: 'bot',
            text: `SARVAM_API_KEY isn't configured on this server yet. Meanwhile, try my Quick task tab to add tasks directly, or start a sprint in the Timer tab!`,
            action: { label: 'Open Quick task', onClick: () => { setOpen(true); setTab('task') } },
          })
        } else {
          pushMessage({ role: 'bot', text: message })
        }
      } finally {
        setBusy(false)
      }
    }
  }

  async function submitQuickTask(e: React.FormEvent) {
    e.preventDefault()
    const title = taskTitle.trim()
    if (!title || taskBusy) return
    if (mode !== 'workspace' || !onCreateTask) {
      setTaskFeedback({ text: 'Sign in first to save tasks to your workspace.', error: true })
      return
    }
    setTaskBusy(true)
    setTaskFeedback(null)
    try {
      await onCreateTask({ title, priority: taskPriority })
      setTaskTitle('')
      setTaskFeedback({ text: `Added "${title}" (${taskPriority} priority).` })
      triggerSuperJump('done')
    } catch (err) {
      setTaskFeedback({ text: err instanceof Error ? err.message : 'Could not save task.', error: true })
    } finally {
      setTaskBusy(false)
    }
  }

  async function toggleMic() {
    if (!onTranscribe || voiceCaptureLockedRef.current) return
    if (recording) {
      recorderRef.current?.stop()
      setRecording(false)
      if (recordTimerRef.current) {
        window.clearInterval(recordTimerRef.current)
        recordTimerRef.current = null
      }
      return
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      const rec = new MediaRecorder(stream)
      const chunks: Blob[] = []
      recorderRef.current = rec
      setRecordSeconds(0)
      rec.ondataavailable = ev => {
        if (ev.data.size) chunks.push(ev.data)
      }
      rec.onstop = async () => {
        stream.getTracks().forEach(t => t.stop())
        if (recordTimerRef.current) {
          window.clearInterval(recordTimerRef.current)
          recordTimerRef.current = null
        }
        if (voiceCaptureLockedRef.current) return
        setBusy(true)
        try {
          const mime = rec.mimeType.split(';')[0] || 'audio/webm'
          const blob = new Blob(chunks, { type: mime })
          const transcript = await onTranscribe(blob, mime.includes('mp4') ? 'recording.m4a' : 'recording.webm')
          if (transcript.trim()) setInput(transcript)
        } catch (err) {
          pushMessage({ role: 'bot', text: err instanceof Error ? err.message : 'Voice transcription failed.' })
        } finally {
          setBusy(false)
        }
      }
      rec.start()
      setRecording(true)
      recordTimerRef.current = window.setInterval(() => setRecordSeconds(s => s + 1), 1000)
      window.setTimeout(() => {
        if (rec.state === 'recording') {
          rec.stop()
          setRecording(false)
        }
      }, 30000)
    } catch {
      pushMessage({ role: 'bot', text: 'Microphone access is unavailable. Allow microphone permission in your browser.' })
    }
  }

  function startOrPauseSprint() {
    if (sprintRunning) {
      setSprintLeft(Math.max(0, Math.ceil((sprintEndRef.current - Date.now()) / 1000)))
      setSprintRunning(false)
      return
    }
    const base = sprintLeft > 0 ? sprintLeft : sprintTotal
    setSprintLeft(base)
    sprintEndRef.current = Date.now() + base * 1000
    setSprintRunning(true)
    triggerSuperJump()
  }

  function selectSprintMinutes(mins: number) {
    setSprintRunning(false)
    setSprintTotal(mins * 60)
    setSprintLeft(mins * 60)
  }

  const sprintPct = sprintTotal > 0 ? (sprintTotal - sprintLeft) / sprintTotal : 0
  const ringCircumference = 2 * Math.PI * 34
  const sprintLabel = `${Math.floor(sprintLeft / 60)}:${String(sprintLeft % 60).padStart(2, '0')}`

  const quickActions: QuickAction[] =
    mode === 'workspace'
      ? [
          { label: 'Flip jump', prompt: 'Jump!' },
          { label: 'Quick task', onClick: () => setTab('task') },
          { label: '5-min sprint', onClick: () => { setTab('timer'); selectSprintMinutes(5) } },
        ]
      : [
          { label: 'Flip jump', prompt: 'Jump!' },
          { label: 'Languages', prompt: 'Which Indian languages are supported?' },
          { label: 'Open workspace', onClick: () => { onOpenWorkspace?.('AI agent'); setOpen(false) } },
        ]

  const vw = typeof window === 'undefined' ? 1280 : window.innerWidth
  const vh = typeof window === 'undefined' ? 800 : window.innerHeight
  const rigW = vw <= 560 ? 58 : RIG_WIDTH
  const rigH = vw <= 560 ? 68 : RIG_HEIGHT
  const onRight = pos.x + rigW / 2 >= vw / 2
  const onBottom = pos.y + rigH / 2 >= vh / 2
  const panelWidth = Math.min(388, vw - 28)
  const panelLeft = onRight
    ? clamp(pos.x + rigW - panelWidth, 14, vw - panelWidth - 14)
    : clamp(pos.x, 14, vw - panelWidth - 14)
  const panelStyle: React.CSSProperties = onBottom
    ? { left: panelLeft, bottom: clamp(vh - pos.y + 8, 16, vh - 140) }
    : { left: panelLeft, top: clamp(pos.y + rigH + 8, 16, vh - 220) }
  const originClass = onBottom
    ? onRight
      ? 'origin-br'
      : 'origin-bl'
    : onRight
      ? 'origin-tr'
      : 'origin-tl'

  const rigClasses = [
    'tp-bot-rig',
    open ? 'is-open' : 'is-idle-hop',
    persona === 'playful' ? 'is-playful' : persona === 'focus' ? 'is-focus-calm' : '',
    isDragging ? 'is-dragging' : '',
    isArcing ? `is-arcing leap-${leapDir}` : '',
    isLanding ? 'is-landing' : '',
    superJumping ? 'is-super-jump' : '',
  ]
    .filter(Boolean)
    .join(' ')

  return (
    <div className="tp-bot-root">
      {open && (
        <section
          className={`tp-bot-panel ${originClass}`}
          style={panelStyle}
          role="dialog"
          aria-label="TaskPilot jumping bot"
        >
          <header className="tp-bot-header">
            <BotMascot mood={mood} eyeOffset={{ x: 0, y: 0 }} small />
            <div className="tp-bot-header-meta">
              <strong>TaskPilot Bot</strong>
              <span>
                {recording
                  ? 'Listening…'
                  : busy
                    ? 'Thinking…'
                    : sprintRunning
                      ? `Sprint running · ${sprintLabel}`
                      : speaking
                        ? 'Speaking aloud'
                        : `${persona[0].toUpperCase()}${persona.slice(1)} · ${roam ? 'Roam on' : 'Anchored'}`}
              </span>
            </div>
            <div className="tp-bot-header-actions">
              <button
                type="button"
                className={`tp-bot-icon-action ${roam ? 'is-active' : ''}`}
                title={roam ? 'Pause roaming hops' : 'Let bot hop around'}
                aria-label={roam ? 'Pause roaming hops' : 'Let bot hop around'}
                onClick={() => setRoam(r => !r)}
              >
                <Footprints size={15} />
              </button>
              <button
                type="button"
                className={`tp-bot-icon-action ${soundOn ? 'is-active' : ''}`}
                title={soundOn ? 'Mute hop sounds' : 'Enable hop sounds'}
                aria-label={soundOn ? 'Mute hop sounds' : 'Enable hop sounds'}
                onClick={() => setSoundOn(s => !s)}
              >
                {soundOn ? <Volume2 size={15} /> : <VolumeX size={15} />}
              </button>
              <button
                type="button"
                className="tp-bot-icon-action"
                title="Reset chat"
                aria-label="Reset chat"
                onClick={() => setMessages([greetingFor(persona)])}
              >
                <RotateCcw size={14} />
              </button>
              <button
                type="button"
                className="tp-bot-icon-action"
                title="Minimize bot"
                aria-label="Minimize bot"
                onClick={() => setOpen(false)}
              >
                <Minus size={17} />
              </button>
            </div>
          </header>

          <nav className="tp-bot-tabs" aria-label="Bot tools">
            <button type="button" className={tab === 'voice' ? 'is-active tp-bot-voice-tab' : 'tp-bot-voice-tab'} onClick={() => setTab('voice')}>
              Voice
            </button>
            <button type="button" className={tab === 'chat' ? 'is-active' : ''} onClick={() => setTab('chat')}>
              Chat
            </button>
            <button type="button" className={tab === 'task' ? 'is-active' : ''} onClick={() => setTab('task')}>
              Quick task
            </button>
            <button type="button" className={tab === 'timer' ? 'is-active' : ''} onClick={() => setTab('timer')}>
              {sprintRunning ? sprintLabel : 'Timer'}
            </button>
          </nav>

          {tab === 'voice' && mode === 'workspace' && <div className="tp-voice-agent-shortcut">
            <strong>Live voice agent{accessMode === 'guest' && typeof guestSecondsLeft === 'number' ? ` · ${Math.floor(guestSecondsLeft / 60)}:${String(guestSecondsLeft % 60).padStart(2, '0')} left` : ''}</strong>
            <p>{voiceSessionActive ? 'Listening live — tasks are created immediately. Say "Schedule team call tomorrow at 5 PM", "Remind me to study in 30 minutes", or "end session".' : voiceCaptureLocked ? 'Connecting to TaskPilot voice. Your conversation will stay here.' : 'Start a voice session to schedule tasks instantly by voice (e.g. "Schedule study tomorrow at 5 PM").'}</p>
            {voiceError && <div className="tp-voice-agent-error" role="alert">{voiceError}</div>}
            {voiceIdleNotice && <div className="tp-voice-agent-status" role="status">{voiceIdleNotice}</div>}
            {liveVoiceLines.length > 0 && <div className="tp-bot-live-transcript" aria-label="Live voice conversation" aria-live="polite">
              {liveVoiceLines.map(line => <div key={line.id} className={`tp-bot-msg ${line.role}`}>
                <small>{line.role === 'bot' ? 'TaskPilot' : 'You'}</small><p>{line.text}</p>
              </div>)}
            </div>}
            {voiceSessionActive
              ? <button type="button" className="tp-voice-agent-button is-stop" onClick={() => window.dispatchEvent(new Event('taskpilot:stop-voice'))}>End voice session</button>
              : <button type="button" className="tp-voice-agent-manual" disabled={voiceCaptureLocked} onClick={() => window.dispatchEvent(new Event('taskpilot:start-voice'))}>Start voice session</button>}
          </div>}
          {tab === 'voice' && mode === 'guest' && <div className="tp-voice-guest">
            <strong>Talk to TaskPilot</strong><p>Sign in or create an account to start a live voice conversation.</p>
            <button type="button" onClick={() => { onOpenWorkspace?.('AI agent'); setOpen(false) }}>Sign in to use voice</button>
          </div>}

          {tab === 'chat' && (
            <>
              <div className="tp-bot-controls-strip">
                <div className="tp-bot-persona-group" role="group" aria-label="Bot mood">
                  {(['playful', 'coach', 'focus'] as Persona[]).map(p => (
                    <button
                      key={p}
                      type="button"
                      className={persona === p ? 'is-active' : ''}
                      onClick={() => {
                        setPersona(p)
                        if (p === 'playful') triggerSuperJump()
                      }}
                    >
                      {p[0].toUpperCase() + p.slice(1)}
                    </button>
                  ))}
                </div>
                <button type="button" className="tp-bot-jump-btn" onClick={() => triggerSuperJump()}>
                  <Zap size={12} /> Jump
                </button>
              </div>

              <div className="tp-bot-messages" ref={listRef} aria-live="polite">
                {voiceCaptureLocked && <div className="tp-bot-voice-lock" role="status">The voice session is active. Live voice turns appear here.</div>}
                {messages.map(msg => (
                  <div key={msg.id} className={`tp-bot-msg ${msg.role}`}>
                    <p>{msg.text}</p>
                    {msg.role === 'bot' && (msg.action || (onSpeak && mode === 'workspace' && !msg.liveVoice && !voiceCaptureLocked)) && (
                      <div className="tp-bot-msg-actions">
                        {msg.action && (
                          <button
                            type="button"
                            className="tp-bot-msg-btn"
                            onClick={() => {
                              msg.action?.onClick()
                              if (msg.action?.label !== 'Open Quick task') setOpen(false)
                            }}
                          >
                            {msg.action.label} <ArrowRight size={13} />
                          </button>
                        )}
                        {onSpeak && mode === 'workspace' && !msg.liveVoice && !voiceCaptureLocked && (
                          speaking ? (
                            <button type="button" className="tp-bot-msg-btn" onClick={() => onStopSpeaking?.()}>
                              <Square size={12} /> Stop
                            </button>
                          ) : (
                            <button
                              type="button"
                              className="tp-bot-msg-btn"
                              onClick={() => void onSpeak(msg.text, msg.language || language)}
                            >
                              <Volume2 size={13} /> Read aloud
                            </button>
                          )
                        )}
                      </div>
                    )}
                  </div>
                ))}
                {busy && (
                  <div className="tp-bot-msg bot" aria-label="Thinking">
                    <div className="tp-bot-typing">
                      <i />
                      <i />
                      <i />
                    </div>
                  </div>
                )}
              </div>

              <div className="tp-bot-quick">
                {quickActions.map(action => (
                  <button
                    key={action.label}
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      if (action.onClick) action.onClick()
                      else if (action.prompt) void sendMessage(action.prompt)
                    }}
                  >
                    {action.label}
                  </button>
                ))}
              </div>

              {recording && (
                <div className="tp-bot-recording-bar">
                  <span>Recording voice…</span>
                  <span>00:{String(recordSeconds).padStart(2, '0')}</span>
                </div>
              )}

              <form
                className="tp-bot-composer"
                onSubmit={e => {
                  e.preventDefault()
                  void sendMessage()
                }}
              >
                <input
                  ref={inputRef}
                  className="tp-bot-input"
                  value={input}
                  onChange={e => setInput(e.target.value)}
                  placeholder={mode === 'workspace' ? 'Ask or type "jump"…' : 'Ask about TaskPilot…'}
                  aria-label="Message TaskPilot Bot"
                  disabled={busy}
                />
                {mode === 'workspace' && onTranscribe && (
                  <button
                    type="button"
                    className={`tp-bot-mic ${recording ? 'is-recording' : ''}`}
                    title={voiceCaptureLocked ? 'Unavailable while a live voice session is active' : recording ? 'Stop recording' : 'Voice input'}
                    aria-label={voiceCaptureLocked ? 'Voice input unavailable while the voice agent is active' : recording ? 'Stop recording' : 'Voice input'}
                    disabled={busy || voiceCaptureLocked}
                    onClick={() => void toggleMic()}
                  >
                    {recording ? <Square size={15} /> : <Mic size={17} />}
                  </button>
                )}
                <button
                  type="submit"
                  className="tp-bot-send"
                  title="Send message"
                  aria-label="Send message"
                  disabled={busy || !input.trim()}
                >
                  <Send size={16} />
                </button>
              </form>
            </>
          )}

          {tab === 'task' && (
            <form className="tp-bot-pane" onSubmit={e => void submitQuickTask(e)}>
              <div>
                <h3>Quick task capture</h3>
                <p>Drop a task straight into your queue without leaving your current page.</p>
              </div>
              <input
                className="tp-bot-input"
                placeholder="What needs to get done?"
                maxLength={200}
                value={taskTitle}
                onChange={e => setTaskTitle(e.target.value)}
                required
                disabled={taskBusy}
              />
              <div>
                <p style={{ marginBottom: 7, fontSize: 12 }}>Priority</p>
                <div className="tp-bot-priority-row">
                  {(['low', 'medium', 'high'] as const).map(level => (
                    <button
                      key={level}
                      type="button"
                      className={`${level} ${taskPriority === level ? 'is-active' : ''}`}
                      onClick={() => setTaskPriority(level)}
                    >
                      {level}
                    </button>
                  ))}
                </div>
              </div>
              <button type="submit" className="tp-bot-primary-btn" disabled={taskBusy || !taskTitle.trim()}>
                <Plus size={16} /> {taskBusy ? 'Saving…' : 'Add task'}
              </button>
              {mode === 'guest' && onOpenWorkspace && (
                <button
                  type="button"
                  className="tp-bot-secondary-btn"
                  onClick={() => {
                    onOpenWorkspace('Tasks')
                    setOpen(false)
                  }}
                >
                  Sign in to save tasks
                </button>
              )}
              {taskFeedback && (
                <div className={`tp-bot-feedback ${taskFeedback.error ? 'is-error' : ''}`} role="status">
                  {taskFeedback.text}
                </div>
              )}
            </form>
          )}

          {tab === 'timer' && (
            <div className="tp-bot-pane">
              <div>
                <h3>Mini focus sprint</h3>
                <p>Minimize the bot anytime—a live progress ring stays wrapped around it while it hops.</p>
              </div>
              <div className="tp-bot-timer-display">
                <strong>{sprintLabel}</strong>
                <span>{sprintRunning ? 'Sprint in progress' : sprintLeft === 0 ? 'Complete!' : 'Ready to start'}</span>
              </div>
              <div className="tp-bot-duration-row">
                {[5, 15, 25].map(mins => (
                  <button
                    key={mins}
                    type="button"
                    className={sprintTotal === mins * 60 ? 'is-active' : ''}
                    disabled={sprintRunning}
                    onClick={() => selectSprintMinutes(mins)}
                  >
                    {mins} min
                  </button>
                ))}
              </div>
              <div className="tp-bot-timer-actions">
                <button type="button" className="tp-bot-primary-btn" onClick={startOrPauseSprint}>
                  {sprintRunning ? <Pause size={16} /> : <Play size={16} />}
                  {sprintRunning ? 'Pause' : 'Start sprint'}
                </button>
                <button
                  type="button"
                  className="tp-bot-secondary-btn"
                  aria-label="Reset sprint"
                  onClick={() => {
                    setSprintRunning(false)
                    setSprintLeft(sprintTotal)
                  }}
                >
                  <RotateCcw size={15} />
                </button>
              </div>
            </div>
          )}
        </section>
      )}

      <div
        className={rigClasses}
        style={{ left: pos.x, top: pos.y }}
        onMouseEnter={() => setHovered(true)}
        onMouseLeave={() => setHovered(false)}
      >
        <div className="tp-bot-shadow" aria-hidden="true" />
        {burstKey > 0 && <div key={burstKey} className="tp-bot-burst" aria-hidden="true" />}

        <button
          ref={launcherRef}
          type="button"
          className={[
            'tp-bot-launcher',
            `state-${mood}`,
            isDragging ? 'is-dragging' : '',
          ]
            .filter(Boolean)
            .join(' ')}
          aria-label={open ? 'Close TaskPilot Bot' : 'Open TaskPilot Bot'}
          aria-expanded={open}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
        >
          {(sprintRunning || sprintLeft < sprintTotal) && (
            <svg className="tp-bot-progress-ring" viewBox="0 0 74 74" aria-hidden="true">
              <circle cx="37" cy="37" r="34" fill="none" stroke="rgba(168,148,255,0.18)" strokeWidth="3" />
              <circle
                cx="37"
                cy="37"
                r="34"
                fill="none"
                stroke="#71d9f5"
                strokeWidth="3"
                strokeLinecap="round"
                strokeDasharray={ringCircumference}
                strokeDashoffset={ringCircumference * (1 - sprintPct)}
              />
            </svg>
          )}
          <span className="tp-bot-halo" aria-hidden="true" />
          <BotMascot mood={mood} eyeOffset={open ? { x: 0, y: 0 } : eyeOffset} />
          {!open && (sprintRunning ? (
            <span className="tp-bot-count is-timer" aria-label={`Sprint time left ${sprintLabel}`}>
              {sprintLabel}
            </span>
          ) : mode === 'workspace' && pendingCount > 0 ? (
            <span className="tp-bot-count" aria-label={`${pendingCount} pending tasks`}>
              {pendingCount > 99 ? '99+' : pendingCount}
            </span>
          ) : null)}
        </button>
      </div>
    </div>
  )
}
