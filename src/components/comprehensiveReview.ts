/**
 * The review screen's rules for the comprehensive extraction, kept apart from the component so
 * they can be tested without a window: moving an item between tabs, and checking tab names.
 */
import type { PlanItem } from '../types'

export interface ReviewTab {
  id: string
  kind: string
  name: string
  itemKeys: string[]
}

/**
 * The comprehensive extraction makes Google Sheets only, so it allows 60 characters rather than the
 * Settings tables tool's 31 (Excel's limit). Keep in step with TAB_NAME_LIMIT in electron/ipc/comprehensivePlan.ts.
 */
export const TAB_TITLE_LIMIT = 60

/** Keep in step with KIND_WORD in electron/ipc/comprehensivePlan.ts. */
const KIND_WORD: Record<string, string> = { Assignment: 'Assignment', Discussion: 'Discussion', 'Classic Quiz': 'Quiz', 'New Quiz': 'New Quiz' }

/**
 * A name no other tab has: the name itself, then with the type added ("Course Questions
 * (Discussion)"), then numbered.
 */
export function freeName(kind: string, name: string, tabs: ReviewTab[]): string {
  const taken = new Set(tabs.map((t) => t.name.trim().toLowerCase()))
  const fit = (base: string, suffix = '') => `${base.slice(0, TAB_TITLE_LIMIT - suffix.length).trim()}${suffix}`
  const plain = fit(name.trim())
  if (!taken.has(plain.toLowerCase())) return plain
  const word = KIND_WORD[kind]
  const typed = word ? fit(name.trim(), ` (${word})`) : plain
  if (!taken.has(typed.toLowerCase())) return typed
  for (let n = 2; ; n++) {
    const numbered = fit(typed, ` ${n}`)
    if (!taken.has(numbered.toLowerCase())) return numbered
  }
}

/**
 * Move one item. `target` is another tab's id, 'own' (a new tab named after the item) or 'new'
 * (a new tab called "New tab"). A tab left empty is removed, except Course Settings, which never
 * moves. Returns the tabs and the id of the tab the item landed in, so the screen can open it.
 */
export function moveItem(
  tabs: ReviewTab[],
  itemKey: string,
  target: string,
  items: ReadonlyMap<string, PlanItem>,
  newId: string,
): { tabs: ReviewTab[]; openId: string } {
  const item = items.get(itemKey)
  const from = tabs.find((t) => t.itemKeys.includes(itemKey))
  if (!item || !from || from.id === target) return { tabs, openId: from?.id ?? '' }

  let next = tabs.map((t) => (t.id === from.id ? { ...t, itemKeys: t.itemKeys.filter((k) => k !== itemKey) } : t))
  let openId = target
  if (target === 'own' || target === 'new') {
    openId = newId
    const name = freeName(item.kind, target === 'own' ? item.label : 'New tab', next)
    const at = next.findIndex((t) => t.id === from.id) + 1
    next = [...next.slice(0, at), { id: newId, kind: item.kind, name, itemKeys: [itemKey] }, ...next.slice(at)]
  } else {
    const dest = next.find((t) => t.id === target)
    if (!dest || dest.kind !== item.kind) return { tabs, openId: from.id }
    next = next.map((t) => (t.id === target ? { ...t, itemKeys: [...t.itemKeys, itemKey] } : t))
  }
  return { tabs: next.filter((t) => t.itemKeys.length > 0), openId }
}

/** Characters Google Sheets and Excel refuse in a tab name. */
const BAD_CHARS = /[[\]:*?/\\]/

/**
 * What is wrong with a tab's name, if anything. `blocking` problems stop the build; the others
 * are warnings about what will happen to the name.
 */
export function renameProblem(tab: ReviewTab, all: ReviewTab[]): { text: string; blocking: boolean } | null {
  const name = tab.name.trim()
  if (!name) return { text: 'The tab needs a name.', blocking: true }
  const clash = all.some((t) => t.id !== tab.id && t.name.trim().toLowerCase() === name.toLowerCase())
  if (clash) return { text: 'Another tab already has this name.', blocking: true }
  if (BAD_CHARS.test(name)) return { text: 'Tab names cannot contain [ ] : * ? / or \\. They will be replaced with spaces.', blocking: false }
  if (name.length > TAB_TITLE_LIMIT) {
    return { text: `Longer than ${TAB_TITLE_LIMIT} characters, so it will be shortened to “${name.slice(0, TAB_TITLE_LIMIT).trim()}”.`, blocking: false }
  }
  return null
}
