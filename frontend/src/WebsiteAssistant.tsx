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
  speak: (text: string, language: string) => Promise<void>
  speaking: boolean
  stopSpeaking: () => void
}) {
  const [urls, setUrls] = useState([''])
  const [target, setTarget] = useState(language)
  const [autoRead, setAutoRead] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [result, setResult] = useState<Result | null>(null)
  const cancelled = useRef(false)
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
      const job = await request<{ job_id: string }>('/website/start', { urls: pages, language: outputLanguage })
      for (let i = 0; i < 120; i++) {
        await new Promise(resolve => setTimeout(resolve, 5000))
        if (cancelled.current) return
        const response = await request<Result>('/website/' + job.job_id)
        if (cancelled.current) return
        if (response.status === 'completed' && response.answer) {
          setResult(response)
          if (autoRead) void speak(response.answer, response.language || outputLanguage)
          return
        }
      }
      throw new Error('Website analysis timed out. Please try again.')
    } catch (e) {
      if (!cancelled.current) setError((e as Error).message)
    } finally { if (!cancelled.current) setBusy(false) }
  }
  return <>
    <div className="heading"><div><div className="eyebrow">WEBSITE RESEARCH</div><h1>Website Assistant</h1>
      <p>Understand what a public website offers and listen to the explanation.</p></div></div>
    <section className="panel website-panel">
      <div className="website-title"><span><Globe size={21} /></span><div><h2>Analyze a website</h2>
        <p>Enter a public page. Add up to two related pages for more context.</p></div></div>
      <form onSubmit={e => void analyze(e)}>
        {urls.map((url, i) => <label key={i}> {i === 0 ? 'Website URL' : 'Additional page ' + i}
          <div className="website-url"><Link size={17} /><input type="url" required value={url} disabled={busy}
            placeholder="https://example.com" onChange={e => setUrls(current => current.map((u, j) => j === i ? e.target.value : u))} />
            {i > 0 && <button type="button" className="text-btn" disabled={busy}
              onClick={() => setUrls(current => current.filter((_, j) => i !== j))}>Remove</button>}</div>
        </label>)}
        {urls.length < 3 && <button type="button" className="text-btn" disabled={busy}
          onClick={() => setUrls(current => [...current, ''])}>+ Add related page</button>}
        <label>Explanation language<select value={target} disabled={busy} onChange={e => setTarget(e.target.value)}>
          {languages.map(([code, name]) => <option key={code} value={code}>{name}</option>)}
        </select></label>
        <label className="website-auto"><input type="checkbox" checked={autoRead} disabled={busy}
          onChange={e => setAutoRead(e.target.checked)} /> Read the explanation aloud automatically</label>
        <p className="website-note">Public page links are sent to Gemini for analysis. Login-only pages and content that cannot be retrieved are unsupported.</p>
        <button className="primary" disabled={busy || !urls[0].trim()}>{busy ? 'Analyzing…' : 'Analyze website'}</button>
      </form>
      {busy && <p role="status">Reading the public pages. Please keep this page open.</p>}
      {error && <div className="error banner" role="alert">{error}</div>}
    </section>
    {result?.answer && <section className="panel website-panel">
      <div className="panel-head"><h2>Website explanation</h2>
        {speaking ? <button className="secondary" onClick={stopSpeaking}><Square size={16} /> Stop audio</button> :
          <button className="secondary" onClick={() => void speak(result.answer!, result.language || target)}>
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
