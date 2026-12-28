import { useEffect, useRef, useState } from 'react'
import { AgentState, ConversationAgent, InteractionType, type InteractionConfig, type ServerTranscriptMsg } from '@sarvam/voice-agents-sdk/browser'
import { getActorHeaders, voiceAgentProxyBase } from './api'
import { MobileVoiceAudio } from './MobileVoiceAudio'

const voiceApp = {
  orgId: '01a2a7e5-dd83-7367-8c42-d9c358224923',
  workspaceId: '01a2a7e5-dd88-7257-91ea-1bc1fc391f07',
  appId: 'Conversatio-8bd4cb55-be30',
}

const stateLabel: Record<AgentState, string> = {
  [AgentState.IDLE]: 'Ready when you are',
  [AgentState.CONNECTING]: 'Connecting to your voice agent…',
  [AgentState.CONNECTED]: 'Connected · starting microphone',
  [AgentState.LISTENING]: 'Listening',
  [AgentState.SPEAKING]: 'Speaking',
  [AgentState.ERROR]: 'Connection error',
}

const endSessionRequest = /\b(?:end|stop|close|finish|exit|quit)\s+(?:the\s+|this\s+|my\s+)?(?:voice\s+)?(?:session|call|chat|conversation)\b|\b(?:hang\s+up|stop\s+listening|stop\s+talking|good\s?bye|bye\s+bye)\b|సెషన్\s*(?:ఆపు|ముగించు|బంధ్|ఆపండి|ముగించండి)|सेशन\s*(?:बंद|खत्म|समाप्त|रोको|रोकें)|சேசன்|அமர்வை\s*(?:நிறுத்து|முடி)|সেশন\s*(?:বন্ধ|শেষ)|સત્ર\s*(?:બંધ|સમાપ્ત)|ಸೆಷನ್\s*(?:ನಿಲ್ಲಿಸಿ|ಮುಗಿಸಿ)|സെഷൻ\s*(?:നിർത്തൂ|അവസാനിപ്പിക്കൂ)|सत्र\s*(?:थांबवा|बंद|संपवा)|ਸੈਸ਼ਨ\s*(?:ਬੰਦ|ਖ਼ਤਮ)|ସେସନ୍\s*(?:ବନ୍ଦ|ଶେଷ)/iu

const taskActionRequest = /\b(?:schedule|reschedule|remind\s+me|set\s+(?:a\s+|an\s+|new\s+)?(?:task|reminder)|create\s+(?:a\s+|an\s+|new\s+)?(?:task|reminder)|add\s+(?:a\s+|an\s+|new\s+)?(?:task|reminder)|make\s+(?:a\s+|an\s+|new\s+)?(?:task|reminder)|new\s+task|book\s+(?:a\s+)?(?:time|slot)|put\s+.+\s+on\s+(?:my\s+)?(?:schedule|calendar|tasks?)|complete\s+(?:the\s+)?task|mark\s+.+\s+(?:done|complete|completed))\b|షెడ్యూల్|గుర్తు\s*చేయ|గుర్తుచేయ|పని\s*చేర్చ|టాస్క్|शेड्यूल|याद\s*दिला|समय\s*तय|कार्य\s*जोड़|टास्क|நினைவூட்ட|திட்டமிட|সূচি|মনে\s*করিয়ে|સમયપત્રક|ನೆನಪಿಸು|ഓർമ്മിപ്പ|आठवण|ਯਾਦ\s*ਦਿਵਾ|ସୂଚୀ/iu

const explicitScheduleRequest = /\b(?:schedule|reschedule|remind\s+me|set\s+(?:a\s+|an\s+|new\s+)?reminder|create\s+(?:a\s+|an\s+|new\s+)?reminder|add\s+(?:a\s+|an\s+|new\s+)?reminder|book\s+(?:a\s+)?(?:time|slot)|put\s+.+\s+on\s+(?:my\s+)?(?:schedule|calendar))\b|షెడ్యూల్|గుర్తు\s*చేయ|గుర్తుచేయ|शेड्यूल|याद\s*दिला|समय\s*तय|நினைவூட்ட|திட்டமிட|সূচি|মনে\s*করিয়ে|સમયપત્રક|ನೆನಪಿಸು|ഓർമ്മിപ്പ|आठवण|ਯਾਦ\s*ਦਿਵਾ|ସୂଚୀ/iu

