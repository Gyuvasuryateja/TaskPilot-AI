import { useEffect, useRef, useState } from 'react'
import { AgentState, BrowserAudioInterface, ConversationAgent, InteractionType, type InteractionConfig, type ServerTranscriptMsg } from '@sarvam/voice-agents-sdk/browser'
import { getActorHeaders, voiceAgentProxyBase } from './api'

type WakeResult = { transcript: string }
type WakeRecognitionEvent = { resultIndex: number; results: ArrayLike<{ length: number; isFinal: boolean; [index: number]: WakeResult }> }
type WakeRecognition = {
  continuous: boolean
  interimResults: boolean
  lang: string
  onresult: ((event: WakeRecognitionEvent) => void) | null
  onerror: ((event: { error: string }) => void) | null
  onend: (() => void) | null
  start: () => void
  stop: () => void
}
type WakeRecognitionWindow = Window & {
  SpeechRecognition?: new () => WakeRecognition
  webkitSpeechRecognition?: new () => WakeRecognition
}

const voiceApp = {
  orgId: '01a2a7e5-dd83-7367-8c42-d9c358224923',
  workspaceId: '01a2a7e5-dd88-7257-91ea-1bc1fc391f07',
  appId: 'Conversatio-8bd4cb55-be30',
}

class StableBrowserAudioInterface extends BrowserAudioInterface {
  private readonly playbackPrebufferMs = 1000
  private pendingAudio: Array<{ audio: Uint8Array; sampleRate: number; durationMs: number }> = []
  private pendingDurationMs = 0
  private scheduledUntilMs = 0
  private drainQueue = Promise.resolve()
  private playbackStarted = false
  private onStartError?: (cause: unknown) => void

  constructor(onStartError?: (cause: unknown) => void) {
    super(16000)
    this.onStartError = onStartError
  }

  override async start(inputCallback: (audioData: Uint8Array, frameCount: number) => Promise<void>) {
    this.resetPlaybackBuffer()
    try { await super.start(inputCallback) }
    catch (cause) { this.onStartError?.(cause); throw cause }
  }

  override output(audio: Uint8Array, sampleRate = 16000): Promise<void> {
    const durationMs = audio.byteLength / 2 / sampleRate * 1000
    this.pendingAudio.push({ audio: audio.slice(), sampleRate, durationMs })
    this.pendingDurationMs += durationMs
    if (!this.playbackStarted && this.pendingDurationMs < this.playbackPrebufferMs) return Promise.resolve()
    this.playbackStarted = true
    this.drainQueue = this.drainQueue.catch(() => undefined).then(() => this.flushPendingAudio())
    return this.drainQueue
  }

  override interrupt() {
    this.resetPlaybackBuffer()
    super.interrupt()
  }

  override async stop() {
    this.resetPlaybackBuffer()
    await super.stop()
  }

  private async flushPendingAudio() {
    while (this.pendingAudio.length > 0) {
      const now = performance.now()
      if (this.scheduledUntilMs <= now) this.scheduledUntilMs = now
      if (this.scheduledUntilMs - now > this.playbackPrebufferMs) break
      const next = this.pendingAudio.shift()
      if (!next) break
      await super.output(next.audio, next.sampleRate)
      this.pendingDurationMs = Math.max(0, this.pendingDurationMs - next.durationMs)
      this.scheduledUntilMs += next.durationMs
    }
  }

  private resetPlaybackBuffer() {
    this.pendingAudio = []
    this.pendingDurationMs = 0
    this.scheduledUntilMs = 0
    this.playbackStarted = false
    this.drainQueue = Promise.resolve()
  }
}

const stateLabel: Record<AgentState, string> = {
  [AgentState.IDLE]: 'Ready when you are',
  [AgentState.CONNECTING]: 'Connecting to your voice agent…',
  [AgentState.CONNECTED]: 'Connected · starting microphone',
  [AgentState.LISTENING]: 'Listening',
  [AgentState.SPEAKING]: 'Speaking',
  [AgentState.ERROR]: 'Connection error',
}

