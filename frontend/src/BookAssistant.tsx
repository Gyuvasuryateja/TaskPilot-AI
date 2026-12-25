import { useMemo, useState } from 'react'
import { BookOpen, ChevronLeft, ChevronRight, FileText, Languages, Link, MessageSquareText, Square, Volume2 } from 'lucide-react'
import { request } from './api'
import './book-assistant.css'

type Book = { title: string; text: string; truncated: boolean }
const languages = [
  ['en-IN', 'English'], ['te-IN', 'Telugu · తెలుగు'], ['hi-IN', 'Hindi · हिन्दी'],
  ['bn-IN', 'Bengali · বাংলা'], ['gu-IN', 'Gujarati · ગુજરાતી'], ['kn-IN', 'Kannada · ಕನ್ನಡ'],
  ['ml-IN', 'Malayalam · മലയാളം'], ['mr-IN', 'Marathi · मराठी'], ['od-IN', 'Odia · ଓଡ଼ିଆ'],
  ['pa-IN', 'Punjabi · ਪੰਜਾਬੀ'], ['ta-IN', 'Tamil · தமிழ்'],
]
function detectedLanguage(workspaceLanguage: string) {
  if (languages.some(([code]) => code === workspaceLanguage) && workspaceLanguage !== 'en-IN') return workspaceLanguage
  const locales = typeof navigator === 'undefined' ? [] : navigator.languages
  for (const locale of locales) {
    const match = languages.find(([code]) => code.split('-')[0] === locale.split('-')[0].toLowerCase())
    if (match) return match[0]
  }
  return 'en-IN'
}

