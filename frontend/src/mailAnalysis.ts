export type RiskLevel = 'high' | 'medium' | 'low' | 'safe'
export type MailCategory = 'risky' | 'urgent' | 'deadline' | 'action' | 'finance' | 'info'
export type ScanPreset = 'inbox' | 'unread' | 'week' | 'all_with_spam'

export interface AuthCheckResult {
  spf: 'pass' | 'fail' | 'softfail' | 'none'
  dkim: 'pass' | 'fail' | 'none'
  dmarc: 'pass' | 'fail' | 'none'
}

export interface FlaggedLink {
  host: string
  protocol: string
  flags: string[]
}

export interface AnalyzedEmail {
  id: string
  threadId: string
  subject: string
  senderName: string
  senderEmail: string
  senderDomain: string
  replyToEmail: string
  replyToDomain: string
  dateIso: string
  snippet: string
  bodyText: string
  labelIds: string[]
  isUnread: boolean
  isSpam: boolean
  hasAttachments: boolean
  attachmentNames: string[]
  riskyAttachments: string[]
  linkCount: number
  flaggedLinks: FlaggedLink[]
  auth: AuthCheckResult
  urgencyScore: number
  riskScore: number
  riskLevel: RiskLevel
  category: MailCategory
  urgencyReasons: string[]
  riskReasons: string[]
  deadlineHint: string | null
  suggestedTaskTitle: string
  gmailUrl: string
}

export interface MailDashboardSummary {
  total: number
  urgentCount: number
  riskyCount: number
  highRiskCount: number
  mediumRiskCount: number
  deadlineCount: number
  unreadCount: number
  actionCount: number
  safeCount: number
}

export interface ScanInboxResult {
  emails: AnalyzedEmail[]
  totalListed: number
  failedCount: number
  lastScannedAt: string
  emailAddress: string | null
}

export class GmailAuthError extends Error {
  constructor(message = 'Gmail access expired. Please reconnect your Gmail account.') {
    super(message)
    this.name = 'GmailAuthError'
  }
}

export class GmailScopeError extends Error {
  isApiDisabled: boolean
  isScopeError: boolean
  projectRef: string
  activationUrl: string
  constructor(
    message: string,
    options?: { isApiDisabled?: boolean; isScopeError?: boolean; projectRef?: string; activationUrl?: string },
  ) {
    super(message)
    this.name = 'GmailScopeError'
    this.isApiDisabled = Boolean(options?.isApiDisabled)
    this.isScopeError = options?.isScopeError !== false
    this.projectRef = options?.projectRef || ''
    this.activationUrl = options?.activationUrl || ''
  }
}

const GMAIL_API = 'https://gmail.googleapis.com/gmail/v1/users/me'

const BRAND_DOMAINS: Record<string, string[]> = {
  google: ['google.com', 'accounts.google.com', 'googlemail.com', 'youtube.com'],
  microsoft: ['microsoft.com', 'office.com', 'outlook.com', 'live.com', 'microsoftonline.com'],
  apple: ['apple.com', 'icloud.com'],
  amazon: ['amazon.com', 'amazon.in', 'aws.amazon.com'],
  paypal: ['paypal.com', 'paypal.in'],
  hdfc: ['hdfcbank.net', 'hdfcbank.com'],
  icici: ['icicibank.com'],
  sbi: ['sbi.co.in', 'onlinesbi.sbi'],
  axis: ['axisbank.com'],
  stripe: ['stripe.com'],
  github: ['github.com'],
  linkedin: ['linkedin.com'],
  meta: ['facebookmail.com', 'meta.com', 'instagram.com'],
}

const SHORTENER_HOSTS = new Set([
  'bit.ly', 'tinyurl.com', 't.co', 'rb.gy', 'is.gd', 'cutt.ly', 'shorturl.at', 'ow.ly', 'buff.ly', 'goo.gl',
])

const HIGH_RISK_TLDS = ['.zip', '.mov', '.top', '.xyz', '.click', '.loan', '.gq', '.tk', '.ml', '.cf', '.work', '.support']

const RISKY_EXTENSIONS = /\.(exe|scr|js|jse|bat|cmd|ps1|vbs|hta|iso|img|jar|msi|apk|dll|reg)$/i

