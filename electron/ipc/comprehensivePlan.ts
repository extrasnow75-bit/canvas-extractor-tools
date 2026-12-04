/**
 * Planning for the comprehensive extraction's settings tabs: which items can share a tab, what
 * the proposed tabs are called, which items nearly match a tab, and how a group of items becomes
 * one tab.
 *
 * Pure: no Canvas or Google calls, so it can be tested on its own. comprehensiveExport.ts does the
 * fetching and writing.
 *
 * A shared tab follows the layout QA already uses by hand (the CS 321 "Project Checkpoints" tab):
 * a row that is the same for every item shows one value, and a row that differs lists each value
 * with the items that have it ("Lab Report 1, Lab Report 2: Individual / Lab Report 3: Team").
 */
import type { SettingsTab } from './settingsExport'
import { heading, safeTabTitle } from './settingsExport'
import { cellValue } from './sheetsLayout'
import { prefixFor, TAB_NAME_LIMIT, withoutPrefix } from '../../shared/linkedTabs'
import type { TemplateRow } from './settingsTemplates'

/**
 * Rows that describe the item rather than how it is set up. They never stop items sharing a tab,
 * and on a shared tab they list each item's own value.
 */
export const PER_ITEM_KEYS: ReadonlySet<string> = new Set([
  'Points',
  'Score',
  'Points Possible',
  'link_to_rubric',
  'quiz_questions',
  'finalized',
  'reply_finalized',
])

export { KIND_COLOR, TAB_NAME_LIMIT } from '../../shared/linkedTabs'

/**
 * A tab name (without its type letters) that no other tab of the same type has. The letters keep
 * an assignment and a discussion with the same name apart; two of the same type are numbered.
 * Records the Sheet name, letters included, in `used`.
 */
export function uniqueTabName(kind: string, name: string, used: Set<string>): string {
  const base = name.replace(/\s+/g, ' ').trim()
  const prefix = prefixFor(kind).toLowerCase()
  // safeTabTitle cleans the name, cuts it to length and numbers it against the names this type
  // already has; the letters are added back when the name is recorded.
  const scoped = new Set([...used].filter((u) => u.startsWith(prefix)).map((u) => u.slice(prefix.length)))
  const title = safeTabTitle(base, scoped, TAB_NAME_LIMIT)
  used.add(`${prefix}${title.toLowerCase()}`)
  return title
}

/** How many settings may differ before an item stops counting as a near match. */
export const NEAR_MATCH_LIMIT = 2

export interface PlanItem {
  key: string
  label: string
  /** The template kind: 'Assignment', 'Discussion', 'Classic Quiz', 'New Quiz' or 'Course Settings'. */
  kind: string
}

export interface PlanTab {
  id: string
  kind: string
  name: string
  itemKeys: string[]
}

export interface Difference {
  label: string
  here: string
  there: string
}

export interface NearMatch {
  itemKey: string
  /** The shared tab this item is close to. */
  tabId: string
  diffs: Difference[]
}

export interface Plan {
  items: PlanItem[]
  tabs: PlanTab[]
  near: NearMatch[]
}

/** The key the plan uses for a tab's item: its picker key, or a stand-in for a tab with no source. */
export function itemKeyOf(tab: SettingsTab, index: number): string {
  return tab.source?.key ?? `tab-${index}`
}

function labelOf(tab: SettingsTab): string {
  return tab.source?.label ?? tab.title
}

/** A cell value as a person would read it. */
export function display(v: boolean | string): string {
  if (v === true) return 'Yes'
  if (v === false) return 'No'
  return v
}

/**
 * The rows that decide whether two items can share a tab: the dropdowns and tick boxes. A typed
 * value (points, assignment group, number of attempts) never keeps items apart; on a shared tab
 * it lists each item's own value instead.
 */
function comparedRows(tab: SettingsTab): TemplateRow[] {
  return tab.template.rows.filter(
    (r) => (r.kind === 'checkbox' || r.kind === 'dropdown') && !r.fixed && !PER_ITEM_KEYS.has(r.key),
  )
}

