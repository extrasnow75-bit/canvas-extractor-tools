/**
 * Blueprint formatting constants and HTML helpers, shared by all three extractors.
 *
 * Specs are taken from the Boise State Blueprint Tools suite (`blueprint-tools/Code.gs`)
 * and the Blueprint template document — NOT the older Python Colab script, whose output
 * formatting was not up to standard.
 *
 * Two details QA treats as critical:
 *   1. The blue horizontal rules above AND below every "Due by …" header.
 *   2. "; Link to settings tab", in red, after a Canvas tool name that has a settings tab
 *      (Assignment, Discussion, Quiz); a Page, File or External Link is the name alone.
 */

// MAX_SCANNED_BODY_BYTES guards the scans below for the same reason it guards the one in
// styledHtml: `<img\b…>` restarts at every `<img` and runs to end-of-string when no closing
// `>` follows, so a body of unterminated tags costs quadratic time on the main process
// thread. See the constant's own comment for the measurements that set the number.
import { annotateStyledHtml, background, hasClass, MAX_SCANNED_BODY_BYTES, styleOf } from './styledHtml'
import { replaceEmbeddedMedia } from './embeddedMedia'
import { writeBuildNotes, type BuildNoteRenderer } from './buildNotes'
import { highlightBrokenLinks, unlinkBareEmails } from './brokenLinks'

export const DEEP_BLUE = '#0033a0' // due-header text
export const RED = '#ff0000' // Canvas tool labels + heading-level tags
/**
 * Highlight on links back into Canvas — files, pages, discussions, assignments, anything on
 * the course's own host. QA, Build and CAS have no access to reference courses, so such a
 * link opens on a course they cannot see — and short of clicking every link, an IDC cannot
 * tell which ones those are. The cyan marks the links that need re-pointing (a Drive copy
 * of the file, the rebuilt course's own page). External links — YouTube, publisher sites,
 * Drive — work for everyone and are left alone, and so are the template's navigation
 * buttons (see isButton): those are part of the page design, not a link to be re-pointed.
 */
export const CANVAS_LINK_HIGHLIGHT = '#00ffff'
export const BORDER_BLUE = '#0000e7' // due-header rules (Code.gs: rgb(0, 0, 0.90588))
export const BLACK = '#000000'
export const FONT = 'Arial'
/** The Blueprint's line spacing, as Google Docs writes 1.15. */
export const BLUEPRINT_LINE_SPACING = 115

/** Blueprint has no hanging/left indents — force them off, since Google Docs' named
 *  heading styles can otherwise introduce their own indentation. */
export const NO_INDENT = 'margin-left:0;text-indent:0;padding-left:0;'

/** Base run style for ordinary text: black Arial 11pt (Blueprint's NORMAL paragraph). */
export const BODY_RUN = `font-family:${FONT};font-size:11pt;color:${BLACK};`