export function BookAssistant({ language, speak, speaking, stopSpeaking }: {
  language: string
  speak: (text: string, language: string, volume?: number) => Promise<void>
  speaking: boolean
  stopSpeaking: () => void
}) {
  const [book, setBook] = useState<Book | null>(null)
  const [showSources, setShowSources] = useState(true)
  const [file, setFile] = useState<File | null>(null)
  const [url, setUrl] = useState('')
  const [section, setSection] = useState(0)
  const [answer, setAnswer] = useState('')
  const [answerLanguage, setAnswerLanguage] = useState('en-IN')
  const [selectedLanguage, setSelectedLanguage] = useState('auto')
  const [autoRead, setAutoRead] = useState(true)
  const [volume, setVolume] = useState(100)
  const [question, setQuestion] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [rights, setRights] = useState(false)
  const automatic = detectedLanguage(language)
  const outputLanguage = selectedLanguage === 'auto' ? automatic : selectedLanguage
  const languageName = (code: string) => languages.find(([id]) => id === code)?.[1] || 'English'
  const sections = useMemo(() => {
    if (!book) return []
    const result: string[] = []
    let remaining = book.text
    while (remaining.length) {
      let end = Math.min(11000, remaining.length)
      if (end < remaining.length) {
        const boundary = remaining.lastIndexOf(' ', end)
        if (boundary > end * .8) end = boundary
      }
      result.push(remaining.slice(0, end).trim())
      remaining = remaining.slice(end).trimStart()
    }
    return result.filter(Boolean)
  }, [book])

  async function load(source: File | string) {
    if (!rights) return
    setBusy(true); setError('')
    try {
      let result: Book
      if (typeof source === 'string') result = await request<Book>('/books/link', { url: source })
      else {
        if (source.size > 10000000) throw new Error('PDF must be at most 10 MB.')
        const form = new FormData(); form.append('file', source)
        result = await request<Book>('/books/pdf', form)
      }
      if (speaking) stopSpeaking()
      setBook(result); setSection(0); setAnswer(''); setQuestion(''); setShowSources(false)
    } catch (e) { setError((e as Error).message) }
    finally { setBusy(false) }
  }
  async function explain(ask: boolean) {
    if (!sections[section] || (ask && !question.trim())) return
    if (speaking) stopSpeaking()
    setBusy(true); setError(''); setAnswer('')
    try {
      const result = await request<{ answer: string }>('/books/explain', {
        text: sections[section], question: ask ? question.trim() : '', language: outputLanguage,
      })
      setAnswer(result.answer); setAnswerLanguage(outputLanguage)
      if (autoRead) void speak(result.answer, outputLanguage, volume / 100)
    } catch (e) { setError((e as Error).message) }
    finally { setBusy(false) }
  }
  function move(index: number) {
    if (speaking) stopSpeaking()
    setSection(index); setAnswer(''); setQuestion(''); setError('')
  }
  function closeBook() {
    if (speaking) stopSpeaking()
    setBook(null); setAnswer(''); setError(''); setShowSources(true)
  }
  return <>
    <div className="heading"><div><div className="eyebrow">READING WORKSPACE</div>
      <h1>Book Assistant</h1><p>Read, summarize and listen in your preferred language.</p></div></div>

    <section className="panel book-panel book-import">
      <div className="book-section-header">
        <div className="book-section-title"><span className="book-icon"><BookOpen size={21} /></span>
          <div><h2>Open a book</h2><p>Choose a PDF or a Project Gutenberg link.</p></div></div>
        {book && <button className="secondary" disabled={busy} onClick={() => setShowSources(!showSources)}>
          {showSources ? 'Hide sources' : 'Change book'}</button>}
      </div>
      {showSources && <>
        <label className="book-rights">
          <input type="checkbox" checked={rights} onChange={e => setRights(e.target.checked)} />
          <span><strong>I have permission to use this book</strong>
            <small>Confirm this before uploading or importing a book.</small></span>
        </label>
        <div className="book-sources">
          <form className="book-source-card" onSubmit={e => { e.preventDefault(); if (file) void load(file) }}>
            <div className="book-source-title"><FileText size={19} /><h3>Upload a PDF</h3></div>
            <p>Choose a text-based PDF up to 10 MB.</p>
            <input type="file" aria-label="Choose PDF" accept=".pdf,application/pdf" disabled={busy}
              onChange={e => setFile(e.target.files?.[0] || null)} />
            <button className="secondary" disabled={!file || !rights || busy}>Open PDF</button>
          </form>
          <form className="book-source-card" onSubmit={e => { e.preventDefault(); void load(url.trim()) }}>
            <div className="book-source-title"><Link size={19} /><h3>Import a public book</h3></div>
            <p>Paste a Project Gutenberg book page.</p>
            <input type="url" aria-label="Project Gutenberg link" placeholder="https://www.gutenberg.org/ebooks/1342"
              value={url} onChange={e => setUrl(e.target.value)} required disabled={busy} />
            <button className="secondary" disabled={!rights || !url.trim() || busy}>Import link</button>
          </form>
        </div>
      </>}
    </section>
    {error && <div className="error banner" role="alert">{error}</div>}
    {busy && <p className="book-status" role="status">Processing…</p>}

    {book && sections.length > 0 && <section className="panel book-panel book-reader">
      <div className="book-section-header">
        <div className="book-section-title"><span className="book-icon"><FileText size={21} /></span>
          <div><div className="eyebrow">CURRENT BOOK</div><h2 className="book-filename">{book.title}</h2></div></div>
        <button className="text-btn" disabled={busy} onClick={closeBook}>Close book</button>
      </div>
      {book.truncated && <p className="book-warning">Only the imported portion is available.</p>}
      <div className="book-pagination">
        <button className="secondary" disabled={section === 0 || busy} onClick={() => move(section - 1)}><ChevronLeft size={16} /> Previous</button>
        <strong>Section {section + 1} of {sections.length}</strong>
        <button className="secondary" disabled={section === sections.length - 1 || busy} onClick={() => move(section + 1)}>Next <ChevronRight size={16} /></button>
      </div>
      <div className="book-settings">
        <label><span><Languages size={16} /> Explanation language</span>
          <select value={selectedLanguage} disabled={busy || speaking} onChange={e => { setSelectedLanguage(e.target.value); setAnswer('') }}>
            <option value="auto">Automatic · {languageName(automatic)}</option>
            {languages.map(([code, name]) => <option key={code} value={code}>{name}</option>)}
          </select>
        </label>
        <label className="book-auto"><input type="checkbox" checked={autoRead} onChange={e => setAutoRead(e.target.checked)} />
          Read explanations aloud automatically</label>
        <label className="book-volume"><span><Volume2 size={16} /> Voice volume · {volume}%</span>
          <input type="range" min="0" max="100" step="5" value={volume} disabled={speaking}
            onChange={e => setVolume(Number(e.target.value))} /></label>
      </div>
      <details className="book-passage"><summary><BookOpen size={17} /> View section text</summary>
        <pre>{sections[section]}</pre></details>
      <button className="primary book-summarize" disabled={busy} onClick={() => void explain(false)}>
        <MessageSquareText size={17} /> Summarize and explain
      </button>
      <form className="book-question" onSubmit={e => { e.preventDefault(); void explain(true) }}>
        <label>Ask about this section<input value={question} maxLength={1000} onChange={e => setQuestion(e.target.value)}
          placeholder="What does this passage mean?" required /></label>
        <button className="secondary" disabled={busy || !question.trim()}>Ask question</button>
      </form>
      {answer && <div className="book-answer" aria-live="polite">
        <div className="book-answer-head"><div><div className="eyebrow">EXPLANATION</div>
          <h3>{languageName(answerLanguage)}</h3></div>
          {speaking ? <button className="secondary" onClick={stopSpeaking}><Square size={15} /> Stop audio</button> :
            <button className="secondary" onClick={() => void speak(answer, answerLanguage, volume / 100)}><Volume2 size={17} /> Read aloud</button>}
        </div>
        <div className="book-answer-text">{answer}</div>
      </div>}
    </section>}
  </>
}
