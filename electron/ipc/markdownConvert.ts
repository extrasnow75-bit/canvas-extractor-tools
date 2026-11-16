import TurndownService from 'turndown'
import { gfm } from 'turndown-plugin-gfm'

/**
 * Canvas HTML to markdown, for the markdown course folder.
 *
 * The aim is text a person can read and edit. Plain structure (headings, paragraphs, lists,
 * links, images, simple tables, code) becomes markdown. Anything markdown cannot say faithfully
 * (styled boxes, merged table cells, embeds) is kept as raw HTML rather than flattened, and
 * counted so the report can say so. A flattened callout box looks like a successful conversion
 * and quietly loses what made it a callout.
 *
 * Raw HTML is written so it stays one block: no blank lines inside it, which end an HTML block
 * and turn the rest back into markdown, and no indentation, which can turn it into a code block.
 */

export interface ConvertResult {
  markdown: string
  /** Elements kept as raw HTML, by tag name. */
  keptHtml: Record<string, number>
}

/** Elements that are always kept raw: markdown has no way to say them. */
const ALWAYS_KEPT = new Set(['iframe', 'video', 'audio', 'object', 'embed', 'svg', 'canvas', 'form'])

/** Block containers kept raw when they carry styling or a class, which is what templates use. */
const STYLED_CONTAINERS = new Set(['div', 'section', 'aside', 'details', 'nav', 'figure', 'blockquote'])

/** Inside a table cell, these cannot be written on one line of a pipe table. */
const BLOCKS_IN_CELLS = 'ul, ol, pre, blockquote, table, h1, h2, h3, h4, h5, h6, div'

/** Canvas adds data-* attributes to links and images that mean nothing outside Canvas. */
const DATA_ATTR = /\s+data-[a-z0-9_-]+(?:="[^"]*"|='[^']*')?/gi

function hasStyling(node: HTMLElement): boolean {
  return Boolean(node.getAttribute('style') || node.getAttribute('class'))
}

/** The same test the table plugin uses: a header section, or a first row made only of <th>. */
function hasHeadingRow(table: HTMLElement): boolean {
  const row = table.querySelector('tr')
  if (!row) return false
  const parent = row.parentNode as HTMLElement
  if (parent.nodeName === 'THEAD') return true
  return Array.prototype.every.call(row.childNodes, (n: Node) => n.nodeName === 'TH')
}

function isComplexTable(node: HTMLElement): boolean {
  if (!hasHeadingRow(node)) return true
  if (node.querySelector('[colspan], [rowspan]')) return true
  // Truthiness, not `!== null`: this DOM implementation returns undefined for no match.
  return Boolean(node.querySelector(BLOCKS_IN_CELLS))
}