/** Escape plain-text (titles, labels) for safe HTML embedding. Never use on Canvas HTML bodies. */
export function escapeHtml(s: string | null | undefined): string {
  // A missing title from Canvas is written as nothing, not a crash that stops the extraction.
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

/**
 * Return `url` if it is safe to put in an href, or null if it is not.
 *
 * Only http and https survive. Course authors control these values, and the extracted .html
 * is opened directly from disk — a `javascript:` URL there executes in the file:// origin,
 * and `file:` targets local content. Relative URLs are rejected too: the document has no
 * meaningful base, so they cannot resolve to anything useful.
 */
export function safeLinkHref(url: string | null | undefined): string | null {
  if (!url) return null
  try {
    const parsed = new URL(url)
    return parsed.protocol === 'http:' || parsed.protocol === 'https:' ? url : null
  } catch {
    return null
  }
}

/**
 * Page setup for a document whose tables are wider than a portrait page.
 *
 * Letter portrait at 1in margins leaves 6.5in of usable width; landscape at 0.3in leaves 10.4in,
 * which is over half as much again. Google Docs writes exactly this `@page` shape in its own
 * HTML export, which is why the importer reads it back. Page setup is a property of the whole
 * document, so a document that opts in is landscape throughout.
 */
export const LANDSCAPE_PAGE = '@page { size: 11in 8.5in; margin: 0.3in; }'

/**
 * Wrap body parts in a complete HTML document (opens cleanly in Google Docs / Word).
 *
 * `pageCss` carries optional @page rules. Omitted, the document keeps the importer's default
 * portrait Letter — every extraction but rubrics is ordinary prose and wants that.
 */
export function htmlDocument(title: string, bodyParts: string[], pageCss?: string): string {
  return [
    '<!DOCTYPE html>',
    '<html lang="en">',
    '<head>',
    '<meta charset="utf-8">',
    `<title>${escapeHtml(title)}</title>`,
    ...(pageCss ? [`<style>${pageCss}</style>`] : []),
    '</head>',
    `<body style="${BODY_RUN}${NO_INDENT}">`,
    ...bodyParts,
    '</body>',
    '</html>',
  ].join('\n')
}

/**
 * For an HTML file saved to the computer and read in a browser: keeps the text in a centred column
 * with space on both sides instead of running to the edges of the window.
 *
 * Screen only, so printing is unaffected. Used on the files written locally, never on what is
 * uploaded to Google Docs, whose importer is not asked to interpret it. `!important` is needed
 * because the body's own inline style sets its left margin and padding to zero.
 */
export function withReadingLayout(html: string, maxWidth = '50rem'): string {
  const css =
    `@media screen { body { max-width: ${maxWidth}; margin: 0 auto !important; ` +
    'padding: 2.5rem 2rem !important; box-sizing: border-box; line-height: 1.5; } }'
  // The page is Canvas course HTML written by course authors and opened from the local disk. The
  // policy allows nothing by default: no scripts, plugins, forms or connections. It names what a
  // course page legitimately needs: its images, inline styles, audio and video, and embedded
  // players such as YouTube. (A redirect tag cannot be blocked this way; containBody removes those.)
  const csp =
    `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src https: http: data:; ` +
    `style-src 'unsafe-inline' https:; font-src https: data:; media-src https:; frame-src https:; ` +
    `form-action 'none'; base-uri 'none'">`
  return html.includes('</head>') ? html.replace('</head>', `${csp}\n<style>${css}</style>\n</head>`) : html
}

/**
 * Module header — Heading 2, Arial 17pt bold black.
 *
 * Run styling lives on an inner <span> throughout this module: Google Docs' HTML import
 * maps <hN> to its built-in named heading style (own font, size and weight) and overrides
 * CSS set on the heading element itself. Span-level direct formatting survives the import.
 */
export function moduleHeader(name: string): string {
  return (
    `<h2 style="${NO_INDENT}font-family:${FONT};font-size:17pt;font-weight:bold;color:${BLACK};">` +
    `<span style="font-family:${FONT};font-size:17pt;font-weight:bold;color:${BLACK};">${escapeHtml(name)}</span>` +
    '</h2>'
  )
}

/**
 * Activity title — Blueprint spec (Code.gs:233,235): Heading 4, Arial 15pt, NOT bold, black.
 * `inner` may be pre-built HTML (e.g. an <a> for external links) when `escape` is false.
 */
export function itemTitle(inner: string, escape = true): string {
  const content = escape ? escapeHtml(inner) : inner
  return (
    `<h4 style="${NO_INDENT}font-family:${FONT};font-size:15pt;font-weight:normal;color:${BLACK};">` +
    `<span style="font-family:${FONT};font-size:15pt;font-weight:normal;color:${BLACK};">${content}</span>` +
    '</h4>'
  )
}

// The tool line is the chip, then a red semicolon and the phrase: "Assignment; Link to settings tab".
// A Page line is only the chip: a page has no settings tab to link to.
// QA briefly used a black circle (⏺) in place of the semicolon so a highlight could not hide it;
// the team's template (Nov 2026) is back to the semicolon, so that is what is written now.
// The chip reader in docsToolChips.ts still recognises documents made with the circle.

/**
 * The text after the tool name, in the tool's red. The semicolon belongs to the red text, so the line
 * reads "Assignment; Link to settings tab". Only the tools that have a settings tab carry it.
 */
export const SETTINGS_TAB_PHRASE = 'Link to settings tab'

/** The tools that have a settings tab to link to: both assignment types, discussions and both quiz types. */
const TOOLS_WITH_SETTINGS_TAB: ReadonlySet<CanvasToolName> = new Set([
  'Assignment',
  'Assignment (Not Graded)',
  'Discussion',
  'Quiz (Classic)',
  'Quiz (New)',
])

/**
 * The tool names the line may carry — Blueprint Tools' CANVAS_TOOL_OPTIONS, plus the two
 * module-item types that suite never tags. Kept as a union so a call site cannot invent
 * a spelling that Code2.gs's directions deployer, which reads this line back out of the
 * document, would not recognise.
 */
export type CanvasToolName =
  | 'Assignment'
  | 'Assignment (Not Graded)'
  | 'Discussion'
  | 'Page'
  | 'Quiz (Classic)'
  | 'Quiz (New)'
  | 'File'
  | 'External Link'

/** The colour of an ordinary web link (HTML5's default), for the comprehensive extraction's settings-tab links. */
export const LINK_BLUE = '#0000EE'

/**
 * Canvas tool line — Blueprint spec (Code.gs TOOL_MARKER/TOOL_SUFFIX): the tool name in
 * Arial 11pt bold red, then "; Link to settings tab" in the same red. A Page, a File and an
 * External Link have no settings tab, so their line is the name alone.
 *
 * The Linked extraction passes the address of the item's settings tab and the words to show,
 * which name the tab — "Module 1 Quiz Settings Tab" — and look like an ordinary link:
 * blue, underlined, not bold, so it reads as something to click rather than a template marker.
 * The semicolon before it stays red.
 */
export function toolLabel(label: CanvasToolName, settingsLink?: { href: string; text: string }): string {
  const red = `font-family:${FONT};font-size:11pt;font-weight:bold;color:${RED};`
  const blue = `font-family:${FONT};font-size:11pt;font-weight:normal;color:${LINK_BLUE};text-decoration:underline;`
  let tail = ''
  if (TOOLS_WITH_SETTINGS_TAB.has(label)) {
    tail = settingsLink
      ? `<span style="${red}">; </span>` +
        `<a href="${escapeHtml(settingsLink.href)}" style="${blue}"><span style="${blue}">` +
        `${escapeHtml(settingsLink.text)}</span></a>`
      : `<span style="${red}">; ${SETTINGS_TAB_PHRASE}</span>`
  }
  return (
    `<p style="${NO_INDENT}margin-top:0;margin-bottom:0;">` +
    `<span style="${red}">${escapeHtml(label)}</span>` +
    tail +
    '</p>'
  )
}

/**
 * Matches the Canvas Text Header used as a due-date marker on the Modules page.
 *
 * Deliberately keyed on the opening "Due by" only. Real eCampus courses vary the tail
 * freely — "11:59pm MT", "11:59 p.m. Mountain Time", "11:59 PM MST" — so requiring the
 * words "Mountain Time" (as an earlier version did) silently missed most real headers
 * and left them without their blue rules.
 *
 * Course authors also decorate these headers with attention-getters that sit *before*
 * the words — emoji arrows (⬇️), plain arrow glyphs (↓), asterisks, dashes. Those are
 * stripped before matching, so decoration never costs a header its blue rules. The
 * decoration itself is preserved in the rendered output.
 */
const LEADING_DECOR_RE = /^[^\p{L}\p{N}]+/u
const DUE_RE = /^due\s+by\b/i

/** Strip leading whitespace, emoji, arrows and punctuation so matching sees the words. */
export function undecorate(title: string): string {
  return title.replace(LEADING_DECOR_RE, '')
}

/** True for Canvas text headers that are due-date markers. */
export function isDueHeader(title: string): boolean {
  return DUE_RE.test(undecorate(title))
}

/**
 * Blueprint due-by header — Heading 3, Arial 15pt bold #0033a0, with blue horizontal
 * rules above and below (Code.gs:601 — #0000e7, 1.5pt, 2pt padding, solid, top+bottom).
 * QA treats both rules as required.
 *
 * `cssBorders` must be false for HTML destined for Google Docs. Docs' importer cannot
 * represent a paragraph border, and rather than dropping the declaration it renders each
 * one as its own grey rule — so the CSS produces exactly the grey lines above and below
 * the header that it was meant to produce in blue. The real blue rules are applied after
 * upload by applyDueHeaderBorders() in googleDocs.ts, which is authoritative for that path.
 *
 * Keep it true for the local .html extraction, where nothing runs afterwards and the CSS is
 * the only thing drawing the rules.
 */
export function dueHeader(title: string, cssBorders = true, published?: boolean): string {
  return textHeader(title, DEEP_BLUE, cssBorders, published)
}

/**
 * A Canvas text header that is not a "Due by" header: a section heading inside a module, such as
 * "Readings and Multimedia". Drawn like a due header (Heading 3, Arial 15pt bold, blue rules above
 * and below, the "Display header as:" chip) but with no day chip, and in the rules' brighter blue,
 * as the Blueprint documents show it.
 */
export function subHeader(title: string, cssBorders = true, published?: boolean): string {
  return textHeader(title, BORDER_BLUE, cssBorders, published)
}

function textHeader(title: string, color: string, cssBorders: boolean, published?: boolean): string {
  const borders = cssBorders
    ? `border-top:1.5pt solid ${BORDER_BLUE};border-bottom:1.5pt solid ${BORDER_BLUE};` +
      'padding-top:2pt;padding-bottom:2pt;'
    : ''
  // "Display header as:" — published or not, as the Text Header is in Canvas. In a Google Doc
  // this marker becomes the Blueprint's dropdown chip (see docsToolChips.ts); in an .html file
  // it stays as red text.
  const display =
    published === undefined
      ? ''
      : ` <span style="font-family:${FONT};font-size:11pt;font-style:italic;font-weight:normal;color:#ff0000;">` +
        `${escapeHtml(headerDisplayMarker(published))}</span>`
  return (
    `<h3 style="${NO_INDENT}font-family:${FONT};font-size:15pt;font-weight:bold;color:${color};` +
    borders +
    '">' +
    `<span style="font-family:${FONT};font-size:15pt;font-weight:bold;color:${color};">${escapeHtml(title)}</span>` +
    display +
    '</h3>'
  )
}

/** The Blueprint's "Display header as:" choices that an extraction can make. */
export const HEADER_DISPLAY_PUBLISHED = 'Text Header in Canvas'
export const HEADER_DISPLAY_UNPUBLISHED = 'Unpublished Text Header in Canvas'

/** The text a due header carries until it becomes the dropdown chip: "[Text Header in Canvas]". */
export function headerDisplayMarker(published: boolean): string {
  return `[${published ? HEADER_DISPLAY_PUBLISHED : HEADER_DISPLAY_UNPUBLISHED}]`
}

/**
 * Canvas' Rich Content Editor has a "Decorative Image" checkbox. Ticking it blanks the alt
 * text and stamps the tag with `data-decorative`, `role="presentation"` and/or
 * `aria-hidden` — and course authors tick it for virtually every icon, since that is what
 * the box is for. Consumers of the extracted HTML read those markers as permission to drop
 * the image (Google Docs' importer among them), so the extracted document loses exactly the
 * icons a course reviewer is looking at.
 *
 * A course-review document has to show every image regardless of how it was tagged, so the
 * decorative markers are stripped outright and the tag is given real alt text.
 *
 * Relative `src` values are resolved against the Canvas host at the same time. The API
 * returns some file URLs host-relative, and neither a document opened from file:// nor
 * Google's server-side importer has a base to resolve those against — a second, quieter
 * way for an image to vanish from the extraction.
 *
 * Quote-aware on purpose. `<img\b[^>]*>` stops at the first `>` even when that `>` sits
 * inside a quoted attribute value, where a browser treats it as ordinary text — so a tag
 * like `<img alt="><script>…">` would be matched only as far as the `>` inside `alt`, and
 * replacing that fragment with an icon marker would promote the rest of the attribute to
 * live markup in a document the reviewer opens from file://. Matching whole tags is what
 * prevents that. The three alternatives begin with distinct characters, so the engine has
 * nothing to backtrack through; a tag with an unbalanced quote simply does not match and
 * is passed through untouched, which is the safe outcome.
 */
const IMG_TAG_RE = /<img\b(?:[^>"']|"[^"]*"|'[^']*')*>/gi

/**
 * Attribute patterns, all non-global: `.test()` on a /g regex advances lastIndex between
 * calls, and an <img> carries each of these at most once anyway.
 *
 * Two rules keep the strippers from corrupting a tag. Every pattern ends at a real
 * attribute boundary, so `role=presentationfoo=bar` is not read as `role=presentation`
 * with `foo=bar` fused onto the tag name. And no unquoted branch may begin with a quote
 * character, so a stripper can never consume a lone `"` and shift every attribute boundary
 * after it — which turned inert text into a live `onerror=` handler.
 */
const ATTR_END = '(?=[\\s>/])'
const UNQUOTED = '[^\\s>"\']*'
const DATA_DECORATIVE_RE = new RegExp(
  `\\sdata-decorative(?:\\s*=\\s*(?:"[^"]*"|'[^']*'|${UNQUOTED}))?${ATTR_END}`,
  'i',
)
const ROLE_PRESENTATION_RE = new RegExp(
  `\\srole\\s*=\\s*(?:"\\s*(?:presentation|none)\\s*"|'\\s*(?:presentation|none)\\s*'` +
    `|presentation|none)${ATTR_END}`,
  'i',
)
// Value optional so `<img aria-hidden>` is caught, but `aria-hidden="false"` is not: the
// optional group fails to match "false", and the boundary check then fails on the `=`.
const ARIA_HIDDEN_RE = new RegExp(
  `\\saria-hidden(?:\\s*=\\s*(?:"\\s*true\\s*"|'\\s*true\\s*'|true))?${ATTR_END}`,
  'i',
)
const ALT_RE = new RegExp(`\\salt\\s*=\\s*(?:"([^"]*)"|'([^']*)'|(${UNQUOTED}))`, 'i')
const SRC_RE = /\ssrc\s*=\s*(?:"([^"]*)"|'([^']*)')/i
const SRC_ANY_RE = new RegExp(`\\ssrc\\s*=\\s*(?:"([^"]*)"|'([^']*)'|(${UNQUOTED}))`, 'i')
const TITLE_RE = /\stitle\s*=\s*(?:"([^"]*)"|'([^']*)')/i

/**
 * The Blueprint icon set (16 icons, as in the template's dropdown). In the extraction these are replaced by a red text marker rather than
 * the image itself: a reviewer needs to know *which* icon the author used, and a picture of
 * it says less than its name — especially once the image has been through Google Docs' HTML
 * importer, which is where they have been going missing.
 */
const ICON_NAMES = [
  'Attention',
  'Audio',
  'Computer',
  'Document',
  'Discussion',
  'List',
  'Looking Ahead',
  'Policies',
  'Reading',
  'Schedule',
  'Syllabus',
  'Task',
  'Tip',
  'Upload',
  'Video',
  'Warning',
]

const ICON_LABELS = new Map(
  ICON_NAMES.map((name) => [name.toLowerCase().replace(/[^a-z]/g, ''), `[${name} Icon]`]),
)

function attrValue(tag: string, re: RegExp): string {
  const m = re.exec(tag)
  return m ? (m[1] ?? m[2] ?? m[3] ?? '') : ''
}

/**
 * Reduce a file name to a comparison key: drop the folder, the extension, and the "-1"
 * Canvas appends when the same file is uploaded twice. `attention-1.svg` and `Attention.SVG`
 * both come out as `attention`.
 */
function fileNameKey(name: string): string {
  const base = name.split(/[/\\]/).pop() ?? name
  return base
    .replace(/\.[a-z0-9]+$/i, '')
    .replace(/-\d+$/, '')
    .toLowerCase()
    .replace(/[^a-z]/g, '')
}

/**
 * Which Blueprint icon a file name refers to, or null for an ordinary image.
 *
 * Matched whole, not by substring. In the real courses these are named exactly for the icon
 * — `attention.svg`, `video.svg`, `discussion.svg` — so an exact key is enough, and it is
 * what keeps a photograph called `video-lecture.jpg` from being mistaken for the Video icon
 * and thrown away. Files outside the set (`AI Allowed.svg`) stay images.
 */
export function matchIconLabelFromFileName(fileName: string): string | null {
  return ICON_LABELS.get(fileNameKey(fileName)) ?? null
}

/**
 * The Canvas file id an <img> points at, or null if it is not a Canvas file.
 *
 * Canvas embeds these with no name at all — `src` is `/files/6932907/preview` and `alt` is
 * empty — so the id is the only handle on the tag, and the name has to be fetched with it.
 * `data-api-endpoint` is preferred because Canvas puts the canonical URL there.
 */
const API_ENDPOINT_FILE_RE = /\sdata-api-endpoint\s*=\s*(?:"|')[^"']*\/files\/(\d+)/i
const SRC_FILE_RE = /\ssrc\s*=\s*(?:"|')[^"']*\/files\/(\d+)/i

export function canvasFileId(tag: string): string | null {
  return (API_ENDPOINT_FILE_RE.exec(tag) ?? SRC_FILE_RE.exec(tag))?.[1] ?? null
}

/** Every Canvas file id referenced by an <img> in this body, de-duplicated. */
export function collectImageFileIds(html: string): string[] {
  if (html.length > MAX_SCANNED_BODY_BYTES) return []
  const ids = new Set<string>()
  for (const tag of html.match(IMG_TAG_RE) ?? []) {
    const id = canvasFileId(tag)
    if (id) ids.add(id)
  }
  return Array.from(ids)
}

/**
 * Which icon this <img> is, using the fetched file names where available and falling back
 * to whatever the tag itself carries. The fallback matters for bodies whose images were
 * embedded by URL rather than uploaded, where the name is in the `src` path.
 */
export function matchIconLabel(tag: string, fileNames?: Map<string, string>): string | null {
  const id = canvasFileId(tag)
  const fetched = id ? fileNames?.get(id) : undefined
  if (fetched) return matchIconLabelFromFileName(fetched)

  for (const value of [attrValue(tag, SRC_ANY_RE), attrValue(tag, ALT_RE), attrValue(tag, TITLE_RE)]) {
    if (!value) continue
    const label = matchIconLabelFromFileName(value.split('?')[0])
    if (label) return label
  }
  return null
}

/**
 * Blueprint icon marker — Arial 11pt bold red, in square brackets.
 *
 * Trailing space because the image it replaces was doing that job: Canvas writes
 * `<img …>Learning Objectives` with nothing between them, and without it the marker runs
 * straight into the heading text.
 */
function iconMarker(label: string): string {
  return (
    `<span style="font-family:${FONT};font-size:11pt;font-weight:bold;color:${RED};">` +
    `${escapeHtml(label)}</span> `
  )
}

/** The icon's plain name, "Tip", from the "[Tip Icon]" label the matcher returns. */
export function iconNameFromLabel(label: string): string {
  return label.replace(/^\[/, '').replace(/ Icon\]$/, '')
}

/**
 * Canvas file ids of the Blueprint icons used in this body. The clean extraction fetches these
 * as real images, so it needs to know which ids are icons before it formats the body.
 */
export function collectIconFileIds(html: string, fileNames: Map<string, string>): string[] {
  if (html.length > MAX_SCANNED_BODY_BYTES) return []
  const ids = new Set<string>()
  for (const tag of html.match(IMG_TAG_RE) ?? []) {
    const id = canvasFileId(tag)
    if (id && matchIconLabel(tag, fileNames)) ids.add(id)
  }
  return Array.from(ids)
}

/**
 * What to put where a recognised Blueprint icon was. Given the icon's name ("Tip") and the
 * Canvas file id when the tag had one. The default is the red text marker the QA extraction
 * uses; the clean extraction supplies its own, which shows the picture.
 */
export type IconRenderer = (name: string, fileId: string | null) => string

export function normalizeCanvasImages(
  html: string,
  baseUrl?: string,
  fileNames?: Map<string, string>,
  renderIcon?: IconRenderer,
): string {
  if (html.length > MAX_SCANNED_BODY_BYTES) return html
  return html.replace(IMG_TAG_RE, (tag) => {
    // A recognised icon becomes text and the image is dropped; everything below applies to
    // the ordinary images that remain.
    const iconLabel = matchIconLabel(tag, fileNames)
    if (iconLabel) {
      return renderIcon
        ? renderIcon(iconNameFromLabel(iconLabel), canvasFileId(tag))
        : iconMarker(iconLabel)
    }

    const wasDecorative =
      DATA_DECORATIVE_RE.test(tag) || ROLE_PRESENTATION_RE.test(tag) || ARIA_HIDDEN_RE.test(tag)

    let out = tag
      .replace(DATA_DECORATIVE_RE, '')
      .replace(ROLE_PRESENTATION_RE, '')
      .replace(ARIA_HIDDEN_RE, '')

    // Empty alt is the other half of the decorative marking, and on its own it is enough
    // for an importer to treat the image as skippable. Naming why it is empty is also
    // useful to the reviewer, who is often assessing the course's accessibility.
    const altMatch = ALT_RE.exec(out)
    const altText = (altMatch?.[1] ?? altMatch?.[2] ?? altMatch?.[3] ?? '').trim()
    if (!altText) {
      const alt = ` alt="${
        wasDecorative ? 'Image (marked decorative in Canvas)' : 'Image (no alt text in Canvas)'
      }"`
      out = altMatch ? out.replace(ALT_RE, alt) : out.replace(/^<img\b/i, `<img${alt}`)
    }

    if (baseUrl) {
      out = out.replace(SRC_RE, (whole, doubleQuoted?: string, singleQuoted?: string) => {
        const src = doubleQuoted ?? singleQuoted ?? ''
        // A single leading slash only. `//host/path` and `/\host/path` both resolve to a
        // foreign origin, and rewriting one would turn a src that fails harmlessly in a
        // file:// document into a working request to whatever host the author named.
        if (!/^\/[^/\\]/.test(src)) return whole
        try {
          // Prefixed rather than run through escapeHtml: the captured text came out of an
          // HTML attribute and is already escaped, so escaping it again turned `&amp;` into
          // `&amp;amp;` and corrupted every Canvas URL carrying more than one query
          // parameter — which is all of the ones with a `verifier` token.
          return ` src="${new URL(baseUrl).origin}${src}"`
        } catch {
          return whole
        }
      })
    }

    return out
  })
}

/**
 * ─── Canvas links ──────────────────────────────────────────────────────────────
 */

// Quote-aware like IMG_TAG_RE, and bounded by the same size guard, for the same reason.
export const ANCHOR_RE = /<a\b((?:[^>"']|"[^"]*"|'[^']*')*)>([\s\S]*?)<\/a\s*>/gi
export const HREF_RE = /\shref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>"']*))/i
// The RCE stamps every course link it inserts with the API object it resolves to — File,
// Page, Discussion, Assignment, Quiz, Module — so the stamp alone says "this is Canvas",
// whatever the href happens to look like.
export const API_RETURNTYPE_RE = /\sdata-api-returntype\s*=/i

/**
 * True when `href` points back into Canvas: a course-relative path, or an absolute URL on
 * the course's own host or on any Instructure-hosted Canvas (a reference course sometimes
 * links into an older course on the institution's other Canvas instance; that link opens on
 * Canvas just the same, and fails for QA just the same).
 */
export function isCanvasHref(href: string, baseUrl?: string): boolean {
  const raw = href.replace(/&amp;/g, '&').trim()
  // A single leading slash: `//host/path` is a foreign origin, not a course-relative path.
  if (/^\/[^/\\]/.test(raw)) return true
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    return false
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return false
  const host = url.hostname.toLowerCase()
  if (host.endsWith('.instructure.com')) return true
  if (!baseUrl) return false
  try {
    return host === new URL(baseUrl).hostname.toLowerCase()
  } catch {
    return false
  }
}

/**
 * True for a link drawn as a button — the home page's "Instructor Information / Course
 * Resources / Course Questions" row. Those are part of the template, always point at the
 * course's own pages, and are rebuilt with the course rather than re-pointed by hand, so
 * they are not the kind of link the highlight exists to flag. Recognised by Canvas' own
 * button classes or by the anchor painting its own background, which body-text links never
 * do.
 */
export function isButton(attrs: string): boolean {
  const tag = `<a${attrs}>`
  if (hasClass(tag, 'Button') || hasClass(tag, 'btn')) return true
  return background(styleOf(tag)).trim() !== ''
}

/**
 * Wrap the text of every link back into Canvas in the cyan highlight. The highlight is a
 * span inside the anchor rather than a style on the anchor itself, because a text run's
 * background is what the Google Docs importer reads; it does not carry an <a>'s own style
 * across. The anchor and its href are left exactly as they were.
 */
export function highlightCanvasLinks(html: string, baseUrl?: string): string {
  if (html.length > MAX_SCANNED_BODY_BYTES) return html
  return html.replace(ANCHOR_RE, (whole, attrs: string, inner: string) => {
    const m = HREF_RE.exec(attrs)
    const href = m?.[1] ?? m?.[2] ?? m?.[3]
    const onCanvas = (href !== undefined && isCanvasHref(href, baseUrl)) || API_RETURNTYPE_RE.test(attrs)
    if (!onCanvas || isButton(attrs)) return whole
    return `<a${attrs}><span style="background-color:${CANVAS_LINK_HIGHLIGHT};">${inner}</span></a>`
  })
}

/**
 * Stylized-HTML marker — Arial 11pt bold red, in square brackets, matching the icon markers
 * and the (H1)…(H6) level tags. No grey chip: that highlight is the Canvas tool cue and QA
 * reads it as one, so giving it to a second kind of label would dilute it.
 *
 * Block markers are their own zero-margin paragraph above the element they name. Inline ones
 * get a trailing space, for the same reason `iconMarker` does — they butt up against text.
 */
function styledHtmlMarker(label: string, inline: boolean): string {
  const span =
    `<span style="font-family:${FONT};font-size:11pt;font-weight:bold;color:${RED};">` +
    `[${escapeHtml(label)}]</span>`
  return inline ? `${span} ` : `<p style="${NO_INDENT}margin-top:0;margin-bottom:0;">${span}</p>`
}

/**
 * The Special Formatting Build Notes: each tag in the same Arial 11pt bold red as the other
 * markers, and the dashed line that closes a note in bold black, as the template draws it. The
 * Bold Blue Line has no tag: it is the dashed line alone, in bold blue.
 */
export const BUILD_NOTE_DASHES = '-'.repeat(66)
/** The Bold Blue Line's dashes: pure blue, as the reviewers asked. */
export const BOLD_BLUE_LINE = '#0000ff'
const BUILD_NOTE_STYLE: BuildNoteRenderer = {
  tag: (text) =>
    `<span style="font-family:${FONT};font-size:11pt;font-weight:bold;color:${RED};">[${escapeHtml(text)}]</span>`,
  rule: () =>
    `<p style="${NO_INDENT}margin-top:0;margin-bottom:0;">` +
    `<span style="font-family:${FONT};font-size:11pt;font-weight:bold;color:${BLACK};">${BUILD_NOTE_DASHES}</span></p>`,
  blueRule: () =>
    `<p style="${NO_INDENT}margin-top:0;margin-bottom:0;">` +
    `<span style="font-family:${FONT};font-size:11pt;font-weight:bold;color:${BOLD_BLUE_LINE};">${BUILD_NOTE_DASHES}</span></p>`,
  paragraph: (inner) => `<p style="${BODY_RUN}${NO_INDENT}margin-top:0;margin-bottom:0;">${inner}</p>`,
}

/**
 * Convert heading tags inside a Canvas HTML body to Blueprint style: an 11pt Arial
 * paragraph whose text is bold black, followed by a bold red "(H1)…(H6)" level tag, and
 * name each piece of stylized HTML with a red bold marker of its own.
 * The rest of the body is Canvas-authored HTML and passes through unchanged — including
 * <hr> dividers, which authors insert deliberately via the Rich Content Editor. Only the
 * rules that collide with a due-date header are removed; see `stripEdgeRules`.
 *
 * The three passes are ordered. Images first, so that the stylized-HTML pass sees only the
 * <img> tags that survived — a Blueprint icon has already become text by then and cannot
 * pick up a stray [Float Left] on its way out. Stylized HTML second, before the headings
 * become <p> elements of this module's own making: the paragraph signature keys on a blue
 * background, and running it over generated markup means auditing generated markup against
 * it forever.
 *
 * `baseUrl` is the Canvas host, used to resolve host-relative image sources. Omitting it
 * only means those images keep the src Canvas gave them. `fileNames` maps Canvas file ids
 * to their display names, which is how icons are recognised; without it only images whose
 * name is visible in the tag can be matched.
 */
/**
 * One pattern per heading level, h1 first.
 *
 * The opening tag is matched quote-aware, the same way OPEN_TAG_RE is in styledHtml, rather
 * than with `[^>]*`. `[^>]*` stops at the first `>` in the source text, including one inside
 * an attribute value — so `<h2 title="a > b">Heading</h2>` matched only as far as that inner
 * `>`, and the remainder of the attribute, `b">`, was carried into the paragraph as visible
 * body text. Course authors put `>` in title and aria-label attributes routinely.
 *
 * `\b` after the level stops `<h1` matching `<h1foo>`. The closing tag allows trailing
 * whitespace: `</h2 >` is valid HTML and previously matched nothing at all, so that heading
 * kept its tags and never became a paragraph.
 *
 * Built once at module scope: a course body runs six passes and formatCanvasBody is called
 * per item. `String.replace` resets lastIndex on a global regex, so sharing them is safe.
 */
const HEADING_RE = Array.from({ length: 6 }, (_, i) => {
  const level = i + 1
  return new RegExp(`<h${level}\\b(?:[^>"']|"[^"]*"|'[^']*')*>([\\s\\S]*?)</h${level}\\s*>`, 'gi')
})

const OL_OPEN_RE = /<ol\b((?:[^>"']|"[^"]*"|'[^']*')*)>/gi
const OL_TYPE_CSS: Record<string, string> = { a: 'lower-alpha', A: 'upper-alpha', i: 'lower-roman', I: 'upper-roman' }

/**
 * Lettered and Roman numeral lists carry no build note: the Doc shows their numbering instead.
 * Canvas often picks it with `type="a"`; this writes the same choice as CSS, which the importer
 * reads, so the numbering survives even where the attribute alone would not.
 */
export function listTypeAsCss(html: string): string {
  if (html.length > MAX_SCANNED_BODY_BYTES) return html
  return html.replace(OL_OPEN_RE, (m, attrs: string) => {
    const type = /\stype\s*=\s*["']?([aAiI])["'\s]/.exec(`${attrs} `)?.[1]
    if (!type || /list-style(?:-type)?\s*:/i.test(attrs)) return m
    const css = `list-style-type:${OL_TYPE_CSS[type]};`
    const style = /\sstyle\s*=\s*(["'])/i.exec(attrs)
    if (!style) return `<ol${attrs} style="${css}">`
    const at = style.index + style[0].length
    return `<ol${attrs.slice(0, at)}${css}${attrs.slice(at)}>`
  })
}

const TRAILING_BREAKS_RE = /((?:<br\s*\/?>\s*){2,})((?:<\/(?:span|strong|em|b|i|u|font)\s*>\s*)*)<\/p\s*>/gi

/**
 * Line breaks at the very end of a paragraph. Canvas shows `text<br><br></p>` with a blank line
 * after the text, but Google's importer drops breaks at a paragraph's end, so the next heading
 * sits flush against it. Each break past the first becomes an empty paragraph, the blank line
 * Canvas shows.
 */
export function trailingBreaksAsBlankLines(html: string): string {
  if (html.length > MAX_SCANNED_BODY_BYTES) return html
  return html.replace(TRAILING_BREAKS_RE, (_m, breaks: string, closers: string) => {
    const blanks = (breaks.match(/<br/gi) ?? []).length - 1
    return `${closers}</p>` + `<p style="${BODY_RUN}${NO_INDENT}margin-top:0;margin-bottom:0;">&nbsp;</p>`.repeat(blanks)
  })
}

export function formatCanvasBody(
  html: string | null | undefined,
  baseUrl?: string,
  fileNames?: Map<string, string>,
): string {
  if (!html) {
    return '<p style="color:purple;font-weight:bold;">This item had no text — it may be unparseable by the API or empty by design. Please check manually.</p>'
  }
  // Embedded players first: Google's import drops <iframe>, <video> and <audio> without a trace.
  const withEmbeds = replaceEmbeddedMedia(html, {
    baseUrl,
    renderLabel: (text) =>
      `<span style="font-family:${FONT};font-size:11pt;font-weight:bold;color:${RED};">${escapeHtml(text)}:</span>`,
  })
  let out = annotateStyledHtml(
    writeBuildNotes(
      highlightBrokenLinks(highlightCanvasLinks(normalizeCanvasImages(unlinkBareEmails(trailingBreaksAsBlankLines(listTypeAsCss(withEmbeds))), baseUrl, fileNames), baseUrl)),
      BUILD_NOTE_STYLE,
    ),
    styledHtmlMarker,
  )
  // Same ceiling, same reason as the passes above: the quote-aware alternation scans to
  // end-of-string from every `<hN` when no closing `>` follows, and six passes over 176KB of
  // unterminated heading tags measured 3.4s. Over the limit the body still comes through in
  // full — its headings just keep their own tags instead of becoming marked paragraphs.
  if (out.length <= MAX_SCANNED_BODY_BYTES) {
    for (let level = 1; level <= 6; level++) {
      out = out.replace(
        HEADING_RE[level - 1],
        (_m, inner) =>
          `<p style="${BODY_RUN}${NO_INDENT}">` +
          `<span style="${BODY_RUN}font-weight:bold;">${inner}</span>` +
          `<span style="font-family:${FONT};font-size:11pt;font-weight:bold;color:${RED};"> (H${level})</span>` +
          '</p>',
      )
    }
  }
  return out
}

/**
 * Remove <hr> rules from the very start or very end of a body — and only there.
 *
 * Canvas page and assignment templates commonly open or close a body with a divider.
 * Google Docs imports each one as a thin grey rule, and where such a divider sits directly
 * against a due-date header it prints immediately beside the blue Blueprint rules, which is
 * the cue QA reads. Dividers anywhere inside a body are author-inserted structure and are
 * left alone; the caller applies this only to the bodies bracketing a due header.
 *
 * Empty paragraphs are allowed to sit between the rule and the edge (editors leave them
 * behind) and are preserved, so only the rule itself disappears and spacing is unchanged.
 */
const RULE_SRC = '<hr\\b[^>]*>(?:\\s*</hr>)?'
const EMPTY_P_SRC = '<p[^>]*>(?:\\s|&nbsp;|<br\\s*/?>)*</p>'
const EDGE_RUN_SRC = `(?:\\s*(?:${RULE_SRC}|${EMPTY_P_SRC}))+`
const LEADING_RUN_RE = new RegExp(`^${EDGE_RUN_SRC}`, 'i')
// Trailing `\s*` so a newline after the final rule does not hide it from the `$` anchor.
const TRAILING_RUN_RE = new RegExp(`${EDGE_RUN_SRC}\\s*$`, 'i')
const RULE_RE = new RegExp(RULE_SRC, 'gi')

export function stripEdgeRules(html: string, edge: 'leading' | 'trailing'): string {
  const re = edge === 'leading' ? LEADING_RUN_RE : TRAILING_RUN_RE
  return html.replace(re, (run) => run.replace(RULE_RE, ''))
}
