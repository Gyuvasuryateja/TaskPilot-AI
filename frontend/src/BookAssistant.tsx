import { useMemo, useState } from 'react'
import { BookOpen, ChevronLeft, ChevronRight, FileText, Link, Volume2 } from 'lucide-react'
import { request } from './api'
import './book-assistant.css'

type Book = { title: string; text: string; truncated: boolean }

export function BookAssistant({ language, speak, speaking }: {
  language: string; speak: (text: string, language: string) => Promise<void>; speaking: boolean
}) {
  const [book, setBook] = useState<Book | null>(null)
  const [url, setUrl] = useState('')
  const [section, setSection] = useState(0)
  const [answer, setAnswer] = useState('')
  const [question, setQuestion] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [rights, setRights] = useState(false)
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
    setBusy(true); setError('')
    try {
      let result: Book
      if (typeof source === 'string') result = await request<Book>('/books/link', { url: source })
      else {
        if (source.size > 10000000) throw new Error('PDF must be at most 10 MB.')
        const form = new FormData(); form.append('file', source)
        result = await request<Book>('/books/pdf', form)
      }
      setBook(result); setSection(0); setAnswer(''); setQuestion('')
    } catch (e) { setError((e as Error).message) }
    finally { setBusy(false) }
  }
  async function explain(ask: boolean) {
    if (!sections[section] || (ask && !question.trim())) return
    setBusy(true); setError('')
    try {
      const result = await request<{ answer: string }>('/books/explain', {
        text: sections[section], question: ask ? question.trim() : '', language,
      })
      setAnswer(result.answer)
    } catch (e) { setError((e as Error).message) }
    finally { setBusy(false) }
  }
  function move(index: number) {
    setSection(index); setAnswer(''); setQuestion(''); setError('')
  }
  return <>
    <div className="heading"><div><div className="eyebrow">READING WORKSPACE</div>
      <h1>Book Assistant</h1><p>Read, summarize and listen to books one section at a time.</p></div></div>
    <section className="panel book-panel">
      <h2>Open a book</h2>
      <p className="muted">Upload a text-based PDF or import a Project Gutenberg book.</p>
      <label className="book-rights"><input type="checkbox" checked={rights} onChange={e => setRights(e.target.checked)} />
        I have permission to use this book.</label>
      <div className="book-sources">
        <div><h3><FileText size={18} /> PDF upload</h3>
          <input type="file" accept=".pdf,application/pdf" disabled={!rights || busy}
            onChange={e => { const f = e.target.files?.[0]; if (f) void load(f); e.target.value = '' }} />
          <small>Text-based PDFs, up to 10 MB.</small>
        </div>
        <form onSubmit={e => { e.preventDefault(); void load(url.trim()) }}>
          <h3><Link size={18} /> Public book link</h3>
          <input type="url" placeholder="https://www.gutenberg.org/ebooks/1342" value={url}
            onChange={e => setUrl(e.target.value)} required />
          <button className="secondary" disabled={!rights || busy || !url.trim()}>Import link</button>
          <small>Project Gutenberg book pages only.</small>
        </form>
      </div>
    </section>
    {error && <div className="error banner" role="alert">{error}</div>}
    {busy && <p className="muted" role="status">Processing…</p>}
    {book && sections.length > 0 && <section className="panel book-panel">
      <div className="panel-head"><div><div className="eyebrow">CURRENT BOOK</div><h2>{book.title}</h2></div>
        <button className="text-btn" disabled={busy} onClick={() => { setBook(null); setAnswer(''); setError('') }}>Close book</button></div>
      {book.truncated && <p className="muted">Import reached the reading limit. Only the imported portion is available.</p>}
      <div className="book-pagination">
        <button className="secondary" disabled={section === 0 || busy} onClick={() => move(section - 1)}><ChevronLeft size={16} /> Previous</button>
        <strong>Section {section + 1} of {sections.length}</strong>
        <button className="secondary" disabled={section === sections.length - 1 || busy} onClick={() => move(section + 1)}>Next <ChevronRight size={16} /></button>
      </div>
      <details className="book-passage"><summary><BookOpen size={16} /> View section text</summary>
        <pre>{sections[section]}</pre></details>
      <button className="primary" disabled={busy} onClick={() => void explain(false)}>Summarize and explain</button>
      <form className="book-question" onSubmit={e => { e.preventDefault(); void explain(true) }}>
        <label>Ask about this section<input value={question} maxLength={1000} onChange={e => setQuestion(e.target.value)}
          placeholder="What does this passage mean?" required /></label>
        <button className="secondary" disabled={busy || !question.trim()}>Ask question</button>
      </form>
      {answer && <div className="book-answer" aria-live="polite"><h3>Explanation</h3>
        <div className="book-answer-text">{answer}</div>
        <button className="secondary" disabled={speaking} onClick={() => void speak(answer, language)}><Volume2 size={17} /> Read aloud</button>
      </div>}
    </section>}
  </>
}
