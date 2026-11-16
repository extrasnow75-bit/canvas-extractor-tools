import { describe, it, expect } from 'vitest'
import { buildRepo, buildManifest, rubricSection, skipReason, linksToOtherCourses, RawAssignmentFull, RepoInputs } from './markdownRepo'

// ── Mirrors of how the course repository format (pinned at b6165b0) reads a file ──────────────
// These copy the rules in its dates.ts (HEADER_RE) and publish.ts (parseRubric). They stand in for
// the real parser in unit tests; the real one is run against a generated folder separately.
const HEADER_RE = /^\*\*(?<when>Week\s+(?<week>\d+)|Finals week)\s*·\s*(?<points>[\d.]+)\s+points/m

function parseRubricRows(markdown: string): Array<{ description: string; points: number }> {
  const section = /^## Rubric\s*\n([\s\S]*?)(?=\n## |(?![\s\S]))/m.exec(markdown)
  if (!section) return []
  const strip = (t: string, c: string) => t.replace(new RegExp(`^[${c}]+|[${c}]+$`, 'g'), '')
  const out: Array<{ description: string; points: number }> = []
  for (const line of (section[1] ?? '').split(/\r\n|\r|\n/)) {
    const cells = strip(line.trim(), '|')
      .split('|')
      .map((c) => c.trim())
    if (cells.length < 3 || !/^\d+$/.test(cells[0] ?? '')) continue
    const points = Number(strip(cells[cells.length - 1] ?? '', '*'))
    if (Number.isNaN(points)) continue
    out.push({ description: cells[1] ?? '', points })
  }
  return out
}

// ── Fixtures ─────────────────────────────────────────────────────────────────────────────────
function assignment(id: number, name: string, extra: Partial<RawAssignmentFull> = {}): RawAssignmentFull {
  return {
    id,
    name,
    description: `<p>Do ${name}.</p>`,
    points_possible: 10,
    due_at: '2026-09-12T05:59:00Z',
    unlock_at: null,
    lock_at: '2026-09-12T05:59:00Z',
    submission_types: ['online_text_entry'],
    grading_type: 'points',
    ...extra,
  }
}

function inputs(over: Partial<RepoInputs> = {}): RepoInputs {
  return { courseId: '82', timezone: 'America/Denver', assignments: [], discussions: [], ...over }
}

const today = new Date('2026-09-01T12:00:00Z')
const build = (i: RepoInputs) => buildRepo(i, today)
const file = (r: ReturnType<typeof buildRepo>, path: string) => r.files.get(path) as string

describe('assignment files', () => {
  it('writes a title, the format’s header line, and the description as markdown', () => {
    const r = build(inputs({ assignments: [assignment(1, 'Reflection', { description: '<h2>Goals</h2><p>Write <strong>well</strong>.</p>' })] }))
    expect(file(r, 'assignments/reflection.md')).toBe(
      '# Reflection\n\n**Week 1 · 10 points**\n\n## Goals\n\nWrite **well**.\n',
    )
  })

  it('writes a header the format’s own pattern reads', () => {
    const r = build(inputs({ assignments: [assignment(1, 'A', { points_possible: 12.5 })] }))
    const m = HEADER_RE.exec(file(r, 'assignments/a.md'))
    expect(m?.groups?.week).toBe('1')
    expect(m?.groups?.points).toBe('12.5')
  })

  it('adds frontmatter only when the submission or grading type is not the default', () => {
    const plain = build(inputs({ assignments: [assignment(1, 'A')] }))
    expect(file(plain, 'assignments/a.md').startsWith('# A')).toBe(true)

    const custom = build(
      inputs({ assignments: [assignment(1, 'A', { submission_types: ['online_upload', 'online_text_entry'], grading_type: 'pass_fail' })] }),
    )
    expect(file(custom, 'assignments/a.md').startsWith('---\nsubmission: online_upload, online_text_entry\ngrading: pass_fail\n---\n\n# A')).toBe(true)
  })

  it('handles an assignment with no description', () => {
    const r = build(inputs({ assignments: [assignment(1, 'A', { description: null })] }))
    expect(file(r, 'assignments/a.md')).toBe('# A\n\n**Week 1 · 10 points**\n')
  })

  it('keeps unconvertible markup as raw HTML and reports it', () => {
    const r = build(inputs({ assignments: [assignment(1, 'A', { description: '<div class="callout" style="color:red"><p>Note</p></div>' })] }))
    expect(file(r, 'assignments/a.md')).toContain('<div class="callout" style="color:red">')
    expect(r.notes.map((n) => n.message).join('\n')).toMatch(/raw HTML.*1 div/)
  })
})

