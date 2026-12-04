/**
 * Giving every heading in a new Google Doc the id a heading link needs.
 *
 * Google Docs only gives a heading its id ("h.abc123", the part after #heading= in a link) when
 * the heading is made in Docs itself. A document made from HTML has real Heading 1–6 paragraphs
 * but no ids, so a link copied from the Document outline has nothing to point to and opens the
 * top of the document, and so does every link the app builds to a quiz or rubric heading.
 *
 * Re-applying the same heading style does nothing. Switching the paragraph to Normal text and
 * back to its heading does: Docs treats it as a new heading and gives it an id. The switch also
 * clears the paragraph's own spacing and its text's font and colour, so both are written back
 * from what the document held before.
 *
 * Pure: it reads the document's JSON and returns the requests to send, all of which keep the
 * text the same length, so their order does not matter. googleDocs.ts sends them.
 */

type Json = Record<string, unknown>

export interface HeadingIdElement {
  startIndex?: number
  endIndex?: number
  paragraph?: {
    elements?: Array<{ startIndex?: number; endIndex?: number; textRun?: { content?: string; textStyle?: Json } }>
    paragraphStyle?: Json & { namedStyleType?: string; headingId?: string }
  }
}

const HEADING_RE = /^HEADING_[1-6]$/

/** Paragraph settings that are safe to write back as they were read. */
const KEPT_PARAGRAPH_FIELDS = [
  'alignment',
  'lineSpacing',
  'direction',
  'spacingMode',
  'spaceAbove',
  'spaceBelow',
  'indentFirstLine',
  'indentStart',
  'indentEnd',
  'keepLinesTogether',
  'keepWithNext',
  'avoidWidowAndOrphan',
  'pageBreakBefore',
] as const

const BORDERS = ['borderTop', 'borderBottom', 'borderLeft', 'borderRight'] as const

/** A border that is really drawn. An empty one, written back, would become a hairline rule. */
function drawn(border: unknown): boolean {
  const width = (border as { width?: { magnitude?: number } } | undefined)?.width?.magnitude
  return typeof width === 'number' && width > 0
}

/** The requests that give each heading without an id one, keeping how it looks. */
export function planHeadingIds(content: HeadingIdElement[]): { requests: object[]; headings: number } {
  const requests: object[] = []
  let headings = 0
  for (const el of content) {
    const style = el.paragraph?.paragraphStyle
    const type = style?.namedStyleType
    if (!style || !type || !HEADING_RE.test(type) || style.headingId) continue
    if (el.startIndex === undefined || el.endIndex === undefined) continue
    // The range stops before the paragraph's own line break. An empty heading has nothing to link.
    const range = { startIndex: el.startIndex, endIndex: el.endIndex - 1 }
    if (range.endIndex <= range.startIndex) continue

    const kept: Json = { namedStyleType: type }
    for (const field of KEPT_PARAGRAPH_FIELDS) if (style[field] !== undefined) kept[field] = style[field]
    for (const field of BORDERS) if (drawn(style[field])) kept[field] = style[field]

    requests.push(
      { updateParagraphStyle: { range, paragraphStyle: { namedStyleType: 'NORMAL_TEXT' }, fields: 'namedStyleType' } },
      { updateParagraphStyle: { range, paragraphStyle: kept, fields: Object.keys(kept).join(',') } },
    )
    for (const run of el.paragraph?.elements ?? []) {
      const textStyle = run.textRun?.textStyle
      if (!textStyle || run.startIndex === undefined || run.endIndex === undefined) continue
      const fields = Object.keys(textStyle)
      if (fields.length === 0) continue
      requests.push({
        updateTextStyle: {
          range: { startIndex: run.startIndex, endIndex: run.endIndex },
          textStyle,
          fields: fields.join(','),
        },
      })
    }
    headings++
  }
  return { requests, headings }
}

/** Every paragraph of the body at the given line spacing (115 is Google's "1.15"). */
export function planLineSpacing(content: HeadingIdElement[], spacing: number): object[] {
  const last = content[content.length - 1]?.endIndex
  if (!last || last <= 2) return []
  return [
    {
      updateParagraphStyle: {
        range: { startIndex: 1, endIndex: last - 1 },
        paragraphStyle: { lineSpacing: spacing },
        fields: 'lineSpacing',
      },
    },
  ]
}
