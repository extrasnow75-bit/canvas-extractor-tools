/**
 * Keeps one Canvas page's HTML from affecting the rest of an extraction.
 *
 * Course authors write the HTML, and a page can end with a tag left open: an unclosed link or
 * hidden-text span then carries on into every item after it, so the next items can vanish, or the
 * app's own "Link to … settings tab" lines can become part of someone else's link. This closes, at
 * the end of the body, every tag the body opened and did not close.
 *
 * It also removes <meta http-equiv="refresh">, which would send a reader of a saved .html file to
 * another site when they open it. A content security policy cannot block that.
 */

const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr'])

/** Elements whose content is text, not markup: tags inside them are not tags. */
const RAW_TEXT = new Set(['script', 'style', 'textarea', 'title'])

// A tag, allowing quoted attribute values that contain ">".
const TAG = /<(\/?)([a-zA-Z][\w:-]*)((?:\s+[^\s"'>/=]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'>]+))?)*)\s*(\/?)>/g

const REFRESH = /<meta\b(?:[^>"']|"[^"]*"|'[^']*')*http-equiv\s*=\s*(?:"\s*refresh\s*"|'\s*refresh\s*'|refresh\b)(?:[^>"']|"[^"]*"|'[^']*')*>/gi

export function containBody(html: string): string {
  const cleaned = html.replace(REFRESH, '')
  // Comments can hold text that looks like tags; blank them out for the scan only.
  const scan = cleaned.replace(/<!--[\s\S]*?-->/g, (m) => ' '.repeat(m.length))

  const open: string[] = []
  let rawUntil = ''
  for (const m of scan.matchAll(TAG)) {
    const closing = m[1] === '/'
    const name = m[2].toLowerCase()
    if (rawUntil) {
      if (closing && name === rawUntil) {
        rawUntil = ''
        open.pop()
      }
      continue
    }
    if (VOID.has(name) || m[4] === '/') continue
    if (closing) {
      const at = open.lastIndexOf(name)
      // Closing an element also closes anything still open inside it, as a browser does.
      if (at >= 0) open.length = at
      continue
    }
    open.push(name)
    if (RAW_TEXT.has(name)) rawUntil = name
  }
  if (open.length === 0) return cleaned
  return cleaned + open.reverse().map((name) => `</${name}>`).join('')
}
