/**
 * How a quiz questions document writes its lines, shared by Classic Quizzes (quizExport.ts) and
 * New Quizzes (newQuizFormat.ts) so both read the same.
 */

import { FONT, RED, escapeHtml } from './blueprintFormat'

/** Named entities seen in Canvas question text; numeric ones (&#8217; &#x2019;) are decoded too. */
const NAMED_ENTITIES: Record<string, string> = {
  nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', apos: "'",
  rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“', sbquo: '‚', bdquo: '„',
  ndash: '–', mdash: '—', hellip: '…', middot: '·', bull: '•', deg: '°',
  copy: '©', reg: '®', trade: '™', sect: '§', para: '¶',
  times: '×', divide: '÷', plusmn: '±', minus: '−', le: '≤', ge: '≥', ne: '≠', asymp: '≈',
  frac12: '½', frac14: '¼', frac34: '¾', sup2: '²', sup3: '³', micro: 'µ',
  alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', theta: 'θ', lambda: 'λ', mu: 'μ', pi: 'π',
  sigma: 'σ', omega: 'ω', Delta: 'Δ', Sigma: 'Σ', Omega: 'Ω',
  aacute: 'á', eacute: 'é', iacute: 'í', oacute: 'ó', uacute: 'ú', ntilde: 'ñ', uuml: 'ü',
  Aacute: 'Á', Eacute: 'É', Iacute: 'Í', Oacute: 'Ó', Uacute: 'Ú', Ntilde: 'Ñ', Uuml: 'Ü',
  agrave: 'à', egrave: 'è', ccedil: 'ç', ouml: 'ö', auml: 'ä', szlig: 'ß', iexcl: '¡', iquest: '¿',
  euro: '€', pound: '£', cent: '¢', yen: '¥', larr: '←', rarr: '→', uarr: '↑', darr: '↓',
}

/**
 * Decode HTML entities in one pass, so an escaped `&amp;lt;` stays the text `&lt;` rather than
 * becoming `<`. Unknown names and impossible code points are left as written.
 */
export function decodeHtmlEntities(text: string): string {
  return text.replace(/&(?:#(\d+)|#[xX]([0-9a-fA-F]+)|([a-zA-Z][a-zA-Z0-9]*));/g, (match, dec, hex, name) => {
    if (name) return NAMED_ENTITIES[name] ?? NAMED_ENTITIES[name.toLowerCase()] ?? match
    const code = dec ? Number.parseInt(dec, 10) : Number.parseInt(hex, 16)
    if (!Number.isFinite(code) || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) return match
    if (code === 160) return ' '
    if (code < 32 && code !== 9 && code !== 10) return match
    return String.fromCodePoint(code)
  })
}

function attr(tag: string, name: string): string {
  const m = tag.match(new RegExp(`\\s${name}\\s*=\\s*("([^"]*)"|'([^']*)')`, 'i'))
  return m ? decodeHtmlEntities(m[2] ?? m[3] ?? '').trim() : ''
}

/**
 * An image as text. Canvas equation images keep their LaTeX in the alt text (or
 * data-equation-content), so a math question keeps its formula; other images are marked so the
 * person building the quiz knows one belongs there.
 */
function imageAsText(tag: string): string {
  const isEquation = /class\s*=\s*["'][^"']*equation_image/i.test(tag) || /data-equation-content/i.test(tag)
  if (isEquation) {
    const latex = attr(tag, 'data-equation-content') || attr(tag, 'alt').replace(/^LaTeX:\s*/i, '')
    return latex ? ` [equation: ${latex}] ` : ' [equation] '
  }
  const alt = attr(tag, 'alt')
  return alt ? ` [image: ${alt}] ` : ' [image] '
}

/** Canvas HTML as plain text, keeping its line breaks, equations and a mark where an image was. */
export function stripHtml(html: string): string {
  const text = html
    .replace(/<img\b[^>]*>/gi, (tag) => imageAsText(tag))
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|h[1-6])>/gi, '\n')
    .replace(/<[^>]+>/g, '')
  return decodeHtmlEntities(text)
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/ +\n/g, '\n')
    .replace(/\n +/g, '\n')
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

/** Ordinary quiz text: 11-point Arial, as the Template Quiz is written. */
const P_OPEN = `<p style="font-family:${FONT};font-size:11pt;margin:0;">`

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

/**
 * "Classic Quiz" or "New Quiz" under a quiz's title: which kind of Canvas quiz it came from, in the
 * template's red bold 11-point Arial. A note for the reader: Canvas Quiz Builder skips it.
 */
export function kindLine(kind: 'classic' | 'new'): string {
  return markupLine(kind === 'new' ? 'New Quiz' : 'Classic Quiz')
}

/** A line in the template's red bold markup, 11-point Arial, such as "Quiz type: Graded survey". */
export function markupLine(text: string): string {
  return `${P_OPEN}<span style="font-weight:bold;color:${RED};">${escapeHtml(text)}</span></p>`
}

