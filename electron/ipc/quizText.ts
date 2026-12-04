/**
 * How a quiz questions document writes its lines, shared by Classic Quizzes (quizExport.ts) and
 * New Quizzes (newQuizFormat.ts) so both read the same.
 */

import { FONT, RED, escapeHtml } from './blueprintFormat'

/** Canvas HTML as plain text, keeping its line breaks. */
export function stripHtml(html: string): string {
  return html
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|h[1-6])>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&#x27;|&rsquo;|&lsquo;/g, "'")
    .replace(/&ldquo;|&rdquo;/g, '"')
    .replace(/&amp;/g, '&')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

/** a, b, c … z, then 27, 28 … */
export function indexToLetter(i: number): string {
  return i < 26 ? String.fromCharCode(97 + i) : String(i + 1)
}

/** A number as Canvas stores it, without trailing noise: 5, 0.25, -3. */
export function num(n: number | string | undefined | null): string {
  return n === undefined || n === null || n === '' ? '?' : String(Number(n))
}

const P_OPEN = `<p style="font-family:${FONT};font-size:12pt;margin:0;">`

/** One line of quiz text as a tight paragraph (preserves internal line breaks). */
export function line(text: string): string {
  return `${P_OPEN}${escapeHtml(text).replace(/\n/g, '<br>')}</p>`
}

/** A red bold build-note tag, brackets included: [ordering]. */
export function tag(text: string): string {
  return `<span style="font-weight:bold;color:${RED};">[${escapeHtml(text)}]</span>`
}

/** A line that starts with a red bold tag, then ordinary text. */
export function taggedLine(tagText: string, text = ''): string {
  const rest = text ? ` ${escapeHtml(text).replace(/\n/g, '<br>')}` : ''
  return `${P_OPEN}${tag(tagText)}${rest}</p>`
}

/** Feedback as Canvas holds it: the formatted copy when there is one, otherwise the plain one. */
export function feedbackText(html: string | null | undefined, plain?: string | null): string {
  if (html?.trim()) return stripHtml(html)
  return (plain ?? '').trim()
}

/**
 * One piece of feedback: its kind in bold red, as the build notes are written, then the
 * feedback itself in ordinary black text, word for word.
 */
export function feedbackLine(label: string, text: string): string {
  const safe = escapeHtml(text).replace(/\n/g, '<br>')
  return `${P_OPEN}<span style="font-weight:bold;color:${RED};">${escapeHtml(label)}</span> ${safe}</p>`
}

/** A grey italic note from the app, not from Canvas. */
export function noteLine(text: string): string {
  return `<p style="font-family:${FONT};font-size:11pt;color:#888888;font-style:italic;">${escapeHtml(text)}</p>`
}

/** A red italic warning from the app, such as a quiz that could not be read. */
export function warningLine(text: string): string {
  return `<p style="font-family:${FONT};font-size:12pt;color:#cc0000;font-style:italic;">${escapeHtml(text)}</p>`
}

export function spacer(): string {
  return '<p style="margin:0;">&nbsp;</p>'
}
