import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertTriangle,
  CheckCircle2,
  Clock3,
  ExternalLink,
  FileUp,
  HelpCircle,
  Mail,
  Plus,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Unplug,
} from 'lucide-react'
import { request } from './api'
import { clearGmailAccessToken, connectGmail, firebaseProjectId, getGmailAccessToken } from './firebase'
import {
  GmailAuthError,
  GmailScopeError,
  parseDeadlineToIso,
  parseRawEmailText,
  scanGmailInbox,
  summarizeEmails,
  type AnalyzedEmail,
  type ScanPreset,
} from './mailAnalysis'
import './mail-intelligence.css'

type FilterKey = 'all' | 'urgent' | 'risky' | 'deadline' | 'unread'
type SourceMode = 'gmail' | 'manual'

type ErrorMeta = {
  message: string
  isApiDisabled: boolean
  isScopeError: boolean
  projectRef: string
  activationUrl: string
}

function GoogleGIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true">
      <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
      <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
      <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
      <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
    </svg>
  )
}

function formatMailDate(iso: string) {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  const now = new Date()
  const sameDay = date.toDateString() === now.toDateString()
  if (sameDay) return date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
  return date.toLocaleDateString([], { month: 'short', day: 'numeric' })
}

export function MailIntelligence({
  accessMode,
  userEmail,
  onOpenAuth,
  onTaskCreated,
}: {
  accessMode: 'guest' | 'user'
  userEmail: string | null
  onOpenAuth: () => void
  onTaskCreated: () => Promise<void>
}) {
  const [sourceMode, setSourceMode] = useState<SourceMode>('gmail')
  const [token, setToken] = useState<string | null>(() => getGmailAccessToken())
  const [connectedEmail, setConnectedEmail] = useState<string | null>(userEmail)
  const [connecting, setConnecting] = useState(false)
  const [loading, setLoading] = useState(false)
  const [errorMeta, setErrorMeta] = useState<ErrorMeta | null>(null)
  const [preset, setPreset] = useState<ScanPreset>('inbox')
  const [gmailEmails, setGmailEmails] = useState<AnalyzedEmail[]>([])
  const [manualEmails, setManualEmails] = useState<AnalyzedEmail[]>([])
  const [manualRaw, setManualRaw] = useState('')
  const [manualError, setManualError] = useState('')
  const [filter, setFilter] = useState<FilterKey>('all')
  const [search, setSearch] = useState('')
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [savingTaskId, setSavingTaskId] = useState<string | null>(null)
  const [savedTaskIds, setSavedTaskIds] = useState<Set<string>>(() => new Set())
  const [taskNotice, setTaskNotice] = useState('')
  const [lastScannedAt, setLastScannedAt] = useState<string | null>(null)
  const [partialNotice, setPartialNotice] = useState('')
  const fileInputRef = useRef<HTMLInputElement>(null)
  const lastScanKeyRef = useRef<string>('')
  const profileEmailRef = useRef<string | null>(null)

  useEffect(() => {
    if (!profileEmailRef.current && userEmail) {
      setConnectedEmail(userEmail)
    }
  }, [userEmail])

  const setSimpleError = useCallback((message: string) => {
    setErrorMeta(
      message
        ? { message, isApiDisabled: false, isScopeError: false, projectRef: firebaseProjectId, activationUrl: '' }
        : null,
    )
  }, [])

  const runScan = useCallback(async (activeToken: string, scanPreset: ScanPreset) => {
    const scanKey = `${activeToken}|${scanPreset}`
    lastScanKeyRef.current = scanKey
    setLoading(true)
    setErrorMeta(null)
    setPartialNotice('')
    try {
      const scan = await scanGmailInbox(activeToken, scanPreset, 25)
      if (scan.emailAddress) {
        profileEmailRef.current = scan.emailAddress
        setConnectedEmail(scan.emailAddress)
      }
      setGmailEmails(scan.emails)
      setLastScannedAt(scan.lastScannedAt)
      setPartialNotice(
        scan.failedCount > 0
          ? `Loaded ${scan.emails.length} of ${scan.totalListed} messages — ${scan.failedCount} could not be fetched.`
          : '',
      )
      setSelectedId(current => (current && scan.emails.some(m => m.id === current) ? current : scan.emails[0]?.id || null))
    } catch (err) {
      lastScanKeyRef.current = ''
      if (err instanceof GmailAuthError) {
        clearGmailAccessToken()
        profileEmailRef.current = null
        setToken(null)
        setGmailEmails([])
        setSelectedId(null)
        setLastScannedAt(null)
        setSimpleError(err.message)
      } else if (err instanceof GmailScopeError) {
        clearGmailAccessToken()
        profileEmailRef.current = null
        setToken(null)
        setGmailEmails([])
        setSelectedId(null)
        setLastScannedAt(null)
        setErrorMeta({
          message: err.message,
          isApiDisabled: err.isApiDisabled,
          isScopeError: err.isScopeError,
          projectRef: err.projectRef || firebaseProjectId,
          activationUrl: err.activationUrl,
        })
      } else {
        setSimpleError(err instanceof Error ? err.message : 'Could not analyze Gmail messages. Please try again.')
      }
    } finally {
      setLoading(false)
    }
  }, [setSimpleError])

  useEffect(() => {
    if (token && accessMode === 'user' && sourceMode === 'gmail') {
      const scanKey = `${token}|${preset}`
      if (lastScanKeyRef.current !== scanKey) {
        void runScan(token, preset)
      }
    }
  }, [token, preset, accessMode, sourceMode, runScan])

  async function handleConnect() {
    if (accessMode === 'guest') {
      onOpenAuth()
      return
    }
    setConnecting(true)
    setErrorMeta(null)
    setPartialNotice('')
    try {
      const result = await connectGmail()
      lastScanKeyRef.current = ''
      profileEmailRef.current = null
      setConnectedEmail(result.user.email || userEmail)
      setToken(result.accessToken)
    } catch (err) {
      const code = (err as { code?: string }).code
      const message = err instanceof Error ? err.message : ''
      const isScopeIssue = /without Gmail read-only permission/i.test(message)
      const resolvedMessage =
        code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request'
          ? 'Gmail connection was cancelled.'
          : code === 'auth/popup-blocked'
            ? 'Popup was blocked by your browser. Allow popups for this site and try again.'
            : code === 'auth/unauthorized-domain'
              ? `This domain (${window.location.hostname}) is not authorized for Google Sign-In yet. Add it under Firebase project ${firebaseProjectId || ''} → Authentication → Settings → Authorized domains.`
              : code === 'auth/operation-not-allowed'
                ? 'Google Sign-In is not enabled in Firebase Authentication yet.'
                : code === 'auth/network-request-failed'
                  ? 'Network error while connecting to Google. Check your connection and try again.'
                  : code === 'auth/internal-error'
                    ? `Google Sign-In could not complete on ${window.location.hostname}. Confirm popups are allowed and this domain is authorized in Firebase.`
                    : message || 'Could not connect Gmail. Please try again.'
      if (isScopeIssue) {
        setErrorMeta({
          message: resolvedMessage,
          isApiDisabled: false,
          isScopeError: true,
          projectRef: firebaseProjectId,
          activationUrl: '',
        })
      } else {
        setSimpleError(resolvedMessage)
      }
    } finally {
      setConnecting(false)
    }
  }

  function handleDisconnect() {
    clearGmailAccessToken()
    lastScanKeyRef.current = ''
    profileEmailRef.current = null
    setToken(null)
    setConnectedEmail(userEmail)
    setGmailEmails([])
    setSelectedId(null)
    setErrorMeta(null)
    setTaskNotice('')
    setLastScannedAt(null)
    setPartialNotice('')
  }

  function handleAnalyzeManual() {
    const trimmed = manualRaw.trim()
    if (!trimmed) {
      setManualError('Paste an email message (or upload a .eml file) to analyze it.')
      return
    }
    setManualError('')
    const analyzed = parseRawEmailText(trimmed)
    setManualEmails(prev => [analyzed, ...prev])
    setSelectedId(analyzed.id)
    setManualRaw('')
    setTaskNotice('Email analyzed. Inspect risk and urgency details below.')
  }

  async function handleUploadEml(file?: File) {
    if (!file) return
    if (file.size > 5 * 1024 * 1024) {
      setManualError('Email file must be 5 MB or smaller.')
      return
    }
    setManualError('')
    try {
      const content = await file.text()
      const analyzed = parseRawEmailText(content, file.name)
      setManualEmails(prev => [analyzed, ...prev])
      setSelectedId(analyzed.id)
      setTaskNotice(`Analyzed "${file.name}".`)
    } catch {
      setManualError('Could not read that file. Try a plain text or .eml email file.')
    }
  }

  async function createTaskFromEmail(mail: AnalyzedEmail) {
    if (savingTaskId || savedTaskIds.has(mail.id)) return
    setSavingTaskId(mail.id)
    setTaskNotice('')
    try {
      const priority = mail.urgencyScore >= 42 || mail.riskLevel === 'high' ? 'high' : mail.deadlineHint ? 'medium' : 'low'
      const steps = [
        `Review email from ${mail.senderName} (${mail.senderEmail})`,
        ...(mail.deadlineHint ? [`Deadline cue: ${mail.deadlineHint}`] : []),
        ...(mail.riskLevel === 'high' || mail.riskLevel === 'medium'
          ? ['Verify sender authenticity before clicking links or sharing info']
          : ['Reply or complete the requested action']),
      ]
      const dueIso = parseDeadlineToIso(mail.deadlineHint, mail.dateIso)
      await request('/tasks', {
        title: mail.suggestedTaskTitle,
        priority,
        due: dueIso,
        scheduled: null,
        steps,
      })
      setSavedTaskIds(prev => new Set(prev).add(mail.id))
      setTaskNotice(
        dueIso
          ? `Added "${mail.suggestedTaskTitle}" to Tasks (due ${new Date(dueIso).toLocaleDateString()}).`
          : `Added "${mail.suggestedTaskTitle}" to Tasks.`,
      )
      await onTaskCreated()
    } catch (err) {
      setSimpleError(err instanceof Error ? err.message : 'Could not create task from email.')
    } finally {
      setSavingTaskId(null)
    }
  }

  const emails = sourceMode === 'gmail' ? gmailEmails : manualEmails
  const summary = useMemo(() => summarizeEmails(emails), [emails])

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    return emails.filter(mail => {
      if (filter === 'urgent' && mail.urgencyScore < 42) return false
      if (filter === 'risky' && mail.riskLevel !== 'high' && mail.riskLevel !== 'medium') return false
      if (filter === 'deadline' && !mail.deadlineHint) return false
      if (filter === 'unread' && !mail.isUnread) return false
      if (!q) return true
      return (
        mail.subject.toLowerCase().includes(q) ||
        mail.senderName.toLowerCase().includes(q) ||
        mail.senderEmail.toLowerCase().includes(q) ||
        mail.riskReasons.some(r => r.toLowerCase().includes(q)) ||
        mail.urgencyReasons.some(r => r.toLowerCase().includes(q))
      )
    })
  }, [emails, filter, search])

  const selected = useMemo(
    () => filtered.find(m => m.id === selectedId) || filtered[0] || null,
    [filtered, selectedId],
  )

  const totalForBar = Math.max(1, summary.total)
  const riskPct = (summary.riskyCount / totalForBar) * 100
  const urgentOnlyCount = emails.filter(m => m.urgencyScore >= 42 && m.riskLevel !== 'high' && m.riskLevel !== 'medium').length
  const urgentPct = (urgentOnlyCount / totalForBar) * 100
  const actionPct = (summary.actionCount / totalForBar) * 100
  const safePct = Math.max(0, 100 - riskPct - urgentPct - actionPct)

  const activeProjectRef = errorMeta?.projectRef || firebaseProjectId
  const gmailEnableUrl = errorMeta?.activationUrl || (
    activeProjectRef
      ? `https://console.cloud.google.com/apis/library/gmail.googleapis.com?project=${encodeURIComponent(activeProjectRef)}`
      : 'https://console.cloud.google.com/apis/library/gmail.googleapis.com'
  )
  const consentUrl = activeProjectRef
    ? `https://console.cloud.google.com/apis/credentials/consent?project=${encodeURIComponent(activeProjectRef)}`
    : 'https://console.cloud.google.com/apis/credentials/consent'

  const renderErrorBox = (meta: ErrorMeta) => {
    const showCloudHelp = meta.isApiDisabled || meta.isScopeError
    return (
      <div className="error mail-error-banner" role="alert">
        <div className="mail-error-row">
          <strong>{meta.message}</strong>
          {token && (
            <div className="mail-error-actions">
              <button type="button" className="text-btn" disabled={loading} onClick={() => token && void runScan(token, preset)}>
                Retry
              </button>
              <button type="button" className="secondary" disabled={connecting} onClick={() => void handleConnect()}>
                {connecting ? 'Reconnecting…' : 'Reconnect Gmail'}
              </button>
            </div>
          )}
        </div>
        {showCloudHelp && (
          <>
            <div className="mail-fix-actions">
              <a className="primary mail-fix-btn" href={gmailEnableUrl} target="_blank" rel="noopener noreferrer">
                Enable Gmail API in Google Cloud <ExternalLink size={14} />
              </a>
              <a className="secondary mail-fix-btn" href={consentUrl} target="_blank" rel="noopener noreferrer">
                OAuth Consent Screen <ExternalLink size={14} />
              </a>
              <button type="button" className="text-btn" onClick={() => setSourceMode('manual')}>
                Or paste / upload an email now
              </button>
            </div>
            <ul className="mail-troubleshoot-list">
              <li>
                Click <strong>Enable Gmail API in Google Cloud</strong> above
                {activeProjectRef ? <> (project <code>{activeProjectRef}</code>)</> : null} and press <strong>Enable</strong>.
              </li>
              <li>If your OAuth Consent Screen is in <strong>Testing</strong> mode, add your Gmail address under <strong>Test users</strong>.</li>
              <li>Click <strong>Reconnect Gmail</strong> and check the box allowing TaskPilot to view your Gmail messages.</li>
            </ul>
          </>
        )}
      </div>
    )
  }

  return (
    <section className="mail-intel">
      <div className="heading">
        <div>
          <div className="eyebrow">EMAIL SECURITY &amp; PRIORITY</div>
          <h1>Mail Intelligence</h1>
          <p>Scan emails for phishing risks, sender authentication failures, urgency signals, and task deadlines.</p>
        </div>
      </div>

      <div className="segmented mail-mode-switch" role="tablist" aria-label="Mail analysis source">
        <button
          type="button"
          role="tab"
          aria-selected={sourceMode === 'gmail'}
          className={sourceMode === 'gmail' ? 'active' : ''}
          onClick={() => { setSourceMode('gmail'); setSelectedId(gmailEmails[0]?.id || null); setTaskNotice('') }}
        >
          <Mail size={15} /> Live Gmail Inbox
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={sourceMode === 'manual'}
          className={sourceMode === 'manual' ? 'active' : ''}
          onClick={() => { setSourceMode('manual'); setSelectedId(manualEmails[0]?.id || null); setTaskNotice('') }}
        >
          <FileUp size={15} /> Paste / Upload Email (.eml)
        </button>
      </div>

      {sourceMode === 'manual' && (
        <div className="panel mail-manual-card">
          <div className="mail-manual-head">
            <div>
              <h2>Analyze any email instantly</h2>
              <p className="muted">Paste raw email text or headers (or upload a .eml file). Runs locally in your browser using the exact same phishing, SPF/DKIM/DMARC, urgency, and deadline scanner as Gmail.</p>
            </div>
            <div className="mail-manual-upload">
              <input
                ref={fileInputRef}
                type="file"
                accept=".eml,.txt,message/rfc822,text/plain"
                hidden
                onChange={e => { void handleUploadEml(e.target.files?.[0]); e.target.value = '' }}
              />
              <button type="button" className="secondary" onClick={() => fileInputRef.current?.click()}>
                <FileUp size={15} /> Upload .eml / .txt
              </button>
            </div>
          </div>
          <textarea
            className="mail-manual-input"
            rows={5}
            placeholder={'Paste email headers and body here, e.g.\nFrom: Billing Alert <support@example-verify.xyz>\nSubject: Urgent: Account suspended\n\nPlease verify your account immediately...'}
            value={manualRaw}
            onChange={e => setManualRaw(e.target.value)}
          />
          {manualError && <div className="error" role="alert">{manualError}</div>}
          <div className="mail-manual-actions">
            <button type="button" className="primary" onClick={handleAnalyzeManual}>
              <ShieldAlert size={15} /> Analyze email
            </button>
            {manualEmails.length > 0 && (
              <button type="button" className="text-btn" onClick={() => { setManualEmails([]); setSelectedId(null) }}>
                <Trash2 size={14} /> Clear history
              </button>
            )}
          </div>
        </div>
      )}

      {sourceMode === 'gmail' && (accessMode === 'guest' || !token) && (
        <div className="panel mail-connect-card">
          <div className="mail-connect-icon"><Mail size={24} /></div>
          <div>
            <h2>Connect Gmail to analyze your inbox</h2>
            <p className="muted">
              {accessMode === 'guest'
                ? 'Sign in with Google to connect your Gmail inbox privately. Your emails are never mocked or stored in guest mode.'
                : 'Grant read-only Gmail access to generate your live urgent & risky mail dashboard.'}
            </p>
          </div>

          <ul className="mail-connect-features">
            <li><ShieldAlert size={16} /><span>Flags phishing cues, spoofed senders, failed SPF/DKIM/DMARC, and risky links or attachments.</span></li>
            <li><AlertTriangle size={16} /><span>Prioritizes urgent messages, approvals, operational alerts, and time-sensitive replies.</span></li>
            <li><Clock3 size={16} /><span>Detects deadline hints and turns any important email into a TaskPilot task in one click.</span></li>
            <li><ShieldCheck size={16} /><span>Strictly read-only — never sends, edits, or deletes emails, and keeps access only in memory for this tab.</span></li>
          </ul>

          {errorMeta && renderErrorBox(errorMeta)}

          <div className="mail-connect-cta-row">
            <button type="button" className="gsi-material-button" disabled={connecting} onClick={() => void handleConnect()}>
              <GoogleGIcon />
              <span>{connecting ? 'Connecting Gmail…' : accessMode === 'guest' ? 'Sign in with Google' : 'Connect Gmail'}</span>
            </button>
            <button type="button" className="secondary" onClick={() => setSourceMode('manual')}>
              <FileUp size={15} /> Analyze a pasted email instead
            </button>
          </div>

          <details className="mail-setup-guide">
            <summary><HelpCircle size={15} /> How to enable &amp; use Gmail (3 quick steps)</summary>
            <ol>
              <li>
                Open{' '}
                <a href={gmailEnableUrl} target="_blank" rel="noopener noreferrer">
                  Gmail API in Google Cloud Console
                </a>
                {firebaseProjectId ? <> for project <code>{firebaseProjectId}</code></> : null} and click <strong>Enable</strong>.
              </li>
              <li>
                Open the{' '}
                <a href={consentUrl} target="_blank" rel="noopener noreferrer">
                  OAuth Consent Screen
                </a>{' '}
                and, if it is in Testing mode, add your Gmail address under <strong>Test users</strong>.
              </li>
              <li>
                Come back here, click <strong>Connect Gmail</strong>, pick your Google account, and <strong>tick the Gmail read-only permission checkbox</strong>. Your latest inbox emails will appear instantly.
              </li>
            </ol>
          </details>

          <p className="mail-privacy-note">
            Your Gmail access token stays in memory for this session and clears immediately when you disconnect or sign out.
          </p>
        </div>
      )}

      {sourceMode === 'gmail' && accessMode === 'user' && token && (
        <div className="mail-toolbar">
          <div className="mail-toolbar-meta">
            <span className="mail-account-badge"><Mail size={14} /> {connectedEmail || 'Connected Gmail'}</span>
            <span>
              Read-only · in-memory session
              {lastScannedAt ? ` · Scanned ${new Date(lastScannedAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}` : ''}
            </span>
          </div>
          <div className="mail-toolbar-actions">
            <select aria-label="Mailbox scan scope" value={preset} onChange={e => setPreset(e.target.value as ScanPreset)}>
              <option value="inbox">Inbox (latest 25)</option>
              <option value="unread">Unread in inbox</option>
              <option value="week">Last 7 days</option>
              <option value="all_with_spam">Include Spam (14 days)</option>
            </select>
            <button type="button" className="secondary" disabled={loading} onClick={() => token && void runScan(token, preset)}>
              <RefreshCw size={15} /> {loading ? 'Scanning…' : 'Refresh'}
            </button>
            <button type="button" className="text-btn" onClick={handleDisconnect}>
              <Unplug size={15} /> Disconnect
            </button>
          </div>
        </div>
      )}

      {sourceMode === 'gmail' && token && errorMeta && renderErrorBox(errorMeta)}
      {sourceMode === 'gmail' && partialNotice && !errorMeta && (
        <div className="mail-partial-notice" role="status">
          <AlertTriangle size={15} /> <span>{partialNotice}</span>
        </div>
      )}
      {taskNotice && <div className="toast" role="status"><CheckCircle2 size={16} /> {taskNotice}</div>}

      {((sourceMode === 'gmail' && accessMode === 'user' && token) || (sourceMode === 'manual' && manualEmails.length > 0)) && (
        <>
          <div className="stats">
            <div className="stat">
              <div className="stat-icon blue"><Mail size={20} /></div>
              <span>Analyzed</span>
              <strong>{loading && !emails.length ? '—' : summary.total}</strong>
            </div>
            <div className="stat">
              <div className="stat-icon amber"><AlertTriangle size={20} /></div>
              <span>Urgent emails</span>
              <strong>{loading && !emails.length ? '—' : summary.urgentCount}</strong>
            </div>
            <div className="stat">
              <div className="stat-icon violet"><ShieldAlert size={20} /></div>
              <span>Risky / suspicious</span>
              <strong>{loading && !emails.length ? '—' : summary.riskyCount}</strong>
            </div>
            <div className="stat">
              <div className="stat-icon mint"><Clock3 size={20} /></div>
              <span>Deadlines detected</span>
              <strong>{loading && !emails.length ? '—' : summary.deadlineCount}</strong>
            </div>
          </div>

          {summary.total > 0 && (
            <div className="panel mail-breakdown-bar">
              <div className="mail-breakdown-head">
                <strong>Inbox Risk &amp; Urgency Breakdown</strong>
                <span className="muted">{summary.highRiskCount} high risk · {summary.mediumRiskCount} medium risk · {summary.unreadCount} unread</span>
              </div>
              <div className="mail-bar-track" aria-label="Email breakdown distribution">
                {riskPct > 0 && <div className="mail-seg-risk" style={{ width: `${riskPct}%` }} />}
                {urgentPct > 0 && <div className="mail-seg-urgent" style={{ width: `${urgentPct}%` }} />}
                {actionPct > 0 && <div className="mail-seg-action" style={{ width: `${actionPct}%` }} />}
                {safePct > 0 && <div className="mail-seg-safe" style={{ width: `${safePct}%` }} />}
              </div>
              <div className="mail-legend">
                <span><i className="mail-seg-risk" /> Risky ({summary.riskyCount})</span>
                <span><i className="mail-seg-urgent" /> Urgent ({urgentOnlyCount})</span>
                <span><i className="mail-seg-action" /> Action ({summary.actionCount})</span>
                <span><i className="mail-seg-safe" /> Low-risk / Info ({summary.safeCount})</span>
              </div>
            </div>
          )}

          <div className="mail-controls">
            <div className="segmented" role="group" aria-label="Filter analyzed emails">
              {([
                ['all', `All (${emails.length})`],
                ['risky', `Risky (${summary.riskyCount})`],
                ['urgent', `Urgent (${summary.urgentCount})`],
                ['deadline', `Deadlines (${summary.deadlineCount})`],
                ['unread', `Unread (${summary.unreadCount})`],
              ] as Array<[FilterKey, string]>).map(([key, label]) => (
                <button key={key} type="button" className={filter === key ? 'active' : ''} aria-pressed={filter === key} onClick={() => setFilter(key)}>
                  {label}
                </button>
              ))}
            </div>
            <div className="mail-search">
              <Search size={15} />
              <input
                aria-label="Search analyzed emails"
                placeholder="Search sender, subject, or risk reason…"
                value={search}
                onChange={e => setSearch(e.target.value)}
              />
            </div>
          </div>

          {loading && emails.length === 0 ? (
            <div className="mail-list" aria-busy="true" aria-label="Analyzing Gmail messages">
              <div className="mail-skeleton" />
              <div className="mail-skeleton" />
              <div className="mail-skeleton" />
              <div className="mail-skeleton" />
            </div>
          ) : filtered.length === 0 ? (
            <div className="panel empty">
              <ShieldCheck size={28} />
              <strong>{emails.length === 0 ? 'No emails found in this view' : 'No emails match your current filter'}</strong>
              <span>
                {emails.length === 0
                  ? 'Try changing the scan scope above or refresh to check again.'
                  : 'Clear your search or switch to All to inspect every scanned email.'}
              </span>
              {emails.length > 0 && (
                <button type="button" className="secondary" onClick={() => { setFilter('all'); setSearch('') }}>
                  Clear filters
                </button>
              )}
            </div>
          ) : (
            <div className="mail-workspace">
              <div className="mail-list" role="list">
                <div className="mail-list-meta">
                  Showing {filtered.length} of {emails.length} scanned email{emails.length === 1 ? '' : 's'}
                </div>
                {filtered.map(mail => {
                  const isSelected = selected?.id === mail.id
                  const rowClass = [
                    'mail-row',
                    isSelected ? 'is-selected' : '',
                    mail.riskLevel === 'high' ? 'is-risk-high' : mail.urgencyScore >= 42 ? 'is-urgent' : '',
                  ].filter(Boolean).join(' ')
                  return (
                    <button
                      key={mail.id}
                      type="button"
                      role="listitem"
                      className={rowClass}
                      onClick={() => setSelectedId(mail.id)}
                    >
                      <div className="mail-row-top">
                        <span className="mail-sender">
                          {mail.isUnread && <i className="mail-unread-dot" aria-label="Unread" />}
                          {mail.senderName}
                        </span>
                        <span className="mail-date">{formatMailDate(mail.dateIso)}</span>
                      </div>
                      <div className="mail-subject">{mail.subject}</div>
                      <div className="mail-snippet">{mail.snippet || mail.bodyText}</div>
                      <div className="mail-tags">
                        {mail.riskLevel === 'high' && <span className="mail-tag risk-high"><ShieldAlert size={12} /> High risk · {mail.riskScore}</span>}
                        {mail.riskLevel === 'medium' && <span className="mail-tag risk-medium"><ShieldAlert size={12} /> Medium risk · {mail.riskScore}</span>}
                        {mail.urgencyScore >= 42 && <span className="mail-tag urgent"><AlertTriangle size={12} /> Urgent · {mail.urgencyScore}</span>}
                        {mail.deadlineHint && <span className="mail-tag deadline"><Clock3 size={12} /> {mail.deadlineHint}</span>}
                        {mail.isSpam && <span className="mail-tag risk-high">Spam</span>}
                        {mail.riskLevel === 'safe' && mail.urgencyScore < 42 && !mail.deadlineHint && (
                          <span className="mail-tag safe"><ShieldCheck size={12} /> Looks safe</span>
                        )}
                      </div>
                    </button>
                  )
                })}
              </div>

              {selected && (
                <aside className="panel mail-detail" aria-label="Email analysis details">
                  <div className="mail-detail-head">
                    <h2>{selected.subject}</h2>
                    <div className="mail-detail-meta">
                      <span><strong>From:</strong> {selected.senderName} &lt;{selected.senderEmail}&gt;</span>
                      {selected.replyToEmail && selected.replyToEmail !== selected.senderEmail && (
                        <span><strong>Reply-To:</strong> {selected.replyToEmail}</span>
                      )}
                      <span>{new Date(selected.dateIso).toLocaleString()}</span>
                    </div>
                  </div>

                  <div className="mail-score-grid">
                    <div className={`mail-score-box ${selected.riskLevel === 'high' ? 'is-high' : selected.riskLevel === 'medium' ? 'is-medium' : 'is-safe'}`}>
                      <span>Risk score</span>
                      <strong>{selected.riskScore}/100 ({selected.riskLevel})</strong>
                    </div>
                    <div className={`mail-score-box ${selected.urgencyScore >= 42 ? 'is-medium' : ''}`}>
                      <span>Urgency score</span>
                      <strong>{selected.urgencyScore}/100</strong>
                    </div>
                  </div>

                  <div className="mail-auth-row">
                    <span className={`mail-tag ${selected.auth.spf === 'pass' ? 'safe' : selected.auth.spf === 'none' ? 'neutral' : 'risk-high'}`}>
                      SPF: {selected.auth.spf}
                    </span>
                    <span className={`mail-tag ${selected.auth.dkim === 'pass' ? 'safe' : selected.auth.dkim === 'none' ? 'neutral' : 'risk-high'}`}>
                      DKIM: {selected.auth.dkim}
                    </span>
                    <span className={`mail-tag ${selected.auth.dmarc === 'pass' ? 'safe' : selected.auth.dmarc === 'none' ? 'neutral' : 'risk-high'}`}>
                      DMARC: {selected.auth.dmarc}
                    </span>
                    {selected.hasAttachments && (
                      <span className={`mail-tag ${selected.riskyAttachments.length ? 'risk-high' : 'neutral'}`}>
                        {selected.attachmentNames.length} attachment{selected.attachmentNames.length === 1 ? '' : 's'}
                      </span>
                    )}
                  </div>

                  {selected.riskReasons.length > 0 && (
                    <div className="mail-findings">
                      <h3><ShieldAlert size={15} /> Risk findings</h3>
                      <ul>{selected.riskReasons.map((reason, i) => <li key={i}>{reason}</li>)}</ul>
                    </div>
                  )}

                  {selected.urgencyReasons.length > 0 && (
                    <div className="mail-findings">
                      <h3><AlertTriangle size={15} /> Urgency signals</h3>
                      <ul>
                        {selected.urgencyReasons.map((reason, i) => <li key={i}>{reason}</li>)}
                        {selected.deadlineHint && <li>Detected deadline cue: {selected.deadlineHint}</li>}
                      </ul>
                    </div>
                  )}

                  {selected.riskReasons.length === 0 && selected.urgencyReasons.length === 0 && (
                    <div className="mail-findings">
                      <h3><ShieldCheck size={15} /> No suspicious or urgent flags detected</h3>
                      <p className="muted">This message passed our standard content, sender, link, and attachment checks.</p>
                    </div>
                  )}

                  {selected.flaggedLinks.length > 0 && (
                    <div className="mail-findings">
                      <h3><ShieldAlert size={15} /> Flagged links (not clickable for safety)</h3>
                      <ul className="mail-flagged-links">
                        {selected.flaggedLinks.map((link, i) => (
                          <li key={i}>
                            <code>{link.host}</code>
                            <span>{link.flags.join(' · ')}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {selected.hasAttachments && (
                    <div className="mail-findings">
                      <h3>Attachments ({selected.attachmentNames.length})</h3>
                      <ul className="mail-attachments-list">
                        {selected.attachmentNames.map((name, i) => (
                          <li key={i} className={selected.riskyAttachments.includes(name) ? 'is-risky' : ''}>
                            {name}{selected.riskyAttachments.includes(name) ? ' (risky file type)' : ''}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                  <div className="mail-findings">
                    <h3>Message preview (plain text)</h3>
                    <div className="mail-body-preview">{selected.bodyText || selected.snippet || 'No readable text preview available.'}</div>
                  </div>

                  <div className="mail-detail-actions">
                    <button
                      type="button"
                      className="primary"
                      disabled={savingTaskId === selected.id || savedTaskIds.has(selected.id)}
                      onClick={() => void createTaskFromEmail(selected)}
                    >
                      {savedTaskIds.has(selected.id) ? <CheckCircle2 size={16} /> : <Plus size={16} />}
                      {savedTaskIds.has(selected.id) ? 'Saved to Tasks' : savingTaskId === selected.id ? 'Saving…' : 'Create task from email'}
                    </button>
                    {!selected.id.startsWith('manual_') && (
                      <a className="secondary" href={selected.gmailUrl} target="_blank" rel="noopener noreferrer">
                        Open in Gmail <ExternalLink size={15} />
                      </a>
                    )}
                  </div>
                </aside>
              )}
            </div>
          )}
        </>
      )}
    </section>
  )
}
