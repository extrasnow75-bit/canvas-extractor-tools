/**
 * The review screen's rules for the linked extraction, kept apart from the component so
 * they can be tested without a window: moving an item between tabs, and checking tab names.
 */
import type { PlanItem } from '../types'
import { TAB_NAME_LIMIT } from '../../shared/linkedTabs'

export interface ReviewTab {
  id: string
  kind: string
  name: string
  itemKeys: string[]
}

/** A tab name's length, not counting the type letters the Sheet adds in front. */
export const TAB_TITLE_LIMIT = TAB_NAME_LIMIT

/** Whether two tabs would get the same name in the Sheet: same type, same name. */
function sameSheetName(a: ReviewTab, kind: string, name: string): boolean {
  return a.kind === kind && a.name.trim().toLowerCase() === name.trim().toLowerCase()
}

/**
 * A name no other tab of this type has: the name itself, then numbered ("New tab (2)"). Tabs of
 * different types can share a name, because the Sheet puts each type's letters in front.
 */
export function freeName(kind: string, name: string, tabs: ReviewTab[]): string {
  const fit = (base: string, suffix = '') => `${base.slice(0, TAB_TITLE_LIMIT - suffix.length).trim()}${suffix}`
  const plain = fit(name.trim())
  if (!tabs.some((t) => sameSheetName(t, kind, plain))) return plain
  for (let n = 2; ; n++) {
    const numbered = fit(name.trim(), ` (${n})`)
    if (!tabs.some((t) => sameSheetName(t, kind, numbered))) return numbered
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
  const clash = all.some((t) => t.id !== tab.id && sameSheetName(t, tab.kind, name))
  if (clash) return { text: 'Another tab of this type already has this name.', blocking: true }
  if (BAD_CHARS.test(name)) return { text: 'Tab names cannot contain [ ] : * ? / or \\. They will be replaced with spaces.', blocking: false }
  if (name.length > TAB_TITLE_LIMIT) {
    return { text: `Longer than ${TAB_TITLE_LIMIT} characters, so it will be shortened to “${name.slice(0, TAB_TITLE_LIMIT).trim()}”.`, blocking: false }
  }
  return null
}
