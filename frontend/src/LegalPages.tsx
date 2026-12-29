import React from 'react'
import { ArrowLeft, ClipboardCheck, Mail, Moon, ShieldCheck, Sun } from 'lucide-react'
import './legal-pages.css'

export type LegalPageKind = 'privacy' | 'terms'

const APP_NAME = 'TaskPilot AI'
const APP_URL = 'https://taskpilot-ai-alpha.vercel.app/'
const SUPPORT_EMAIL = 'gdpysteja@gmail.com'
const EFFECTIVE_DATE = 'December 29, 2026'

export function LegalPage({
  kind,
  onNavigate,
  theme,
  onToggleTheme,
}: {
  kind: LegalPageKind
  onNavigate: (path: '/' | '/privacy' | '/terms') => void
  theme: 'light' | 'dark'
  onToggleTheme: () => void
}) {
  const isPrivacy = kind === 'privacy'

  const handleLink = (path: '/' | '/privacy' | '/terms') => (e: React.MouseEvent<HTMLAnchorElement>) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return
    e.preventDefault()
    onNavigate(path)
  }

  return (
    <div className="legal-shell">
      <header className="legal-header">
        <div className="legal-container legal-header-inner">
          <a href="/" className="brand" onClick={handleLink('/')}>
            <div className="brand-mark"><ClipboardCheck size={18} /></div>
            <span>TaskPilot <b>AI</b></span>
          </a>
          <div className="legal-header-actions">
            <a className="legal-nav-link" href={isPrivacy ? '/terms' : '/privacy'} onClick={handleLink(isPrivacy ? '/terms' : '/privacy')}>
              {isPrivacy ? 'Terms of Service' : 'Privacy Policy'}
            </a>
            <button
              type="button"
              className="icon-btn"
              aria-label={theme === 'light' ? 'Switch to dark mode' : 'Switch to light mode'}
              onClick={onToggleTheme}
            >
              {theme === 'light' ? <Moon size={16} /> : <Sun size={16} />}
            </button>
            <a className="secondary legal-back-btn" href="/" onClick={handleLink('/')}>
              <ArrowLeft size={15} /> Back to home
            </a>
          </div>
        </div>
      </header>

      <main className="legal-container legal-main">
        <article className="legal-card">
          <div className="eyebrow">{isPrivacy ? 'Legal · Google API Data Transparency' : 'Legal · Service Terms'}</div>
          <h1>{isPrivacy ? 'Privacy Policy' : 'Terms of Service'}</h1>
          <p className="legal-meta">
            Effective date: {EFFECTIVE_DATE} · Service: <a href={APP_URL}>{APP_URL}</a> · Contact:{' '}
            <a href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a>
          </p>

          {isPrivacy ? (
            <div className="legal-content">
              <p>
                {APP_NAME} (&ldquo;we&rdquo;, &ldquo;our&rdquo;, or &ldquo;us&rdquo;) operates the personal execution workspace at{' '}
                <a href={APP_URL}>{APP_URL}</a>. This Privacy Policy explains what information we access, how we use it,
                and the controls you have—especially when you voluntarily connect your Google account and Gmail inbox
                to use Mail Intelligence.
              </p>

              <h2>1. Information We Access</h2>
              <ul>
                <li>
                  <strong>Google Account Identity:</strong> When you sign in with Google, we receive basic profile details
                  (name, email address, and profile identifier) via Firebase Authentication to manage your personal workspace.
                </li>
                <li>
                  <strong>Gmail Data (Optional &amp; Read-Only):</strong> Only when you explicitly click{' '}
                  <strong>Connect Gmail</strong> inside Mail Intelligence and grant consent, {APP_NAME} requests the single
                  read-only scope <code>https://www.googleapis.com/auth/gmail.readonly</code> to read recent email headers,
                  message bodies, attachment filenames, and Gmail labels (such as Inbox, Unread, Important, and Spam).
                </li>
                <li>
                  <strong>Workspace Data You Create:</strong> Tasks, subtasks, focus session logs, schedules, and settings
                  you create in {APP_NAME} are stored for your workspace (locally in your browser in guest mode, or in your
                  configured account workspace when signed in).
                </li>
              </ul>

              <h2>2. How Gmail Data Is Used &amp; Protected</h2>
              <div className="legal-callout">
                <ShieldCheck size={18} />
                <p>
                  <strong>Read-Only, In-Browser Processing:</strong> Gmail messages fetched by Mail Intelligence are analyzed
                  directly inside your browser tab to detect phishing cues, SPF/DKIM/DMARC authentication failures,
                  suspicious links, risky attachment types, urgency signals, and deadline hints.
                </p>
              </div>
              <ul>
                <li>We <strong>never send, edit, move, label, or delete</strong> any emails in your Gmail account.</li>
                <li>Your Google Gmail OAuth access token is kept <strong>strictly in memory</strong> for your active tab and is never saved to <code>localStorage</code>, <code>sessionStorage</code>, cookies, or {APP_NAME} servers.</li>
                <li>We <strong>do not store your raw Gmail messages or email contents</strong> on {APP_NAME} backend servers.</li>
                <li>Only if you explicitly click <strong>Create task from email</strong> is a task summary (subject, priority, optional due date, and short review steps) added to your personal task list.</li>
                <li>If you use the optional Paste / Upload (<code>.eml</code>) analyzer, that file is parsed locally in your browser without connecting to Google or uploading the file to our servers.</li>
              </ul>

              <h2>3. Google API Services User Data Policy &amp; Limited Use</h2>
              <p>
                {APP_NAME}&rsquo;s use and transfer to any other app of information received from Google APIs will adhere to
                the{' '}
                <a href="https://developers.google.com/terms/api-services-user-data-policy" target="_blank" rel="noopener noreferrer">
                  Google API Services User Data Policy
                </a>
                , including the Limited Use requirements. Specifically:
              </p>
              <ul>
                <li>We use Google user data solely to provide and display the user-requested Mail Intelligence features inside {APP_NAME}.</li>
                <li>We do <strong>not</strong> sell, rent, or transfer Google user data to third parties, data brokers, or advertising platforms.</li>
                <li>We do <strong>not</strong> use Google user data for serving advertisements, retargeting, or training generalized artificial intelligence or machine learning models.</li>
                <li>Human access to Google user data does not occur unless strictly required to comply with applicable law or with your explicit written consent for support troubleshooting.</li>
              </ul>

              <h2>4. Disconnecting &amp; Deleting Your Data</h2>
              <ul>
                <li>
                  <strong>Disconnect Gmail anytime:</strong> Click <strong>Disconnect</strong> in Mail Intelligence (or close/refresh
                  your tab or sign out) to immediately clear the in-memory Gmail access token and remove displayed emails from view.
                </li>
                <li>
                  <strong>Revoke Google Access:</strong> You can permanently revoke {APP_NAME}&rsquo;s access at any time from your{' '}
                  <a href="https://myaccount.google.com/permissions" target="_blank" rel="noopener noreferrer">
                    Google Account Permissions
                  </a>{' '}
                  page.
                </li>
                <li>
                  <strong>Delete Workspace Data:</strong> Guest workspace data can be cleared directly inside the app via{' '}
                  <strong>Reset data</strong>. To request deletion of account workspace records, email{' '}
                  <a href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a> from the email address associated with your account.
                </li>
              </ul>

              <h2>5. Changes &amp; Contact</h2>
              <p>
                We may update this Privacy Policy periodically as features evolve. Material changes will be reflected by an
                updated effective date at the top of this page. For privacy questions or data requests, contact us at{' '}
                <a href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a>.
              </p>
            </div>
          ) : (
            <div className="legal-content">
              <p>
                By accessing or using {APP_NAME} at <a href={APP_URL}>{APP_URL}</a>, you agree to these Terms of Service. If
                you do not agree, please discontinue use of the service.
              </p>

              <h2>1. Description of Service</h2>
              <p>
                {APP_NAME} is a personal execution workspace providing task planning, focus tracking, multilingual
                assistance, and Mail Intelligence tools that analyze user-provided or user-authorized Gmail messages for
                phishing cues, sender authentication signals, urgency, and deadlines.
              </p>

              <h2>2. User Accounts &amp; Google Authorization</h2>
              <ul>
                <li>You are responsible for maintaining the security of your device, browser session, and Google account.</li>
                <li>Connecting Gmail is completely optional and strictly read-only. You may revoke access at any time from within Mail Intelligence or your Google Account settings.</li>
                <li>You agree not to use {APP_NAME} to access any account, mailbox, or content that you do not own or have explicit authorization to review.</li>
              </ul>

              <h2>3. Automated Security Signals Disclaimer</h2>
              <p>
                Mail Intelligence uses heuristic analysis (such as SPF/DKIM/DMARC header inspection, link checks, and
                phishing/urgency patterns) to assist your judgment. Scores and warnings are informational only and do not
                guarantee that a message is safe or malicious. Always independently verify unexpected requests for
                passwords, payments, or sensitive personal information.
              </p>

              <h2>4. Acceptable Use</h2>
              <p>
                You agree not to misuse the service, attempt unauthorized access to backend systems, interfere with service
                availability, or upload unlawful or harmful content.
              </p>

              <h2>5. Service Availability &amp; Liability</h2>
              <p>
                {APP_NAME} is provided &ldquo;as is&rdquo; without warranties of uninterrupted availability or absolute
                accuracy. To the fullest extent permitted by applicable law, {APP_NAME} and its operator shall not be liable
                for indirect, incidental, or consequential damages resulting from use of or reliance on the service.
              </p>

              <h2>6. Privacy &amp; Contact</h2>
              <p>
                Your use of {APP_NAME} is also governed by our{' '}
                <a href="/privacy" onClick={handleLink('/privacy')}>Privacy Policy</a>. Questions about these terms may be
                sent to <a href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a>.
              </p>
            </div>
          )}

          <div className="legal-footer-note">
            <Mail size={15} />
            <span>
              Questions? Reach {APP_NAME} at <a href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a>
            </span>
          </div>
        </article>
      </main>

      <footer className="legal-page-footer">
        <div className="legal-container legal-page-footer-inner">
          <span>© {new Date().getFullYear()} {APP_NAME}</span>
          <div className="legal-page-footer-links">
            <a href="/" onClick={handleLink('/')}>Home</a>
            <a href="/privacy" onClick={handleLink('/privacy')}>Privacy Policy</a>
            <a href="/terms" onClick={handleLink('/terms')}>Terms of Service</a>
          </div>
        </div>
      </footer>
    </div>
  )
}