/** Two tabs share a fingerprint exactly when every compared row reads the same. */
export function fingerprint(tab: SettingsTab): string {
  return `${tab.template.kind}|${JSON.stringify(comparedRows(tab).map((r) => cellValue(r, tab.values)))}`
}

/** The compared rows on which two tabs of the same kind differ. */
export function differences(a: SettingsTab, b: SettingsTab): Difference[] {
  if (a.template.kind !== b.template.kind) return []
  const out: Difference[] = []
  const compared = new Set(comparedRows(a))
  // A value cell with no label of its own (the minutes under "Time Limit") is named after the
  // labelled row above it, so the person reads "Time Limit (details)", not an internal key.
  let lastLabel = ''
  for (const row of a.template.rows) {
    const label = row.label.trim()
    if (label) lastLabel = label
    if (!compared.has(row)) continue
    const here = cellValue(row, a.values)
    const there = cellValue(row, b.values)
    if (here !== there) {
      out.push({ label: label || (lastLabel ? `${lastLabel} (details)` : row.key), here: display(here), there: display(there) })
    }
  }
  return out
}

const HAS_LETTER = /\p{L}/u

/** A plural that reads naturally for the names course items usually have. */
export function plural(word: string): string {
  if (/quiz$/i.test(word)) return `${word}zes`
  if (/(ss|x|ch|sh)$/i.test(word)) return `${word}es`
  if (/s$/i.test(word)) return word
  if (/[^aeiou]y$/i.test(word)) return `${word.slice(0, -1)}ies`
  return `${word}s`
}

/** Small words that make a poor start or end for a group name. */
const EDGE_WORDS = new Set(['a', 'an', 'and', 'the', 'of', 'for', 'to', 'in', 'on', 'with', 'or'])

/** The words two titles share, in order, wherever they appear (longest common subsequence). */
function sharedWords(a: string[], b: string[]): string[] {
  const key = (w: string) => w.toLowerCase()
  const len: number[][] = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0))
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      len[i][j] = key(a[i]) === key(b[j]) ? len[i + 1][j + 1] + 1 : Math.max(len[i + 1][j], len[i][j + 1])
    }
  }
  const out: string[] = []
  let i = 0
  let j = 0
  while (i < a.length && j < b.length) {
    if (key(a[i]) === key(b[j])) {
      out.push(a[i])
      i++
      j++
    } else if (len[i + 1][j] >= len[i][j + 1]) i++
    else j++
  }
  return out
}

/**
 * A name for a group of items, from the words all their titles share, in order, wherever they
 * appear. Numbers and punctuation are left out. "Module 1 Quiz" … "Module 7 Quiz" gives "Module
 * Quizzes"; "1.06 Video Discussion: Class Introductions - Replies" and "1.08 Discussion: Bird
 * Behavior - Replies" give "Discussion Replies". When the titles share no words, the first title
 * and a count: "Project #1: Checkpoint 1 and 4 more". It is only a starting point — the person
 * renames it before anything is made.
 */
export function proposeName(labels: string[]): string {
  if (labels.length === 0) return 'Untitled'
  if (labels.length === 1) return labels[0]
  const words = labels.map((l) =>
    l
      .trim()
      .split(/\s+/)
      .map((w) => w.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, ''))
      .filter((w) => HAS_LETTER.test(w)),
  )
  let common = words.slice(1).reduce((acc, w) => sharedWords(acc, w), words[0])
  while (common.length > 0 && EDGE_WORDS.has(common[0].toLowerCase())) common = common.slice(1)
  while (common.length > 0 && EDGE_WORDS.has(common[common.length - 1].toLowerCase())) common = common.slice(0, -1)
  if (common.length === 0) return `${labels[0]} and ${labels.length - 1} more`
  common = [...common.slice(0, -1), plural(common[common.length - 1])]
  return common.join(' ')
}

