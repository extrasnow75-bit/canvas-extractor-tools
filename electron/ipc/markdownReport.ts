/**
 * The inventory and fidelity report for the markdown course folder.
 *
 * A course has things that cannot be written into the folder faithfully, and silently leaving
 * them out would look like a complete export. So the export says what the course holds, what
 * it could not read, and what a later step will have to leave behind. This file turns the raw
 * Canvas responses into that account. It is pure: no network, no disk.
 */

/** The fields of a Canvas response this report reads. Canvas sends null for unset values. */
export interface RawModuleItem {
  id?: number
  indent?: number | null
  external_url?: string | null
  type: string
  title?: string | null
  content_id?: number | null
  page_url?: string | null
}

export interface RawModule {
  id?: number
  name: string
  items: RawModuleItem[]
}

export interface RawAssignment {
  id: number
  name?: string
  due_at?: string | null
  is_quiz_lti_assignment?: boolean
  /** Present when a rubric is attached. */
  rubric?: unknown[] | null
  rubric_settings?: { id?: number | string } | null
}

export interface RawIdentified {
  id?: number
  url?: string
  /** Present on a graded discussion. */
  assignment?: unknown
}

export interface RawCourseData {
  courseId: string
  courseName: string
  courseCode: string | null
  modules: RawModule[]
  assignments: RawAssignment[]
  pages: RawIdentified[]
  discussions: RawIdentified[]
  quizzes: RawIdentified[]
  rubrics: RawIdentified[]
  files: RawIdentified[]
  /** The syllabus as Canvas holds it, and the course's time zone. */
  syllabusHtml?: string | null
  timezone?: string | null
  /** Lists that could not be read, by name, with the reason. Counts for these are unknown. */
  unreadable: Array<{ what: string; reason: string }>
}

export type Severity = 'info' | 'warning' | 'problem'

export interface ReportNote {
  severity: Severity
  message: string
}

export interface CourseInventory {
  courseId: string
  courseName: string
  modules: Array<{ name: string; itemCount: number }>
  moduleItemsByType: Array<{ type: string; count: number }>
  totals: Array<{ label: string; count: number | null }>
  notes: ReportNote[]
}

const ITEM_TYPE_LABELS: Record<string, string> = {
  Page: 'Pages',
  Assignment: 'Assignments',
  Discussion: 'Discussions',
  Quiz: 'Quizzes',
  File: 'Files',
  ExternalUrl: 'External links',
  ExternalTool: 'External tools (LTI)',
  SubHeader: 'Text headers',
}

