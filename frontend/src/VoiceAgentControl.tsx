import { useEffect, useRef, useState } from 'react'
import { AgentState, BrowserAudioInterface, ConversationAgent, InteractionType, type InteractionConfig, type ServerTranscriptMsg } from '@sarvam/voice-agents-sdk/browser'
import { auth, voiceAgentProxyBase } from './api'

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

export function VoiceAgentControl({ language }: { language: string }) {
  const agentRef = useRef<ConversationAgent | null>(null)
  const [state, setState] = useState<AgentState>(AgentState.IDLE)
  const [error, setError] = useState('')
  const [lines, setLines] = useState<Array<{ role: string; content: string }>>([])
  const [busy, setBusy] = useState(false)

  useEffect(() => () => {
    const agent = agentRef.current
    agentRef.current = null
    if (agent) void agent.stop().catch(() => undefined)
  }, [])

  async function start() {
    if (busy || agentRef.current) return
    setBusy(true)
    setError('')
    setLines([])
    try {
      const currentUser = auth?.currentUser
      if (!currentUser) throw new Error('Sign in to start the live voice agent.')
      const token = await currentUser.getIdToken()
      const sdk = new ConversationAgent({
        apiKey: '',
        baseUrl: voiceAgentProxyBase,
        customHeaders: { Authorization: `Bearer ${token}` },
        config: {
          org_id: voiceApp.orgId,
          workspace_id: voiceApp.workspaceId,
          app_id: voiceApp.appId,
          user_identifier: currentUser.uid,
          user_identifier_type: 'custom',
          interaction_type: InteractionType.CALL,
          input_sample_rate: 16000,
          output_sample_rate: 16000,
          initial_language_name: languageName(language) as InteractionConfig['initial_language_name'],
        },
        audioInterface: new BrowserAudioInterface(),
        stateCallback: next => setState(next),
        transcriptCallback: async (message: ServerTranscriptMsg) => {
          setLines(current => [...current.slice(-7), { role: message.role, content: message.content }])
        },
      })
      agentRef.current = sdk
      await sdk.start()
      const connected = await sdk.waitForConnect(15)
      if (!connected) throw new Error('The voice agent did not connect. Please try again.')
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : 'Could not start the voice agent.'
      setError(message.replace(/X-API-Key[^\s]*/gi, ''))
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
    agentRef.current = null
    setBusy(true)
    try { await current.stop() }
    catch { setError('The session could not close cleanly. You can start a new session.') }
    finally { setState(AgentState.IDLE); setBusy(false) }
  }

  const active = agentRef.current !== null
  return <section className="tp-voice-agent" aria-label="Sarvam live voice agent">
    <div className="tp-voice-agent-heading">
      <span className={`tp-voice-agent-indicator ${active ? 'is-active' : ''}`} />
      <div><h3>Live voice agent</h3><p>{stateLabel[state]}</p></div>
    </div>
    <p className="tp-voice-agent-copy">Talk naturally with your Sarvam agent. Your browser will ask for microphone access when you start.</p>
    {lines.length > 0 && <div className="tp-voice-agent-transcript" aria-live="polite">
      {lines.map((line, index) => <p key={`${index}-${line.role}`}><strong>{line.role === 'assistant' ? 'Agent' : 'You'}:</strong> {line.content}</p>)}
    </div>}
    {error && <p className="tp-voice-agent-error" role="alert">{error}</p>}
    {active
      ? <button type="button" className="tp-voice-agent-button is-stop" disabled={busy} onClick={() => void stop()}>{busy ? 'Ending…' : 'End voice session'}</button>
      : <button type="button" className="tp-voice-agent-button" disabled={busy} onClick={() => void start()}>{busy ? 'Connecting…' : 'Start live voice session'}</button>}
    <small>Uses Sarvam Voice Agents. Internet and microphone access are required.</small>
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