/** A grey italic note from the app, not from Canvas. */
export function noteLine(text: string): string {
  return `<p style="font-family:${FONT};font-size:11pt;color:#888888;font-style:italic;">${escapeHtml(text)}</p>`
}

/** A red italic warning from the app, such as a quiz that could not be read. */
export function warningLine(text: string): string {
  return `<p style="font-family:${FONT};font-size:11pt;color:#cc0000;font-style:italic;">${escapeHtml(text)}</p>`
}

export function spacer(): string {
  return '<p style="margin:0;">&nbsp;</p>'
}

/*
 * The Template Quiz document's question layouts, shared by Classic and New Quizzes.
 *
 * Its "Type:" lines are in red bold and tell the Canvas Quiz Generator, or the person building the
 * quiz, which kind of question follows. For Multiple Answer, Essay, Matching and Fill in the Blank
 * the line comes after "Points:"; for the manual-build kinds (File, Multiple Dropdowns, Text only,
 * Categorize, Numeric) it comes before.
 */

/** "Type: MA", in the template's red bold. */
export function typeLine(code: string): string {
  return `${P_OPEN}<span style="font-weight:bold;color:${RED};">Type: ${escapeHtml(code)}</span></p>`
}

export const TYPE = {
  multipleAnswer: 'MA',
  essay: 'E',
  matching: 'MT',
  fillBlank: 'F (manual build)',
  file: 'File (manual build)',
  dropdowns: 'MD (manual build)',
  textOnly: 'Text only (manual build)',
  categorize: 'Categorize (manual build)',
  numeric: 'Numeric (manual build)',
} as const

/** Kinds whose Type line goes above Points rather than below it. */
const TYPE_FIRST = new Set<string>([TYPE.file, TYPE.dropdowns, TYPE.textOnly, TYPE.categorize, TYPE.numeric])

/** The Points line and the Type line (if any), in the template's order. */
export function pointsAndType(points: number | string, code?: string): string[] {
  const p = line(`Points: ${points}`)
  if (!code) return [p]
  return TYPE_FIRST.has(code) ? [typeLine(code), p] : [p, typeLine(code)]
}

/** One accepted numeric answer, as the template's Numeric layout writes it. */
export type NumericRequirement =
  | { kind: 'exact'; answer: string }
  | { kind: 'margin'; answer: string; margin: string; type: 'Absolute' | 'Percent' }
  | { kind: 'range'; start: string; end: string }
  | { kind: 'precise'; answer: string; precision: string; type: 'Decimal places' | 'Significant digits' }

export function numericLines(r: NumericRequirement): string[] {
  switch (r.kind) {
    case 'exact':
      return [line('Requirement: Exact response'), line(`Answer = ${r.answer}`)]
    case 'margin':
      return [line('Requirement: Margin of error'), line(`Answer = ${r.answer}`), line(`+/- = ${r.margin}`), line(`Type = ${r.type}`)]
    case 'range':
      return [line('Requirement: Within a range'), line(`Range start = ${r.start}`), line(`Range end = ${r.end}`)]
    case 'precise':
      return [line('Requirement: Precise response'), line(`Answer = ${r.answer}`), line(`Precision = ${r.precision}`), line(`Type = ${r.type}`)]
  }
}

/** The File Upload layout's three settings lines, with what Canvas says where it says it. */
export function fileUploadLines(s: { calculator?: string; fileCount?: string; fileTypes?: string } = {}): string[] {
  const value = (v?: string) => (v ? ` ${v}` : '')
  return [
    line(`Show on-screen calculator${s.calculator ? `: ${s.calculator}` : ''}`),
    line(`Limit File number:${value(s.fileCount)}`),
    line(`Restrict File Types:${value(s.fileTypes)}`),
  ]
}

/**
 * A fill-in-the-blank or dropdown answer list. One blank: its answers lettered a), b) … Several:
 * each blank's name in brackets, then its own answers, as the Multiple Dropdowns layout does.
 * `star` puts an asterisk on an answer (dropdown choices); accepted typed answers take none.
 */
export function blankGroupLines(
  groups: Array<{ name: string; answers: Array<{ text: string; star?: boolean; feedback?: string }> }>,
  opts: { lettered: boolean; alwaysNamed?: boolean },
): string[] {
  const out: string[] = []
  const named = opts.alwaysNamed || groups.length > 1
  for (const g of groups) {
    if (named) out.push(line(`[${g.name}]`))
    g.answers.forEach((a, i) => {
      const letter = indexToLetter(i)
      const lead = opts.lettered ? `${letter}) ` : ''
      out.push(line(`${a.star ? '*' : ''}${lead}${a.text}`))
      if (a.feedback) {
        out.push(feedbackLine(opts.lettered ? `Feedback for answer ${letter}:` : `Feedback for answer “${a.text}”:`, a.feedback))
      }
    })
  }
  return out
}

/** "Additional Distractors" and one line for each, as the Categorization layout ends. */
export function distractorLines(distractors: string[]): string[] {
  if (distractors.length === 0) return []
  return [line('Additional Distractors'), ...distractors.map((d) => line(d))]
}