describe('rubric tables', () => {
  const criteria = [
    { description: 'Clear thesis', points: 4, ratings: [{ description: 'Full marks', points: 4 }, { description: 'Partial', points: 2 }, { description: 'None', points: 0 }] },
    { description: 'Evidence &amp; support', points: 6, ratings: [] },
  ]

  it('is read by the format’s own rule as one row per criterion with the right points', () => {
    const r = rubricSection(criteria)
    expect(parseRubricRows(r.markdown)).toEqual([
      { description: 'Clear thesis', points: 4 },
      { description: 'Evidence & support', points: 6 },
    ])
  })

  it('keeps the rating levels in a middle column for people to read', () => {
    expect(rubricSection(criteria).markdown).toContain('| 1 | Clear thesis | Full marks (4) / Partial (2) / None (0) | 4 |')
  })

  it('writes plain text, not the HTML-escaped text Canvas returns', () => {
    expect(rubricSection(criteria).markdown).toContain('Evidence & support')
    expect(rubricSection(criteria).markdown).not.toContain('&amp;')
  })

  it('replaces a pipe in the text, which the format would read as a new column', () => {
    const r = rubricSection([{ description: 'Either A | B', points: 3 }])
    expect(parseRubricRows(r.markdown)).toEqual([{ description: 'Either A / B', points: 3 }])
    expect(r.lossy.join(' ')).toMatch(/reworded/)
  })

  it('keeps decimals and puts a number, not a label, in the last cell', () => {
    const r = rubricSection([{ description: 'X', points: 2.5 }])
    expect(r.markdown).toContain('| 1 | X |  | 2.5 |')
    expect(parseRubricRows(r.markdown)[0].points).toBe(2.5)
  })

  it('flags a longer description, which the table cannot hold', () => {
    const r = rubricSection([{ description: 'X', long_description: 'More detail', points: 1 }])
    expect(r.lossy.join(' ')).toMatch(/longer description/)
  })

  it('writes nothing for no rubric', () => {
    expect(rubricSection(null).markdown).toBe('')
    expect(rubricSection([]).rows).toBe(0)
  })

  it('puts the rubric after the description, inside the assignment file', () => {
    const r = build(inputs({ assignments: [assignment(1, 'A', { rubric: criteria })] }))
    const text = file(r, 'assignments/a.md')
    expect(text.indexOf('## Rubric')).toBeGreaterThan(text.indexOf('Do A.'))
    expect(parseRubricRows(text)).toHaveLength(2)
    expect(r.written[0].rubricRows).toBe(2)
  })

  it('warns, per assignment, when a push of its rubric would flatten it', () => {
    const r = build(inputs({ assignments: [assignment(1, 'A', { rubric: [{ description: 'X', long_description: 'More', points: 1 }] })] }))
    expect(r.notes.map((n) => n.message).join('\n')).toMatch(/A: rubric criterion 1 has a longer description.*rating levels/)
  })
})