const PHISHING_PATTERNS: Array<{ pattern: RegExp; weight: number; reason: string }> = [
  { pattern: /\b(verify your account|confirm your identity|validate your account|re-verify)\b/i, weight: 28, reason: 'Asks you to verify or confirm your account' },
  { pattern: /\b(account (?:has been |will be |is )?(?:suspended|locked|disabled|terminated|deactivated|closed))\b/i, weight: 30, reason: 'Threatens account suspension or lockout' },
  { pattern: /\b(unusual sign[- ]?in|unauthorized (?:access|login|transaction|activity)|suspicious login)\b/i, weight: 20, reason: 'Claims unusual login or unauthorized activity' },
  { pattern: /\b(reset your password|update your password|password expir(?:ed|ing)|change your credentials)\b/i, weight: 20, reason: 'Prompts urgent password or credential reset' },
  { pattern: /\b(wire transfer|gift card|crypto wallet|bitcoin payment|send (?:money|funds) immediately)\b/i, weight: 38, reason: 'Requests high-risk payment method (wire, gift card, or crypto)' },
  { pattern: /\b(share (?:your )?(?:otp|pin|cvv|passcode)|enter (?:your )?(?:otp|cvv|bank details|card number))\b/i, weight: 40, reason: 'Requests sensitive codes or banking details' },
  { pattern: /\b(lottery|prize winner|you(?:'ve| have) won|claim your (?:prize|reward|refund|bonus)|inheritance)\b/i, weight: 34, reason: 'Contains lottery, prize, or refund lure language' },
  { pattern: /\b(final (?:warning|notice)|legal action|arrest warrant|tax penalty|account deletion within 24)\b/i, weight: 26, reason: 'Uses high-pressure threat or legal ultimatum' },
  { pattern: /\b(click (?:here|below|the link) (?:immediately|now|to unlock|to restore))\b/i, weight: 24, reason: 'Pressures immediate link click' },
  { pattern: /\b(update (?:your )?(?:billing|payment|card) (?:information|details|method))\b/i, weight: 20, reason: 'Requests payment or billing update' },
]

const URGENCY_PATTERNS: Array<{ pattern: RegExp; weight: number; reason: string }> = [
  { pattern: /\b(urgent|asap|immediately|right away|time[- ]sensitive|critical|emergency|high priority)\b/i, weight: 32, reason: 'Marked urgent or time-sensitive' },
  { pattern: /\b(action required|response required|please respond|waiting for your reply|approval needed|pending your approval)\b/i, weight: 26, reason: 'Requires your action or reply' },
  { pattern: /\b(overdue|past due|payment due|invoice due|due today|expires today|last day|final reminder)\b/i, weight: 30, reason: 'Overdue or due immediately' },
  { pattern: /\b(deadline|due (?:tomorrow|tonight|on |by |before )|submit before|submission)\b/i, weight: 22, reason: 'Mentions an upcoming deadline' },
  { pattern: /\b(interview|offer letter|exam|assignment|schedule change|flight|boarding|otp|verification code)\b/i, weight: 18, reason: 'Time-critical notification or appointment' },
  { pattern: /\b(outage|downtime|incident|security alert|production issue|server down|failed deployment)\b/i, weight: 30, reason: 'Operational or security alert' },
]

const FINANCE_PATTERN = /\b(invoice|receipt|payment|transaction|statement|bill|salary|payroll|refund|tax|bank|emi|subscription)\b/i
const DEADLINE_EXTRACT = /\b(?:due(?:\s+date)?|deadline(?:\s+is)?|submit|respond|reply|pay|complete|expires?)\s*(?::|\s+(?:by|before|on|at))?\s*(eod|end of (?:the )?day|today|tonight|tomorrow|within\s+\d+\s+(?:hour|hours|hr|hrs|day|days)|monday|tuesday|wednesday|thursday|friday|saturday|sunday|\d{4}-\d{2}-\d{2}|\d{1,2}\s+(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*(?:\s+\d{4})?|\d{1,2}[/-]\d{1,2}(?:[/-]\d{2,4})?|\d{1,2}(?::\d{2})?\s*(?:am|pm))\b/i

type GmailHeader = { name?: string; value?: string }
type GmailPart = {
  mimeType?: string
  filename?: string
  headers?: GmailHeader[]
  body?: { data?: string; size?: number; attachmentId?: string }
  parts?: GmailPart[]
}
type GmailMessageResponse = {
  id: string
  threadId?: string
  labelIds?: string[]
  snippet?: string
  internalDate?: string
  payload?: GmailPart
}

function getHeader(headers: GmailHeader[] | undefined, name: string): string {
  const lower = name.toLowerCase()
  return headers?.find(h => (h.name || '').toLowerCase() === lower)?.value || ''
}

function getAllHeaders(headers: GmailHeader[] | undefined, name: string): string[] {
  const lower = name.toLowerCase()
  return (headers || []).filter(h => (h.name || '').toLowerCase() === lower).map(h => h.value || '').filter(Boolean)
}

function decodeQuotedPrintable(input: string, charset = 'utf-8'): string {
  const unfolded = input.replace(/=\r?\n/g, '')
  const bytes: number[] = []
  for (let i = 0; i < unfolded.length; i++) {
    if (unfolded[i] === '=' && i + 2 < unfolded.length && /^[0-9a-f]{2}$/i.test(unfolded.slice(i + 1, i + 3))) {
      bytes.push(Number.parseInt(unfolded.slice(i + 1, i + 3), 16))
      i += 2
    } else {
      const code = unfolded.charCodeAt(i)
      if (code < 128) bytes.push(code)
      else {
        for (const b of new TextEncoder().encode(unfolded[i])) bytes.push(b)
      }
    }
  }
  try {
    return new TextDecoder(charset, { fatal: false }).decode(new Uint8Array(bytes))
  } catch {
    return new TextDecoder('utf-8', { fatal: false }).decode(new Uint8Array(bytes))
  }
}

function decodeRfc2047(input: string): string {
  if (!input || !input.includes('=?')) return input
  return input
    .replace(/\?=\s+=\?/g, '?==?')
    .replace(/=\?([^?]+)\?([BQ])\?([^?]*)\?=/gi, (full, charset: string, encoding: string, text: string) => {
      try {
        if (encoding.toUpperCase() === 'B') {
          const binary = atob(text.replace(/\s+/g, ''))
          const bytes = Uint8Array.from(binary, c => c.charCodeAt(0))
          return new TextDecoder(charset, { fatal: false }).decode(bytes)
        }
        return decodeQuotedPrintable(text.replace(/_/g, ' '), charset)
      } catch {
        return full
      }
    })
}

function parseAddress(raw: string): { name: string; email: string; domain: string } {
  const trimmed = decodeRfc2047(raw).trim()
  const bracket = trimmed.match(/^(.*?)<([^>]+)>$/)
  const name = bracket ? bracket[1].replace(/^["']|["']$/g, '').trim() : ''
  const email = (bracket ? bracket[2] : trimmed).trim().replace(/[<>]/g, '').toLowerCase()
  const domain = email.includes('@') ? email.split('@').pop()!.replace(/[>\s,]/g, '').toLowerCase() : ''
  return { name: name || (email.split('@')[0] || 'Unknown sender'), email, domain }
}

function decodeBase64Url(data?: string): string {
  if (!data) return ''
  try {
    const normalized = data.replace(/-/g, '+').replace(/_/g, '/')
    const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4)
    const binary = atob(padded)
    const bytes = new Uint8Array(binary.length)
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i)
    }
    return new TextDecoder('utf-8', { fatal: false }).decode(bytes)
  } catch {
    return ''
  }
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&rsquo;/gi, '\u2019')
    .replace(/&lsquo;/gi, '\u2018')
    .replace(/&rdquo;/gi, '\u201d')
    .replace(/&ldquo;/gi, '\u201c')
    .replace(/&mdash;/gi, '\u2014')
    .replace(/&ndash;/gi, '\u2013')
    .replace(/&hellip;/gi, '\u2026')
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => {
      const code = Number.parseInt(hex, 16)
      return Number.isFinite(code) && code >= 32 && code <= 0x10ffff ? String.fromCodePoint(code) : ''
    })
    .replace(/&#(\d+);/g, (_, dec) => {
      const code = Number.parseInt(dec, 10)
      return Number.isFinite(code) && code >= 32 && code <= 0x10ffff ? String.fromCodePoint(code) : ''
    })
}