function plural(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`
}

/** Module items by type, most common first, ties in alphabetical order. */
function countByType(modules: RawModule[]): Array<{ type: string; count: number }> {
  const counts = new Map<string, number>()
  for (const m of modules) {
    for (const item of m.items) counts.set(item.type, (counts.get(item.type) ?? 0) + 1)
  }
  return [...counts.entries()]
    .map(([type, count]) => ({ type, count }))
    .sort((a, b) => b.count - a.count || a.type.localeCompare(b.type))
}

function hasRubric(a: RawAssignment): boolean {
  return Array.isArray(a.rubric) && a.rubric.length > 0
}

/** Ids of the Canvas objects the modules place, so the ones they do not can be counted. */
function placedIds(modules: RawModule[], type: string): Set<number> {
  const ids = new Set<number>()
  for (const m of modules) {
    for (const item of m.items) {
      if (item.type === type && typeof item.content_id === 'number') ids.add(item.content_id)
    }
  }
  return ids
}

function placedPageUrls(modules: RawModule[]): Set<string> {
  const urls = new Set<string>()
  for (const m of modules) {
    for (const item of m.items) {
      if (item.type === 'Page' && item.page_url) urls.add(item.page_url)
    }
  }
  return urls
}

/** What the course holds, and what a markdown export of it will not carry over cleanly. */
export interface InventoryOptions {
  /**
   * Report New Quizzes and assignments with no due date here. Left out when the folder was also
   * built, because the builder reports those item by item and the report would say each twice.
   */
  itemNotes?: boolean
}

export function buildInventory(raw: RawCourseData, options: InventoryOptions = {}): CourseInventory {
  const itemNotes = options.itemNotes ?? true
  const unread = new Set(raw.unreadable.map((u) => u.what))
  const count = (what: string, n: number): number | null => (unread.has(what) ? null : n)

  const notes: ReportNote[] = raw.unreadable.map((u) => ({
    severity: 'problem' as const,
    message: `Could not read the course's ${u.what} (${u.reason}). Anything that depends on them is missing from this report.`,
  }))

  const newQuizzes = raw.assignments.filter((a) => a.is_quiz_lti_assignment)
  const withRubric = raw.assignments.filter(hasRubric)
  const noDueDate = raw.assignments.filter((a) => !a.due_at && !a.is_quiz_lti_assignment)

  const attachedRubricIds = new Set(
    withRubric
      .map((a) => a.rubric_settings?.id)
      .filter((id): id is number | string => id !== undefined && id !== null)
      .map(String),
  )
  const unattachedRubrics = raw.rubrics.filter((r) => r.id === undefined || !attachedRubricIds.has(String(r.id)))

  const gradedDiscussions = raw.discussions.filter((d) => d.assignment)

  const inModulesAssignments = placedIds(raw.modules, 'Assignment')
  const inModulesDiscussions = placedIds(raw.modules, 'Discussion')
  const inModulesQuizzes = placedIds(raw.modules, 'Quiz')
  const inModulesPages = placedPageUrls(raw.modules)

  const strayAssignments = raw.assignments.filter((a) => !inModulesAssignments.has(a.id)).length
  const strayDiscussions = raw.discussions.filter((d) => d.id === undefined || !inModulesDiscussions.has(d.id)).length
  const strayQuizzes = raw.quizzes.filter((q) => q.id === undefined || !inModulesQuizzes.has(q.id)).length
  const strayPages = raw.pages.filter((p) => !p.url || !inModulesPages.has(p.url)).length

  if (itemNotes && newQuizzes.length > 0) {
    notes.push({
      severity: 'warning',
      message:
        `${plural(newQuizzes.length, 'New Quiz', 'New Quizzes')} cannot be exported. ` +
        'Canvas keeps their questions in a separate tool. They will be listed in the module as native items.',
    })
  }
  const lti = raw.modules.flatMap((m) => m.items).filter((i) => i.type === 'ExternalTool')
  if (lti.length > 0) {
    notes.push({
      severity: 'warning',
      message: `${plural(lti.length, 'external tool item')} in the modules have no markdown form and will be listed as native items.`,
    })
  }
  if (itemNotes && noDueDate.length > 0 && !unread.has('assignments')) {
    notes.push({
      severity: 'warning',
      message:
        `${plural(noDueDate.length, 'assignment')} ha${noDueDate.length === 1 ? 's' : 've'} no due date. ` +
        "The course repository format places every graded item in a week by its due date, so these cannot be reproduced exactly.",
    })
  }
  if (unattachedRubrics.length > 0 && !unread.has('rubrics') && !unread.has('assignments')) {
    notes.push({
      severity: 'warning',
      message:
        `${plural(unattachedRubrics.length, 'rubric')} ${unattachedRubrics.length === 1 ? 'is' : 'are'} not attached to any assignment. ` +
        'A rubric lives inside the assignment it is attached to, so these have nowhere to go in the folder.',
    })
  }
  const strays = [
    [strayPages, 'page'],
    [strayAssignments, 'assignment'],
    [strayDiscussions, 'discussion'],
    [strayQuizzes, 'quiz'],
  ] as const
  for (const [n, kind] of strays) {
    if (n > 0 && !unread.has('modules')) {
      notes.push({
        severity: 'info',
        message: `${plural(n, kind, kind === 'quiz' ? 'quizzes' : undefined)} ${n === 1 ? 'is' : 'are'} not in any module.`,
      })
    }
  }

  return {
    courseId: raw.courseId,
    courseName: raw.courseName,
    modules: raw.modules.map((m) => ({ name: m.name, itemCount: m.items.length })),
    moduleItemsByType: countByType(raw.modules),
    totals: [
      { label: 'Modules', count: count('modules', raw.modules.length) },
      { label: 'Pages', count: count('pages', raw.pages.length) },
      { label: 'Assignments (including New Quizzes)', count: count('assignments', raw.assignments.length) },
      { label: '  with a due date', count: count('assignments', raw.assignments.filter((a) => a.due_at).length) },
      { label: '  with a rubric attached', count: count('assignments', withRubric.length) },
      { label: '  New Quizzes', count: count('assignments', newQuizzes.length) },
      { label: 'Discussions', count: count('discussions', raw.discussions.length) },
      { label: '  graded', count: count('discussions', gradedDiscussions.length) },
      { label: 'Classic quizzes', count: count('quizzes', raw.quizzes.length) },
      { label: 'Rubrics in the course', count: count('rubrics', raw.rubrics.length) },
      { label: 'Files', count: count('files', raw.files.length) },
    ],
    notes,
  }
}

const SEVERITY_ORDER: Severity[] = ['problem', 'warning', 'info']
const SEVERITY_LABEL: Record<Severity, string> = {
  problem: 'Problem',
  warning: 'Will not carry over cleanly',
  info: 'For information',
}

