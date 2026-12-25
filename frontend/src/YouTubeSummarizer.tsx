import { useEffect, useRef, useState } from 'react'
import { Volume2, Video, FileText } from 'lucide-react'
import { request } from './api'
import './youtube-summarizer.css'

const languages = [
  ['en-IN', 'English'], ['te-IN', 'Telugu · తెలుగు'], ['hi-IN', 'Hindi · हिन्दी'],
  ['bn-IN', 'Bengali · বাংলা'], ['gu-IN', 'Gujarati · ગુજરાતી'], ['kn-IN', 'Kannada · ಕನ್ನಡ'],
  ['ml-IN', 'Malayalam · മലയാളം'], ['mr-IN', 'Marathi · मराठी'], ['od-IN', 'Odia · ଓଡ଼ିଆ'],
  ['pa-IN', 'Punjabi · ਪੰਜਾਬੀ'], ['ta-IN', 'Tamil · தமிழ்'],
]
type Chunk = { text: string; start: number | null }
type Transcript = { chunks: Chunk[]; truncated: boolean; language?: string; generated?: boolean }

export function YouTubeSummarizer({ language, speak, speaking }: {
  language: string; speak: (text: string, language: string) => Promise<void>; speaking: boolean
}) {
  const [outputLanguage, setOutputLanguage] = useState(language)
  const [source, setSource] = useState<'link' | 'paste'>('link')
  const [analysis, setAnalysis] = useState<'video' | 'captions'>('video')
  const [url, setUrl] = useState('')
  const [pasted, setPasted] = useState('')
  const [permission, setPermission] = useState(false)
  const [busy, setBusy] = useState(false)
  const [progress, setProgress] = useState('')
  const [error, setError] = useState('')
  const [summary, setSummary] = useState('')
  const [notes, setNotes] = useState<{ text: string; start: number | null }[]>([])
  const [resultLanguage, setResultLanguage] = useState(language)
  const [notice, setNotice] = useState('')
  const [pendingExplanation, setPendingExplanation] = useState<{ text: string; language: string } | null>(null)
  const cancelled = useRef(false)
  useEffect(() => () => { cancelled.current = true }, [])

  async function explainVideo(text: string, target: string) {
    setProgress('Preparing your local-language explanation…')
    const result = await request<{ answer: string }>('/youtube/summarize', {
      text, language: target, mode: 'visual',
    })
    if (cancelled.current) return
    setSummary(result.answer); setResultLanguage(target); setPendingExplanation(null)
    setNotice('Based on sampled visuals and audio. Timestamps are approximate.')
  }
  async function retryExplanation() {
    if (!pendingExplanation || busy) return
    setBusy(true); setError('')
    try { await explainVideo(pendingExplanation.text, pendingExplanation.language) }
    catch (e) { if (!cancelled.current) setError((e as Error).message) }
    finally { if (!cancelled.current) { setBusy(false); setProgress('') } }
  }
  async function summarize(e: React.FormEvent) {
    e.preventDefault()
    if (!permission || busy) return
    cancelled.current = false
    setBusy(true); setError(''); setSummary(''); setNotes([]); setNotice(''); setPendingExplanation(null)
    const target = outputLanguage
    try {
      if (source === 'link' && analysis === 'video') {
        setProgress('Starting visual and audio analysis…')
        const job = await request<{ job_id: string }>('/youtube/video/start', { url: url.trim(), language: target })
        let description = ''
        for (let attempt = 0; attempt < 180; attempt++) {
          if (cancelled.current) return
          await new Promise(resolve => setTimeout(resolve, 5000))
          if (cancelled.current) return
          setProgress('Analyzing video visuals and audio…')
          const status = await request<{ status: string; description?: string }>('/youtube/video/' + job.job_id)
          if (status.status === 'completed') {
            description = status.description || ''
            break
          }
        }
        if (!description) throw new Error('Video analysis timed out. Try a shorter public video.')
        setPendingExplanation({ text: description, language: target })
        await explainVideo(description, target)
        return
      }
      setProgress('Loading captions…')
      const transcript = source === 'link'
        ? await request<Transcript>('/youtube/transcript', { url: url.trim(), language: target })
        : await request<Transcript>('/youtube/paste', { text: pasted })
      if (cancelled.current) return
      if (transcript.truncated) setNotice('Only the first 60,000 characters of captions were included.')
      else if (transcript.generated) setNotice('This summary uses automatically generated captions.')
      const sectionNotes: { text: string; start: number | null }[] = []
      for (let i = 0; i < transcript.chunks.length; i++) {
        setProgress('Summarizing section ' + (i + 1) + ' of ' + transcript.chunks.length + '…')
        const chunk = transcript.chunks[i]
        const result = await request<{ answer: string }>('/youtube/summarize', {
          text: chunk.text, language: target, mode: 'section',
        })
        if (cancelled.current) return
        sectionNotes.push({ text: result.answer, start: chunk.start })
      }
      setProgress('Preparing the overall explanation…')
      const combined = sectionNotes.map((n, i) => 'Section ' + (i + 1) + ': ' + n.text).join('\n')
      const result = await request<{ answer: string }>('/youtube/summarize', {
        text: combined.slice(0, 40000), language: target, mode: 'overview',
      })
      if (cancelled.current) return
      setNotes(sectionNotes); setSummary(result.answer); setResultLanguage(target)
    } catch (e) {
      if (!cancelled.current) setError((e as Error).message)
    } finally {
      if (!cancelled.current) { setBusy(false); setProgress('') }
    }
  }
  const time = (seconds: number) => Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0')
  return <>
    <div className="heading"><div><div className="eyebrow">VIDEO LEARNING</div><h1>YouTube Summarizer</h1>
      <p>Turn video captions into clear explanations in your preferred language.</p></div></div>
    <section className="panel youtube-panel">
      <form onSubmit={e => void summarize(e)}>
        <div className="youtube-tabs">
          <button type="button" className={source === 'link' ? 'primary' : 'secondary'} disabled={busy}
            onClick={() => setSource('link')}><Video size={17} /> Video link</button>
          <button type="button" className={source === 'paste' ? 'primary' : 'secondary'} disabled={busy}
            onClick={() => setSource('paste')}><FileText size={17} /> Paste transcript</button>
        </div>
        {source === 'link' ? <label>YouTube video URL
          <input type="url" value={url} onChange={e => setUrl(e.target.value)} disabled={busy}
            placeholder="https://www.youtube.com/watch?v=…" required /></label>
          : <label>Transcript text
            <textarea value={pasted} onChange={e => setPasted(e.target.value)} maxLength={60000}
              disabled={busy} rows={7} placeholder="Paste the video transcript here" required /></label>}
        {source === 'link' && <label>Analysis mode
          <select value={analysis} disabled={busy} onChange={e => setAnalysis(e.target.value as typeof analysis)}>
            <option value="video">Full video · visuals and audio</option>
            <option value="captions">Captions only</option>
          </select>
        </label>}
        <small>{source === 'link' && analysis === 'video'
          ? 'Public videos are sent to Google Gemini for visual and audio analysis. Sarvam prepares the explanation. A Gemini API key is required and usage may incur charges.'
          : 'Caption summaries use available speech text. Paste a transcript if captions cannot be retrieved.'}</small>
        <label>Explanation language<select value={outputLanguage} disabled={busy} onChange={e => setOutputLanguage(e.target.value)}>
          {languages.map(([code, name]) => <option key={code} value={code}>{name}</option>)}
        </select></label>
        <label className="youtube-permission"><input type="checkbox" checked={permission} disabled={busy}
          onChange={e => setPermission(e.target.checked)} /> I have permission to use this video or transcript.</label>
        <button className="primary" disabled={busy || !permission || !(source === 'link' ? url.trim() : pasted.trim())}>
          Summarize video
        </button>
      </form>
      {busy && <p role="status">{progress} Please keep this page open.</p>}
      {error && <div className="error banner" role="alert">{error}</div>}
      {pendingExplanation && !busy && <button className="secondary" onClick={() => void retryExplanation()}>
        Retry explanation
      </button>}
    </section>
    {summary && <section className="panel youtube-panel">
      <div className="panel-head"><h2>Video explanation</h2>
        <button className="secondary" disabled={speaking} onClick={() => void speak(summary, resultLanguage)}>
          <Volume2 size={17} /> Read aloud
        </button></div>
      {notice && <p className="muted">{notice}</p>}
      <div className="youtube-result" aria-live="polite">{summary}</div>
      <details className="youtube-notes"><summary>Section notes</summary>
        {notes.map((note, i) => <div key={i}><h3>Section {i + 1}{note.start !== null && ' · ' + time(note.start)}</h3>
          <div className="youtube-result">{note.text}</div></div>)}
      </details>
    </section>}
  </>
}