function stripHtmlToText(html: string): string {
  return decodeHtmlEntities(
    html
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/(?:p|div|li|tr|h[1-6])>/gi, '\n')
      .replace(/<[^>]+>/g, ' '),
  )
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

function extractDispositionFilename(headers?: GmailHeader[]): string {
  const disp = getHeader(headers, 'Content-Disposition')
  const match = disp.match(/filename\*?=(?:UTF-8'')?["']?([^"';]+)["']?/i)
  if (!match) return ''
  try {
    return decodeRfc2047(decodeURIComponent(match[1].trim()))
  } catch {
    return decodeRfc2047(match[1].trim())
  }
}

function extractBodyAndAttachments(part?: GmailPart): {
  plain: string
  html: string
  attachments: string[]
} {
  const plainParts: string[] = []
  const htmlParts: string[] = []
  const attachments: string[] = []
  if (!part) return { plain: '', html: '', attachments }

  const walk = (node: GmailPart) => {
    const filename = decodeRfc2047((node.filename || '').trim()) || extractDispositionFilename(node.headers)
    if (filename) {
      attachments.push(filename)
    }
    const mime = (node.mimeType || '').toLowerCase()
    if (node.body?.data && !filename) {
      if (mime === 'text/html') {
        const decoded = decodeBase64Url(node.body.data)
        if (decoded) htmlParts.push(decoded)
      } else if (mime === 'text/plain' || (!mime.startsWith('multipart/') && !Array.isArray(node.parts))) {
        const decoded = decodeBase64Url(node.body.data)
        if (decoded) plainParts.push(decoded)
      }
    }
    if (Array.isArray(node.parts)) {
      for (const child of node.parts) walk(child)
    }
  }
  walk(part)
  return { plain: plainParts.join('\n').trim(), html: htmlParts.join('\n').trim(), attachments: Array.from(new Set(attachments)) }
}

function parseAuthResults(headerValues: string[]): AuthCheckResult {
  const result: AuthCheckResult = { spf: 'none', dkim: 'none', dmarc: 'none' }
  // Prefer Google/receiving MX auth headers when multiple exist.
  const sorted = [...headerValues].sort((a, b) => {
    const aGoogle = /mx\.google\.com|arc=/i.test(a) ? 0 : 1
    const bGoogle = /mx\.google\.com|arc=/i.test(b) ? 0 : 1
    return aGoogle - bGoogle
  })
  const readFrom = (lower: string, key: string): 'pass' | 'fail' | 'softfail' | 'none' => {
    const match = lower.match(new RegExp(`\\b${key}=(pass|fail|softfail|neutral|temperror|permerror|none)\\b`))
    if (!match) return 'none'
    if (match[1] === 'pass') return 'pass'
    if (match[1] === 'softfail') return 'softfail'
    if (match[1] === 'fail' || match[1] === 'permerror') return 'fail'
    return 'none'
  }
  for (const headerValue of sorted) {
    const lower = headerValue.toLowerCase()
    if (result.spf === 'none') {
      result.spf = readFrom(lower, 'spf')
    }
    if (result.dkim === 'none') {
      const dkim = readFrom(lower, 'dkim')
      result.dkim = dkim === 'softfail' ? 'fail' : dkim
    }
    if (result.dmarc === 'none') {
      const dmarc = readFrom(lower, 'dmarc')
      result.dmarc = dmarc === 'softfail' ? 'fail' : dmarc
    }
  }
  return result
}

function domainMatches(actual: string, expected: string): boolean {
  return actual === expected || actual.endsWith('.' + expected)
}