/**
 * The number in a module's name: "Module 1: The Science of Birds" is 1. A module named without a
 * number ("Start Here", "Course Resources") has none.
 */
export function moduleNumber(moduleName: string | undefined): number | undefined {
  const m = /\bmodule\s+(\d+)\b/i.exec(moduleName ?? '')
  return m ? Number(m[1]) : undefined
}

/** A title without the activity number in front: "1.09 Module Quiz" becomes "Module Quiz". */
export function withoutNumbering(title: string): string {
  const out = title.replace(/^\s*\d+(?:\.\d+)*[a-z]?\s*[-–—:.)]?\s+/i, '').trim()
  return out || title.trim()
}

/** The word a tab name uses for each template kind. Both kinds of quiz are a Quiz; the tab's letters tell them apart. */
function kindWord(kind: string): string {
  if (kind === 'Assignment') return 'Assignment'
  if (kind === 'Discussion') return 'Discussion'
  return 'Quiz'
}

/**
 * A lone item's tab name. Activity numbers change while a course is being built, so tab names
 * leave them out: an item in a numbered module is named for the module and its kind ("Module 1
 * Quiz"); any other item keeps its title without the number ("Introductions"). The course tab,
 * and a tab with no item behind it, keep their own title.
 */
function loneName(tab: SettingsTab, item: PlanItem, moduleOf?: (tab: SettingsTab) => string | undefined): string {
  if (tab.source?.kind === 'course' || !tab.source) return tab.title
  const n = moduleNumber(moduleOf?.(tab))
  return n !== undefined ? `Module ${n} ${kindWord(tab.template.kind)}` : withoutNumbering(item.label)
}

/**
 * Where two lone items would get the same module name ("Module 1 Quiz" twice), each gets a letter
 * in course order: "Module 1 Quiz A", "Module 1 Quiz B".
 */
function letterRepeats(names: string[], lettered: boolean[]): string[] {
  const count = new Map<string, number>()
  names.forEach((n, i) => {
    if (lettered[i]) count.set(n.toLowerCase(), (count.get(n.toLowerCase()) ?? 0) + 1)
  })
  const seen = new Map<string, number>()
  return names.map((n, i) => {
    const key = n.toLowerCase()
    if (!lettered[i] || (count.get(key) ?? 0) < 2) return n
    const k = seen.get(key) ?? 0
    seen.set(key, k + 1)
    return `${n} ${k < 26 ? String.fromCharCode(65 + k) : k + 1}`
  })
}

/**
 * The words of a settings-tab link in the content document: the tab's name and "Settings Tab".
 * A lettered module tab keeps its letter last, as "Module 1 Quiz Settings Tab A".
 */
export function settingsTabLinkText(tabName: string): string {
  const m = /^(Module \d+ (?:Assignment|Discussion|Quiz)) ([A-Z])$/.exec(tabName)
  return m ? `${m[1]} Settings Tab ${m[2]}` : `${tabName} Settings Tab`
}

/**
 * Propose the tabs. With `combine` off every item keeps its own tab, named as the Settings tables
 * tool names it. With it on, items of one kind whose settings all match share a tab, and an item
 * left on its own that is within NEAR_MATCH_LIMIT settings of a shared tab is reported as a near
 * match — kept separate, for the person to decide.
 */
