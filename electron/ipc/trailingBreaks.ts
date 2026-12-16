/**
 * Line breaks at the very end of a paragraph.
 *
 * Canvas shows `text<br><br></p>` with a blank line after the text, but Google's importer drops
 * breaks at a paragraph's end, so whatever follows sits flush against it. Each break past the
 * first becomes an empty paragraph (a hard return), the blank line Canvas shows. One break at
 * the end shows nothing in Canvas either, and breaks inside a paragraph survive the import, so
 * both are left alone.
 *
 * Pure. `blankLine` is the empty paragraph in the caller's own body style.
 */

import { MAX_SCANNED_BODY_BYTES } from './styledHtml'

// The lookbehind starts a match only at the first break of a run. Without it, a long run of
// breaks that is not followed by </p> is retried from every break in it, which takes seconds.
const TRAILING_BREAKS_RE = /(?<!<br\s*\/?>\s*)((?:<br\s*\/?>\s*){2,})((?:<\/(?:span|strong|em|b|i|u|font)\s*>\s*)*)<\/p\s*>/gi

export function trailingBreaksAsBlankLines(html: string, blankLine = '<p>&nbsp;</p>'): string {
  if (html.length > MAX_SCANNED_BODY_BYTES) return html
  return html.replace(TRAILING_BREAKS_RE, (_m, breaks: string, closers: string) => {
    const blanks = (breaks.match(/<br/gi) ?? []).length - 1
    return `${closers}</p>${blankLine.repeat(blanks)}`
  })
}
