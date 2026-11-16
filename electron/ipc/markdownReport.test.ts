import { describe, it, expect } from 'vitest'
import { buildInventory, renderReport, RawCourseData, ReportExtras } from './markdownReport'

function course(overrides: Partial<RawCourseData> = {}): RawCourseData {
  return {
    courseId: '82',
    courseName: 'Sandbox',
    courseCode: null,
    modules: [],
    assignments: [],
    pages: [],
    discussions: [],
    quizzes: [],
    rubrics: [],
    files: [],
    unreadable: [],
    ...overrides,
  }
}

const total = (inv: ReturnType<typeof buildInventory>, label: string) =>
  inv.totals.find((t) => t.label.trim() === label)?.count

describe('buildInventory', () => {
  it('counts what the course holds', () => {
    const inv = buildInventory(
      course({
        modules: [
          { name: 'M1', items: [{ type: 'Page', page_url: 'a' }, { type: 'SubHeader' }, { type: 'Assignment', content_id: 1 }] },
          { name: 'M2', items: [{ type: 'Page', page_url: 'b' }] },
        ],
        pages: [{ url: 'a' }, { url: 'b' }],
        assignments: [
          { id: 1, due_at: '2026-09-01T05:59:00Z', rubric: [{}], rubric_settings: { id: 9 } },
          { id: 2 },
        ],
        discussions: [{ id: 5, assignment: {} }, { id: 6 }],
        quizzes: [{ id: 7 }],
        rubrics: [{ id: 9 }],
        files: [{ id: 3 }],
      }),
    )
    expect(total(inv, 'Modules')).toBe(2)
    expect(total(inv, 'Pages')).toBe(2)
    expect(total(inv, 'Assignments (including New Quizzes)')).toBe(2)
    expect(total(inv, 'with a due date')).toBe(1)
    expect(total(inv, 'with a rubric attached')).toBe(1)
    expect(total(inv, 'Discussions')).toBe(2)
    expect(total(inv, 'graded')).toBe(1)
    expect(inv.moduleItemsByType[0]).toEqual({ type: 'Page', count: 2 })
    expect(inv.modules).toEqual([
      { name: 'M1', itemCount: 3 },
      { name: 'M2', itemCount: 1 },
    ])
  })

  it('warns about New Quizzes, and does not count them as assignments without a due date', () => {
    const inv = buildInventory(course({ assignments: [{ id: 1, is_quiz_lti_assignment: true }] }))
    expect(inv.notes.map((n) => n.message).join('\n')).toMatch(/1 New Quiz cannot be exported/)
    expect(inv.notes.some((n) => /no due date/.test(n.message))).toBe(false)
  })

  it('warns about assignments with no due date', () => {
    const inv = buildInventory(course({ assignments: [{ id: 1 }, { id: 2, due_at: '2026-09-01T05:59:00Z' }] }))
    expect(inv.notes.find((n) => /no due date/.test(n.message))?.message).toMatch(/^1 assignment has no due date/)
  })

  it('finds rubrics attached to no assignment', () => {
    const inv = buildInventory(
      course({
        assignments: [{ id: 1, rubric: [{}], rubric_settings: { id: 9 } }],
        rubrics: [{ id: 9 }, { id: 10 }],
      }),
    )
    expect(inv.notes.find((n) => /not attached/.test(n.message))?.message).toMatch(/^1 rubric is not attached/)
  })

  it('treats an unreadable list as unknown, never as zero', () => {
    const inv = buildInventory(course({ unreadable: [{ what: 'pages', reason: 'Canvas API error 404' }] }))
    expect(total(inv, 'Pages')).toBeNull()
    expect(total(inv, 'Files')).toBe(0)
    expect(inv.notes[0].severity).toBe('problem')
    expect(inv.notes[0].message).toMatch(/Could not read the course's pages/)
  })

  it('does not report assignments as missing a due date when the assignments could not be read', () => {
    const inv = buildInventory(course({ unreadable: [{ what: 'assignments', reason: 'x' }] }))
    expect(inv.notes.some((n) => /no due date/.test(n.message))).toBe(false)
  })

  it('counts items that are in no module', () => {
    const inv = buildInventory(
      course({
        modules: [{ name: 'M', items: [{ type: 'Page', page_url: 'in' }, { type: 'Quiz', content_id: 7 }] }],
        pages: [{ url: 'in' }, { url: 'out' }],
        quizzes: [{ id: 7 }, { id: 8 }],
        assignments: [{ id: 1 }],
      }),
    )
    const text = inv.notes.map((n) => n.message)
    expect(text).toContain('1 page is not in any module.')
    expect(text).toContain('1 quiz is not in any module.')
    expect(text).toContain('1 assignment is not in any module.')
  })

  it('notes external tool items', () => {
    const inv = buildInventory(course({ modules: [{ name: 'M', items: [{ type: 'ExternalTool' }] }] }))
    expect(inv.notes.some((n) => /external tool item/.test(n.message))).toBe(true)
  })

  it('copes with Canvas sending null for unset fields', () => {
    expect(() =>
      buildInventory(
        course({
          modules: [{ name: 'M', items: [{ type: 'Page', page_url: null, content_id: null, title: null }] }],
          assignments: [{ id: 1, due_at: null, rubric: null, rubric_settings: null }],
        }),
      ),
    ).not.toThrow()
  })
})

describe('renderReport', () => {
  it('writes a markdown report, grouped by severity, ending in a newline', () => {
    const md = renderReport(
      buildInventory(
        course({
          modules: [{ name: 'Module 1', items: [{ type: 'ExternalTool' }] }],
          unreadable: [{ what: 'files', reason: 'Canvas API error 403' }],
        }),
      ),
      new Date('2026-11-03T12:00:00Z'),
    )
    expect(md.startsWith('# Export report: Sandbox\n')).toBe(true)
    expect(md).toContain('Canvas course 82. Generated 2026-11-03T12:00:00.000Z.')
    expect(md).toContain('| Files | unknown |')
    expect(md).toContain('1. Module 1 (1 item)')
    expect(md.indexOf('**Problem**')).toBeLessThan(md.indexOf('**Will not carry over cleanly**'))
    expect(md.endsWith('\n')).toBe(true)
  })

  it('says so when there is nothing to report', () => {
    const md = renderReport(buildInventory(course()), new Date(0))
    expect(md).toContain('The course has no modules.')
    expect(md).toContain('Nothing found at this stage.')
  })

  it('is honest that this build writes the report only', () => {
    const md = renderReport(buildInventory(course()), new Date(0))
    expect(md).toMatch(/does not yet write the course files/)
  })
})

describe('with the folder builder’s results', () => {
  const extras: ReportExtras = {
    written: [
      { path: 'assignments/a.md', kind: 'assignment', title: 'A', placement: 'Week 1, fri 23:59', points: 10, rubricRows: 2 },
      { path: 'unplaced/assignments/b.md', kind: 'assignment', title: 'B', placement: 'not placed', points: 0, rubricRows: 0 },
    ],
    term: { timezone: 'America/Denver', firstMonday: '2026-09-07', weeks: 3, lastDay: '2026-09-27' },
    notes: [{ severity: 'warning', message: 'B: No due date in Canvas.' }],
    formatVersion: 'b6165b0',
  }

  it('lists what was written, the inferred schedule and the compatibility claim', () => {
    const md = renderReport(buildInventory(course()), new Date(0), extras)
    expect(md).toContain('| assignments/a.md | assignment | Week 1, fri 23:59 | 10 | 2 |')
    expect(md).toContain('Week 1 starts on Monday 2026-09-07')
    expect(md).toContain('version b6165b0')
    expect(md).toContain('has not been tested')
    expect(md).toContain('- B: No due date in Canvas.')
  })

  it('no longer says only the report was written', () => {
    const md = renderReport(buildInventory(course()), new Date(0), extras)
    expect(md).not.toMatch(/only file in the folder/)
    expect(md).toMatch(/Course files and images the content uses are downloaded/)
    expect(md).toMatch(/writes pages, assignments/)
  })

  it('can leave item-level notes to the builder so none is said twice', () => {
    const raw = course({ assignments: [{ id: 1 }, { id: 2, is_quiz_lti_assignment: true }] })
    const withNotes = buildInventory(raw).notes.map((n) => n.message).join('\n')
    const without = buildInventory(raw, { itemNotes: false }).notes.map((n) => n.message).join('\n')
    expect(withNotes).toMatch(/no due date/)
    expect(withNotes).toMatch(/New Quiz/)
    expect(without).not.toMatch(/no due date/)
    expect(without).not.toMatch(/New Quiz/)
  })

  it('omits the schedule section when nothing was placed', () => {
    const md = renderReport(buildInventory(course()), new Date(0), { ...extras, term: null })
    expect(md).not.toContain('## Inferred schedule')
  })
})