/** One block of raw HTML with no blank lines or indentation, so markdown keeps it whole. */
function compactHtml(html: string): string {
  return html
    .replace(DATA_ATTR, '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== '')
    .join('\n')
}

function build(kept: Record<string, number>): TurndownService {
  // Kept elements go through here. It has to be handed to the constructor: the library copies
  // it when the rules are created, so setting it afterwards is silently ignored.
  const keepRaw = (node: Node): string => {
    const el = node as HTMLElement
    const tag = el.nodeName.toLowerCase()
    kept[tag] = (kept[tag] ?? 0) + 1
    const html = compactHtml(el.outerHTML)
    return (node as unknown as { isBlock?: boolean }).isBlock ? `\n\n${html}\n\n` : html
  }

  const service = new TurndownService({
    headingStyle: 'atx',
    bulletListMarker: '-',
    emDelimiter: '*',
    codeBlockStyle: 'fenced',
    br: '\\',
    hr: '---',
    keepReplacement: (_content: string, node: Node) => keepRaw(node),
  })
  service.use(gfm)

  // Rules outrank "keep", and the plugin has its own rule for tables, so a table that cannot
  // be a pipe table needs a rule of its own, added last so that it is tried first.
  service.addRule('rawComplexTable', {
    filter: (node) => node.nodeName === 'TABLE' && isComplexTable(node as HTMLElement),
    replacement: (_content, node) => keepRaw(node),
  })

  // Lists as "- item" and "1. item" rather than the library's four-column "-   item".
  service.addRule('compactListItem', {
    filter: 'li',
    replacement(content, node, options) {
      const parent = node.parentNode as HTMLElement
      let prefix = `${options.bulletListMarker} `
      if (parent.nodeName === 'OL') {
        const start = parent.getAttribute('start')
        const index = Array.prototype.indexOf.call(parent.children, node)
        prefix = `${(start ? Number(start) : 1) + index}. `
      }
      const indent = ' '.repeat(prefix.length)
      // Trailing newlines and a trailing line break are dropped so every item ends the same way.
      // Left in, a <br> at the end of an item shows up as a blank line between items, which turns a
      // tight list into a loose one.
      const body = content
        .replace(/^\n+/, '')
        .replace(/(?:\\?\s*\n)+$/, '')
        .replace(/\n/g, `\n${indent}`)
      return prefix + body + (node.nextSibling ? '\n' : '')
    },
  })

  // A pipe in a cell would start a new column, and a line break would end the row.
  service.addRule('safeTableCell', {
    filter: ['th', 'td'],
    replacement(content, node) {
      const cell = content.trim().replace(/\s*\n+\s*/g, ' ').replace(/\|/g, '\\|')
      const index = Array.prototype.indexOf.call((node.parentNode as HTMLElement).childNodes, node)
      return `${index === 0 ? '| ' : ' '}${cell} |`
    },
  })

  service.keep(((node: HTMLElement) => {
    const tag = node.nodeName.toLowerCase()
    return ALWAYS_KEPT.has(tag) || (STYLED_CONTAINERS.has(tag) && hasStyling(node))
  }) as unknown as TurndownService.Filter)

  // Scripts and styles carry nothing a reader sees, and Canvas strips them anyway.
  service.remove(['script', 'style', 'link', 'meta', 'noscript'])
  return service
}

/**
 * A line break at the end of a block is meaningless in markdown, and a backslash there is shown
 * as a backslash. Canvas editors leave these everywhere (a <br> before a list, or ending an item),
 * so the ones that break nothing are removed. A break between two lines of text is kept.
 */
export function tidyHardBreaks(markdown: string): string {
  const fence = /^\s*(```|~~~)/
  const lines = markdown.split('\n')

  // Pass 1: a line that is only a break is an empty line with a stray mark on it.
  let inFence = false
  const kept: string[] = []
  for (const line of lines) {
    if (fence.test(line)) inFence = !inFence
    if (!inFence && /^\s*\\$/.test(line)) continue
    kept.push(line)
  }

  // A heading that is only a break, with its words on the next line, is one heading split in two:
  // "### \\" then "Assignment Weight". Joined back, so the title stays the heading.
  for (let i = 0; i < kept.length - 1; i++) {
    const m = /^(#{1,6})\s*\\$/.exec(kept[i])
    if (m && kept[i + 1].trim() !== '' && !/^\s*(#{1,6} |[-*+] |\d+[.)] |```)/.test(kept[i + 1])) {
      kept.splice(i, 2, `${m[1]} ${kept[i + 1].trim()}`)
    }
  }

  // Pass 2: a trailing break before a blank line, a list item, a heading, a fence or the end of the
  // text has nothing to break. An escaped backslash (two of them) is real text and stays.
  inFence = false
  const startsBlock = /^\s*($|[-*+] |\d+[.)] |#{1,6} |```|~~~)/
  return kept
    .map((line, i) => {
      if (fence.test(line)) inFence = !inFence
      if (inFence || !/(?<!\\)\\$/.test(line)) return line
      const next = kept[i + 1]
      return next === undefined || startsBlock.test(next) ? line.slice(0, -1).trimEnd() : line
    })
    .join('\n')
}

export function htmlToMarkdown(html: string | null | undefined): ConvertResult {
  const kept: Record<string, number> = {}
  if (!html || !html.trim()) return { markdown: '', keptHtml: kept }

  const markdown = build(kept)
    .turndown(html)
    .replace(/ /g, ' ')
    .replace(/[ \t]+$/gm, (m) => (m.length >= 2 ? '' : m))
    .replace(/\n{3,}/g, '\n\n')
    .trim()
  return { markdown: tidyHardBreaks(markdown).replace(/\n{3,}/g, '\n\n').trim(), keptHtml: kept }
}
