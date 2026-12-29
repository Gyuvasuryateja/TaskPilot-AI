import { useEffect, useRef, useState } from 'react'
import { Globe, Link, Square, Volume2 } from 'lucide-react'
import { request } from './api'
import './website-assistant.css'

const languages = [
  ['en-IN', 'English'], ['te-IN', 'Telugu · తెలుగు'], ['hi-IN', 'Hindi · हिन्दी'],
  ['bn-IN', 'Bengali · বাংলা'], ['gu-IN', 'Gujarati · ગુજરાતી'], ['kn-IN', 'Kannada · ಕನ್ನಡ'],
  ['ml-IN', 'Malayalam · മലയാളം'], ['mr-IN', 'Marathi · मराठी'], ['od-IN', 'Odia · ଓଡ଼ିଆ'],
  ['pa-IN', 'Punjabi · ਪੰਜਾਬੀ'], ['ta-IN', 'Tamil · தமிழ்'],
]
type Result = { status: string; answer?: string; sources?: string[]; unavailable?: string[]; language?: string }

export function WebsiteAssistant({ language, speak, speaking, stopSpeaking }: {
  language: string
  speak: (text: string, language: string, volume?: number, speed?: number) => Promise<void>
  speaking: boolean
  stopSpeaking: () => void
}) {
  const [urls, setUrls] = useState([''])
  const [target, setTarget] = useState(language)
  const [autoRead, setAutoRead] = useState(true)
  const [length, setLength] = useState<'short' | 'detailed'>('detailed')
  const [speed, setSpeed] = useState(1)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [result, setResult] = useState<Result | null>(null)
  const cancelled = useRef(false)
  useEffect(() => { setTarget(language) }, [language])
  useEffect(() => () => { cancelled.current = true }, [])

  async function analyze(e: React.FormEvent) {
    e.preventDefault()
    const pages = urls.map(u => u.trim()).filter(Boolean)
    if (!pages.length || busy) return
    cancelled.current = false
    if (speaking) stopSpeaking()
    setBusy(true); setError(''); setResult(null)
    const outputLanguage = target
    try {
      const job = await request<{ job_id: string }>('/website/start', { urls: pages, language: outputLanguage, length })
      for (let i = 0; i < 120; i++) {
        await new Promise(resolve => setTimeout(resolve, 5000))
        if (cancelled.current) return
        const response = await request<Result>('/website/' + job.job_id)
        if (cancelled.current) return
        if (response.status === 'completed' && response.answer) {
          setResult(response)
          if (autoRead) void speak(response.answer, response.language || outputLanguage, 1, speed)
          return
        }
      }
      throw new Error('Website analysis timed out. Please try again.')
    } catch (e) {
      if (!cancelled.current) setError((e as Error).message)
    } finally { if (!cancelled.current) setBusy(false) }
  }
  return <>
    <div className="heading"><div><div className="eyebrow">Website research</div><h1>Website Assistant</h1>
      <p>Understand what a public website offers and listen to the explanation.</p></div></div>
    <section className="panel website-panel website-config">
      <div className="website-title"><span><Globe size={21} /></span><div><h2>Analyze a website</h2>
        <p>Enter a public page. Add up to two related pages for more context.</p></div></div>
      <form className="website-form" onSubmit={e => void analyze(e)}>
        <div className="website-url-fields">
        {urls.map((url, i) => <div className="website-url-field" key={i}>
          <label htmlFor={'website-url-' + i}>{i === 0 ? 'Website URL' : 'Additional page ' + i}</label>
          <div className="website-url"><Link size={17} /><input id={'website-url-' + i} type="url" required={i === 0} value={url} disabled={busy}
            placeholder="https://example.com" onChange={e => {
              const value = e.target.value
              setUrls(current => current.map((u, j) => j === i ? value : u))
            }} />
            {i > 0 && <button type="button" className="text-btn" disabled={busy}
              onClick={() => setUrls(current => current.filter((_, j) => i !== j))}>Remove</button>}</div>
        </div>)}
        {urls.length < 3 && <button type="button" className="text-btn" disabled={busy}
          onClick={() => setUrls(current => [...current, ''])}>+ Add related page</button>}
        </div>
        <div className="website-settings"><label>Explanation language<select value={target} disabled={busy} onChange={e => setTarget(e.target.value)}>
          {languages.map(([code, name]) => <option key={code} value={code}>{name}</option>)}
        </select></label>
        <label>Summary length<select value={length} disabled={busy}
          onChange={e => setLength(e.target.value as 'short' | 'detailed')}>
          <option value="detailed">Detailed explanation</option><option value="short">Very short summary</option>
        </select></label>
        <label>Audio speed<select value={speed} disabled={speaking || busy}
          onChange={e => setSpeed(Number(e.target.value))}>
          {[0.75, 1, 1.25, 1.5, 2].map(rate => <option key={rate} value={rate}>{rate}×{rate === 1 ? ' (Normal)' : ''}</option>)}
        </select></label>
        </div>
        <p className="website-note">Explanation language defaults to the top-bar AI &amp; voice language and controls only the summary and audio on this page. The app interface stays in English.</p>
        <label className="website-auto"><input type="checkbox" checked={autoRead} disabled={busy}
          onChange={e => setAutoRead(e.target.checked)} /> Read the explanation aloud automatically</label>
        <p className="website-note">Public page links are sent to Gemini for analysis. Login-only pages and content that cannot be retrieved are unsupported.</p>
        <div className="website-submit"><button className="primary" disabled={busy || !urls[0].trim()}>{busy ? 'Analyzing…' : 'Analyze website'}</button></div>
      </form>
      {busy && <p role="status">Reading the public pages. Please keep this page open.</p>}
      {error && <div className="error banner" role="alert">{error}</div>}
    </section>
    {result?.answer && <section className="panel website-panel website-output">
      <div className="panel-head"><h2>Website explanation</h2>
        {speaking ? <button className="secondary" onClick={stopSpeaking}><Square size={16} /> Stop audio</button> :
          <button className="secondary" onClick={() => void speak(result.answer!, result.language || target, 1, speed)}>
            <Volume2 size={17} /> Read aloud
          </button>}</div>
      <div className="website-result" aria-live="polite">{result.answer}</div>
      <div className="website-sources"><strong>Pages analyzed</strong>
        {result.sources?.map(url => <a key={url} href={url} target="_blank" rel="noreferrer">{url}</a>)}
      </div>
      {!!result.unavailable?.length && <p className="website-note">Some supplied pages could not be read and were excluded.</p>}
    </section>}
  </>
}
