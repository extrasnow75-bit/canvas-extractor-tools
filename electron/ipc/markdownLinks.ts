/**
 * Turning links between the course's own Canvas objects into links between the files written.
 *
 * Canvas bodies link to each other by address (`/courses/123/pages/week-1`). In the folder those
 * have to become relative file paths, because the format's push turns a relative link back into the
 * right Canvas address, whereas a Canvas address copied into another course (or this one after a
 * rebuild) would keep pointing at the old one. A link whose target was not written is left exactly
 * as it was and counted, so the report can say how many are left over and why.
 *
 * Pure: no network, no disk.
 */
import { posix } from 'path'

export type LinkKind = 'page' | 'assignment' | 'discussion' | 'moduleItem' | 'quiz' | 'file'

/** Where a Canvas object was written, as a path in the folder, or null when it was not written. */
export type Resolver = (kind: LinkKind, ident: string) => string | null

export interface LinkStats {
  /** Links changed into relative file paths. */
  rewritten: number
  /** Links to this course's content whose target was not written, by what they pointed at. */
  left: Record<string, number>
}

const KIND_OF: Record<string, LinkKind> = {
  pages: 'page',
  wiki: 'page',
  assignments: 'assignment',
  discussion_topics: 'discussion',
  'modules/items': 'moduleItem',
  quizzes: 'quiz',
  files: 'file',
}

export const LEFT_LABELS: Record<string, string> = {
  quiz: 'classic quizzes (not written yet)',
  file: 'course files (not downloaded yet)',
  page: 'pages that were not written',
  assignment: 'assignments that were not written',
  discussion: 'discussions that were not written',
  moduleItem: 'module items that were not written',
}

const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/**
 * Rewrites one file's links. `baseUrl` is this Canvas site, so an address on another site is never
 * touched, and only this course's id is recognised.
 */
export function rewriteCanvasLinks(
  text: string,
  fromPath: string,
  courseId: string,
  baseUrl: string,
  resolve: Resolver,
  stats: LinkStats,
): string {
  const host = escapeRe(baseUrl.replace(/\/+$/, ''))
  // Where a link starts: a markdown link target, or an href in raw HTML kept from the body.
  const re = new RegExp(
    `(\\]\\(<?|(?:href|src)=["'])(?:${host})?/courses/${escapeRe(courseId)}/(pages|wiki|assignments|discussion_topics|modules/items|quizzes|files)/([^/)\\s"'<>?#]+)([^)\\s"'<>]*)`,
    'g',
  )
  return text.replace(re, (whole, lead: string, section: string, ident: string, tail: string) => {
    const kind = KIND_OF[section]
    // A files link ends in /download or /preview; those and every other query are not part of the target.
    const target = resolve(kind, decodeURIComponent(ident))
    if (target === null) {
      stats.left[kind] = (stats.left[kind] ?? 0) + 1
      return whole
    }
    const fragment = tail.includes('#') ? tail.slice(tail.indexOf('#')) : ''
    const rel = posix.relative(posix.dirname(fromPath), target)
    stats.rewritten++
    return `${lead}${rel}${fragment}`
  })
}