describe('discussions', () => {
  it('writes a graded discussion with its header and its assignment’s rubric', () => {
    const r = build(
      inputs({
        discussions: [
          {
            topic: { id: 100, title: 'Intro', message: '<p>Say hi</p>', assignment: { id: 300 } },
            assignment: assignment(300, 'Intro', { submission_types: ['discussion_topic'], rubric: [{ description: 'Post', points: 5 }], points_possible: 5 }),
          },
        ],
      }),
    )
    const text = file(r, 'discussions/intro.md')
    expect(text).toBe('# Intro\n\n**Week 1 · 5 points**\n\nSay hi\n\n## Rubric\n\n| # | Criterion | Rating levels | Points |\n| --- | --- | --- | ---: |\n| 1 | Post |  | 5 |\n')
    expect(r.files.get('.canvas/manifest-82.json')).toContain('"assignment_id": "300"')
  })

  it('writes an ungraded discussion on its own path with no header or dates', () => {
    const r = build(inputs({ discussions: [{ topic: { id: 7, title: 'Q&A board', message: '<p>Ask here</p>', assignment: null }, assignment: null }] }))
    expect(file(r, 'ungraded-discussions/q-a-board.md')).toBe('# Q&A board\n\nAsk here\n')
    expect(file(r, 'canvas.toml')).toContain('discussions = ["ungraded-discussions/*.md"]')
    expect(file(r, '.canvas/manifest-82.json')).toContain('"assignment_id": ""')
  })

  it('does not also write the assignment that backs a graded discussion', () => {
    const backing = assignment(300, 'Intro', { submission_types: ['discussion_topic'] })
    const r = build(
      inputs({
        assignments: [backing],
        discussions: [{ topic: { id: 100, title: 'Intro', message: '<p>Hi</p>', assignment: { id: 300 } }, assignment: backing }],
      }),
    )
    expect([...r.files.keys()].filter((k) => k.startsWith('assignments/'))).toEqual([])
    expect(r.files.has('discussions/intro.md')).toBe(true)
    expect(r.notes.filter((n) => n.severity === 'warning' && /not written/.test(n.message))).toEqual([])
  })

  it('flags a graded-discussion assignment that has no matching discussion topic', () => {
    const orphan = assignment(301, 'Group chat', { submission_types: ['discussion_topic'] })
    const r = build(inputs({ allAssignments: [orphan], assignments: [] }))
    expect(r.notes.map((n) => n.message).join('\n')).toMatch(/1 graded-discussion assignment not written.*"Group chat"/)
  })
})

describe('what is not written', () => {
  it('skips New Quizzes and external tools, with a note', () => {
    const r = build(
      inputs({
        assignments: [
          assignment(1, 'New quiz', { is_quiz_lti_assignment: true, submission_types: ['external_tool'] }),
          assignment(2, 'Tool', { submission_types: ['external_tool'] }),
          assignment(3, 'Real'),
        ],
      }),
    )
    expect([...r.files.keys()].filter((k) => k.startsWith('assignments/'))).toEqual(['assignments/real.md'])
    const notes = r.notes.map((n) => n.message).join('\n')
    expect(notes).toContain('1 assignment not written (New Quiz): the markdown format has no form for it. "New quiz".')
    expect(notes).toContain('1 assignment not written (external tool): the markdown format has no form for it. "Tool".')
  })

  it('accounts for every assignment Canvas lists, so the counts add up', () => {
    const quiz = assignment(10, 'Quiz 1', { submission_types: ['online_quiz'] })
    const disc = assignment(300, 'Intro', { submission_types: ['discussion_topic'] })
    const tool = assignment(11, 'Tool', { submission_types: ['external_tool'] })
    const real = assignment(12, 'Real')
    const r = build(
      inputs({
        allAssignments: [quiz, disc, tool, real],
        assignments: [real],
        discussions: [{ topic: { id: 100, title: 'Intro', message: null, assignment: { id: 300 } }, assignment: disc }],
      }),
    )
    const notes = r.notes.map((n) => n.message)
    expect(notes).toContain('Of 4 assignments in Canvas: 1 written as assignment files, 1 are the graded discussions written under discussions, 1 belong to classic quizzes, 1 not written.')
    expect(notes).toContain('1 assignment belongs to classic quizzes, which are written separately under quizzes/ when the format can hold them.')
  })

  it('does not call a graded discussion unmatched just because its assignment could not be read', () => {
    const disc = assignment(300, 'Intro', { submission_types: ['discussion_topic'] })
    const r = build(inputs({ allAssignments: [disc], assignments: [], discussionAssignmentIds: [300], discussions: [] }))
    expect(r.notes.some((n) => /not written: Canvas lists no matching/.test(n.message))).toBe(false)
  })

  it('classifies every kind of assignment', () => {
    expect(skipReason(assignment(1, 'x'))).toBeNull()
    expect(skipReason(assignment(1, 'x', { submission_types: ['online_quiz'] }))).toBe('classic quiz')
    expect(skipReason(assignment(1, 'x', { submission_types: ['wiki_page'] }))).toBe('graded page')
    expect(skipReason(assignment(1, 'x', { submission_types: ['mystery'] }))).toBe('unsupported submission type')
  })

  it('writes an item with no due date outside the graded folders, without a header, and not in the manifest', () => {
    const r = build(inputs({ assignments: [assignment(1, 'Undated', { due_at: null, lock_at: null }), assignment(2, 'Dated')] }))
    expect(file(r, 'unplaced/assignments/undated.md')).toBe('# Undated\n\nDo Undated.\n')
    expect(r.files.has('assignments/undated.md')).toBe(false)
    expect(file(r, '.canvas/manifest-82.json')).not.toContain('Undated')
    expect(r.notes.map((n) => n.message).join('\n')).toMatch(/1 of 2 assignments and graded discussions have no due date in Canvas.*Undated\./)
  })
})