export interface WrittenRow {
  path: string
  kind: string
  title: string
  placement: string
  points: number
  rubricRows: number
}

/** What the folder builder added, for the report. Absent when only the inventory was taken. */
export interface ReportExtras {
  written: WrittenRow[]
  term: { timezone: string; firstMonday: string; weeks: number; lastDay: string } | null
  notes: ReportNote[]
  formatVersion: string
}

const cellText = (s: string): string => s.replace(/\|/g, '/').replace(/\s+/g, ' ')

/** The report as a markdown file. */
export function renderReport(inv: CourseInventory, generatedAt: Date, extras?: ReportExtras): string {
  const lines: string[] = []
  lines.push(`# Export report: ${inv.courseName}`, '')
  lines.push(`Canvas course ${inv.courseId}. Generated ${generatedAt.toISOString()}.`, '')
  lines.push(
    extras
      ? '**Status of this build:** this version writes pages, assignments, graded and ungraded discussions (with ' +
          'rubric tables), the syllabus, classic quizzes, the modules (in canvas.toml), the course files the content uses and the manifest. Course files and images the content uses are ' +
          'downloaded; the rest are not.'
      : '**Status of this build:** this version reads the course and reports what it holds. It does not yet ' +
          'write the course files, so this report is the only file in the folder.',
    '',
  )

  if (extras) {
    lines.push('## What was written', '')
    const placed = extras.written.filter((w) => !w.path.startsWith('unplaced/'))
    const unplaced = extras.written.filter((w) => w.path.startsWith('unplaced/'))
    if (extras.written.length === 0) {
      lines.push('No assignments or discussions were written.', '')
    } else {
      lines.push('| File | Kind | Placed | Points | Rubric rows |', '| --- | --- | --- | ---: | ---: |')
      for (const w of [...placed, ...unplaced]) {
        lines.push(`| ${cellText(w.path)} | ${w.kind} | ${cellText(w.placement)} | ${w.points} | ${w.rubricRows || ''} |`)
      }
      lines.push('')
    }
    lines.push('Also written: `syllabus.md`, `canvas.toml` and `.canvas/manifest-' + inv.courseId + '.json`.', '')

    if (extras.term) {
      lines.push('## Inferred schedule', '')
      lines.push(
        `Canvas does not hold a term skeleton, so one was inferred from the due dates. Time zone ${extras.term.timezone}. ` +
          `Week 1 starts on Monday ${extras.term.firstMonday}, and the last week with work due is week ${extras.term.weeks} ` +
          `(ending ${extras.term.lastDay}). Check these against your calendar: every date derives from them.`,
        '',
      )
    }

    lines.push('## Compatibility', '')
    lines.push(
      `The folder follows the course repository format as it was at version ${extras.formatVersion}. A generated sample was ` +
        "accepted by that version's date check and by a push dry run (no Canvas access needed). Reading content back from Canvas " +
        '(verify, status) has not been tested.',
      '',
    )
  }

  lines.push('## What the course holds', '')
  lines.push('| Item | Count |', '| --- | ---: |')
  for (const t of inv.totals) {
    const label = t.label.startsWith('  ') ? `&nbsp;&nbsp;${t.label.trim()}` : t.label
    lines.push(`| ${label} | ${t.count === null ? 'unknown' : t.count} |`)
  }
  lines.push('')

  lines.push('## Module items by type', '')
  if (inv.moduleItemsByType.length === 0) {
    lines.push('The course has no module items.', '')
  } else {
    lines.push('| Type | Count |', '| --- | ---: |')
    for (const row of inv.moduleItemsByType) {
      lines.push(`| ${ITEM_TYPE_LABELS[row.type] ?? row.type} | ${row.count} |`)
    }
    lines.push('')
  }

  lines.push('## Modules', '')
  if (inv.modules.length === 0) {
    lines.push('The course has no modules.', '')
  } else {
    inv.modules.forEach((m, i) => lines.push(`${i + 1}. ${m.name} (${plural(m.itemCount, 'item')})`))
    lines.push('')
  }

  const notes = [...inv.notes, ...(extras?.notes ?? [])]
  lines.push('## What will not carry over cleanly', '')
  if (notes.length === 0) {
    lines.push('Nothing found at this stage.', '')
  } else {
    for (const severity of SEVERITY_ORDER) {
      const group = notes.filter((n) => n.severity === severity)
      if (group.length === 0) continue
      lines.push(`**${SEVERITY_LABEL[severity]}**`, '')
      for (const n of group) lines.push(`- ${n.message}`)
      lines.push('')
    }
  }

  return `${lines.join('\n').trimEnd()}\n`
}
