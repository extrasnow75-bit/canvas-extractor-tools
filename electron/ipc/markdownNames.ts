/**
 * File and folder names for the markdown course folder.
 *
 * The folder has to be usable on Windows and macOS alike, and a course author controls the
 * titles these names are made from. So every name goes through here before it reaches the disk:
 * nothing Windows rejects, nothing that reads as a path, and no two names that differ only by
 * letter case (both platforms' default file systems treat those as the same file).
 *
 * Pure string functions, no file access, so they are tested directly.
 */

// Characters Windows refuses in a name, plus the path separators and control characters.
const ILLEGAL = /[<>:"/\\|?*\u0000-\u001f]/g

// Device names Windows reserves, with or without an extension ("NUL.txt" is still NUL).
const RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i

/** Long enough to read, short enough that a deep path stays under Windows's 260 characters. */
const MAX_NAME_CHARS = 80

/**
 * A single path segment that is safe to create on Windows and macOS.
 *
 * Replaces illegal characters, drops trailing dots and spaces (Windows silently strips them,
 * which would make two names collide), drops leading dots (a hidden file, or "..") and prefixes
 * a reserved device name. Falls back to `fallback` when nothing usable is left.
 */
export function sanitizeFileName(name: string, fallback = 'untitled'): string {
  const clean = (raw: string): string => {
    let s = raw.replace(ILLEGAL, '-').replace(/\s+/g, ' ').trim()
    s = s.replace(/^[. ]+/, '')
    s = Array.from(s).slice(0, MAX_NAME_CHARS).join('')
    return s.replace(/[. ]+$/, '')
  }

  let s = clean(name)
  if (!s) s = clean(fallback)
  if (!s) s = 'untitled'

  const base = s.split('.')[0].trim()
  if (RESERVED.test(base)) s = `_${s}`
  return s
}

/**
 * Lower-case letters, digits and single hyphens: "Lab 3: Café Ordering!" -> "lab-3-cafe-ordering".
 * Used for the stem of a file name, where a readable, predictable name matters more than
 * keeping the author's punctuation.
 */
export function slugify(text: string, maxLength = 60, fallback = 'item'): string {
  const slug = text
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, maxLength)
    .replace(/-+$/, '')
  return slug || fallback
}

/**
 * `name`, or `name-2`, `name-3`, ... if it is already in `taken`. The suffix goes before any
 * extension, and the comparison ignores letter case. The chosen name is added to `taken`.
 */
export function uniqueName(name: string, taken: Set<string>): string {
  const dot = name.lastIndexOf('.')
  const hasExt = dot > 0
  const stem = hasExt ? name.slice(0, dot) : name
  const ext = hasExt ? name.slice(dot) : ''

  let candidate = name
  for (let n = 2; taken.has(candidate.toLowerCase()); n++) candidate = `${stem}-${n}${ext}`
  taken.add(candidate.toLowerCase())
  return candidate
}

/**
 * A path as it is written in the repository's files and manifest: forward slashes on every
 * platform, no leading "./", no doubled slashes.
 */
export function repoKey(...parts: string[]): string {
  return parts
    .join('/')
    .replace(/\\/g, '/')
    .replace(/\/{2,}/g, '/')
    .replace(/^(\.\/)+/, '')
}
