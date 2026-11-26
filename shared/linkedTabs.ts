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
 * Each type's tab colour at the bottom of the Sheet, as six hex digits: course settings black,
 * assignments red, discussions blue and quizzes the yellow of the quiz tool's icon. The letters
 * carry the same information for anyone who cannot tell the colours apart.
 */
export const KIND_COLOR: Readonly<Record<string, string>> = {
  'Course Settings': '000000',
  Assignment: 'EA4335',
  Discussion: '4285F4',
  'Classic Quiz': 'FBBC05',
  'New Quiz': 'FBBC05',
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
