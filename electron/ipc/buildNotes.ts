/**
 * The Blueprint's "Special Formatting Build Notes", written around the stylized HTML that Canvas
 * holds.
 *
 * The Activity Directions template asks IDCs to mark special formatting with a red bold tag on
 * each side of the text it holds, and a dashed line after it:
 *
 *   [callout box] example text [callout box]
 *   ------------------------------------------------------------------
 *
 * A dropdown names its summary as well:
 *
 *   [dropdown] [summary text] Summary [summary text] Content inside the box [dropdown]
 *
 * and the Bold Blue Line, which holds no text, is only the dashed line drawn in bold blue, with no
 * tag: the colour alone says what it is.
 *
 * Only the seven templates in the build notes are handled here. The other templates the app
 * recognises keep their single red label (see styledHtml.ts), which this pass leaves alone: an
 * element handled here is unwrapped, so the label pass that runs afterwards never sees it.
 *
 * Pure. The caller passes in how a tag and the dashed line look, so the Blueprint styling stays
 * in blueprintFormat.ts.
 */

import { LOOKAHEAD, MAX_SCANNED_BODY_BYTES, classifyTemplate, findClose } from './styledHtml'

/** The build notes' tag text for each recognised template, as the Blueprint writes it. */
export const BUILD_NOTE_TAGS: ReadonlyMap<string, string> = new Map([
  ['Alert Box', 'alert box'],
  ['Bold Blue Line', 'bold blue line'],
  ['Callout Box', 'callout box'],
  ['Dropdown', 'dropdown'],
  ['Horizontal Bar', 'horizontal bar'],
  ['Quote', 'quote'],
  ['Styled Border', 'styled border'],
])

export interface BuildNoteRenderer {
  /** One red bold tag, brackets included: "[callout box]". */
  tag: (text: string) => string
  /** The dashed line that closes a build note, as its own paragraph. */
  rule: () => string
  /** The Bold Blue Line: the same dashed line in bold blue, as its own paragraph. */
  blueRule: () => string
  /** A plain paragraph holding `inner`, for a tag line that has no paragraph of its own. */
  paragraph: (inner: string) => string
}

const OPEN_TAG_RE_SRC = '<([a-zA-Z][a-zA-Z0-9-]*)\\b(?:[^>"\']|"[^"]*"|\'[^\']*\')*>'
const MAX_NESTING = 6

/** Wrappers that may sit around the first or last line of a template's content. */
const WRAPPERS = 'div|section|aside|figure|blockquote|header|article|footer|ul|ol'
const LINES = 'p|figcaption|li|h[1-6]'
const FIRST_LINE_RE = new RegExp(
  `^(\\s*(?:<(?:${WRAPPERS})\\b(?:[^>"']|"[^"]*"|'[^']*')*>\\s*)*<(?:${LINES})\\b(?:[^>"']|"[^"]*"|'[^']*')*>)`,
  'i',
)
const LAST_LINE_RE = new RegExp(`(<\\/(?:${LINES})\\s*>)((?:\\s*<\\/(?:${WRAPPERS})\\s*>)*\\s*)$`, 'i')
const SUMMARY_RE = /<summary\b(?:[^>"']|"[^"]*"|'[^']*')*>([\s\S]*?)<\/summary\s*>/i

/** Put `opening` at the start of the content's first line. */
function openFirstLine(inner: string, opening: string): string {
  return FIRST_LINE_RE.test(inner) ? inner.replace(FIRST_LINE_RE, (m) => `${m}${opening} `) : `${opening} ${inner}`
}

/** Put `closing` at the end of the content's last line. */
function closeLastLine(inner: string, closing: string): string {
  return LAST_LINE_RE.test(inner)
    ? inner.replace(LAST_LINE_RE, (_m, end: string, rest: string) => ` ${closing}${end}${rest}`)
    : `${inner} ${closing}`
}

/** Replace every build-note template in `html` with its tagged content and the dashed line. */
export function writeBuildNotes(html: string, r: BuildNoteRenderer, depth = 0): string {
  if (depth > MAX_NESTING || html.length > MAX_SCANNED_BODY_BYTES) return html
  const re = new RegExp(OPEN_TAG_RE_SRC, 'g')
  let out = ''
  let pos = 0
  let m: RegExpExecArray | null
  while ((m = re.exec(html))) {
    const name = m[1].toLowerCase()
    const start = m.index + m[0].length
    const label = classifyTemplate(name, m[0], html.slice(start, start + LOOKAHEAD))
    const text = label ? BUILD_NOTE_TAGS.get(label) : undefined
    if (!label || !text) continue

    let end: number
    let rendered: string
    if (label === 'Bold Blue Line') {
      if (name === 'hr') {
        const stray = /^\s*<\/hr\s*>/i.exec(html.slice(start))
        end = start + (stray ? stray[0].length : 0)
      } else {
        const close = findClose(html, start, name)
        if (!close) continue
        end = close.end
      }
      rendered = r.blueRule()
    } else {
      const close = findClose(html, start, name)
      if (!close) continue
      end = close.end
      let inner = writeBuildNotes(html.slice(start, close.innerEnd), r, depth + 1)
      const tag = r.tag(text)
      if (label === 'Dropdown') {
        const summary = SUMMARY_RE.exec(inner)
        const summaryText = summary ? summary[1].trim() : ''
        if (summary) inner = inner.slice(0, summary.index) + inner.slice(summary.index + summary[0].length)
        const head = `${tag} ${r.tag('summary text')} ${summaryText} ${r.tag('summary text')}`
        const body = inner.trim() ? closeLastLine(inner, tag) : ''
        rendered = r.paragraph(head) + (body || r.paragraph(tag)) + r.rule()
      } else if (name === 'p') {
        // A bar drawn on a paragraph: its content is a line of text, so it stays one paragraph.
        rendered = `<p${m[0].slice(2).replace(/\sstyle\s*=\s*(?:"[^"]*"|'[^']*')/i, '')}${tag} ${inner.trim()} ${tag}</p>` + r.rule()
      } else {
        rendered = closeLastLine(openFirstLine(inner, tag), tag) + r.rule()
      }
    }
    out += html.slice(pos, m.index) + rendered
    pos = end
    re.lastIndex = end
  }
  return out + html.slice(pos)
}
