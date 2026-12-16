/**
 * Turning the Canvas tool name on each tool line into a dropdown chip.
 *
 * The Blueprint template marks each Canvas item with a line such as "Page; Link to settings tab",
 * where the tool name is a dropdown chip (bold red, choosing from the list of Canvas tools). The
 * HTML import can only produce plain red text, so after the document exists this pass swaps each
 * tool name for the chip, with the matching tool selected. The rest of the line is left alone.
 *
 * The list, its order, its title and the option colours are copied from the template file, so a
 * chip made here behaves like one made by hand. A tool that is not in the template's list (a file,
 * an external link) is left as the plain red text it already is, rather than being added to a list
 * that other tools read.
 *
 * The Blueprint icons work the same way: each "[Reading Icon]" red marker in the text becomes a chip
 * from the template's 15-icon list. They sit inside a line rather than being the whole line, so
 * they are found anywhere in a paragraph.
 *
 * Pure: it reads the document's JSON and returns the requests to send. The one function that talks
 * to Google lives in googleDocs.ts.
 */

const GREY_A = { red: 0.9098, green: 0.9176, blue: 0.9294 }
const GREY_B = { red: 0.902, green: 0.902, blue: 0.902 }
const RED = { red: 0.752941 } // #c00000: 6.6:1 on white, 5.2:1 on the chips' grey (#ff0000 was 3.3:1 on grey)
const DEEP_BLUE = { red: 0, green: 0.2, blue: 0.627451 }

export interface ToolOption {
  name: string
  optionId: string
  background: Record<string, number>
  /** Null is the template's plain black, used for the "Select Tool" placeholder. */
  red: boolean
}

/** The template's "Tool/Page" list, in its order. */
export const TOOL_OPTIONS: ToolOption[] = [
  { name: 'Select Tool', optionId: 'dropdownItem.ts-select', background: GREY_A, red: false },
  { name: 'Assignment', optionId: 'dropdownItem.ts-assign', background: GREY_A, red: true },
  { name: 'Assignment (Not Graded)', optionId: 'dropdownItem.ts-assign-ng', background: GREY_A, red: true },
  { name: 'Discussion', optionId: 'dropdownItem.ts-discuss', background: GREY_B, red: true },
  { name: 'Page', optionId: 'dropdownItem.ts-page', background: GREY_B, red: true },
  { name: 'Quiz (Classic)', optionId: 'dropdownItem.ts-quiz-cl', background: GREY_A, red: true },
  { name: 'Quiz (New)', optionId: 'dropdownItem.ts-quiz-new', background: GREY_A, red: true },
]

/** The template's "Icons" list, in its order (16 icons). Each is shown with its brackets, "[Reading Icon]", as in the template. Option ids are made here: the colour is plain red text on white. */
export const ICON_NAMES = [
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
] as const

export const ICON_OPTIONS = ICON_NAMES.map((name) => ({
  name: name as string,
  optionId: `dropdownItem.ic-${name.toLowerCase().replace(/[^a-z]/g, '')}`.slice(0, 26),
}))

export const ICON_DEFINITION_ID = 'kix.canvasicon'
export const ICON_DEFINITION_TITLE = 'Icons'

export const TOOL_DEFINITION_ID = 'kix.canvastool'
export const TOOL_DEFINITION_TITLE = 'Tool/Page'

/**
 * The Blueprint's "Text Header Display" list, the chip at the end of each due-by header. Copied
 * from the template, in its order. The extraction picks the second or the fourth: everything it
 * finds is already built, so "Do not build in Canvas" is only ever chosen by a person.
 */
export const HEADER_OPTIONS = [
  { name: 'Display header as:', optionId: 'dropdownItem.hd-display', red: false },
  { name: 'Text Header in Canvas', optionId: 'dropdownItem.hd-text', red: true },
  { name: 'Do not build in Canvas', optionId: 'dropdownItem.hd-nobuild', red: true },
  { name: 'Unpublished Text Header in Canvas', optionId: 'dropdownItem.hd-unpub', red: true },
] as const
export const HEADER_DEFINITION_ID = 'kix.headerdisplay'
export const HEADER_DEFINITION_TITLE = 'Text Header Display'
/** The template's chip: 11pt italic. Its colour is the chosen option's: red (or black) on light grey, as in the template's list. */
const HEADER_CHIP_STYLE = {
  textStyle: {
    italic: true,
    bold: false,
    fontSize: { magnitude: 11, unit: 'PT' },
  },
  fields: 'italic,bold,fontSize',
}
/**
 * The Blueprint's "Select Day" list, the chip after "Due by" in each due header. The extraction
 * picks the day the Canvas header names; "Select Day" is the template's unset choice.
 */