export function proposePlan(
  tabs: SettingsTab[],
  combine: boolean,
  /** The name of the module each item is in, when it is in one. */
  moduleOf?: (tab: SettingsTab) => string | undefined,
): Plan {
  const items: PlanItem[] = tabs.map((t, i) => ({ key: itemKeyOf(t, i), label: labelOf(t), kind: t.template.kind }))
  const used = new Set<string>()

  const isModuleNamed = (t: SettingsTab) => t.source?.kind !== 'course' && !!t.source && moduleNumber(moduleOf?.(t)) !== undefined

  if (!combine) {
    const names = letterRepeats(
      tabs.map((t, i) => loneName(t, items[i], moduleOf)),
      tabs.map(isModuleNamed),
    )
    return {
      items,
      tabs: tabs.map((t, i) => ({ id: `t${i}`, kind: t.template.kind, name: uniqueTabName(t.template.kind, names[i], used), itemKeys: [items[i].key] })),
      near: [],
    }
  }

  const groups: number[][] = []
  const byPrint = new Map<string, number[]>()
  tabs.forEach((t, i) => {
    if (t.source?.kind === 'course' || t.template.kind === 'Course Settings') {
      groups.push([i])
      return
    }
    const fp = fingerprint(t)
    const group = byPrint.get(fp)
    if (group) group.push(i)
    else {
      const g = [i]
      byPrint.set(fp, g)
      groups.push(g)
    }
  })

  const names = letterRepeats(
    groups.map((g) => (g.length === 1 ? loneName(tabs[g[0]], items[g[0]], moduleOf) : proposeName(g.map((i) => withoutNumbering(items[i].label))))),
    groups.map((g) => g.length === 1 && isModuleNamed(tabs[g[0]])),
  )
  const planTabs: PlanTab[] = groups.map((g, gi) => {
    const kind = tabs[g[0]].template.kind
    return { id: `t${gi}`, kind, name: uniqueTabName(kind, names[gi], used), itemKeys: g.map((i) => items[i].key) }
  })

  const near: NearMatch[] = []
  groups.forEach((g) => {
    if (g.length !== 1) return
    const lone = tabs[g[0]]
    if (lone.source?.kind === 'course') return
    let best: { tabId: string; diffs: Difference[] } | null = null
    groups.forEach((other, oi) => {
      if (other.length < 2) return
      const diffs = differences(lone, tabs[other[0]])
      if (diffs.length === 0 || diffs.length > NEAR_MATCH_LIMIT) return
      if (!best || diffs.length < best.diffs.length) best = { tabId: planTabs[oi].id, diffs }
    })
    if (best) near.push({ itemKey: items[g[0]].key, tabId: (best as { tabId: string }).tabId, diffs: (best as { diffs: Difference[] }).diffs })
  })

  return { items, tabs: planTabs, near }
}

export interface MergedTab {
  tab: SettingsTab
  /** Value cells holding one link per item, to be written as rich text. Row is a template-row index. */
  linkedRows: Array<{ row: number; text: string; links: Array<{ start: number; end: number; uri: string }> }>
}

/** A tab name without its type letters, for the A1 heading. */
export function headingName(tabName: string): string {
  return withoutPrefix(tabName)
}

/**
 * One tab from a group of items of the same kind.
 *
 * - A row every item agrees on shows that one value, and keeps its checkbox or dropdown.
 * - A row they disagree on lists each value with the items that have it, one line per value. It
 *   becomes plain text, since a checkbox or dropdown cell cannot hold two answers.
 * - The Quiz Questions row lists every quiz, one per line, each linked to its heading in the quiz
 *   questions document when `quizLink` has an address for it.
 */
