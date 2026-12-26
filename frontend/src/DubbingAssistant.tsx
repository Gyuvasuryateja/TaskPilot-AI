import { useEffect, useRef, useState } from 'react'
import { Captions, Clapperboard, Download, Languages, LoaderCircle, Upload } from 'lucide-react'
import { request } from './api'
import './dubbing-assistant.css'

const languages = [
  ['en-IN', 'English'], ['as-IN', 'Assamese · অসমীয়া'], ['bn-IN', 'Bengali · বাংলা'],
  ['gu-IN', 'Gujarati · ગુજરાતી'], ['hi-IN', 'Hindi · हिन्दी'], ['kn-IN', 'Kannada · ಕನ್ನಡ'],
  ['ml-IN', 'Malayalam · മലയാളം'], ['mr-IN', 'Marathi · मराठी'], ['or-IN', 'Odia · ଓଡ଼ିଆ'],
  ['pa-IN', 'Punjabi · ਪੰਜਾਬੀ'], ['ta-IN', 'Tamil · தமிழ்'], ['te-IN', 'Telugu · తెలుగు'],
]
type Export = { language: string; type: string; status: string; url?: string }
type DubbingStatus = { status: string; progress: number; step: string; error?: string; exports: Export[] }

export function DubbingAssistant() {
  const [file, setFile] = useState<File | null>(null)
  const [source, setSource] = useState('auto')
  const [target, setTarget] = useState('te-IN')
  const [preserveVoice, setPreserveVoice] = useState(false)
  const [accepted, setAccepted] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [status, setStatus] = useState<DubbingStatus | null>(null)
  const [jobId, setJobId] = useState('')
  const cancelled = useRef(false)
  useEffect(() => () => { cancelled.current = true }, [])

  async function start(e: React.FormEvent) {
    e.preventDefault()
    if (!file || busy || !accepted) return
    cancelled.current = false
    setBusy(true); setError(''); setStatus(null)
    const form = new FormData()
    form.append('file', file)
    form.append('source_language', source)
    form.append('target_language', target)
    form.append('preserve_voice', String(preserveVoice))
    try {
      const job = await request<{ job_id: string }>('/dubbing/start', form)
      setJobId(job.job_id)
      for (let i = 0; i < 240; i++) {
        await new Promise(resolve => setTimeout(resolve, 15000))
        if (cancelled.current) return
        const next = await request<DubbingStatus>('/dubbing/' + job.job_id)
        if (cancelled.current) return
        setStatus(next)
        const outputsSettled = ['audio', 'srt'].every(type =>
          next.exports.some(item => item.type === type && ['completed', 'failed'].includes(item.status)))
        if (next.status === 'failed' || next.status === 'deleted') throw new Error(next.error || 'Dubbing failed. Please try another clip.')
        if (['completed', 'partial_failure'].includes(next.status) && outputsSettled) {
          if (!next.exports.some(item => item.url)) throw new Error('Sarvam finished the job but did not produce downloadable files.')
          return
        }
      }
      throw new Error('Dubbing is still processing. Keep this page open and try checking again later.')
    } catch (e) {
      if (!cancelled.current) setError((e as Error).message)
    } finally { if (!cancelled.current) setBusy(false) }
  }

  return <>
    <div className="heading"><div><div className="eyebrow">CONTENT STUDIO · DUBBING</div><h1>Localize study media</h1>
      <p>Turn a lecture or explainer you have rights to use into audio and subtitles in a selected Indian language.</p></div></div>
    <section className="panel dubbing-panel">
      <div className="dubbing-intro"><span className="dubbing-icon"><Clapperboard size={21} /></span><div>
        <h2>Make a language version</h2><p>Upload a speech clip, choose the output language and download the dubbed audio with subtitles.</p>
      </div></div>
      <form onSubmit={e => void start(e)}>
        <label className="dubbing-upload"><span><Upload size={18} /> Audio or video file</span>
          <input type="file" accept="video/mp4,video/quicktime,video/webm,video/x-matroska,video/x-msvideo,audio/wav,audio/mpeg,audio/mp4,.m4a,.mkv,.avi,.flv,.wmv" disabled={busy}
            onChange={e => { setFile(e.target.files?.[0] || null); setStatus(null); setError('') }} />
          <small>{file ? `${file.name} · ${(file.size / 1024 / 1024).toFixed(1)} MB` : 'MP4, MOV, MKV, WebM, AVI, FLV, WMV, WAV, MP3 or M4A · up to 100 MB'}</small>
        </label>
        <div className="dubbing-controls">
          <label>Source language<select value={source} disabled={busy} onChange={e => setSource(e.target.value)}>
            <option value="auto">Detect automatically</option>{languages.map(([code, name]) => <option value={code} key={code}>{name}</option>)}
          </select></label>
          <label>Dub into<select value={target} disabled={busy} onChange={e => setTarget(e.target.value)}>
            {languages.map(([code, name]) => <option value={code} key={code}>{name}</option>)}
          </select></label>
        </div>
        <label className="dubbing-check"><input type="checkbox" checked={preserveVoice} disabled={busy} onChange={e => setPreserveVoice(e.target.checked)} />
          Preserve the original speaker voice(s)</label>
        {preserveVoice && <p className="dubbing-consent">Only enable voice preservation when you have permission from every speaker in the recording. Otherwise, TaskPilot uses a Sarvam narrator voice.</p>}
        <div className="dubbing-billing"><strong>Usage notice</strong><p>Dubbing uses Sarvam credits. The published pay-as-you-go API rate is ₹40 per source minute per target language; your plan may differ. This upload will start a billable job.</p></div>
        <label className="dubbing-check dubbing-confirm"><input type="checkbox" checked={accepted} disabled={busy} onChange={e => setAccepted(e.target.checked)} />
          I have rights to use this recording and agree to start the billable dubbing request.</label>
        <button className="primary" disabled={!file || busy || !accepted}>
          {busy ? <><LoaderCircle className="dubbing-spin" size={17} /> {status ? `${status.step} · ${status.progress}%` : 'Uploading media…'}</> : <><Languages size={17} /> Create dubbed version</>}
        </button>
      </form>
      {status && <div className="dubbing-progress" role="status"><div><strong>{status.step}</strong><span>{status.progress}%</span></div>
        <progress max="100" value={status.progress} /><small>Job {jobId}</small></div>}
      {error && <div className="error banner" role="alert">{error}</div>}
    </section>
    {!!status?.exports.length && <section className="panel dubbing-panel dubbing-outputs"><div className="panel-head"><div><div className="eyebrow">READY FILES</div><h2>Dubbed outputs</h2></div></div>
      {status.exports.filter(item => item.url).map(item => <a className="dubbing-download" href={item.url} target="_blank" rel="noreferrer" key={item.type}>
        <span>{item.type === 'srt' ? <Captions size={18} /> : <Download size={18} />}{item.type === 'srt' ? 'Subtitles (.srt)' : 'Dubbed audio (.wav)'}</span><small>{languages.find(([code]) => code === item.language)?.[1] || item.language}</small>
      </a>)}
    </section>}
  </>
}