function inspectLinks(plainText: string, htmlText: string): { count: number; flagged: FlaggedLink[] } {
  const seen = new Set<string>()
  const flaggedByHost = new Map<string, FlaggedLink>()

  const recordLink = (rawHref: string, displayText?: string) => {
    let url: URL
    try {
      url = new URL(decodeHtmlEntities(rawHref).replace(/[.,;!?]+$/, ''))
    } catch {
      return
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return
    const host = url.hostname.toLowerCase()
    if (!host) return
    seen.add(host)

    const flags: string[] = []
    if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(host) || host.startsWith('[')) {
      flags.push('Uses a raw IP address')
    }
    if (SHORTENER_HOSTS.has(host)) {
      flags.push('Shortened link hides destination')
    }
    if (HIGH_RISK_TLDS.some(tld => host.endsWith(tld))) {
      flags.push('High-risk domain extension')
    }
    if (host.includes('xn--')) {
      flags.push('Contains lookalike international characters')
    }
    if (url.protocol === 'http:') {
      flags.push('Unencrypted HTTP link')
    }
    if (displayText) {
      const shownUrlMatch = displayText.match(/https?:\/\/[^\s<>"')]+/i) || displayText.match(/\b([a-z0-9-]+(?:\.[a-z0-9-]+)+\.[a-z]{2,})\b/i)
      if (shownUrlMatch) {
        const rawShown = shownUrlMatch[0]
        try {
          const shownHost = (rawShown.includes('://') ? new URL(rawShown) : new URL(`https://${rawShown}`)).hostname.toLowerCase()
          if (shownHost && !domainMatches(host, shownHost) && !domainMatches(shownHost, host)) {
            flags.push(`Link text shows ${shownHost} but points to ${host}`)
          }
        } catch { /* ignore unparseable display host */ }
      }
    }
    if (flags.length > 0) {
      const existing = flaggedByHost.get(host)
      if (existing) {
        existing.flags = Array.from(new Set([...existing.flags, ...flags]))
      } else {
        flaggedByHost.set(host, { host, protocol: url.protocol.replace(':', ''), flags })
      }
    }
  }

  // Inspect HTML anchors first so we can catch mismatched link text vs destination.
  const anchorRegex = /<a\b[^>]*\bhref\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi
  let anchorMatch: RegExpExecArray | null
  let checkedAnchors = 0
  while ((anchorMatch = anchorRegex.exec(htmlText)) !== null && checkedAnchors < 60) {
    checkedAnchors += 1
    const visibleText = stripHtmlToText(anchorMatch[2])
    recordLink(anchorMatch[1], visibleText)
  }

  const rawMatches = `${plainText}\n${htmlText}`.match(/https?:\/\/[^\s<>"')]+/gi) || []
  for (const raw of rawMatches.slice(0, 60)) {
    recordLink(raw)
  }

  return { count: seen.size, flagged: Array.from(flaggedByHost.values()) }
}

function analyzeMessage(msg: GmailMessageResponse, accountEmail?: string | null): AnalyzedEmail {
  const headers = msg.payload?.headers
  const subject = decodeRfc2047(getHeader(headers, 'Subject')).trim() || '(No subject)'
  const from = parseAddress(getHeader(headers, 'From'))
  const replyToRaw = getHeader(headers, 'Reply-To')
  const replyTo = replyToRaw ? parseAddress(replyToRaw) : { name: '', email: '', domain: '' }
  const authHeaders = [
    ...getAllHeaders(headers, 'Authentication-Results'),
    ...getAllHeaders(headers, 'ARC-Authentication-Results'),
  ]
  const auth = parseAuthResults(authHeaders)
  const labelIds = Array.isArray(msg.labelIds) ? msg.labelIds : []
  const isUnread = labelIds.includes('UNREAD')
  const isSpam = labelIds.includes('SPAM')
  const dateMs = Number(msg.internalDate || 0)
  const dateIso = dateMs > 0 ? new Date(dateMs).toISOString() : new Date().toISOString()

  const { plain, html, attachments } = extractBodyAndAttachments(msg.payload)
  const snippet = decodeHtmlEntities(msg.snippet || '').replace(/\s+/g, ' ').trim()
  const rawBody = (plain || stripHtmlToText(html) || snippet).trim()
  const bodyText = rawBody.slice(0, 4000)
  const searchable = `${subject}\n${snippet}\n${bodyText.slice(0, 2000)}`
  const linkCheck = inspectLinks(plain, html)
  const riskyAttachments = attachments.filter(name => RISKY_EXTENSIONS.test(name))

  const riskReasons: string[] = []
  let riskScore = 0

  if (isSpam) {
    riskScore += 55
    riskReasons.push('Flagged in Gmail Spam folder')
  }
  if (auth.spf === 'fail') {
    riskScore += 28
    riskReasons.push('Sender failed SPF authentication')
  } else if (auth.spf === 'softfail') {
    riskScore += 14
    riskReasons.push('Sender returned SPF softfail')
  }
  if (auth.dkim === 'fail') {
    riskScore += 24
    riskReasons.push('Email signature failed DKIM check')
  }
  if (auth.dmarc === 'fail') {
    riskScore += 26
    riskReasons.push('Email failed DMARC policy check')
  }
  if (replyTo.domain && from.domain && !domainMatches(replyTo.domain, from.domain) && !domainMatches(from.domain, replyTo.domain)) {
    riskScore += 22
    riskReasons.push(`Reply-To domain (${replyTo.domain}) differs from sender (${from.domain})`)
  }

  const displayLower = from.name.toLowerCase()
  for (const [brand, validDomains] of Object.entries(BRAND_DOMAINS)) {
    if (displayLower.includes(brand) && from.domain && !validDomains.some(d => domainMatches(from.domain, d))) {
      riskScore += 32
      riskReasons.push(`Display name mentions ${brand} from unexpected domain (${from.domain})`)
      break
    }
  }

  for (const rule of PHISHING_PATTERNS) {
    if (rule.pattern.test(searchable)) {
      riskScore += rule.weight
      riskReasons.push(rule.reason)
    }
  }

  if (riskyAttachments.length > 0) {
    riskScore += 42
    riskReasons.push(`Risky attachment type: ${riskyAttachments.join(', ')}`)
  }

  for (const link of linkCheck.flagged.slice(0, 4)) {
    const isCritical = link.flags.some(f => f.includes('IP address') || f.includes('High-risk') || f.includes('lookalike') || f.includes('points to'))
    riskScore += isCritical ? 26 : 10
    riskReasons.push(`Flagged link (${link.host}): ${link.flags[0]}`)
  }

  if (from.domain && /\.(zip|mov|tk|ml|gq|cf|click)$/i.test(from.domain)) {
    riskScore += 22
    riskReasons.push(`Sender domain uses high-risk extension (${from.domain})`)
  }

  riskScore = Math.min(100, riskScore)
  const riskLevel: RiskLevel =
    riskScore >= 55 ? 'high' : riskScore >= 28 ? 'medium' : riskScore >= 12 ? 'low' : 'safe'

  const urgencyReasons: string[] = []
  let urgencyScore = 0

  for (const rule of URGENCY_PATTERNS) {
    if (rule.pattern.test(searchable)) {
      urgencyScore += rule.weight
      urgencyReasons.push(rule.reason)
    }
  }
  if (labelIds.includes('IMPORTANT')) {
    urgencyScore += 18
    urgencyReasons.push('Marked important by Gmail')
  }
  if (isUnread) {
    urgencyScore += 10
  }
  const ageHours = (Date.now() - new Date(dateIso).getTime()) / (1000 * 60 * 60)
  if (ageHours >= 0 && ageHours <= 24) {
    urgencyScore += 10
  }

  urgencyScore = Math.min(100, urgencyScore)
  const deadlineMatch = searchable.match(DEADLINE_EXTRACT)
  const deadlineHint = deadlineMatch ? deadlineMatch[0].trim() : null

  const category: MailCategory =
    riskLevel === 'high' || riskLevel === 'medium'
      ? 'risky'
      : urgencyScore >= 42
        ? 'urgent'
        : deadlineHint
          ? 'deadline'
          : FINANCE_PATTERN.test(searchable)
            ? 'finance'
            : urgencyScore >= 24
              ? 'action'
              : 'info'

  const suggestedTaskTitle = subject
    .replace(/^(?:\[[^\]]{1,16}\]\s*)+/g, '')
    .replace(/^(?:re|fwd|fw|urgent)\s*:\s*/gi, '')
    .trim()
    .slice(0, 120) || 'Follow up on email'

  const gmailUrl = accountEmail
    ? `https://mail.google.com/mail/?authuser=${encodeURIComponent(accountEmail)}#all/${encodeURIComponent(msg.id)}`
    : `https://mail.google.com/mail/u/0/#all/${encodeURIComponent(msg.id)}`

  return {
    id: msg.id,
    threadId: msg.threadId || msg.id,
    subject,
    senderName: from.name,
    senderEmail: from.email,
    senderDomain: from.domain,
    replyToEmail: replyTo.email,
    replyToDomain: replyTo.domain,
    dateIso,
    snippet,
    bodyText,
    labelIds,
    isUnread,
    isSpam,
    hasAttachments: attachments.length > 0,
    attachmentNames: attachments,
    riskyAttachments,
    linkCount: linkCheck.count,
    flaggedLinks: linkCheck.flagged,
    auth,
    urgencyScore,
    riskScore,
    riskLevel,
    category,
    urgencyReasons: Array.from(new Set(urgencyReasons)),
    riskReasons: Array.from(new Set(riskReasons)),
    deadlineHint,
    suggestedTaskTitle,
    gmailUrl,
  }
}

export function parseDeadlineToIso(hint: string | null, referenceIso?: string): string | null {
  if (!hint) return null
  const lower = hint.toLowerCase()
  const base = referenceIso ? new Date(referenceIso) : new Date()
  if (Number.isNaN(base.getTime())) return null

  const isoMatch = lower.match(/\b(\d{4})-(\d{2})-(\d{2})\b/)
  if (isoMatch) {
    const d = new Date(Number(isoMatch[1]), Number(isoMatch[2]) - 1, Number(isoMatch[3]), 18, 0, 0)
    return Number.isNaN(d.getTime()) ? null : d.toISOString()
  }

  const target = new Date(base)
  if (/\b(?:today|tonight|eod|end of (?:the )?day)\b/.test(lower)) {
    target.setHours(18, 0, 0, 0)
    return target.toISOString()
  }
  if (/\btomorrow\b/.test(lower)) {
    target.setDate(target.getDate() + 1)
    target.setHours(18, 0, 0, 0)
    return target.toISOString()
  }
  const withinHours = lower.match(/within\s+(\d+)\s+(?:hour|hours|hr|hrs)/)
  if (withinHours) {
    return new Date(base.getTime() + Number(withinHours[1]) * 3600 * 1000).toISOString()
  }
  const withinDays = lower.match(/within\s+(\d+)\s+(?:day|days)/)
  if (withinDays) {
    target.setDate(target.getDate() + Number(withinDays[1]))
    target.setHours(18, 0, 0, 0)
    return target.toISOString()
  }
  const weekdays = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday']
  const wdMatch = lower.match(/\b(sunday|monday|tuesday|wednesday|thursday|friday|saturday)\b/)
  if (wdMatch) {
    const idx = weekdays.indexOf(wdMatch[1])
    const delta = (idx - target.getDay() + 7) % 7 || 7
    target.setDate(target.getDate() + delta)
    target.setHours(18, 0, 0, 0)
    return target.toISOString()
  }
  const monthMap: Record<string, number> = {
    jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5,
    jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11,
  }
  const namedDate = lower.match(/\b(\d{1,2})\s+(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*(?:\s+(\d{4}))?\b/)
  if (namedDate) {
    const day = Number(namedDate[1])
    const month = monthMap[namedDate[2]]
    const year = namedDate[3] ? Number(namedDate[3]) : base.getFullYear()
    const d = new Date(year, month, day, 18, 0, 0)
    if (!Number.isNaN(d.getTime())) {
      if (!namedDate[3] && d.getTime() < base.getTime() - 24 * 3600 * 1000) {
        d.setFullYear(year + 1)
      }
      return d.toISOString()
    }
  }
  return null
}

function queryForPreset(preset: ScanPreset): { q: string; includeSpamTrash: boolean } {
  switch (preset) {
    case 'unread':
      return { q: 'is:unread in:inbox', includeSpamTrash: false }
    case 'week':
      return { q: 'newer_than:7d', includeSpamTrash: false }
    case 'all_with_spam':
      return { q: 'newer_than:14d -in:trash', includeSpamTrash: true }
    case 'inbox':
    default:
      return { q: 'in:inbox', includeSpamTrash: false }
  }
}

async function fetchWithRetry(url: string, accessToken: string): Promise<Response> {
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${accessToken}` },
  })
  if (res.status === 429 || res.status === 503) {
    await new Promise(resolve => setTimeout(resolve, 650))
    return fetch(url, {
      headers: { Authorization: `Bearer ${accessToken}` },
    })
  }
  return res
}

async function parseGmail403Message(res: Response): Promise<{
  message: string
  isApiDisabled: boolean
  projectRef: string
  activationUrl: string
}> {
  let reason = ''
  let apiMessage = ''
  let projectRef = ''
  let activationUrl = ''
  try {
    const payload = (await res.json()) as {
      error?: {
        message?: string
        errors?: Array<{ reason?: string }>
        details?: Array<{ reason?: string; metadata?: { consumer?: string; activationUrl?: string } }>
      }
    }
    apiMessage = String(payload?.error?.message || '')
    const detail = payload?.error?.details?.find(d => d?.reason || d?.metadata?.activationUrl || d?.metadata?.consumer)
    reason = String(detail?.reason || payload?.error?.errors?.[0]?.reason || '')
    const rawActivation = String(detail?.metadata?.activationUrl || '')
    if (rawActivation && /^https:\/\/console\.(cloud|developers)\.google\.com\//i.test(rawActivation)) {
      activationUrl = rawActivation
    }
    const consumer = String(detail?.metadata?.consumer || '')
    const fromConsumer = consumer.match(/projects\/([A-Za-z0-9_-]+)/)?.[1]
    const fromMsg = apiMessage.match(/project\s+([A-Za-z0-9_-]+)/i)?.[1]
    const fromUrl = apiMessage.match(/https:\/\/console\.(?:cloud|developers)\.google\.com\/apis\/api\/gmail\.googleapis\.com[^\s"']*/i)?.[0]
    if (!activationUrl && fromUrl) activationUrl = fromUrl.replace(/[.,;)]+$/, '')
    projectRef = fromConsumer || fromMsg || ''
  } catch { /* fall through to generic message */ }
  if (
    reason === 'SERVICE_DISABLED' ||
    reason === 'accessNotConfigured' ||
    /has not been used in project|API has not been enabled/i.test(apiMessage)
  ) {
    const suffix = projectRef ? ` (project ${projectRef})` : ''
    return {
      message: `Gmail API is disabled in Google Cloud${suffix}. Click "Enable Gmail API" below, turn it on, wait ~1 minute, then click Connect Gmail again.`,
      isApiDisabled: true,
      projectRef,
      activationUrl: activationUrl || (projectRef ? `https://console.cloud.google.com/apis/library/gmail.googleapis.com?project=${encodeURIComponent(projectRef)}` : ''),
    }
  }
  if (
    reason === 'ACCESS_TOKEN_SCOPE_INSUFFICIENT' ||
    reason === 'insufficientPermissions' ||
    /insufficient authentication scopes/i.test(apiMessage)
  ) {
    return {
      message: 'Gmail read-only permission was not included on your Google sign-in token. Click Reconnect Gmail and tick the checkbox to allow viewing your Gmail messages.',
      isApiDisabled: false,
      projectRef,
      activationUrl,
    }
  }
  return {
    message: apiMessage
      ? `Gmail refused access (403): ${apiMessage}`
      : 'Gmail read permission is required. Verify that the Gmail API is enabled and that you checked the Gmail permission box when signing in.',
    isApiDisabled: false,
    projectRef,
    activationUrl,
  }
}

export async function scanGmailInbox(
  accessToken: string,
  preset: ScanPreset = 'inbox',
  maxResults = 25,
): Promise<ScanInboxResult> {
  const { q, includeSpamTrash } = queryForPreset(preset)
  const listParams = new URLSearchParams({
    maxResults: String(Math.min(30, Math.max(5, maxResults))),
    q,
  })
  if (includeSpamTrash) listParams.set('includeSpamTrash', 'true')

  const [profileRes, listRes] = await Promise.all([
    fetchWithRetry(`${GMAIL_API}/profile`, accessToken).catch(() => null),
    fetchWithRetry(`${GMAIL_API}/messages?${listParams.toString()}`, accessToken),
  ])

  let emailAddress: string | null = null
  if (profileRes && profileRes.ok) {
    const profileJson = (await profileRes.json().catch(() => ({}))) as { emailAddress?: string }
    emailAddress = typeof profileJson.emailAddress === 'string' && profileJson.emailAddress ? profileJson.emailAddress : null
  }

  if (listRes.status === 401) throw new GmailAuthError()
  if (listRes.status === 403) {
    const info = await parseGmail403Message(listRes)
    throw new GmailScopeError(info.message, info)
  }
  if (listRes.status === 429) {
    throw new Error('Gmail rate limit reached. Wait a moment and click Refresh.')
  }
  if (!listRes.ok) {
    throw new Error(`Gmail returned an error (${listRes.status}). Please try again.`)
  }
  const listJson = (await listRes.json()) as { messages?: Array<{ id: string }> }
  const ids = (listJson.messages || []).map(m => m.id).filter(Boolean)
  const lastScannedAt = new Date().toISOString()
  if (ids.length === 0) {
    return { emails: [], totalListed: 0, failedCount: 0, lastScannedAt, emailAddress }
  }

  const results: AnalyzedEmail[] = []
  let failedCount = 0
  const batchSize = 5
  for (let i = 0; i < ids.length; i += batchSize) {
    const batch = ids.slice(i, i + batchSize)
    const settled = await Promise.all(
      batch.map(async id => {
        const res = await fetchWithRetry(`${GMAIL_API}/messages/${encodeURIComponent(id)}?format=full`, accessToken)
        if (res.status === 401) throw new GmailAuthError()
        if (res.status === 403) {
          const info = await parseGmail403Message(res)
          throw new GmailScopeError(info.message, info)
        }
        if (!res.ok) return null
        const detail = (await res.json()) as GmailMessageResponse
        return analyzeMessage(detail, emailAddress)
      }),
    )
    for (const item of settled) {
      if (item) results.push(item)
      else failedCount += 1
    }
  }

  if (results.length === 0 && failedCount > 0) {
    throw new Error('Gmail returned messages, but their details could not be loaded. Please try refreshing in a moment.')
  }

  results.sort((a, b) => {
    const scoreA = Math.max(a.riskScore, a.urgencyScore)
    const scoreB = Math.max(b.riskScore, b.urgencyScore)
    if (scoreB !== scoreA) return scoreB - scoreA
    return b.dateIso.localeCompare(a.dateIso)
  })

  return { emails: results, totalListed: ids.length, failedCount, lastScannedAt, emailAddress }
}

export async function fetchAndAnalyzeEmails(
  accessToken: string,
  preset: ScanPreset = 'inbox',
  maxResults = 25,
): Promise<AnalyzedEmail[]> {
  const result = await scanGmailInbox(accessToken, preset, maxResults)
  return result.emails
}

function utf8ToBase64Url(input: string): string {
  const bytes = new TextEncoder().encode(input)
  let binary = ''
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i])
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function splitHeaderAndBody(raw: string): { headers: GmailHeader[]; body: string } {
  const normalized = raw.replace(/\r\n/g, '\n')
  const splitIdx = normalized.indexOf('\n\n')
  const headerBlock = splitIdx >= 0 ? normalized.slice(0, splitIdx) : normalized
  const body = splitIdx >= 0 ? normalized.slice(splitIdx + 2) : ''
  const headers: GmailHeader[] = []
  let lastHeader: GmailHeader | null = null
  for (const line of headerBlock.split('\n')) {
    if (/^[ \t]+/.test(line) && lastHeader) {
      lastHeader.value = `${lastHeader.value || ''} ${line.trim()}`.trim()
      continue
    }
    const colon = line.indexOf(':')
    if (colon > 0) {
      lastHeader = { name: line.slice(0, colon).trim(), value: line.slice(colon + 1).trim() }
      headers.push(lastHeader)
    }
  }
  return { headers, body }
}

function decodeMimeTransfer(rawBody: string, encoding: string, charset: string): string {
  const enc = encoding.toLowerCase().trim()
  if (enc === 'base64') {
    const cleaned = rawBody.replace(/\s+/g, '')
    try {
      const binary = atob(cleaned)
      const bytes = Uint8Array.from(binary, c => c.charCodeAt(0))
      return new TextDecoder(charset, { fatal: false }).decode(bytes)
    } catch {
      return rawBody
    }
  }
  if (enc === 'quoted-printable') {
    return decodeQuotedPrintable(rawBody, charset)
  }
  return rawBody
}

function parseMimeEntity(headers: GmailHeader[], rawBody: string, depth = 0): GmailPart {
  const contentType = getHeader(headers, 'Content-Type')
  const mimeMatch = contentType.match(/^\s*([^;\s]+)/i)
  const mimeType = (mimeMatch ? mimeMatch[1] : (/^\s*<(?:html|body|div|p|table|a)\b/i.test(rawBody) ? 'text/html' : 'text/plain')).toLowerCase()
  const charsetMatch = contentType.match(/charset=["']?([^"';\s]+)/i)
  const charset = charsetMatch ? charsetMatch[1] : 'utf-8'
  const boundaryMatch = contentType.match(/boundary=(?:"([^"]+)"|([^;\s]+))/i)
  const boundary = boundaryMatch ? (boundaryMatch[1] || boundaryMatch[2]) : ''
  const nameMatch = contentType.match(/name=["']?([^"';]+)["']?/i)
  const filename = extractDispositionFilename(headers) || (nameMatch ? decodeRfc2047(nameMatch[1].trim()) : '')

  if (boundary && depth < 5) {
    const marker = `--${boundary}`
    const segments = rawBody.split(marker)
    const parts: GmailPart[] = []
    for (let i = 1; i < segments.length; i++) {
      const seg = segments[i]
      if (seg.startsWith('--')) break
      const trimmedSeg = seg.replace(/^\n/, '').replace(/\n$/, '')
      if (!trimmedSeg.trim()) continue
      const child = splitHeaderAndBody(trimmedSeg)
      parts.push(parseMimeEntity(child.headers, child.body, depth + 1))
    }
    return { mimeType, headers, parts }
  }

  const encoding = getHeader(headers, 'Content-Transfer-Encoding')
  const decoded = filename ? '' : decodeMimeTransfer(rawBody, encoding, charset)
  return {
    mimeType,
    filename,
    headers,
    body: filename ? undefined : { data: utf8ToBase64Url(decoded) },
  }
}

/**
 * Parses a pasted email or raw .eml file (including multipart MIME, quoted-printable,
 * base64, and RFC 2047 headers) and analyzes it with the exact same engine used for Gmail.
 */
export function parseRawEmailText(rawText: string, fileName?: string): AnalyzedEmail {
  const normalized = rawText.replace(/\r\n/g, '\n').trim()
  const splitIdx = normalized.search(/\n\n/)
  const headerCandidate = splitIdx > 0 ? normalized.slice(0, splitIdx) : normalized.slice(0, 600)
  const hasHeaderLines = /^(?:from|to|subject|date|reply-to|return-path|authentication-results|received|content-type|mime-version):/im.test(
    headerCandidate,
  )

  let headers: GmailHeader[] = []
  let bodyBlock = normalized
  if (hasHeaderLines) {
    const parsed = splitHeaderAndBody(normalized)
    headers = parsed.headers
    bodyBlock = parsed.body
  }

  if (!headers.some(h => h.name?.toLowerCase() === 'subject')) {
    const firstLine = (bodyBlock.split('\n')[0] || fileName || 'Pasted email').trim().slice(0, 120)
    headers.push({ name: 'Subject', value: firstLine || 'Pasted email' })
  }
  if (!headers.some(h => h.name?.toLowerCase() === 'from')) {
    const inlineFrom = bodyBlock.match(/^from:\s*(.+)$/im)?.[1]?.trim()
    headers.push({ name: 'From', value: inlineFrom || 'Unknown sender <unknown@local.invalid>' })
  }
  const dateHeader = getHeader(headers, 'Date')
  const parsedDate = dateHeader ? Date.parse(dateHeader) : Number.NaN
  const internalDate = Number.isFinite(parsedDate) ? String(parsedDate) : String(Date.now())

  const payload = parseMimeEntity(headers, bodyBlock || rawText)
  const extracted = extractBodyAndAttachments(payload)
  const snippetSource = extracted.plain || stripHtmlToText(extracted.html) || bodyBlock

  const msg: GmailMessageResponse = {
    id: `manual_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    threadId: `manual_${Date.now()}`,
    labelIds: ['UNREAD'],
    snippet: snippetSource.replace(/\s+/g, ' ').trim().slice(0, 220),
    internalDate,
    payload,
  }
  return analyzeMessage(msg)
}

export function summarizeEmails(emails: AnalyzedEmail[]): MailDashboardSummary {
  return emails.reduce<MailDashboardSummary>(
    (acc, mail) => {
      acc.total += 1
      if (mail.isUnread) acc.unreadCount += 1
      if (mail.riskLevel === 'high') {
        acc.riskyCount += 1
        acc.highRiskCount += 1
      } else if (mail.riskLevel === 'medium') {
        acc.riskyCount += 1
        acc.mediumRiskCount += 1
      }
      if (mail.urgencyScore >= 42) acc.urgentCount += 1
      if (mail.deadlineHint) acc.deadlineCount += 1
      if (mail.category === 'action') acc.actionCount += 1
      if (mail.riskLevel === 'safe' && mail.urgencyScore < 42) acc.safeCount += 1
      return acc
    },
    {
      total: 0,
      urgentCount: 0,
      riskyCount: 0,
      highRiskCount: 0,
      mediumRiskCount: 0,
      deadlineCount: 0,
      unreadCount: 0,
      actionCount: 0,
      safeCount: 0,
    },
  )
}
