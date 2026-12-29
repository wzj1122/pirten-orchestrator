/** Refresh interval for whole-second live run clocks (matches DSH message-chrome.ts). */
export const LIVE_RUN_CLOCK_INTERVAL_MS = 1000

function pad2(n: number): string {
  return String(n).padStart(2, '0')
}

/** Local calendar-day epoch (ms at local midnight) for an instant. */
export function startOfLocalDay(ms: number): number {
  const d = new Date(ms)
  d.setHours(0, 0, 0, 0)
  return d.getTime()
}

/** Milliseconds until the next local midnight after `ms` (at least 1ms). */
export function msUntilNextLocalMidnight(ms: number): number {
  const next = new Date(ms)
  next.setHours(24, 0, 0, 0)
  return Math.max(next.getTime() - ms, 1)
}

/** One numeric value or localized unit in an elapsed-time label. */
export interface RunDurationPart {
  readonly text: string
  readonly numeric: boolean
}

/**
 * Build elapsed-time fragments for both live and completed Turn labels.
 * Floors fractions and clamps negatives to zero; omits leading zeros.
 * Minutes start at 60s, hours at 60m.
 */
export function formatRunDuration(ms: number): RunDurationPart[] {
  const total = Math.max(0, Math.floor(ms / 1000))
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor(total / 60) % 60
  const seconds = total % 60
  const parts: RunDurationPart[] = []
  if (hours > 0) parts.push({ text: String(hours), numeric: true }, { text: '小时', numeric: false })
  if (total >= 60) parts.push({ text: String(minutes), numeric: true }, { text: '分', numeric: false })
  parts.push({ text: String(seconds), numeric: true }, { text: '秒', numeric: false })
  return parts
}

/** Plain text form of `formatRunDuration`. */
export function formatRunDurationText(ms: number): string {
  return formatRunDuration(ms)
    .map((p) => p.text)
    .join('')
}

/**
 * Compact date-aware local timestamp for message actions:
 * - Same calendar day → `HH:mm`
 * - Earlier this year → `M月D日 HH:mm`
 * - Other years → `YYYY年M月D日 HH:mm`
 */
export function formatMessageClock(time: number, now: number = Date.now()): string {
  const d = new Date(time)
  const n = new Date(now)
  const clock = `${pad2(d.getHours())}:${pad2(d.getMinutes())}`
  if (
    d.getFullYear() === n.getFullYear() &&
    d.getMonth() === n.getMonth() &&
    d.getDate() === n.getDate()
  ) {
    return clock
  }
  const md =
    d.getFullYear() === n.getFullYear()
      ? `${d.getMonth() + 1}月${d.getDate()}日`
      : `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日`
  return `${md} ${clock}`
}

/** Extract single-line reasoning preview matching DSH ReasoningRow.tsx. */
export function getReasoningPreview(rawText: string, running: boolean): string {
  const text = rawText ?? ''
  if (!text) return ''
  let summary = ''
  if (running) {
    let paragraphStart = 0
    const separator = /\r?\n(?:[\t ]*\r?\n)+/g
    while (true) {
      const nextParagraph = separator.exec(text)
      const paragraphEnd =
        nextParagraph === null
          ? text.length
          : nextParagraph.index + nextParagraph[0].indexOf('\n')
      const newline = text.indexOf('\n', paragraphStart)
      if (newline !== -1 && newline <= paragraphEnd) {
        const candidate = text.slice(paragraphStart, newline).trim()
        if (candidate !== '') summary = candidate
      }
      if (nextParagraph === null) break
      paragraphStart = nextParagraph.index + nextParagraph[0].length
    }
  } else {
    const newline = text.indexOf('\n')
    summary = (newline === -1 ? text : text.slice(0, newline)).trim()
  }
  return summary.replaceAll('**', '')
}