export function VoiceAgentControl({ language, userId, onScheduleCommand }: {
  language: string
  userId: string
  onScheduleCommand: (text: string, options?: { requireScheduled?: boolean }) => Promise<{ message: string; needsClarification: boolean }>
}) {
  const scheduleAction = useRef(onScheduleCommand)
  scheduleAction.current = onScheduleCommand
  const recentCommands = useRef(new Map<string, number>())
  const commandPending = useRef(false)
  const clarification = useRef('')
  const pendingRequireScheduled = useRef(false)
  const agentRef = useRef<ConversationAgent | null>(null)
  const [state, setState] = useState<AgentState>(AgentState.IDLE)
  const [error, setError] = useState('')
  const [lines, setLines] = useState<Array<{ role: string; content: string }>>([])
  const [busy, setBusy] = useState(false)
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
      window.dispatchEvent(new CustomEvent('taskpilot:voice-idle-timeout'))
      void stop()
    }, 15000)
  }

  useEffect(() => () => {
    sessionReadyRef.current = false
    clearIdleTimer()
    const agent = agentRef.current
    agentRef.current = null
    if (agent) void agent.stop().catch(() => undefined)
  }, [])

  async function start() {
    if (busy || agentRef.current) return
    clarification.current = ''
    pendingRequireScheduled.current = false
    recentCommands.current.clear()
    sessionReadyRef.current = false
    clearIdleTimer()
    setBusy(true)
    setError('')
    setLines([])
    const audioInterface = new MobileVoiceAudio()
    try {
      audioInterface.prepare()
      await audioInterface.ready()
      const actorHeaders = await getActorHeaders()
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
          const text = message.content.trim()
          if (role !== 'user' || !text) return
          if (endSessionRequest.test(text)) {
            clarification.current = ''
            pendingRequireScheduled.current = false
            window.dispatchEvent(new CustomEvent('taskpilot:voice-transcript', {
              detail: { role: 'assistant', content: 'Ending voice session. Goodbye!' },
            }))
            window.dispatchEvent(new CustomEvent('taskpilot:voice-ended-by-user'))
            void stop()
            return
          }
          if (!clarification.current && !taskActionRequest.test(text)) return
          const key = text.toLocaleLowerCase().replace(/\s+/g, ' ')
          const timestamp = Date.now()
          for (const [previous, time] of recentCommands.current) {
            if (timestamp - time > 30000) recentCommands.current.delete(previous)
          }
          if (recentCommands.current.has(key)) return
          if (commandPending.current) {
            window.dispatchEvent(new CustomEvent('taskpilot:voice-transcript', { detail: {
              role: 'assistant', content: 'Your previous task request is still processing. Please repeat this after it finishes.'
            } }))
            return
          }
          recentCommands.current.set(key, timestamp)
          commandPending.current = true
          const announce = (content: string) => window.dispatchEvent(new CustomEvent('taskpilot:voice-transcript', {
            detail: { role: 'assistant', content }
          }))
          const previousRequest = clarification.current
          const requireScheduled = previousRequest ? pendingRequireScheduled.current : explicitScheduleRequest.test(text)
          const requestText = previousRequest ? 'Original request: ' + previousRequest + '\nClarification: ' + text : text
          clarification.current = ''
          pendingRequireScheduled.current = false
          announce(requireScheduled ? 'Checking your schedule request in TaskPilot…' : 'Updating your tasks in TaskPilot…')
          void (async () => {
            try {
              const result = await scheduleAction.current(requestText, { requireScheduled })
              if (result.needsClarification) {
                clarification.current = requestText
                pendingRequireScheduled.current = requireScheduled
              }
              announce(result.message)
            } catch (cause) {
              announce('TaskPilot could not confirm that task change. Check Tasks before trying again. ' +
                (cause instanceof Error ? cause.message : ''))
            } finally { commandPending.current = false }
          })()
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
      const name = cause instanceof Error ? cause.name : ''
      const message = name === 'NotAllowedError' || name === 'SecurityError'
        ? 'Microphone access was denied. Allow microphone access in your browser settings and try again.'
        : name === 'NotFoundError' ? 'No microphone was found on this device.'
        : name === 'NotReadableError' ? 'The microphone is in use. Close other recording apps and try again.'
        : cause instanceof Error ? cause.message : 'Could not start the voice agent.'
      setError(message.replace(/X-API-Key[^\s]*/gi, ''))
      await audioInterface.stop().catch(() => undefined)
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

  const active = agentRef.current !== null
  useEffect(() => {
    window.dispatchEvent(new CustomEvent('taskpilot:voice-state', { detail: { active, busy, error } }))
  }, [active, busy, error])
  const status = stateLabel[state]
  return <section className="tp-voice-agent" aria-label="Sarvam live voice agent">
    <div className="tp-voice-agent-heading">
      <span className={`tp-voice-agent-indicator ${active ? 'is-active' : ''}`} />
      <div><h3>Live voice agent</h3><p>{status}</p></div>
    </div>
    <p className="tp-voice-agent-copy">Start a live conversation when you are ready. Your microphone stays off until the session starts.</p>
    {lines.length > 0 && <div className="tp-voice-agent-transcript" aria-live="polite">
      {lines.map((line, index) => <p key={`${index}-${line.role}`}><strong>{line.role === 'assistant' ? 'Agent' : 'You'}:</strong> {line.content}</p>)}
    </div>}
    {error && <p className="tp-voice-agent-error" role="alert">{error}</p>}
    {active
      ? <button type="button" className="tp-voice-agent-button is-stop" disabled={busy} onClick={() => void stop()}>{busy ? 'Ending…' : 'End voice session'}</button>
      : <div className="tp-voice-agent-actions">
          <button type="button" className="tp-voice-agent-manual" disabled={busy} onClick={() => void start()}>{busy ? 'Connecting…' : 'Start voice session'}</button>
        </div>}
    <small>Internet and microphone access are required. End the session to turn the microphone off.</small>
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