describe('report notes', () => {
  const text = (r: ReturnType<typeof buildRepo>) => r.notes.map((n) => n.message)

  it('says the no-due-date reason once for all undated items, listing their titles', () => {
    const r = build(inputs({ assignments: [assignment(1, 'A', { due_at: null }), assignment(2, 'B', { due_at: null }), assignment(3, 'C')] }))
    const notes = text(r).filter((m) => m.includes('no due date in Canvas'))
    expect(notes).toHaveLength(1)
    expect(notes[0]).toContain('A; B')
    expect(text(r).some((m) => m.startsWith('A: No due date'))).toBe(false)
  })

  it('warns that the schedule is thin when fewer than three items are dated', () => {
    const r = build(inputs({ assignments: [assignment(1, 'A', { due_at: null }), assignment(2, 'B')] }))
    expect(text(r).join('\n')).toMatch(/Only 1 of 2 graded items has a due date/)
    const none = build(inputs({ assignments: [assignment(1, 'A', { due_at: null })] }))
    expect(text(none).join('\n')).toMatch(/No assignment has a due date/)
  })

  it('does not warn about the schedule when three or more are dated', () => {
    const r = build(inputs({ assignments: [assignment(1, 'A'), assignment(2, 'B'), assignment(3, 'C'), assignment(4, 'D', { due_at: null })] }))
    expect(text(r).join('\n')).not.toMatch(/Only \d+ of/)
  })
})

describe('links to other courses', () => {
  it('counts links and files that point at a different course, and ignores this course', () => {
    const files = new Map([
      ['a.md', '[x](https://s.instructure.com/courses/43192/files/1/preview) ![](https://s.instructure.com/courses/43192/files/2) [ok](https://s.instructure.com/courses/82/pages/p)'],
      ['b.md', 'https://s.instructure.com/courses/99'],
      ['c.md', 'https://s.instructure.com/courses/820/pages'],
      ['d.json', 'https://s.instructure.com/courses/555/x'],
    ])
    const r = linksToOtherCourses(files, '82')
    expect(r).toEqual({ links: 4, files: 3, courseIds: ['43192', '820', '99'].sort() })
  })

  it('adds a note to the report only when there are such links', () => {
    const none = build(inputs())
    expect(none.notes.some((n) => n.message.includes('another Canvas course'))).toBe(false)
    const withLink = build(inputs({ syllabusHtml: '<p><a href="https://s.instructure.com/courses/43192/files/9">f</a></p>' }))
    expect(withLink.notes.some((n) => n.message.includes('another Canvas course (course 43192)'))).toBe(true)
  })
})

