import { getAccessToken } from './googleAuth'
import { googleApiMessage, googleFetch } from './googleMessages'
import { DocsHeadingElement, planContentsLinks, planPageBreaks } from './docsContents'
import { planToolChips, ChipElement } from './docsToolChips'
import { planHeadingIds, planLineSpacing, planPageLayout, HeadingIdElement } from './docsHeadingIds'

/**
 * Post-pass that draws the blue horizontal rules above and below every
 * "Due by … Mountain Time" header, using the Google Docs API.
 *
 * This mirrors `applyDueHeaderBorders` in blueprint-tools/Code.gs. Paragraph borders are
 * the one part of the Blueprint spec that Google Docs' HTML importer does not reliably
 * preserve, and QA treats these rules as required — so rather than trusting the CSS in
 * the uploaded HTML, we set them explicitly here.
 *
 * A paragraph border is a single-valued style attribute, so re-applying the same spec to
 * a header that already has it (because the CSS did survive) is a harmless no-op. That
 * lets us border every matching header without tracking which already have rules.
 *
 * Scope note: the Docs API accepts `drive.file`, so this needs no extra permission —
 * the app still only touches documents it created.
 */

/**
 * Same relaxed match as blueprintFormat.isDueHeader — keyed on the opening "Due by",
 * because real courses write the tail as "MT", "Mountain Time", "MST", etc., and often
 * decorate the header with leading emoji or arrow glyphs (⬇️ / ↓) that must be ignored.
 * Keep this in sync with blueprintFormat.isDueHeader.
 */
const LEADING_DECOR_RE = /^[^\p{L}\p{N}]+/u
const DUE_RE = /^due\s+by\b/i

/**
 * We scan every paragraph in the document, so the match must be narrow.
 *
 * Only the module Text Headers this app emits via `dueHeader()` get rules, and those are
 * written as <h3> — which the importer maps to HEADING_3. A heading style is therefore
 * required. An earlier version also accepted any short line, and a document dump showed
 * that catching in-page prose: overview pages list their deadlines as body text ("DUE BY
 * WEDNESDAY at 11:59 p.m. Mountain Time"), and each one was picking up blue rules that
 * belong only to a Text Header on the Modules page.
 */
function isDueParagraph(text: string, namedStyleType?: string): boolean {
  if (namedStyleType !== 'HEADING_3') return false
  return DUE_RE.test(text.trim().replace(LEADING_DECOR_RE, '')) || SECTION_HEADER_RE.test(text.trim())
}

/**
 * A section heading (any other Canvas text header) gets the same rules. It is told apart from a
 * Heading 3 inside a page by the "[Text Header in Canvas]" marker the app puts at its end, which
 * is still text when this pass runs (the chip pass comes after).
 */
const SECTION_HEADER_RE = /\[(?:Unpublished )?Text Header in Canvas\]$/

// Code.gs:601 — #0000e7 expressed as rgb(0, 0, 0.90588), 1.5pt wide, 2pt padding, solid.
const BLUE_BORDER = {
  color: { color: { rgbColor: { red: 0, green: 0, blue: 0.90588 } } },
  width: { magnitude: 1.5, unit: 'PT' },
  padding: { magnitude: 2, unit: 'PT' },
  dashStyle: 'SOLID',
}

interface DocsElement {
  startIndex?: number
  endIndex?: number
  paragraph?: {
    elements?: Array<{ textRun?: { content?: string } }>
    paragraphStyle?: { namedStyleType?: string }
  }
}