export function mergeGroup(
  members: SettingsTab[],
  title: string,
  headingText: string,
  quizLink: (tab: SettingsTab) => string | undefined = () => undefined,
  /** The item's rubric, as its title and the address of its heading in the rubrics document. */
  rubricLink: (tab: SettingsTab) => { title: string; uri?: string } | undefined = () => undefined,
): MergedTab {
  const template = members[0].template
  const values = new Map<string, boolean | string>()
  const linkedRows: MergedTab['linkedRows'] = []

  // A cell whose whole text is one link takes a cell-level link, the way the template's own
  // "Template Rubrics" link is made. Only a cell with several links needs rich-text runs.
  const withLinks = (row: TemplateRow, ri: number, text: string, links: Array<{ start: number; end: number; uri: string }>): TemplateRow => {
    const plain: TemplateRow = { ...row, kind: 'text', options: undefined, link: undefined }
    if (links.length === 1 && links[0].start === 0 && links[0].end === text.length) return { ...plain, valueLink: links[0].uri }
    if (links.length > 0) linkedRows.push({ row: ri, text, links })
    return plain
  }

  const rows = template.rows.map((row, ri): TemplateRow => {
    if (row.kind === 'note') return row

    if (row.key === 'quiz_questions') {
      let text = ''
      const links: Array<{ start: number; end: number; uri: string }> = []
      members.forEach((m, i) => {
        const label = labelOf(m)
        if (i > 0) text += '\n'
        const uri = quizLink(m)
        if (uri) links.push({ start: text.length, end: text.length + label.length, uri })
        text += label
      })
      values.set(row.key, text)
      return withLinks(row, ri, text, links)
    }

    if (row.key === 'link_to_rubric') {
      const rubrics = members.map((m) => rubricLink(m))
      // No item on the tab has a rubric: the row keeps the template's placeholder.
      if (rubrics.some((r) => r)) {
        let text = ''
        const links: Array<{ start: number; end: number; uri: string }> = []
        members.forEach((m, i) => {
          if (i > 0) text += '\n'
          const r = rubrics[i]
          // On a shared tab each line says whose rubric it is; a lone item needs no label.
          if (members.length > 1) text += `${labelOf(m)}: `
          if (!r) {
            text += 'No rubric'
            return
          }
          if (r.uri) links.push({ start: text.length, end: text.length + r.title.length, uri: r.uri })
          text += r.title
        })
        values.set(row.key, text)
        return withLinks(row, ri, text, links)
      }
    }

    const vals = members.map((m) => cellValue(row, m.values))
    if (vals.every((v) => v === vals[0])) {
      // Only an answer Canvas actually gave is written; an unmapped row stays a placeholder.
      if (members.some((m) => m.values.has(row.key))) values.set(row.key, vals[0])
      return row
    }

    const order: string[] = []
    const holders = new Map<string, string[]>()
    members.forEach((m, i) => {
      const v = display(vals[i])
      if (!holders.has(v)) {
        holders.set(v, [])
        order.push(v)
      }
      holders.get(v)!.push(labelOf(m))
    })
    values.set(row.key, order.map((v) => `${holders.get(v)!.join(', ')}: ${v}`).join('\n'))
    return { ...row, kind: 'text', options: undefined, link: undefined }
  })

  return {
    tab: {
      template: { ...template, rows },
      title,
      heading: heading(template, headingText),
      values,
      source: members[0].source,
    },
    linkedRows,
  }
}

/** Heading text as the Docs API returns it, made comparable with the title it came from. */
function normalize(text: string): string {
  return text.replace(/[\u00a0\u000b]/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase()
}

/**
 * Pair each quiz (or rubric) with the Heading 2 that carries its title.
 *
 * Matched by title, in document order, rather than by counting headings: a quiz question or a
 * rubric description can contain a heading of its own, and a count that is off by one must not
 * cost every link in the Sheet. A title that cannot be found is simply left without a link.
 */
export function matchHeadings(
  order: Array<{ id: string; title: string }>,
  headings: Array<{ text: string; headingId: string }>,
): Map<string, string> {
  const out = new Map<string, string>()
  let from = 0
  for (const item of order) {
    const want = normalize(item.title)
    for (let i = from; i < headings.length; i++) {
      if (normalize(headings[i].text) === want) {
        out.set(item.id, headings[i].headingId)
        from = i + 1
        break
      }
    }
  }
  // Anything still unmatched: any unused heading with the same title, wherever it is.
  const used = new Set(out.values())
  for (const item of order) {
    if (out.has(item.id)) continue
    const want = normalize(item.title)
    const hit = headings.find((h) => !used.has(h.headingId) && normalize(h.text) === want)
    if (hit) {
      out.set(item.id, hit.headingId)
      used.add(hit.headingId)
    }
  }
  return out
}
