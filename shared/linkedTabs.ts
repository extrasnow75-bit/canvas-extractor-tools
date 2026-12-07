/**
 * Rules for the linked extraction's settings tabs that both the screen (src/) and the background
 * part of the app (electron/) use. Kept in one file so the two cannot drift apart.
 */

/** A tab name's length, not counting its type letters. Google allows 100; 60 keeps tabs readable. */
export const TAB_NAME_LIMIT = 60

/**
 * The letters in front of each settings tab's name in the Sheet: "A - Essay", "CQ - Module 1 Quiz".
 * The same letters the Settings tables tool uses. Course Settings has none.
 */
export const KIND_PREFIX: Readonly<Record<string, string>> = {
  Assignment: 'A',
  Discussion: 'D',
  'Classic Quiz': 'CQ',
  'New Quiz': 'NQ',
}

/** The key to those letters, for the Sheet's Extraction Info tab. */
export const PREFIX_KEY = 'A = assignment, D = discussion, CQ = classic quiz, NQ = New Quiz'

/**
 * Each type's tab colour at the bottom of the Sheet, as six hex digits, matching the template tabs
 * in the eCampus "Template Settings Tables" Sheet: assignments blue, discussions green and quizzes
 * red. Course Settings has no colour there, so it gets none here. The letters carry the same
 * information for anyone who cannot tell the colours apart.
 */
export const KIND_COLOR: Readonly<Record<string, string>> = {
  Assignment: '3C78D8',
  Discussion: '93C47D',
  'Classic Quiz': 'E06666',
  'New Quiz': 'E06666',
}

/** "A - " for an assignment, "" for Course Settings. */
export function prefixFor(kind: string): string {
  return KIND_PREFIX[kind] ? `${KIND_PREFIX[kind]} - ` : ''
}

/** The tab's name in the Sheet: its type letters, then the name the person gave it. */
export function sheetTabName(kind: string, name: string): string {
  return `${prefixFor(kind)}${name.trim()}`
}

/** A tab name without its type letters, for the heading inside the tab. */
export function withoutPrefix(tabName: string): string {
  return tabName.replace(/^(A|D|CQ|NQ) - /, '')
}