/** Returns how many due-by headers and section headings were bordered. */
export async function applyDueHeaderBorders(documentId: string): Promise<number> {
  const accessToken = await getAccessToken()

  const getRes = await googleFetch(`https://docs.googleapis.com/v1/documents/${documentId}`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  })
  if (!getRes.ok) {
    const detail = await getRes.text().catch(() => '')
    throw new Error(googleApiMessage('Docs', 'adding the blue lines to the Google Doc', getRes.status, detail))
  }

  const doc = (await getRes.json()) as { body?: { content?: DocsElement[] } }
  const content = doc.body?.content ?? []

  const requests = []
  for (const el of content) {
    if (!el.paragraph?.elements) continue
    if (el.startIndex === undefined || el.endIndex === undefined) continue
    const text = el.paragraph.elements.map((e) => e.textRun?.content ?? '').join('')
    if (!isDueParagraph(text, el.paragraph.paragraphStyle?.namedStyleType)) continue
    requests.push({
      updateParagraphStyle: {
        range: { startIndex: el.startIndex, endIndex: el.endIndex },
        paragraphStyle: { borderTop: BLUE_BORDER, borderBottom: BLUE_BORDER },
        fields: 'borderTop,borderBottom',
      },
    })
  }

  // Do not try to "clear" borders on neighbouring paragraphs. An updateParagraphStyle that
  // names borderTop/borderBottom in `fields` with no value supplied does not remove a border
  // — it resets the field to an empty ParagraphBorder, which renders as a hairline rule.

  if (requests.length === 0) return 0

  // updateParagraphStyle does not change text length, so there is no index drift
  // and request order is irrelevant.
  const updRes = await googleFetch(
    `https://docs.googleapis.com/v1/documents/${documentId}:batchUpdate`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ requests }),
    },
  )
  if (!updRes.ok) {
    const detail = await updRes.text().catch(() => '')
    throw new Error(googleApiMessage('Docs', 'adding the blue lines to the Google Doc', updRes.status, detail))
  }

  return requests.length
}

/**
 * Turn the clean document's contents list into working links.
 *
 * Google Docs' HTML import cannot create a table of contents, and does not reliably keep
 * in-page links either. The contents list is therefore uploaded as ordinary paragraphs, and
 * this pass links each one to the heading with the same text using the Docs API's
 * `headingId` link — the same kind of link Docs' own contents uses.
 *
 * The list is the run of paragraphs between the "Contents" label and the first Heading 1.
 * Entries are matched to headings in order, so two headings with the same name each get
 * their own link. Returns how many entries were linked.
 */
export async function linkContentsToHeadings(documentId: string): Promise<number> {
  const accessToken = await getAccessToken()

  const getRes = await googleFetch(`https://docs.googleapis.com/v1/documents/${documentId}`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  })
  if (!getRes.ok) {
    const detail = await getRes.text().catch(() => '')
    throw new Error(googleApiMessage('Docs', 'linking the contents list in the Google Doc', getRes.status, detail))
  }
  const doc = (await getRes.json()) as { body?: { content?: DocsHeadingElement[] } }
  const requests = planContentsLinks(doc.body?.content ?? [])
  if (requests.length === 0) return 0

  const updRes = await googleFetch(
    `https://docs.googleapis.com/v1/documents/${documentId}:batchUpdate`,
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ requests }),
    },
  )
  if (!updRes.ok) {
    const detail = await updRes.text().catch(() => '')
    throw new Error(googleApiMessage('Docs', 'linking the contents list in the Google Doc', updRes.status, detail))
  }
  return requests.length
}

/**
 * Start each module, and each activity if asked, on a new page. Google's HTML import drops the
 * CSS for this, so it is set here with `pageBreakBefore`. Cosmetic like the other passes: the
 * document is saved, so the caller turns a failure into a note. Returns how many breaks were set.
 */
export async function applyPageBreaks(
  documentId: string,
  headings: Array<{ text: string; breakBefore: boolean }>,
): Promise<number> {
  const accessToken = await getAccessToken()
  const getRes = await googleFetch(`https://docs.googleapis.com/v1/documents/${documentId}`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  })
  if (!getRes.ok) {
    const detail = await getRes.text().catch(() => '')
    throw new Error(googleApiMessage('Docs', 'adding the page breaks to the Google Doc', getRes.status, detail))
  }
  const doc = (await getRes.json()) as { body?: { content?: DocsHeadingElement[] } }
  const requests = planPageBreaks(doc.body?.content ?? [], headings)
  if (requests.length === 0) return 0
  // updateParagraphStyle does not change text length, so there is no index drift.
  const updRes = await googleFetch(`https://docs.googleapis.com/v1/documents/${documentId}:batchUpdate`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ requests }),
  })
  if (!updRes.ok) {
    const detail = await updRes.text().catch(() => '')
    throw new Error(googleApiMessage('Docs', 'adding the page breaks to the Google Doc', updRes.status, detail))
  }
  return requests.length
}

/**
 * Swap the Canvas tool name on each tool line for the template's dropdown chip.
 *
 * Cosmetic like the blue lines: the document is already saved, so the caller turns a failure
 * into a note. Returns how many chips were made.
 */