describe('file names', () => {
  it('never produces two names that differ only by case, or a name Windows rejects', () => {
    const r = build(inputs({ assignments: [assignment(1, 'Lab 1'), assignment(2, 'LAB 1'), assignment(3, 'CON'), assignment(4, '???')] }))
    const names = [...r.files.keys()].filter((k) => k.startsWith('assignments/')).map((k) => k.split('/')[1])
    expect(new Set(names.map((n) => n.toLowerCase())).size).toBe(names.length)
    expect(names).toContain('lab-1.md')
    expect(names).toContain('lab-1-2.md')
    expect(names.every((n) => !/[<>:"|?*]/.test(n) && !/^(con|nul|prn|aux)\./i.test(n))).toBe(true)
  })

  it('does not end a file name in -exam-guide, which the format would read as a page', () => {
    const r = build(inputs({ assignments: [assignment(1, 'Midterm Exam Guide')] }))
    expect([...r.files.keys()].some((k) => k.endsWith('-exam-guide.md'))).toBe(false)
    expect(r.files.has('assignments/midterm-exam-guide-assignment.md')).toBe(true)
  })
})

describe('canvas.toml', () => {
  const r = build(
    inputs({
      assignments: [
        assignment(1, 'A', { due_at: '2026-09-12T05:59:00Z', lock_at: '2026-09-12T05:59:00Z' }),
        assignment(2, 'B', { due_at: '2026-09-19T05:59:00Z', lock_at: '2026-09-19T05:59:00Z' }),
        assignment(3, 'C', { due_at: '2026-09-22T05:59:00Z', unlock_at: '2026-09-21T06:00:00Z', lock_at: '2026-09-22T05:59:00Z', points_possible: 5 }),
      ],
    }),
  )
  const toml = file(r, 'canvas.toml')

  it('writes the term, a policy, the layout and per-file overrides', () => {
    expect(toml).toContain('[term]\ntimezone = "America/Denver"\nfirst_monday = 2026-09-07\n')
    expect(toml).toContain('total_points = 25\n')
    expect(toml).toContain('[term.policy.lab]\ndue = "fri 23:59"\n')
    expect(toml).toContain('[layout.gradable]\nlab = "assignments/*.md"\ndiscussion = "discussions/*.md"\n')
    expect(toml).toContain('[override."assignments/c.md"]\ndue = "mon 23:59"\nunlock = "mon 00:00"\n')
  })

  it('has no override for an item that matches its policy', () => {
    expect(toml).not.toContain('[override."assignments/a.md"]')
  })

  it('writes a policy even when nothing can be placed, so the file is still valid', () => {
    const empty = file(build(inputs()), 'canvas.toml')
    expect(empty).toContain('[term.policy.lab]\ndue = "sun 23:59"\n')
    expect(empty).toContain('total_points = 0\n')
  })

  it('escapes quotes in a path', () => {
    const q = file(build(inputs({ assignments: [assignment(1, 'A'), assignment(2, 'B', { due_at: '2026-09-14T05:59:00Z', lock_at: '2026-09-14T05:59:00Z' })] })), 'canvas.toml')
    expect(q).not.toContain('\\"\\"')
  })
})

describe('the syllabus', () => {
  it('is written as syllabus.md and recorded against the course', () => {
    const r = build(inputs({ syllabusHtml: '<h2>Policies</h2><p>Be kind.</p>' }))
    expect(file(r, 'syllabus.md')).toBe('# Syllabus\n\n## Policies\n\nBe kind.\n')
    const m = JSON.parse(file(r, '.canvas/manifest-82.json'))
    expect(m.entries['syllabus.md']).toEqual({ kind: 'syllabus', canvas_id: '82', page_url: '', title: 'Syllabus', extra: {} })
  })

  it('is still written, with a warning, when the course has none', () => {
    const r = build(inputs({ syllabusHtml: null }))
    expect(file(r, 'syllabus.md')).toBe('# Syllabus\n')
    expect(r.notes.map((n) => n.message).join('\n')).toMatch(/no syllabus/)
  })
})

describe('the manifest', () => {
  it('uses the format’s exact text form: sorted keys, two-space indent, non-ASCII escaped, trailing newline', () => {
    const text = buildManifest(
      new Map([
        ['b.md', { kind: 'assignment' as const, canvasId: '2', title: 'Café' }],
        ['a.md', { kind: 'discussion' as const, canvasId: '1', title: 'Hi', assignmentId: '9' }],
      ]),
    )
    expect(text).toBe(
      '{\n  "entries": {\n    "a.md": {\n      "canvas_id": "1",\n      "extra": {\n        "assignment_id": "9"\n      },\n      "kind": "discussion",\n      "page_url": "",\n      "title": "Hi"\n    },\n    "b.md": {\n      "canvas_id": "2",\n      "extra": {},\n      "kind": "assignment",\n      "page_url": "",\n      "title": "Caf\\u00e9"\n    }\n  }\n}\n',
    )
  })

  it('records every written, placed file against its Canvas id, and is named for the course', () => {
    const r = build(inputs({ assignments: [assignment(77, 'Reflection')] }))
    const m = JSON.parse(file(r, '.canvas/manifest-82.json'))
    expect(m.entries['assignments/reflection.md']).toEqual({ kind: 'assignment', canvas_id: '77', page_url: '', title: 'Reflection', extra: {} })
  })
})
