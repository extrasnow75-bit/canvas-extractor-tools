/**
 * Narrowing a course to the modules the person chose.
 *
 * A partial export writes the chosen modules and the pages, assignments, discussions and quizzes they
 * hold. Everything else is left out of the folder, so links to it keep their Canvas addresses and
 * the report counts them. Pure: no network, no disk.
 */
import type { RawCourseData, RawIdentified } from './markdownReport'

export function restrictToModules(data: RawCourseData, moduleIds: ReadonlySet<string>): RawCourseData {
  const modules = data.modules.filter((m) => m.id !== undefined && moduleIds.has(String(m.id)))
  const pages = new Set<string>()
  const assignments = new Set<number>()
  const discussions = new Set<number>()
  const quizzes = new Set<number>()
  for (const m of modules) {
    for (const item of m.items) {
      if (item.type === 'Page' && item.page_url) pages.add(item.page_url)
      if (typeof item.content_id !== 'number') continue
      if (item.type === 'Assignment') assignments.add(item.content_id)
      if (item.type === 'Discussion') discussions.add(item.content_id)
      if (item.type === 'Quiz') quizzes.add(item.content_id)
    }
  }
  const keptDiscussions = data.discussions.filter((d) => d.id !== undefined && discussions.has(d.id))
  // A graded discussion's assignment comes with the discussion, even when the module lists only the topic.
  for (const d of keptDiscussions) {
    const a = d.assignment as { id?: number } | null | undefined
    if (a && typeof a.id === 'number') assignments.add(a.id)
  }
  const has = <T extends RawIdentified>(list: T[], test: (x: T) => boolean): T[] => list.filter(test)
  return {
    ...data,
    modules,
    pages: has(data.pages, (p) => Boolean(p.url) && pages.has(p.url as string)),
    assignments: data.assignments.filter((a) => assignments.has(a.id)),
    discussions: keptDiscussions,
    quizzes: has(data.quizzes, (q) => q.id !== undefined && quizzes.has(q.id)),
  }
}