export const DAY_OPTIONS = ['Select Day', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'].map((name) => ({
  name,
  optionId: `dropdownItem.dy-${name.toLowerCase().replace(/[^a-z]/g, '').slice(0, 10)}`,
}))
export const DAY_DEFINITION_ID = 'kix.dueday'
export const DAY_DEFINITION_TITLE = 'Due Days'
/** The template's day chip: bold 15pt, as big as the header around it. */
const DAY_CHIP_STYLE = {
  textStyle: { bold: true, fontSize: { magnitude: 15, unit: 'PT' } },
  fields: 'bold,fontSize',
}
const WEEKDAY_RE = /\b(Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)\b/gi
const DUE_BY_RE = /^[^\p{L}\p{N}]*due\s+by\s+/iu

/** "[Text Header in Canvas]" at the end of a due header, with the space before it. */
const HEADER_MARKER_RE = / ?\[((?:Unpublished )?Text Header in Canvas)\]\s*$/

/** The tool names a line may start with, longest first so "Assignment (Not Graded)" beats "Assignment". */
const NAMES = TOOL_OPTIONS.filter((o) => o.name !== 'Select Tool')
  .map((o) => o.name)
  .sort((a, b) => b.length - a.length)

// The semicolon (or the black circle older extractions used), with whatever spaces the import left around it.
// After it, the template's "Link to settings tab", or the Linked extraction's link to the item's own
// tab, "Module 1 Quiz Settings Tab" (with a letter, "… Settings Tab A", when a module has several).
const LINE_RE = new RegExp(
  `^(${NAMES.map((n) => n.replace(/[()]/g, '\\$&')).join('|')})\\s*[;⏺]\\s*(?:Link to (?:.+ )?settings tab|.+ Settings Tab(?: [A-Z])?)\\s*$`,
)

const ICON_RE = new RegExp(`\\[(${ICON_NAMES.map((n) => n.replace(/[()]/g, '\\$&')).join('|')}) Icon\\]`, 'g')

export interface ChipElement {
  startIndex?: number
  endIndex?: number
  paragraph?: {
    paragraphStyle?: { namedStyleType?: string }
    elements?: Array<{
      startIndex?: number
      textRun?: { content?: string; textStyle?: { bold?: boolean; foregroundColor?: { color?: { rgbColor?: { red?: number; green?: number; blue?: number } } } } }
    }>
  }
}

/** A tool name that stands alone on its line, with no "Link to settings tab" after it. */
const BARE_TOOL = 'Page'

/** Bold and the template's pure red: what a tool line is drawn in, which is how a lone "Page" is told from the word in a sentence. */
function isRedBold(run: { textStyle?: { bold?: boolean; foregroundColor?: { color?: { rgbColor?: { red?: number; green?: number; blue?: number } } } } } | undefined): boolean {
  const c = run?.textStyle?.foregroundColor?.color?.rgbColor
  return run?.textStyle?.bold === true && (c?.red ?? 0) >= 0.99 && (c?.green ?? 0) < 0.1 && (c?.blue ?? 0) < 0.1
}

export function definitionRequest(): Record<string, unknown> {
  return {
    createDropdownDefinition: {
      dropdownDefinition: {
        dropdownDefinitionId: TOOL_DEFINITION_ID,
        dropdownDefinitionProperties: {
          title: TOOL_DEFINITION_TITLE,
          options: TOOL_OPTIONS.map((o) => ({
            optionId: o.optionId,
            displayValue: o.name,
            textStyle: {
              backgroundColor: { color: { rgbColor: o.background } },
              ...(o.red ? { foregroundColor: { color: { rgbColor: RED } } } : {}),
            },
          })),
        },
      },
    },
  }
}

export function iconDefinitionRequest(): Record<string, unknown> {
  return {
    createDropdownDefinition: {
      dropdownDefinition: {
        dropdownDefinitionId: ICON_DEFINITION_ID,
        dropdownDefinitionProperties: {
          title: ICON_DEFINITION_TITLE,
          options: ICON_OPTIONS.map((o) => ({
            optionId: o.optionId,
            displayValue: `[${o.name} Icon]`,
            textStyle: {
              backgroundColor: { color: { rgbColor: { red: 1, green: 1, blue: 1 } } },
              foregroundColor: { color: { rgbColor: RED } },
            },
          })),
        },
      },
    },
  }
}

