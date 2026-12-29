export type ParsedVoiceTask = {
  title: string
  priority: 'low' | 'medium' | 'high'
  scheduled: string | null
  due: string | null
  steps: string[]
  explicitSchedule: boolean
}

const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday']

const INDIC_TASK_TRIGGERS =
  /షెడ్యూల్|గుర్తు\s*చేయ|గుర్తుచేయ|పని\s*చేర్చ|టాస్క్|शेड्यूल|याद\s*दिला|समय\s*तय|कार्य\s*जोड़|टास्क|நினைவூட்ட|திட்டமிட|সূচি|মনে\s*করিয়ে|સમયપત્રક|ನೆನಪಿಸು|ഓർമ്മിപ്പ|आठवण|ਯਾਦ\s*ਦਿਵਾ|ସୂଚୀ/iu

const ENGLISH_TASK_TRIGGERS =
  /\b(?:schedule|reschedule|remind\s+me|set\s+(?:a\s+|an\s+|new\s+)?(?:(?:urgent|important|quick|high[- ]priority|low[- ]priority)\s+)?(?:task|reminder)|create\s+(?:a\s+|an\s+|new\s+)?(?:(?:urgent|important|quick|high[- ]priority|low[- ]priority)\s+)?(?:task|reminder)|add\s+(?:a\s+|an\s+|new\s+)?(?:(?:urgent|important|quick|high[- ]priority|low[- ]priority)\s+)?(?:task|reminder)|make\s+(?:a\s+|an\s+|new\s+)?(?:(?:urgent|important|quick|high[- ]priority|low[- ]priority)\s+)?(?:task|reminder)|new\s+task|book\s+(?:a\s+)?(?:time|slot|meeting|call)|put\s+.+\s+on\s+(?:my\s+)?(?:schedule|calendar|tasks?)|plan\s+(?:a\s+|my\s+|to\s+)?\w+|i\s+need\s+to\s+\w+|don['’]t\s+forget\s+to\s+\w+|complete\s+(?:the\s+)?task|mark\s+.+\s+(?:done|complete|completed))\b/i

const ENGLISH_EXPLICIT_SCHEDULE =
  /\b(?:schedule|reschedule|remind\s+me|set\s+(?:a\s+|an\s+|new\s+)?(?:(?:urgent|important|quick|high[- ]priority|low[- ]priority)\s+)?reminder|create\s+(?:a\s+|an\s+|new\s+)?(?:(?:urgent|important|quick|high[- ]priority|low[- ]priority)\s+)?reminder|add\s+(?:a\s+|an\s+|new\s+)?(?:(?:urgent|important|quick|high[- ]priority|low[- ]priority)\s+)?reminder|book\s+(?:a\s+)?(?:time|slot|meeting|call)|put\s+.+\s+on\s+(?:my\s+)?(?:schedule|calendar))\b/i

const TIME_CUE_PATTERN =
  /\b(?:tomorrow|today|tonight|day\s+after\s+tomorrow|in\s+\d+\s*(?:min|mins|minute|minutes|hr|hrs|hour|hours)|at\s+\d{1,2}(?::\d{2})?\s*(?:am|pm)?|\d{1,2}(?::\d{2})\s*(?:am|pm)|(?:sunday|monday|tuesday|wednesday|thursday|friday|saturday)|noon|midnight|this\s+(?:morning|afternoon|evening))\b/i

const COMPLETE_OR_RESCHEDULE_PATTERN =
  /^\s*(?:hey\s+(?:taskpilot|bot)[, ]+|can\s+you\s+|could\s+you\s+|please\s+)?(?:reschedule|move\s+(?:my\s+|the\s+)?task|complete|finish|mark\s+.+\s+(?:as\s+)?(?:done|complete|completed))\b/i

const HAS_NON_LATIN_SCRIPT = /[\u0900-\u0D7F]/

const NUMBER_WORDS: Record<string, number> = {
  one: 1, a: 1, an: 1, two: 2, three: 3, four: 4, five: 5,
  six: 6, seven: 7, eight: 8, nine: 9, ten: 10, fifteen: 15,
  twenty: 20, thirty: 30, forty: 40, 'forty-five': 45, half: 0.5,
}

export function isVoiceTaskIntent(text: string): boolean {
  const trimmed = text.trim()
  if (!trimmed) return false
  if (INDIC_TASK_TRIGGERS.test(trimmed)) return true
  if (ENGLISH_TASK_TRIGGERS.test(trimmed)) return true
  // Also catch direct short utterances like "team standup at 10am" or "call mom tomorrow"
  if (TIME_CUE_PATTERN.test(trimmed) && /\b(?:call|meet|meeting|standup|sync|study|submit|pay|buy|gym|workout|review|prepare|send|email|visit|doctor|dentist|interview|presentation|demo|practice)\b/i.test(trimmed)) {
    return true
  }
  return false
}

export function isExplicitScheduleIntent(text: string): boolean {
  const trimmed = text.trim()
  return ENGLISH_EXPLICIT_SCHEDULE.test(trimmed) ||
    /షెడ్యూల్|గుర్తు\s*చేయ|గుర్తుచేయ|शेड्यूल|याद\s*दिला|समय\s*तय|நினைவூட்ட|திட்டமிட|সূচি|মনে\s*করিয়ে|સમયપત્રક|ನೆನಪಿಸು|ഓർമ്മിപ്പ|आठवण|ਯਾਦ\s*ਦਿਵਾ|ସୂଚୀ/iu.test(trimmed)
}

function parseClockTime(text: string): { hours: number; minutes: number; matched: string } | null {
  const lower = text.toLowerCase()

  if (/\bmidnight\b/.test(lower)) {
    return { hours: 0, minutes: 0, matched: 'midnight' }
  }
  if (/\bnoon\b/.test(lower)) {
    return { hours: 12, minutes: 0, matched: 'noon' }
  }

  // "at 5:30 pm", "5:30pm", "at 5 pm", "at 17:00", "5 in the evening"
  const meridiemMatch = lower.match(/\b(?:at\s+|by\s+|for\s+)?(\d{1,2})(?::(\d{2}))?\s*(a\.?m\.?|p\.?m\.?)\b/i)
  if (meridiemMatch) {
    let h = Number(meridiemMatch[1])
    const m = Number(meridiemMatch[2] || 0)
    if (h >= 1 && h <= 12 && m >= 0 && m <= 59) {
      const isPm = meridiemMatch[3].toLowerCase().startsWith('p')
      if (isPm && h < 12) h += 12
      if (!isPm && h === 12) h = 0
      return { hours: h, minutes: m, matched: meridiemMatch[0] }
    }
  }

  const phraseMatch = lower.match(/\b(?:at\s+)?(\d{1,2})(?::(\d{2}))?\s*(?:o['’]?clock\s+)?in\s+the\s+(morning|afternoon|evening|night)\b/i)
  if (phraseMatch) {
    let h = Number(phraseMatch[1])
    const m = Number(phraseMatch[2] || 0)
    const part = phraseMatch[3].toLowerCase()
    if (h >= 1 && h <= 12 && m >= 0 && m <= 59) {
      if ((part === 'afternoon' || part === 'evening' || part === 'night') && h < 12) h += 12
      if (part === 'morning' && h === 12) h = 0
      return { hours: h, minutes: m, matched: phraseMatch[0] }
    }
  }

  const twentyFourMatch = lower.match(/\b(?:at\s+)?([01]?\d|2[0-3]):([0-5]\d)\b/)
  if (twentyFourMatch) {
    return { hours: Number(twentyFourMatch[1]), minutes: Number(twentyFourMatch[2]), matched: twentyFourMatch[0] }
  }

  const bareAtHour = lower.match(/\bat\s+(\d{1,2})\b(?!\s*(?:min|mins|minute|minutes|hr|hrs|hour|hours|day|days))/i)
  if (bareAtHour) {
    let h = Number(bareAtHour[1])
    if (h >= 1 && h <= 23) {
      const wantsPm = /\b(?:tonight|evening|night|afternoon)\b/.test(lower)
      if (wantsPm && h >= 1 && h <= 11) h += 12
      else if (h >= 1 && h <= 6 && !/\bmorning\b/.test(lower)) h += 12
      return { hours: h, minutes: 0, matched: bareAtHour[0] }
    }
  }

  return null
}

function parseRelativeOffset(text: string, now: Date): { scheduled: Date; matched: string } | null {
  const lower = text.toLowerCase()
  const numMatch = lower.match(/\bin\s+(an?|one|two|three|four|five|six|seven|eight|nine|ten|fifteen|twenty|thirty|forty|forty-five|half|\d+(?:\.\d+)?)\s*(min|mins|minute|minutes|hr|hrs|hour|hours)\b/i)
  if (!numMatch) return null
  const rawQty = numMatch[1].toLowerCase()
  const qty = NUMBER_WORDS[rawQty] ?? Number(rawQty)
  if (!Number.isFinite(qty) || qty <= 0) return null
  const unit = numMatch[2].toLowerCase()
  const ms = unit.startsWith('h') ? qty * 3600000 : qty * 60000
  const scheduled = new Date(now.getTime() + ms)
  scheduled.setSeconds(0, 0)
  return { scheduled, matched: numMatch[0] }
}

function parseDateOffset(text: string, now: Date): { dayOffset: number; partOfDay: string | null } | null {
  const lower = text.toLowerCase()
  if (/\bday\s+after\s+tomorrow\b/.test(lower)) return { dayOffset: 2, partOfDay: null }
  if (/\btomorrow\b/.test(lower)) {
    const part = lower.match(/\b(morning|afternoon|evening|night)\b/)?.[1] || null
    return { dayOffset: 1, partOfDay: part }
  }
  if (/\btonight\b/.test(lower)) return { dayOffset: 0, partOfDay: 'night' }
  if (/\btoday\b|\bthis\s+(morning|afternoon|evening)\b/.test(lower)) {
    const part = lower.match(/\b(morning|afternoon|evening|night)\b/)?.[1] || null
    return { dayOffset: 0, partOfDay: part }
  }
  const weekdayMatch = lower.match(/\b(?:(next|this)\s+)?(sunday|monday|tuesday|wednesday|thursday|friday|saturday)\b/i)
  if (weekdayMatch) {
    const target = WEEKDAYS.indexOf(weekdayMatch[2].toLowerCase())
    let offset = (target - now.getDay() + 7) % 7
    if (offset === 0 || weekdayMatch[1]?.toLowerCase() === 'next') {
      offset = offset === 0 ? 7 : offset
    }
    const part = lower.match(/\b(morning|afternoon|evening|night)\b/)?.[1] || null
    return { dayOffset: offset, partOfDay: part }
  }
  if (/\bnext\s+week\b/.test(lower)) return { dayOffset: 7, partOfDay: null }
  if (/\b(?:in\s+the\s+)?(morning|afternoon|evening|night)\b/.test(lower)) {
    const part = lower.match(/\b(morning|afternoon|evening|night)\b/)?.[1] || null
    return { dayOffset: 0, partOfDay: part }
  }
  return null
}

function defaultHourForPart(part: string | null): number {
  switch (part) {
    case 'morning': return 9
    case 'afternoon': return 14
    case 'evening': return 18
    case 'night': return 20
    default: return 10
  }
}

function cleanTaskTitle(raw: string): string {
  let title = raw
    .replace(/Original request:\s*/gi, ' ')
    .replace(/\nClarification:\s*.+$/gi, ' ')
    .trim()

  // Strip conversational lead-in
  title = title
    .replace(/^(?:hey\s+(?:taskpilot|bot|assistant)[, ]+|ok(?:ay)?\s+(?:taskpilot|bot)[, ]+|hi\s+(?:taskpilot|bot)[, ]+)/i, '')
    .replace(/^(?:can\s+you\s+|could\s+you\s+|would\s+you\s+|please\s+|just\s+|help\s+me\s+)/i, '')
    .replace(/^(?:i\s+want\s+(?:you\s+)?to\s+|i\s+need\s+to\s+|don['’]t\s+forget\s+to\s+)/i, '')
    .replace(/^(?:schedule|create|add|make|set|book|plan|put)\s+(?:a\s+|an\s+|new\s+|my\s+)?(?:high[- ]priority\s+|low[- ]priority\s+|urgent\s+|important\s+)?(?:task|reminder|meeting|slot|time|event)?\s*(?:to|for|about|called|named|titled|:)?\s*/i, '')
    .replace(/^remind\s+me\s+(?:to\s+|about\s+|for\s+)?/i, '')

  // Preserve nouns like "meeting" or "call" when stripped above made title empty
  if (!title.trim()) {
    title = raw.replace(/^(?:please\s+|can\s+you\s+|could\s+you\s+)?(?:schedule|add|create|make|set|remind\s+me\s+to)\s+/i, '').trim()
  }

  // Strip time/date expressions cleanly
  title = title
    .replace(/\b(?:on\s+my\s+(?:schedule|calendar|tasks?|list)|to\s+my\s+(?:schedule|calendar|tasks?|list)|in\s+my\s+(?:schedule|calendar|tasks?|list))\b/gi, ' ')
    .replace(/\bin\s+(?:an?|one|two|three|four|five|six|seven|eight|nine|ten|fifteen|twenty|thirty|forty|forty-five|half|\d+(?:\.\d+)?)\s*(?:min|mins|minute|minutes|hr|hrs|hour|hours)\b/gi, ' ')
    .replace(/\b(?:day\s+after\s+tomorrow|next\s+week)\b/gi, ' ')
    .replace(/\b(?:for\s+|on\s+|by\s+|before\s+|at\s+)?(?:this|next)?\s*(?:today|tonight|tomorrow|sunday|monday|tuesday|wednesday|thursday|friday|saturday)(?:\s+(?:morning|afternoon|evening|night))?(?:\s+at\s+\d{1,2}(?::\d{2})?\s*(?:a\.?m\.?|p\.?m\.?)?)?\b/gi, ' ')
    .replace(/\b(?:at\s+|by\s+|for\s+)?\d{1,2}(?::\d{2})?\s*(?:a\.?m\.?|p\.?m\.?)\b/gi, ' ')
    .replace(/\b(?:at\s+)?([01]?\d|2[0-3]):([0-5]\d)\b/gi, ' ')
    .replace(/\b(?:at\s+)?\d{1,2}(?::\d{2})?\s*(?:o['’]?clock\s+)?in\s+the\s+(?:morning|afternoon|evening|night)\b/gi, ' ')
    .replace(/\b(?:in\s+the\s+|this\s+)(?:morning|afternoon|evening|night)\b/gi, ' ')
    .replace(/\b(?:at\s+noon|at\s+midnight|noon|midnight)\b/gi, ' ')
    .replace(/\b(?:high|low|medium)\s+priority\b/gi, ' ')
    .replace(/\b(?:at|on|by|for|to)\s*$/i, '')
    .replace(/\s{2,}/g, ' ')
    .replace(/^[,.:;\-\s]+|[,.:;\-\s!?]+$/g, '')
    .trim()

  if (!title) return ''
  return title.charAt(0).toUpperCase() + title.slice(1, 140)
}

function nextRoundHour(now: Date): Date {
  const slot = new Date(now)
  slot.setMinutes(0, 0, 0)
  slot.setHours(slot.getHours() + 1)
  return slot
}

/**
 * Fast, zero-latency client-side parser for voice task creation & scheduling.
 * Returns null when the utterance should fall back to the server LLM agent
 * (e.g. non-Latin scripts, complete/reschedule existing tasks, or empty titles).
 */
export function parseVoiceScheduleCommand(rawText: string, now = new Date()): ParsedVoiceTask | null {
  const text = rawText.trim()
  if (text.length < 4) return null

  // Defer non-Latin scripts and existing-task mutations (complete/reschedule) to the server agent
  if (HAS_NON_LATIN_SCRIPT.test(text)) return null
  if (COMPLETE_OR_RESCHEDULE_PATTERN.test(text)) return null
  if (!isVoiceTaskIntent(text)) return null

  const explicitSchedule = isExplicitScheduleIntent(text)
  const combined = text.replace(/\n+/g, ' ')

  let scheduledDate: Date | null = null
  let dueDate: Date | null = null

  const relative = parseRelativeOffset(combined, now)
  const clock = parseClockTime(combined)
  const dateInfo = parseDateOffset(combined, now)

  if (relative) {
    scheduledDate = relative.scheduled
    dueDate = new Date(relative.scheduled)
    dueDate.setHours(23, 59, 0, 0)
  } else if (clock || dateInfo) {
    const target = new Date(now)
    const dayOffset = dateInfo?.dayOffset ?? 0
    target.setDate(target.getDate() + dayOffset)
    if (clock) {
      target.setHours(clock.hours, clock.minutes, 0, 0)
      if (!dateInfo && target.getTime() <= now.getTime()) {
        target.setDate(target.getDate() + 1)
      }
      scheduledDate = target
    } else {
      target.setHours(defaultHourForPart(dateInfo?.partOfDay || null), 0, 0, 0)
      if (dayOffset === 0 && target.getTime() <= now.getTime()) {
        target.setTime(nextRoundHour(now).getTime())
      }
      scheduledDate = target
    }
    dueDate = new Date(target)
    dueDate.setHours(23, 59, 0, 0)
  } else if (explicitSchedule) {
    // Immediate creation with no latency: slot into the next free rounded hour today
    scheduledDate = nextRoundHour(now)
    dueDate = new Date(scheduledDate)
    dueDate.setHours(23, 59, 0, 0)
  }

  let title = cleanTaskTitle(combined)
  // If user said "schedule a meeting tomorrow at 5pm", keep "Meeting" instead of losing the noun
  if (!title) {
    if (/\bmeeting\b/i.test(combined)) title = 'Meeting'
    else if (/\bcall\b/i.test(combined)) title = 'Call'
    else if (/\breminder\b/i.test(combined)) title = 'Reminder'
    else return null
  }

  const priority: 'low' | 'medium' | 'high' =
    /\b(urgent|asap|high\s+priority|critical|important|exam|deadline)\b/i.test(combined)
      ? 'high'
      : /\b(low\s+priority|later|optional|someday|whenever)\b/i.test(combined)
        ? 'low'
        : 'medium'

  return {
    title,
    priority,
    scheduled: scheduledDate ? scheduledDate.toISOString() : null,
    due: dueDate ? dueDate.toISOString() : null,
    steps: [],
    explicitSchedule,
  }
}

export function formatScheduledLabel(iso: string | null): string {
  if (!iso) return 'Unscheduled'
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return 'Unscheduled'
  const now = new Date()
  const sameDay = date.toDateString() === now.toDateString()
  const tomorrow = new Date(now)
  tomorrow.setDate(tomorrow.getDate() + 1)
  const timeStr = date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
  if (sameDay) return `today at ${timeStr}`
  if (date.toDateString() === tomorrow.toDateString()) return `tomorrow at ${timeStr}`
  return `${date.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' })} at ${timeStr}`
}
