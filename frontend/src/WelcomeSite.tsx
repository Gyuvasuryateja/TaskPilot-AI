import React, { useState } from 'react'
import {
  Activity, ArrowRight, ArrowUp, AudioLines, BarChart3, BookOpen, Check, ChevronDown,
  Clapperboard, ClipboardCheck, Globe, LayoutDashboard, ListChecks, Menu,
  MessageSquareText, Mic, Moon, Orbit, Sun, Target, Timer, Volume2, X, Download,
} from 'lucide-react'
import { ScrollProgress, TiltFrame, handleSpotlightMove, useScrollReveals } from './Effects'
import './welcome-site.css'

export type WelcomePageTarget = 'Overview' | 'Tasks' | 'Analytics' | 'Digital Twin' | 'AI agent' | 'Book Assistant' | 'Website Assistant' | 'Study media'
type PreviewKey = 'voice' | 'tasks' | 'study'
const LANGUAGES = ['English', 'हिन्दी', 'తెలుగు', 'தமிழ்', 'বাংলা', 'ಕನ್ನಡ', 'മലയാളം', 'मराठी', 'ગુજરાતી', 'ਪੰਜਾਬੀ', 'ଓଡ଼ିଆ']
const SARVAM_CAPABILITIES = [
  { icon: MessageSquareText, title: 'Sarvam 105B', detail: 'Breaks goals into clear tasks, priorities and schedules.' },
  { icon: Activity, title: 'Token Factory', detail: 'Runs reasoning and priority decision calls reliably.' },
  { icon: Target, title: 'Sarvam Prism', detail: 'Suggests task priorities with confidence percentages.' },
  { icon: Mic, title: 'Saaras', detail: 'Converts recorded voice commands into clean text.' },
  { icon: AudioLines, title: 'Dictate', detail: 'Provides an alternate speech transcription path.' },
  { icon: Globe, title: 'Mayura', detail: 'Translates notes directly into native Indian scripts.' },
  { icon: Globe, title: 'Sarvam Translate', detail: 'Quickly translates short passages across languages.' },
  { icon: Volume2, title: 'Bulbul v4 Pro', detail: 'Reads plans, websites and book explanations aloud.' },
  { icon: ClipboardCheck, title: 'Document AI', detail: 'Extracts text from permitted PDFs for context.' },
  { icon: Clapperboard, title: 'Content Studio', detail: 'Dubs study clips into local-language audio and subtitles.' },
]
const FAQ_ITEMS = [
  { q: 'Which languages does TaskPilot AI support?', a: 'You can speak, type, translate and listen in English plus 10 Indian languages: Bengali, Gujarati, Hindi, Kannada, Malayalam, Marathi, Odia, Punjabi, Tamil and Telugu.' },
  { q: 'Do I need an account to try TaskPilot?', a: 'No. Choose Try as guest to open a private workspace saved in this browser. Sign in or create an account when you want a persistent account workspace; guest tasks stay separate unless you choose Import.' },
  { q: 'Where are my guest tasks saved?', a: 'Guest tasks and focus sessions are saved in this browser and an isolated temporary server workspace. They are never added to an account automatically. Use Reset data to clear the guest workspace.' },
  { q: 'How does the floating jumping bot help inside the workspace?', a: 'You can drag the bot anywhere on screen—corners, edges or open space. Click it to chat with the AI agent, capture a quick task, run a 5–25 minute timer sprint with a progress ring, or double-click for a celebratory flip-jump.' },
  { q: 'Can I import any PDF or website?', a: 'Book Assistant supports text-based PDFs up to 10 MB and public Project Gutenberg pages you have rights to use. Website Assistant reads public web pages; login-only or blocked sites are excluded.' },
  { q: 'Is Study media dubbing free to run?', a: 'Lecture dubbing calls Sarvam Content Studio credits when configured on the backend. TaskPilot displays a clear usage notice and requires your confirmation before any billable job starts.' },
]
function HeroGraphic({ src, alt }: { src: string; alt: string }) {
  const [failed, setFailed] = useState(false)
  if (failed) return <div className="media-fallback" role="img" aria-label={alt}><ClipboardCheck size={42} /></div>
  return <img src={src} alt={alt} referrerPolicy="no-referrer" onError={() => setFailed(true)} />
}
export function WelcomeSite({ onOpen, onSignIn, onNavigateLegal, theme, onToggleTheme }: { onOpen: (page: WelcomePageTarget) => void; onSignIn: (page: WelcomePageTarget) => void; onNavigateLegal?: (path: '/privacy' | '/terms') => void; theme: 'light' | 'dark'; onToggleTheme: () => void }) {
  const [menuOpen, setMenuOpen] = useState(false)
  const [preview, setPreview] = useState<PreviewKey>('voice')
  useScrollReveals('.site-shell')
  const closeAndScroll = (id: string) => { setMenuOpen(false); document.getElementById(id)?.scrollIntoView({ behavior: 'smooth' }) }
  return (
    <div className="site-shell" id="top">
      <ScrollProgress />
      <header className="site-header">
        <div className="site-container site-header-inner">
          <a href="#top" className="brand" onClick={e => { e.preventDefault(); window.scrollTo({ top: 0, behavior: 'smooth' }) }}>
            <div className="brand-mark"><ClipboardCheck size={18} /></div><span>TaskPilot <b>AI</b></span>
          </a>
          <nav className="site-nav" aria-label="Main navigation">
            <a href="#features">Features</a><a href="#use-cases">Use cases</a><a href="#how-to-use">How to use</a><a href="#faq">FAQ</a>
          </nav>
          <div className="site-header-cta">
            <button className="primary" onClick={() => onOpen('Overview')}>Try as guest <ArrowRight size={15} /></button>
            <button className="secondary site-signin" onClick={() => onSignIn('Overview')}>Sign in</button>
            <button className="icon-btn site-menu-btn" aria-label={menuOpen ? 'Close navigation menu' : 'Open navigation menu'} aria-expanded={menuOpen} onClick={() => setMenuOpen(!menuOpen)}>{menuOpen ? <X size={20} /> : <Menu size={20} />}</button>
          </div>
        </div>
        <div className={'site-mobile-menu' + (menuOpen ? ' is-open' : '')}>
          <a href="#features" onClick={e => { e.preventDefault(); closeAndScroll('features') }}>Features</a>
          <a href="#use-cases" onClick={e => { e.preventDefault(); closeAndScroll('use-cases') }}>Use cases</a>
          <a href="#how-to-use" onClick={e => { e.preventDefault(); closeAndScroll('how-to-use') }}>How to use</a>
          <a href="#faq" onClick={e => { e.preventDefault(); closeAndScroll('faq') }}>FAQ</a>
          <button className="primary" onClick={() => { setMenuOpen(false); onOpen('Overview') }}>Try as guest <ArrowRight size={15} /></button>
          <button className="secondary" onClick={() => { setMenuOpen(false); onSignIn('Overview') }}>Sign in</button>
        </div>
      </header>
      <main>
        <section className="site-hero"><div className="site-container">
          <div className="site-hero-grid">
            <div className="site-hero-copy">
              <div className="eyebrow">Personal execution workspace</div>
              <h1>Plan, focus, and learn in <span>your own language.</span></h1>
              <p>Turn spoken or typed goals into realistic plans, compare workload scenarios, and listen to books or websites explained in English and 10 Indian languages.</p>
              <div className="site-hero-actions">
                <button className="primary" onClick={() => onOpen('AI agent')}>Try as guest <ArrowRight size={16} /></button>
                <button className="secondary" onClick={() => onSignIn('AI agent')}>Sign in</button>
                <a className="secondary" href="#how-to-use">See how to use</a><a className="secondary" href="https://github.com/Gyuvasuryateja/TaskPilot-AI/releases/latest/download/TaskPilot-Android.apk" rel="noopener noreferrer"><Download size={15} /> Android APK</a>
              </div>
            </div>
            <TiltFrame className="site-hero-visual"><HeroGraphic src="/images/hero-studio.jpg" alt="Warm illustrated studio desk with a planning journal, lamp and plants" /></TiltFrame>
          </div>
          <div className="site-lang-strip" aria-label="Supported languages">
            <span className="site-lang-label">Supported across 11 languages</span>
            <div className="site-lang-list">{LANGUAGES.map((lang, i) => <React.Fragment key={lang}><span>{lang}</span>{i < LANGUAGES.length - 1 && <span className="site-lang-sep" aria-hidden="true">·</span>}</React.Fragment>)}</div>
          </div>
        </div></section>
        <section className="site-section site-section-alt" aria-labelledby="preview-title"><div className="site-container">
          <div className="site-section-head fx-reveal" data-reveal><div className="eyebrow">See it in action</div><h2 id="preview-title">One calm space for planning, doing, and studying</h2><p>Switch between the core workflows below to preview how TaskPilot turns everyday goals into steady progress.</p></div>
          <div className="site-preview-tabs" role="tablist" aria-label="Workflow previews">
            <button role="tab" aria-selected={preview === 'voice'} className={preview === 'voice' ? 'active' : ''} onClick={() => setPreview('voice')}>Plan by voice</button>
            <button role="tab" aria-selected={preview === 'tasks'} className={preview === 'tasks' ? 'active' : ''} onClick={() => setPreview('tasks')}>Organize tasks</button>
            <button role="tab" aria-selected={preview === 'study'} className={preview === 'study' ? 'active' : ''} onClick={() => setPreview('study')}>Read & listen</button>
          </div>
          <div className="site-preview-card fx-reveal" data-reveal key={preview}>
            {preview === 'voice' && <><div className="site-preview-copy"><h3>Speak naturally, get a scheduled plan</h3><p>Tell the AI agent what is on your plate in English, Hindi, Telugu or another supported language. It splits the goal into actionable steps and slots them on your day.</p><ul className="site-preview-points"><li><Check size={16} /> Record voice input with Saaras or Dictate</li><li><Check size={16} /> Automatic task creation with priorities</li><li><Check size={16} /> Hear the plan read back with Bulbul voice</li></ul><button className="primary" onClick={() => onOpen('AI agent')}>Try AI agent <ArrowRight size={15} /></button></div><div className="site-preview-mock" aria-hidden="true"><div className="mock-msg user">Prepare my design review deck before 5 PM and schedule a focus block.</div><div className="mock-msg agent">I added <strong>Design review deck</strong> as High priority for 5:00 PM with 3 steps and scheduled a 25-minute focus session at 2:00 PM.</div></div></>}
            {preview === 'tasks' && <><div className="site-preview-copy"><h3>Stay clear without clutter</h3><p>Search tasks, switch between All, Pending and Completed in one click, check off subtasks, and ask Prism triage to double-check priority levels.</p><ul className="site-preview-points"><li><Check size={16} /> Clean step checklists inside every task</li><li><Check size={16} /> Live filtering by status and priority</li><li><Check size={16} /> Confetti celebration when you finish a task</li></ul><button className="primary" onClick={() => onOpen('Tasks')}>Open Tasks <ArrowRight size={15} /></button></div><div className="site-preview-mock" aria-hidden="true"><div className="mock-row"><div><strong>Finalize project summary</strong><span>Today · 4:00 PM · High</span></div><Check size={16} /></div><div className="mock-row"><div><strong>Review chapter 3 notes</strong><span>Tomorrow · 10:00 AM · Medium</span></div><Timer size={16} /></div><div className="mock-row"><div><strong>Reply to mentor email</strong><span>Unscheduled · Low</span></div><ListChecks size={16} /></div></div></>}
            {preview === 'study' && <><div className="site-preview-copy"><h3>Understand books, websites & lectures faster</h3><p>Paste a public website link, open a permitted PDF or Gutenberg book, or dub a study clip into local-language audio and downloadable subtitles.</p><ul className="site-preview-points"><li><Check size={16} /> Summarize chapters or ask follow-up questions</li><li><Check size={16} /> Adjustable playback speed and volume</li><li><Check size={16} /> Localized audio and .srt subtitles for clips</li></ul><button className="primary" onClick={() => onOpen('Book Assistant')}>Open Book Assistant <ArrowRight size={15} /></button></div><div className="site-preview-mock" aria-hidden="true"><div className="mock-row"><div><strong>Public webpage explained</strong><span>Summary ready · Telugu & English</span></div><Globe size={16} /></div><div className="mock-row"><div><strong>PDF / Gutenberg reader</strong><span>Section-by-section audio playback</span></div><BookOpen size={16} /></div><div className="mock-row"><div><strong>Study media localizer</strong><span>Dubbed .wav audio + .srt subtitles</span></div><Clapperboard size={16} /></div></div></>}
          </div>
        </div></section>
        <section className="site-section" id="features" aria-labelledby="features-title"><div className="site-container">
          <div className="site-section-head fx-reveal" data-reveal><div className="eyebrow">Workspace tools</div><h2 id="features-title">Everything you need to go from idea to finished</h2><p>Click any tool below to step directly into it inside your workspace.</p></div>
          <div className="site-bento">
            <button className="site-bento-card wide fx-spotlight fx-reveal" data-reveal onPointerMove={handleSpotlightMove} onClick={() => onOpen('AI agent')}><span className="site-bento-icon"><MessageSquareText size={20} /></span><h3>AI execution agent</h3><p>Type or speak a goal naturally. TaskPilot breaks complex plans into realistic tasks, suggests priorities with Sarvam Prism, translates notes, imports PDF text and reads replies aloud.</p><span className="site-bento-link">Open AI agent <ArrowRight size={14} /></span></button>
            <button className="site-bento-card tone-teal fx-spotlight fx-reveal" data-reveal style={{ '--reveal-delay': '60ms' } as React.CSSProperties} onPointerMove={handleSpotlightMove} onClick={() => onOpen('Tasks')}><span className="site-bento-icon"><ListChecks size={20} /></span><h3>Task manager</h3><p>Organize deadlines, step checklists and priorities with fast search and instant status filters.</p><span className="site-bento-link">Open Tasks <ArrowRight size={14} /></span></button>
            <button className="site-bento-card tone-amber fx-spotlight fx-reveal" data-reveal onPointerMove={handleSpotlightMove} onClick={() => onOpen('Digital Twin')}><span className="site-bento-icon"><Orbit size={20} /></span><h3>Digital Twin</h3><p>Compare workload scenarios, spot deadline conflicts, and review schedule recommendations before applying them.</p><span className="site-bento-link">Explore scenarios <ArrowRight size={14} /></span></button>
            <button className="site-bento-card wide tone-teal fx-spotlight fx-reveal" data-reveal style={{ '--reveal-delay': '60ms' } as React.CSSProperties} onPointerMove={handleSpotlightMove} onClick={() => onOpen('Book Assistant')}><span className="site-bento-icon"><BookOpen size={20} /></span><h3>Book & Website Assistants</h3><p>Bring in public books, permitted text PDFs or public website links. Get clear explanations in your chosen language and listen hands-free at your own pace.</p><span className="site-bento-link">Open reader tools <ArrowRight size={14} /></span></button>
            <button className="site-bento-card tone-rose fx-spotlight fx-reveal" data-reveal onPointerMove={handleSpotlightMove} onClick={() => onOpen('Study media')}><span className="site-bento-icon"><Clapperboard size={20} /></span><h3>Study media localizer</h3><p>Upload lectures you have rights to use and produce dubbed Indian-language audio plus subtitles.</p><span className="site-bento-link">Localize media <ArrowRight size={14} /></span></button>
            <button className="site-bento-card tone-amber fx-spotlight fx-reveal" data-reveal style={{ '--reveal-delay': '50ms' } as React.CSSProperties} onPointerMove={handleSpotlightMove} onClick={() => onOpen('Overview')}><span className="site-bento-icon"><LayoutDashboard size={20} /></span><h3>Daily overview</h3><p>Greet your day with upcoming work, today’s schedule, active streaks and total focus minutes.</p><span className="site-bento-link">View overview <ArrowRight size={14} /></span></button>
            <button className="site-bento-card tone-rose fx-spotlight fx-reveal" data-reveal style={{ '--reveal-delay': '100ms' } as React.CSSProperties} onPointerMove={handleSpotlightMove} onClick={() => onOpen('Analytics')}><span className="site-bento-icon"><BarChart3 size={20} /></span><h3>Productivity analytics</h3><p>Review your 7-day completion trend, completion rate, focus time and rescheduled slots.</p><span className="site-bento-link">See analytics <ArrowRight size={14} /></span></button>
          </div>
        </div></section>
        <section className="site-section site-section-alt" id="use-cases" aria-labelledby="cases-title"><div className="site-container">
          <div className="site-section-head fx-reveal" data-reveal><div className="eyebrow">Who it’s for</div><h2 id="cases-title">Designed for real, everyday routines</h2><p>Whether you are studying for exams, planning solo projects or switching between languages every day, TaskPilot stays clear and practical.</p></div>
          <div className="site-cases">
            <article className="site-case fx-reveal" data-reveal><span className="site-case-kicker">01 · Students & learners</span><h3>Study complex material in the language you think in</h3><p>Break exam prep into daily milestones, summarize PDFs or public books section by section, and listen to spoken explanations while taking notes.</p></article>
            <article className="site-case fx-reveal" data-reveal style={{ '--reveal-delay': '70ms' } as React.CSSProperties}><span className="site-case-kicker">02 · Builders & professionals</span><h3>Turn scattered thoughts into one clear queue</h3><p>Capture tasks quickly through voice or the floating companion bot, triage priorities before your day starts, and compare workload changes in Digital Twin.</p></article>
            <article className="site-case fx-reveal" data-reveal style={{ '--reveal-delay': '140ms' } as React.CSSProperties}><span className="site-case-kicker">03 · Multilingual creators</span><h3>Research, translate and localize study clips</h3><p>Check public webpages with instant summaries, translate short copy with Mayura or Sarvam Translate, and dub lecture recordings with ready-to-share subtitles.</p></article>
          </div>
        </div></section>
        <section className="site-section" id="how-to-use" aria-labelledby="usage-title"><div className="site-container">
          <div className="site-section-head fx-reveal" data-reveal><div className="eyebrow">How to use TaskPilot AI</div><h2 id="usage-title">A simple walkthrough from first sign-in to daily rhythm</h2><p>Follow these five steps to get the most out of every workspace tool and keep your day calm and organized.</p></div>
          <div className="site-usage-grid">
            <div className="site-usage-steps">
              {[
                ['01', 'Open a guest workspace or sign in', 'Choose Try as guest to begin immediately with tasks saved in this browser, or sign in/create an account for a persistent personal workspace. Guest data stays separate unless you choose to import it. Pick English or one of 10 Indian languages from the workspace Language menu.'],
                ['02', 'Create tasks manually or ask the AI agent', 'Click New task to add a title, priority and schedule yourself—or open AI agent, type or speak your goal, and let Sarvam 105B build a structured list of tasks and actionable steps for you.'],
                ['03', 'Triage, filter and check off your steps', 'Inside Tasks, search by keyword, switch between All, Pending and Completed, and expand step checklists. Select Prism triage on any pending task to see a suggested priority and apply it in one click.'],
                ['04', 'Compare your workload before changing plans', 'Open Digital Twin, describe a schedule scenario and review deadline conflicts and expected workload. Apply only the recommendation you approve.'],
                ['05', 'Read books, summarize sites and localize media', 'Use Book Assistant for permitted PDFs and public Gutenberg links, Website Assistant for public URLs, and Study media to generate dubbed audio and .srt subtitles in an Indian language.'],
              ].map(([num, title, desc], idx) => <article className="site-usage-step fx-reveal" data-reveal style={{ '--reveal-delay': idx * 55 + 'ms' } as React.CSSProperties} key={num}><span className="site-usage-num">{num}</span><div><h3>{title}</h3><p>{desc}</p></div></article>)}
            </div>
            <aside className="site-usage-side">
              <TiltFrame className="site-usage-image"><HeroGraphic src="/images/auth-studio.jpg" alt="Person writing in a notebook beside a sunny window" /></TiltFrame>
              <div className="site-tips-box fx-reveal" data-reveal><h3>Everyday shortcuts & tips</h3><ul className="site-tips-list">
                <li><span><strong>Move the floating bot:</strong> Drag it to any corner or spot on screen—it stays right where you drop it.</span></li>
                <li><span><strong>Quick actions in chat:</strong> Press <kbd>Enter</kbd> to send and <kbd>Shift</kbd> + <kbd>Enter</kbd> for a new line.</span></li>
                <li><span><strong>Playful flip-jump:</strong> Double-click the floating bot anytime for a quick celebration hop.</span></li>
                <li><span><strong>Switch themes:</strong> Use the sun/moon icon in the top bar or footer to toggle light and dark mode.</span></li>
              </ul></div>
            </aside>
          </div>
          <div className="welcome-sarvam-products" style={{ marginTop: 'clamp(48px, 6vw, 72px)' }}>
            <div className="site-section-head fx-reveal" data-reveal><div className="eyebrow">Under the hood</div><h2>Ten Sarvam resources powering the workspace</h2><p>Each model serves a focused role across planning, speech, translation, reading and media localization.</p></div>
            <div className="welcome-sarvam-grid">{SARVAM_CAPABILITIES.map(({ icon: Icon, title, detail }, idx) => <article className="welcome-product-card fx-reveal" data-reveal style={{ '--reveal-delay': (idx % 2) * 45 + 'ms' } as React.CSSProperties} key={title}><span className="welcome-product-icon"><Icon size={17} /></span><div><h3>{title}</h3><p>{detail}</p></div></article>)}</div>
          </div>
        </div></section>
        <section className="site-section site-section-alt" id="faq" aria-labelledby="faq-title"><div className="site-container">
          <div className="site-section-head fx-reveal" data-reveal><div className="eyebrow">Common questions</div><h2 id="faq-title">Frequently asked questions</h2><p>Quick answers about languages, workspace access, the floating bot and study tools.</p></div>
          <div className="site-faq fx-reveal" data-reveal>{FAQ_ITEMS.map(({ q, a }) => <details key={q}><summary>{q}<ChevronDown size={18} /></summary><p>{a}</p></details>)}</div>
        </div></section>
        <section className="site-section"><div className="site-container">
          <div className="site-cta-band fx-spotlight fx-reveal" data-reveal onPointerMove={handleSpotlightMove}>
            <div><h2>Ready to turn today’s plans into progress?</h2><p>Open your workspace to capture a task, compare a workload scenario or explore the multilingual assistants.</p></div>
            <div className="site-cta-actions"><button className="primary" onClick={() => onOpen('Overview')}>Try as guest <ArrowRight size={16} /></button><button className="secondary" onClick={() => onSignIn('Overview')}>Sign in</button></div>
          </div>
        </div></section>
      </main>
      <footer className="site-footer"><div className="site-container">
        <div className="site-footer-grid">
          <div className="site-footer-brand">
            <div className="brand"><div className="brand-mark"><ClipboardCheck size={18} /></div><span>TaskPilot <b>AI</b></span></div>
            <p>A calm, multilingual execution workspace for planning tasks, focusing deeply and learning in your own language.</p>
            <button className="text-btn" onClick={onToggleTheme}>{theme === 'light' ? <Moon size={15} /> : <Sun size={15} />}{theme === 'light' ? 'Switch to dark mode' : 'Switch to light mode'}</button>
          </div>
          <div className="site-footer-col"><h4>Workspace</h4><ul>
            <li><button onClick={() => onOpen('Overview')}>Overview</button></li><li><button onClick={() => onOpen('Tasks')}>Tasks</button></li><li><button onClick={() => onOpen('Digital Twin')}>Digital Twin</button></li><li><button onClick={() => onOpen('Analytics')}>Analytics</button></li>
          </ul></div>
          <div className="site-footer-col"><h4>Assistants</h4><ul>
            <li><button onClick={() => onOpen('AI agent')}>AI agent</button></li><li><button onClick={() => onOpen('Book Assistant')}>Book Assistant</button></li><li><button onClick={() => onOpen('Website Assistant')}>Website Assistant</button></li><li><button onClick={() => onOpen('Study media')}>Study media</button></li>
          </ul></div>
          <div className="site-footer-col"><h4>Guide</h4><ul>
            <li><a href="#features">Features</a></li><li><a href="#use-cases">Use cases</a></li><li><a href="#how-to-use">How to use</a></li><li><a href="#faq">FAQ</a></li>
            <li><a href="/privacy" onClick={e => { if (!onNavigateLegal || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return; e.preventDefault(); onNavigateLegal('/privacy') }}>Privacy Policy</a></li>
            <li><a href="/terms" onClick={e => { if (!onNavigateLegal || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return; e.preventDefault(); onNavigateLegal('/terms') }}>Terms of Service</a></li>
            <li><button onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}><ArrowUp size={13} /> Back to top</button></li>
          </ul></div>
        </div>
        <div className="site-footer-bottom"><span>© {new Date().getFullYear()} TaskPilot AI · <a href="/privacy" onClick={e => { if (!onNavigateLegal || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return; e.preventDefault(); onNavigateLegal('/privacy') }}>Privacy</a> · <a href="/terms" onClick={e => { if (!onNavigateLegal || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return; e.preventDefault(); onNavigateLegal('/terms') }}>Terms</a></span><span>English + 10 Indian languages</span></div>
      </div></footer>
    </div>
  )
}