export function dayDefinitionRequest(): Record<string, unknown> {
  return {
    createDropdownDefinition: {
      dropdownDefinition: {
        dropdownDefinitionId: DAY_DEFINITION_ID,
        dropdownDefinitionProperties: {
          title: DAY_DEFINITION_TITLE,
          options: DAY_OPTIONS.map((o, i) => ({
            optionId: o.optionId,
            displayValue: o.name,
            textStyle: {
              // As in the template: "Select Day" black on light grey, each day dark blue on white.
              backgroundColor: { color: { rgbColor: i === 0 ? GREY_A : { red: 1, green: 1, blue: 1 } } },
              ...(i > 0 ? { foregroundColor: { color: { rgbColor: DEEP_BLUE } } } : {}),
            },
          })),
        },
      },
    },
  }
}

export function headerDefinitionRequest(): Record<string, unknown> {
  return {
    createDropdownDefinition: {
      dropdownDefinition: {
        dropdownDefinitionId: HEADER_DEFINITION_ID,
        dropdownDefinitionProperties: {
          title: HEADER_DEFINITION_TITLE,
          options: HEADER_OPTIONS.map((o) => ({
            optionId: o.optionId,
            displayValue: o.name,
            textStyle: {
              backgroundColor: { color: { rgbColor: GREY_A } },
              ...(o.red ? { foregroundColor: { color: { rgbColor: RED } } } : {}),
            },
          })),
        },
      },
    },
  }
}

interface Edit {
  start: number
  length: number
  definitionId: string
  optionId: string
  /** Text put in front of the chip (the template's two tabs before the header chip). */
  prefix?: string
  /** How the chip looks; bold red when not given. */
  style?: { textStyle: Record<string, unknown>; fields: string }
}

/** The paragraph's text, and a way to turn a position in it into a position in the document. */
function paragraphText(el: ChipElement): { text: string; docIndex: (textPos: number) => number } {
  const segments: Array<{ docStart: number; textStart: number; length: number }> = []
  let text = ''
  let next = el.startIndex ?? 0
  for (const e of el.paragraph?.elements ?? []) {
    const content = e.textRun?.content
    if (content === undefined) {
      next = (e.startIndex ?? next) + 1
      continue
    }
    const docStart = e.startIndex ?? next
    segments.push({ docStart, textStart: text.length, length: content.length })
    text += content
    next = docStart + content.length
  }
  const docIndex = (textPos: number): number => {
    const seg = segments.find((g) => textPos >= g.textStart && textPos < g.textStart + g.length)
    return seg ? seg.docStart + (textPos - seg.textStart) : -1
  }
  return { text, docIndex }
}

/** The "Display header as:" marker at the end of a due header, as a chip edit. */
function headerEdit(el: ChipElement): Edit | null {
  if (el.paragraph?.paragraphStyle?.namedStyleType !== 'HEADING_3') return null
  const { text, docIndex } = paragraphText(el)
  const m = HEADER_MARKER_RE.exec(text.replace(/\n$/, ''))
  if (!m) return null
  const start = docIndex(m.index)
  const end = docIndex(m.index + m[0].trimEnd().length - 1)
  if (start < 0 || end !== start + m[0].trimEnd().length - 1) return null
  const option = HEADER_OPTIONS.find((o) => o.name === m[1])
  if (!option) return null
  return {
    start,
    length: m[0].trimEnd().length,
    definitionId: HEADER_DEFINITION_ID,
    optionId: option.optionId,
    prefix: '\t\t',
    style: HEADER_CHIP_STYLE,
  }
}

/** The display marker the extraction writes at the end of a module text header. */
const CANVAS_HEADER_MARK_RE = /\[(?:Unpublished )?Text Header in Canvas\]$/

/**
 * The day in a due header ("Due by Tuesday at 11:59 p.m. …"), as a chip edit. Only when the header
 * starts "Due by" and names exactly one weekday: "Due by Wednesday and Sunday" or "Due by end of
 * Week 2" stay as Canvas wrote them. The rest of the wording is left alone.
 */
function dayEdit(el: ChipElement): Edit | null {
  if (el.paragraph?.paragraphStyle?.namedStyleType !== 'HEADING_3') return null
  const { text, docIndex } = paragraphText(el)
  // Only module text headers, which end with their display marker. A "Due by Friday" heading in a
  // page's own text is the page's wording, not a header to edit.
  if (!CANVAS_HEADER_MARK_RE.test(text.trimEnd())) return null
  const lead = DUE_BY_RE.exec(text)
  if (!lead) return null
  const days = [...text.replace(/\[[^\]]*\]\s*$/, '').matchAll(WEEKDAY_RE)]
  if (days.length !== 1 || days[0].index !== lead[0].length) return null
  const word = days[0][1]
  const option = DAY_OPTIONS.find((o) => o.name.toLowerCase() === word.toLowerCase())
  if (!option) return null
  const start = docIndex(days[0].index)
  if (start < 0 || docIndex(days[0].index + word.length - 1) !== start + word.length - 1) return null
  return { start, length: word.length, definitionId: DAY_DEFINITION_ID, optionId: option.optionId, style: DAY_CHIP_STYLE }
}