export async function applyToolChips(documentId: string): Promise<number> {
  const accessToken = await getAccessToken()
  const getRes = await googleFetch(`https://docs.googleapis.com/v1/documents/${documentId}`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  })
  if (!getRes.ok) {
    const detail = await getRes.text().catch(() => '')
    throw new Error(googleApiMessage('Docs', 'adding the tool dropdowns to the Google Doc', getRes.status, detail))
  }
  const doc = (await getRes.json()) as { body?: { content?: ChipElement[] } }
  const { requests, chips } = planToolChips(doc.body?.content ?? [])
  if (chips === 0) return 0

  const updRes = await googleFetch(`https://docs.googleapis.com/v1/documents/${documentId}:batchUpdate`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ requests }),
  })
  if (!updRes.ok) {
    const detail = await updRes.text().catch(() => '')
    throw new Error(googleApiMessage('Docs', 'adding the tool dropdowns to the Google Doc', updRes.status, detail))
  }
  return chips
}

/**
 * The document's Heading 2 paragraphs, in order, with the id Google gave each one.
 *
 * The comprehensive extraction uploads the quiz questions document first, then reads these back
 * so the settings Sheet can link each quiz straight to its heading. Google assigns heading ids on
 * import; they cannot be chosen in the HTML, so they have to be read.
 */
export async function readHeading2Ids(documentId: string): Promise<Array<{ text: string; headingId: string }>> {
  const accessToken = await getAccessToken()
  const res = await googleFetch(`https://docs.googleapis.com/v1/documents/${documentId}`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  })
  if (!res.ok) {
    const detail = await res.text().catch(() => '')
    throw new Error(googleApiMessage('Docs', 'reading the quiz headings in the Google Doc', res.status, detail))
  }
  const doc = (await res.json()) as { body?: { content?: DocsHeadingElement[] } }
  const out: Array<{ text: string; headingId: string }> = []
  for (const el of doc.body?.content ?? []) {
    const style = el.paragraph?.paragraphStyle
    if (style?.namedStyleType !== 'HEADING_2' || !style.headingId) continue
    const text = (el.paragraph?.elements ?? []).map((e) => e.textRun?.content ?? '').join('').trim()
    out.push({ text, headingId: style.headingId })
  }
  return out
}

/** Read a document's body, run a planner over it and send what it plans. Returns the planner's count. */
async function readAndUpdate(
  documentId: string,
  doing: string,
  plan: (content: HeadingIdElement[]) => { requests: object[]; count: number },
): Promise<number> {
  const accessToken = await getAccessToken()
  const getRes = await googleFetch(`https://docs.googleapis.com/v1/documents/${documentId}`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  })
  if (!getRes.ok) {
    const detail = await getRes.text().catch(() => '')
    throw new Error(googleApiMessage('Docs', doing, getRes.status, detail))
  }
  const doc = (await getRes.json()) as { body?: { content?: HeadingIdElement[] } }
  const { requests, count } = plan(doc.body?.content ?? [])
  if (requests.length === 0) return 0
  const updRes = await googleFetch(`https://docs.googleapis.com/v1/documents/${documentId}:batchUpdate`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ requests }),
  })
  if (!updRes.ok) {
    const detail = await updRes.text().catch(() => '')
    throw new Error(googleApiMessage('Docs', doing, updRes.status, detail))
  }
  return count
}

/**
 * Give every heading the id that a heading link points to (see docsHeadingIds.ts). Run it first,
 * before the passes that style headings, because it rewrites each heading's own settings.
 * Returns how many headings it gave an id.
 */
export async function assignHeadingIds(documentId: string): Promise<number> {
  return readAndUpdate(documentId, 'making the headings linkable in the Google Doc', (content) => {
    const { requests, headings } = planHeadingIds(content)
    return { requests, count: headings }
  })
}

/**
 * The Blueprint's page layout: 0.3-inch margins, the line spacing (115 is 1.15) and the spacing
 * around each Heading 4. See planPageLayout. Every extracted Google Doc gets it.
 */
export async function applyPageLayout(documentId: string, spacing: number): Promise<number> {
  return readAndUpdate(documentId, 'setting the margins and line spacing in the Google Doc', (content) => {
    const requests = planPageLayout(content, spacing)
    return { requests, count: requests.length }
  })
}

/** Set the whole document's line spacing; 115 is the Blueprint's 1.15. */
export async function applyLineSpacing(documentId: string, spacing: number): Promise<number> {
  return readAndUpdate(documentId, 'setting the line spacing in the Google Doc', (content) => {
    const requests = planLineSpacing(content, spacing)
    return { requests, count: requests.length }
  })
}