export function VoiceAgentControl({ language, userId }: { language: string; userId: string }) {
  const agentRef = useRef<ConversationAgent | null>(null)
  const [state, setState] = useState<AgentState>(AgentState.IDLE)
  const [error, setError] = useState('')
  const [lines, setLines] = useState<Array<{ role: string; content: string }>>([])
  const [busy, setBusy] = useState(false)
  const [wakeEnabled, setWakeEnabled] = useState(false)
  const [wakeError, setWakeError] = useState('')
  const wakeRef = useRef<WakeRecognition | null>(null)
  const wakeArmed = useRef(false)
  const idleTimerRef = useRef<number | null>(null)
  const sessionReadyRef = useRef(false)
  const startAction = useRef<() => void>(() => undefined)
  const stopAction = useRef<() => void>(() => undefined)

  function clearIdleTimer() {
    if (idleTimerRef.current !== null) window.clearTimeout(idleTimerRef.current)
    idleTimerRef.current = null
  }

  function resetIdleTimer() {
    if (!sessionReadyRef.current) return
    clearIdleTimer()
    idleTimerRef.current = window.setTimeout(() => {
      idleTimerRef.current = null
      sessionReadyRef.current = false
      setWakeError('Voice session ended after 15 seconds without activity.')
      window.dispatchEvent(new CustomEvent('taskpilot:voice-idle-timeout'))
      void stop()
    }, 15000)
  }

  function stopWakeWord() {
    wakeArmed.current = false
    const recognizer = wakeRef.current
    wakeRef.current = null
    if (recognizer) { recognizer.onend = null; recognizer.stop() }
    setWakeEnabled(false)
  }

  useEffect(() => () => {
    wakeArmed.current = false
    sessionReadyRef.current = false
    clearIdleTimer()
    const recognizer = wakeRef.current
    wakeRef.current = null
    if (recognizer) { recognizer.onend = null; recognizer.stop() }
    const agent = agentRef.current
    agentRef.current = null
    if (agent) void agent.stop().catch(() => undefined)
  }, [])

  useEffect(() => {
    const onVisibility = () => {
      const recognizer = wakeRef.current
      if (document.visibilityState === 'visible' && wakeArmed.current && recognizer) {
        try { recognizer.start() } catch { /* Recognition may already be restarting. */ }
      }
    }
    document.addEventListener('visibilitychange', onVisibility)
    return () => document.removeEventListener('visibilitychange', onVisibility)
  }, [])

  async function start() {
    if (busy || agentRef.current) return
    sessionReadyRef.current = false
    clearIdleTimer()
    stopWakeWord()
    setBusy(true)
    setError('')
    setWakeError('')
    setLines([])
    try {
      const actorHeaders = await getActorHeaders()
      const audioInterface = new StableBrowserAudioInterface(cause => {
        sessionReadyRef.current = false
        clearIdleTimer()
        const detail = cause instanceof DOMException && cause.name === 'NotAllowedError'
          ? 'Microphone permission was denied. Allow microphone access for this site, then try again.'
          : cause instanceof DOMException && cause.name === 'NotFoundError'
            ? 'No microphone was found. Connect a microphone, then try again.'
            : cause instanceof DOMException && cause.name === 'NotReadableError'
              ? 'The microphone is busy in another app or browser tab. Close it and try again.'
              : cause instanceof Error ? cause.message : 'Could not start microphone capture.'
        setError(detail)
        setState(AgentState.ERROR)
        const failed = agentRef.current
        agentRef.current = null
        if (failed) void failed.stop().catch(() => undefined)
      })
      const sdk = new ConversationAgent({
        apiKey: '',
        baseUrl: voiceAgentProxyBase,
        customHeaders: actorHeaders,
        config: {
          org_id: voiceApp.orgId,
          workspace_id: voiceApp.workspaceId,
          app_id: voiceApp.appId,
          user_identifier: userId,
          user_identifier_type: 'custom',
          interaction_type: InteractionType.CALL,
          input_sample_rate: 16000,
          output_sample_rate: 16000,
          initial_language_name: languageName(language) as InteractionConfig['initial_language_name'],
        },
        audioInterface,
        stateCallback: next => {
          setState(next)
          if (next === AgentState.ERROR) {
            sessionReadyRef.current = false
            clearIdleTimer()
            setError(current => current || 'The voice connection ended unexpectedly. Start a new session to reconnect.')
            const failed = agentRef.current
            agentRef.current = null
            if (failed) void failed.stop().catch(() => undefined)
          } else if (next === AgentState.IDLE && sessionReadyRef.current) {
            sessionReadyRef.current = false
            clearIdleTimer()
            const ended = agentRef.current
            agentRef.current = null
            if (ended) void ended.stop().catch(() => undefined)
          } else {
            resetIdleTimer()
          }
        },
        transcriptCallback: async (message: ServerTranscriptMsg) => {
          const role = ['bot', 'assistant', 'agent'].includes(String(message.role).toLowerCase()) ? 'assistant' : 'user'
          setLines(current => [...current.slice(-7), { role, content: message.content }])
          resetIdleTimer()
          window.dispatchEvent(new CustomEvent('taskpilot:voice-transcript', { detail: { role, content: message.content } }))
        },
      })
      agentRef.current = sdk
      await sdk.start()
      const connected = await sdk.waitForConnect(15)
      if (!connected) throw new Error('The voice agent did not connect. Please try again.')
      sessionReadyRef.current = true
      resetIdleTimer()
      window.dispatchEvent(new CustomEvent('taskpilot:voice-started'))
    } catch (cause) {
      sessionReadyRef.current = false
      clearIdleTimer()
      const message = cause instanceof Error ? cause.message : 'Could not start the voice agent.'
      setError(current => current || message.replace(/X-API-Key[^\s]*/gi, ''))
      const failed = agentRef.current
      agentRef.current = null
      if (failed) await failed.stop().catch(() => undefined)
      setState(AgentState.ERROR)
    } finally {
      setBusy(false)
    }
  }

  async function stop() {
    const current = agentRef.current
    if (!current) return
    sessionReadyRef.current = false
    clearIdleTimer()
    agentRef.current = null
    setBusy(true)
    try { await current.stop() }
    catch { setError('The session could not close cleanly. You can start a new session.') }
    finally { setState(AgentState.IDLE); setBusy(false) }
  }

  startAction.current = () => { void start() }
  stopAction.current = () => { void stop() }
  useEffect(() => {
    const onStart = () => startAction.current()
    const onStop = () => stopAction.current()
    window.addEventListener('taskpilot:start-voice', onStart)
    window.addEventListener('taskpilot:stop-voice', onStop)
    return () => {
      window.removeEventListener('taskpilot:start-voice', onStart)
      window.removeEventListener('taskpilot:stop-voice', onStop)
    }
  }, [])

  async function enableWakeWord() {
    if (busy || agentRef.current || wakeArmed.current) return
    const browserWindow = window as WakeRecognitionWindow
    const Recognition = browserWindow.SpeechRecognition || browserWindow.webkitSpeechRecognition
    if (!Recognition) {
      setWakeError('Wake-word listening is not supported by this browser. Use Start voice session instead.')
      return
    }
    setBusy(true)
    setWakeError('')
    try {
      const permissionStream = await navigator.mediaDevices.getUserMedia({ audio: true })
      permissionStream.getTracks().forEach(track => track.stop())
      const recognizer = new Recognition()
      recognizer.continuous = true
      recognizer.interimResults = true
      recognizer.lang = 'en-IN'
      recognizer.onresult = event => {
        const transcript = Array.from({ length: event.results.length - event.resultIndex }, (_, index) => {
          const result = event.results[event.resultIndex + index]
          return result?.[0]?.transcript || ''
        }).join(' ').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()
        if (!/\bhey\s+task\s*pilot\b/.test(transcript)) return
        wakeArmed.current = false
        recognizer.onend = () => {
          wakeRef.current = null
          setWakeEnabled(false)
          setWakeError('Hey TaskPilot heard. Starting voice conversation…')
          void start()
        }
        try { recognizer.stop() } catch { /* It may already have stopped. */ }
      }
      recognizer.onerror = event => {
        if (event.error === 'not-allowed' || event.error === 'service-not-allowed') {
          wakeArmed.current = false
          setWakeEnabled(false)
          setWakeError('Microphone or speech recognition permission was denied. Allow it in browser settings, then try again.')
        } else if (event.error === 'network') {
          wakeArmed.current = false
          setWakeEnabled(false)
          setWakeError('Wake-word recognition needs a network connection. Try again or start the voice session manually.')
        }
      }
      recognizer.onend = () => {
        if (!wakeArmed.current || document.visibilityState !== 'visible') return
        window.setTimeout(() => {
          if (!wakeArmed.current || document.visibilityState !== 'visible') return
          try { recognizer.start() } catch { /* A recognizer can still be transitioning. */ }
        }, 350)
      }
      wakeRef.current = recognizer
      wakeArmed.current = true
      recognizer.start()
      setWakeEnabled(true)
    } catch (cause) {
      wakeArmed.current = false
      const failedRecognizer = wakeRef.current
      wakeRef.current = null
      if (failedRecognizer) { failedRecognizer.onend = null; try { failedRecognizer.stop() } catch { /* Ignore an inactive recognizer. */ } }
      setWakeEnabled(false)
      const denied = cause instanceof DOMException && cause.name === 'NotAllowedError'
      setWakeError(denied
        ? 'Microphone permission was denied. Allow it in browser settings, then try again.'
        : 'Could not enable wake-word listening. Check microphone access and try again.')
    } finally {
      setBusy(false)
    }
  }

  const active = agentRef.current !== null
  function toggleWakeControl() {
    if (busy) return
    setWakeError('')
    if (active) { void stop(); return }
    if (wakeEnabled) { stopWakeWord(); return }
    void enableWakeWord()
  }
  useEffect(() => {
    window.dispatchEvent(new CustomEvent('taskpilot:voice-state', { detail: { wakeEnabled, active, busy } }))
  }, [wakeEnabled, active, busy])
  const status = wakeEnabled && !active ? 'Quietly listening for “Hey TaskPilot”' : stateLabel[state]
  return <section className="tp-voice-agent" aria-label="Sarvam live voice agent">
    <div className="tp-voice-agent-heading">
      <span className={`tp-voice-agent-indicator ${active || wakeEnabled ? 'is-active' : ''}`} />
      <div><h3>Live voice agent</h3><p>{status}</p></div>
    </div>
    <p className="tp-voice-agent-copy">Enable wake listening, then say “Hey TaskPilot” to start. The voice agent stays quiet until you wake it.</p>
    {lines.length > 0 && <div className="tp-voice-agent-transcript" aria-live="polite">
      {lines.map((line, index) => <p key={`${index}-${line.role}`}><strong>{line.role === 'assistant' ? 'Agent' : 'You'}:</strong> {line.content}</p>)}
    </div>}
    {error && <p className="tp-voice-agent-error" role="alert">{error}</p>}
    {wakeError && <p className={wakeError.startsWith('Hey TaskPilot heard') ? 'tp-voice-agent-status' : 'tp-voice-agent-error'} role="status">{wakeError}</p>}
    {wakeEnabled && !active && <div className="tp-wake-status" role="status"><span className="tp-wake-dot" /> Quietly listening for “Hey TaskPilot”</div>}
    {active
      ? <button type="button" className="tp-voice-agent-button is-stop" disabled={busy} onClick={() => void stop()}>{busy ? 'Ending…' : 'End voice session'}</button>
      : <div className="tp-voice-agent-actions">
          <button type="button" className="tp-voice-agent-manual" disabled={busy} onClick={() => void start()}>{busy ? 'Connecting…' : 'Start voice session'}</button>
        </div>}
    <small>Wake listening stays on only while enabled and TaskPilot is open. Your browser may process wake-word audio online. Internet and microphone access are required.</small>
    <div className="tp-wake-toggle-row">
      <div title={wakeError || (active ? 'Live voice conversation' : 'Wake phrase')}><strong>Hey TaskPilot</strong><span>{active ? 'Live conversation' : wakeError || 'Wake phrase'}</span></div>
      <button type="button" role="switch" aria-checked={wakeEnabled} aria-label={active ? 'End Hey TaskPilot voice session' : wakeEnabled ? 'Turn Hey TaskPilot wake phrase off' : 'Turn Hey TaskPilot wake phrase on'} title={active ? 'Click to end the live voice conversation' : wakeError || 'Toggle Hey TaskPilot wake phrase'}
        className={'tp-wake-toggle ' + (wakeEnabled || active ? 'is-on' : '')} disabled={busy}
        onClick={toggleWakeControl}>
        <span>{active ? 'LIVE' : wakeEnabled ? 'ON' : 'OFF'}</span><i />
      </button>
    </div>
  </section>
}

function languageName(code: string) {
  const names: Record<string, string> = {
    'en-IN': 'English', 'bn-IN': 'Bengali', 'gu-IN': 'Gujarati', 'hi-IN': 'Hindi',
    'kn-IN': 'Kannada', 'ml-IN': 'Malayalam', 'mr-IN': 'Marathi', 'od-IN': 'Odia',
    'pa-IN': 'Punjabi', 'ta-IN': 'Tamil', 'te-IN': 'Telugu',
  }
  return names[code] || 'English'
}