/** Every "[Name Icon]" in the paragraph, with its position in the document. */
function iconEdits(el: ChipElement): Edit[] {
  const segments: Array<{ docStart: number; textStart: number; length: number }> = []
  let text = ''
  let next = el.startIndex ?? 0
  for (const e of el.paragraph?.elements ?? []) {
    const content = e.textRun?.content
    if (content === undefined) {
      // A picture or other object takes one position and has no text.
      next = (e.startIndex ?? next) + 1
      continue
    }
    const docStart = e.startIndex ?? next
    segments.push({ docStart, textStart: text.length, length: content.length })
    text += content
    next = docStart + content.length
  }
  const docIndex = (textPos: number): number => {
    const seg = segments.find((g) => textPos >= g.textStart && textPos < g.textStart + g.length)
    return seg ? seg.docStart + (textPos - seg.textStart) : -1
  }
  const edits: Edit[] = []
  for (const m of text.matchAll(ICON_RE)) {
    const from = m.index as number
    const start = docIndex(from)
    const end = docIndex(from + m[0].length - 1)
    // Skip a marker split by a picture or another object: its positions are not one run.
    if (start < 0 || end !== start + m[0].length - 1) continue
    const option = ICON_OPTIONS.find((o) => o.name === m[1])
    if (option) edits.push({ start, length: m[0].length, definitionId: ICON_DEFINITION_ID, optionId: option.optionId })
  }
  return edits
}

/**
 * The requests that put the chips in: the definitions first, then, last position first so no
 * earlier index moves, delete the text, insert the chip, and make the chip bold red as in the
 * template. Covers the tool-name chips and the icon chips. Returns the number of chips and an
 * empty list when there are none.
 */
export function planToolChips(content: ChipElement[]): { requests: Array<Record<string, unknown>>; chips: number } {
  const edits: Edit[] = []
  for (const el of content) {
    if (!el.paragraph?.elements || el.startIndex === undefined) continue
    const text = el.paragraph.elements.map((e) => e.textRun?.content ?? '').join('')
    const m = LINE_RE.exec(text.replace(/\n$/, ''))
    if (m) {
      const option = TOOL_OPTIONS.find((o) => o.name === m[1]) as ToolOption
      edits.push({ start: el.startIndex, length: m[1].length, definitionId: TOOL_DEFINITION_ID, optionId: option.optionId })
    } else if (text.trim() === BARE_TOOL) {
      // A Page line is just the name. It is only a tool line when it is drawn like one.
      const firstText = el.paragraph.elements.find((e) => e.textRun?.content !== undefined && e.textRun.content.trim() !== '')
      if (firstText && isRedBold(firstText.textRun)) {
        const option = TOOL_OPTIONS.find((o) => o.name === BARE_TOOL) as ToolOption
        edits.push({ start: firstText.startIndex ?? el.startIndex, length: BARE_TOOL.length, definitionId: TOOL_DEFINITION_ID, optionId: option.optionId })
      }
    }
    edits.push(...iconEdits(el))
    const header = headerEdit(el)
    if (header) edits.push(header)
    const day = dayEdit(el)
    if (day) edits.push(day)
  }
  if (edits.length === 0) return { requests: [], chips: 0 }

  const requests: Array<Record<string, unknown>> = []
  if (edits.some((e) => e.definitionId === TOOL_DEFINITION_ID)) requests.push(definitionRequest())
  if (edits.some((e) => e.definitionId === ICON_DEFINITION_ID)) requests.push(iconDefinitionRequest())
  if (edits.some((e) => e.definitionId === HEADER_DEFINITION_ID)) requests.push(headerDefinitionRequest())
  if (edits.some((e) => e.definitionId === DAY_DEFINITION_ID)) requests.push(dayDefinitionRequest())
  for (const { start, length, definitionId, optionId, prefix, style } of edits.sort((a, b) => b.start - a.start)) {
    const look = style ?? { textStyle: { bold: true, foregroundColor: { color: { rgbColor: RED } } }, fields: 'bold,foregroundColor' }
    requests.push(
      { deleteContentRange: { range: { startIndex: start, endIndex: start + length } } },
      { insertDropdown: { location: { index: start }, dropdownDefinitionId: definitionId, selectedOptionId: optionId } },
      { updateTextStyle: { range: { startIndex: start, endIndex: start + 1 }, ...look } },
    )
    // Inserted in front of the chip, so the chip moves along and nothing earlier shifts.
    if (prefix) requests.push({ insertText: { location: { index: start }, text: prefix } })
  }
  return { requests, chips: edits.length }
}
