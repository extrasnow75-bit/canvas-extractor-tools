import { describe, it, expect } from 'vitest'
import { differences, fingerprint, mergeGroup, plural, proposeName, proposePlan, headingName, matchHeadings, uniqueTabName, KIND_COLOR, moduleNumber, settingsTabLinkText, withoutNumbering } from './comprehensivePlan'
import type { SettingsTab } from './settingsExport'
import { ASSIGNMENT_TEMPLATE, CLASSIC_QUIZ_TEMPLATE, COURSE_SETTINGS_TEMPLATE } from './settingsTemplates'
import type { CellValue } from './settingsMapping'

function quiz(id: number, label: string, values: Record<string, CellValue>): SettingsTab {
  return {
    template: CLASSIC_QUIZ_TEMPLATE,
    title: `CQ - ${label}`,
    heading: `${label} Settings Table`,
    values: new Map(Object.entries(values)),
    source: { key: `quiz-${id}`, label, kind: 'quiz', quizId: id },
  }
}

function asgn(id: number, label: string, values: Record<string, CellValue>): SettingsTab {
  return {
    template: ASSIGNMENT_TEMPLATE,
    title: `A - ${label}`,
    heading: `${label} Settings Table`,
    values: new Map(Object.entries(values)),
    source: { key: `asgn-${id}`, label, kind: 'asgn', assignmentId: id },
  }
}

const course: SettingsTab = {
  template: COURSE_SETTINGS_TEMPLATE,
  title: 'Course Settings',
  heading: 'Course Settings Table',
  values: new Map(),
  source: { key: 'course-settings', label: 'Course Settings', kind: 'course' },
}

describe('proposeName', () => {
  it('keeps the words the titles share, plural', () => {
    expect(proposeName(['Module 1 Quiz', 'Module 2 Quiz', 'Module 3 Quiz'])).toBe('Module Quizzes')
    expect(proposeName(['Lab Report 1', 'Lab Report 2'])).toBe('Lab Reports')
    expect(proposeName(['Week 1 Discussion', 'Week 2 Discussion'])).toBe('Week Discussions')
  })

  it('falls back to the first title and a count when nothing is shared', () => {
    expect(proposeName(['Essay', 'Final Project', 'Poster'])).toBe('Essay and 2 more')
  })

  it('drops numbers and trailing punctuation from the shared words', () => {
    expect(proposeName(['Project #1: Checkpoint', 'Project #2: Checkpoint'])).toBe('Project Checkpoints')
  })

  it('finds shared words anywhere in the titles, not only at the start and end', () => {
    expect(
      proposeName([
        '1.06 Video Discussion: Class Introductions - Replies',
        '1.08 Discussion: Bird Behavior and Adaptations - Replies',
      ]),
    ).toBe('Discussion Replies')
  })

  it('does not start or end a name with a small word', () => {
    expect(proposeName(['Rivers and Lakes', 'Mountains and Valleys'])).toBe('Rivers and Lakes and 1 more')
  })

  it('returns a lone title unchanged', () => {
    expect(proposeName(['Final Exam'])).toBe('Final Exam')
  })
})

describe('plural', () => {
  it('handles the endings course titles use', () => {
    expect(plural('Quiz')).toBe('Quizzes')
    expect(plural('Activity')).toBe('Activities')
    expect(plural('Box')).toBe('Boxes')
    expect(plural('Reports')).toBe('Reports')
    expect(plural('Exam')).toBe('Exams')
  })
})

describe('fingerprint and differences', () => {
  it('ignores points and the per-item rows', () => {
    const a = quiz(1, 'Module 1 Quiz', { Score: '10', 'Shuffle Answers': true })
    const b = quiz(2, 'Module 2 Quiz', { Score: '15', 'Shuffle Answers': true })
    expect(fingerprint(a)).toBe(fingerprint(b))
  })

  it('lists the settings that differ, as a person reads them', () => {
    const a = quiz(1, 'A', { 'Time Limit': true, 'Shuffle Answers': true })
    const b = quiz(2, 'B', { 'Time Limit': true, 'Shuffle Answers': false })
    expect(differences(a, b)).toEqual([{ label: 'Shuffle Answers', here: 'Yes', there: 'No' }])
  })

  it('ignores typed values: only dropdowns and tick boxes keep items apart', () => {
    const a = quiz(1, 'A', { 'Time Limit': true, time_limit_minutes: '30 minutes' })
    const b = quiz(2, 'B', { 'Time Limit': true, time_limit_minutes: '45 minutes' })
    expect(differences(a, b)).toEqual([])
  })

  it('never compares different kinds', () => {
    expect(differences(quiz(1, 'A', {}), asgn(2, 'B', {}))).toEqual([])
  })
})

describe('proposePlan', () => {
  const quizzes = [1, 2, 3].map((n) => quiz(n, `Module ${n} Quiz`, { 'Shuffle Answers': true, 'Time Limit': true, time_limit_minutes: '30 minutes' }))
  const nearQuiz = quiz(8, 'Module 8 Quiz', { 'Shuffle Answers': false, 'Time Limit': true, time_limit_minutes: '45 minutes' })
  const odd = quiz(9, 'Final Exam', { 'Shuffle Answers': false, 'Time Limit': false, 'Allow Multiple Attempts': true, 'Require a student access code': true })

  it('groups identical items and keeps the course tab on its own', () => {
    const plan = proposePlan([course, ...quizzes, odd], true)
    expect(plan.tabs.map((t) => [t.name, t.itemKeys])).toEqual([
      ['Course Settings', ['course-settings']],
      ['Module Quizzes', ['quiz-1', 'quiz-2', 'quiz-3']],
      ['Final Exam', ['quiz-9']],
    ])
  })

  it('reports an item one setting away as a near match, kept separate', () => {
    const plan = proposePlan([...quizzes, nearQuiz, odd], true)
    expect(plan.tabs).toHaveLength(3)
    expect(plan.near).toEqual([
      { itemKey: 'quiz-8', tabId: plan.tabs[0].id, diffs: [{ label: 'Shuffle Answers', here: 'No', there: 'Yes' }] },
    ])
  })

  it('gives every item its own tab when combining is off', () => {
    const plan = proposePlan([course, ...quizzes], false)
    expect(plan.tabs.map((t) => t.name)).toEqual(['Course Settings', 'Module 1 Quiz', 'Module 2 Quiz', 'Module 3 Quiz'])
    expect(plan.near).toEqual([])
  })

  it('never groups items of different kinds', () => {
    const plan = proposePlan([quiz(1, 'X', {}), asgn(1, 'X', {})], true)
    expect(plan.tabs).toHaveLength(2)
  })

  it('keeps proposed names unique', () => {
    const plan = proposePlan([quiz(1, 'Quiz', {}), quiz(2, 'Quiz', { 'Shuffle Answers': true })], true)
    expect(new Set(plan.tabs.map((t) => t.name.toLowerCase())).size).toBe(2)
  })
})

describe('mergeGroup', () => {
  it('shows one value where items agree and lists values where they differ', () => {
    const members = [
      asgn(1, 'Project 1', { 'Assignment Group': 'Individual Projects', Points: '10', 'Text Entry': true }),
      asgn(2, 'Project 2', { 'Assignment Group': 'Individual Projects', Points: '10', 'Text Entry': true }),
      asgn(3, 'Project 4', { 'Assignment Group': 'Team Project', Points: '50', 'Text Entry': false }),
    ]
    const { tab } = mergeGroup(members, 'A - Project Checkpoints', 'Project Checkpoints')
    expect(tab.values.get('Assignment Group')).toBe('Project 1, Project 2: Individual Projects\nProject 4: Team Project')
    expect(tab.values.get('Points')).toBe('Project 1, Project 2: 10\nProject 4: 50')
    expect(tab.values.get('Text Entry')).toBe('Project 1, Project 2: Yes\nProject 4: No')
    // A differing checkbox row becomes text; an agreeing one keeps its kind.
    expect(tab.template.rows.find((r) => r.key === 'Text Entry')?.kind).toBe('text')
    expect(tab.template.rows.find((r) => r.key === 'Website URL')?.kind).toBe('checkbox')
    expect(tab.heading).toBe('Project Checkpoints Settings Table')
    expect(tab.title).toBe('A - Project Checkpoints')
  })

  it('leaves an unmapped row as a placeholder rather than asserting a value', () => {
    const { tab } = mergeGroup([asgn(1, 'A', {}), asgn(2, 'B', {})], 'A - X', 'X')
    expect(tab.values.has('Rubric')).toBe(false)
  })

  it('lists every quiz in Quiz Questions, each linked to its heading', () => {
    const members = [quiz(1, 'Module 1 Quiz', {}), quiz(2, 'Module 2 Quiz', {})]
    const { tab, linkedRows } = mergeGroup(members, 'CQ - Module Quizzes', 'Module Quizzes', (m) =>
      m.source?.quizId === 1 ? 'https://docs.google.com/document/d/q/edit#heading=h.one' : undefined,
    )
    expect(tab.values.get('quiz_questions')).toBe('Module 1 Quiz\nModule 2 Quiz')
    const row = CLASSIC_QUIZ_TEMPLATE.rows.findIndex((r) => r.key === 'quiz_questions')
    expect(linkedRows).toEqual([
      { row, text: 'Module 1 Quiz\nModule 2 Quiz', links: [{ start: 0, end: 13, uri: 'https://docs.google.com/document/d/q/edit#heading=h.one' }] },
    ])
  })
})

describe('headingName', () => {
  it('drops the type letters', () => {
    expect(headingName('D - Course Questions')).toBe('Course Questions')
    expect(headingName('Course Settings')).toBe('Course Settings')
  })

  it('leaves a bracket that is part of the title', () => {
    expect(headingName('Assignment Text Entry (Journal)')).toBe('Assignment Text Entry (Journal)')
  })
})

describe('matchHeadings', () => {
  it('pairs by title even when the document has extra Heading 2s', () => {
    const order = [
      { id: '1', title: '1.09 Module Quiz' },
      { id: '2', title: 'Final Exam' },
    ]
    const headings = [
      { text: '1.09 Module Quiz', headingId: 'h.a' },
      { text: 'Instructions', headingId: 'h.extra' },
      { text: 'Final\u00a0Exam', headingId: 'h.b' },
    ]
    expect(Object.fromEntries(matchHeadings(order, headings))).toEqual({ '1': 'h.a', '2': 'h.b' })
  })

  it('keeps two quizzes with the same title apart', () => {
    const order = [
      { id: '1', title: 'Quiz' },
      { id: '2', title: 'Quiz' },
    ]
    const headings = [
      { text: 'Quiz', headingId: 'h.1' },
      { text: 'Quiz', headingId: 'h.2' },
    ]
    expect(Object.fromEntries(matchHeadings(order, headings))).toEqual({ '1': 'h.1', '2': 'h.2' })
  })
})

describe('mergeGroup rubric row', () => {
  const row = ASSIGNMENT_TEMPLATE.rows.findIndex((r) => r.key === 'link_to_rubric')

  it('links a lone item to its rubric heading', () => {
    const { tab, linkedRows } = mergeGroup([asgn(1, '1.04 Bird Count', {})], 'A - 1.04 Bird Count', '1.04 Bird Count', undefined, () => ({
      title: 'Bird Count Rubric',
      uri: 'https://docs.google.com/document/d/r/edit#heading=h.r',
    }))
    expect(tab.values.get('link_to_rubric')).toBe('Bird Count Rubric')
    // One link over the whole cell: a cell-level link, not rich text.
    expect(linkedRows).toEqual([])
    expect(tab.template.rows[row].valueLink).toBe('https://docs.google.com/document/d/r/edit#heading=h.r')
  })

  it('lists each item’s rubric on a shared tab, linking only the rubric titles', () => {
    const { tab, linkedRows } = mergeGroup([asgn(1, 'Lab 1', {}), asgn(2, 'Lab 2', {})], 'A - Labs', 'Labs', undefined, (m) =>
      m.source?.assignmentId === 1 ? { title: 'Lab Rubric', uri: 'u' } : undefined,
    )
    expect(tab.values.get('link_to_rubric')).toBe('Lab 1: Lab Rubric\nLab 2: No rubric')
    expect(linkedRows[0].links).toEqual([{ start: 7, end: 17, uri: 'u' }])
  })

  it('keeps the template placeholder when no item has a rubric', () => {
    const { tab } = mergeGroup([asgn(1, 'A', {})], 'A - A', 'A')
    expect(tab.values.has('link_to_rubric')).toBe(false)
    expect(tab.template.rows[row].kind).toBe(ASSIGNMENT_TEMPLATE.rows[row].kind)
  })
})

describe('tab name length', () => {
  it('keeps a lone item’s full title up to 60 characters, not the Settings tables tool’s 31', () => {
    const long = 'Discussion Class Introductions and Expectations'
    const t = asgn(5, long, {})
    t.title = `A - ${long}`.slice(0, 31)
    const plan = proposePlan([t], true)
    expect(plan.tabs[0].name).toBe(long)
  })

  it('cuts a name longer than 60 characters', () => {
    const plan = proposePlan([asgn(6, 'x'.repeat(80), {})], true)
    expect(plan.tabs[0].name.length).toBe(60)
  })
})

describe('uniqueTabName', () => {
  it('lets an assignment and a discussion keep the same name', () => {
    const used = new Set<string>()
    expect(uniqueTabName('Assignment', 'Course Questions', used)).toBe('Course Questions')
    expect(uniqueTabName('Discussion', 'Course Questions', used)).toBe('Course Questions')
  })

  it('numbers a second tab of the same type and name', () => {
    const used = new Set<string>()
    uniqueTabName('Discussion', 'Intro', used)
    expect(uniqueTabName('Discussion', 'Intro', used)).toBe('Intro (2)')
  })
})

describe('KIND_COLOR', () => {
  it('colours assignments blue, discussions green and quizzes red, as the template does; course settings none', () => {
    expect(KIND_COLOR['Course Settings']).toBeUndefined()
    expect(KIND_COLOR.Assignment).toBe('3C78D8')
    expect(KIND_COLOR.Discussion).toBe('93C47D')
    expect(KIND_COLOR['Classic Quiz']).toBe('E06666')
  })
})

describe('tab names without activity numbers', () => {
  const modules = new Map<string, string>([
    ['quiz-1', 'Module 1: The Science of Birds'],
    ['quiz-2', 'Module 1: The Science of Birds'],
    ['asgn-3', 'Module 2: Flight'],
    ['asgn-4', 'Start Here'],
  ])
  const moduleOf = (t: SettingsTab) => modules.get(t.source?.key ?? '')
  const items = [
    course,
    quiz(1, '1.01 Syllabus Quiz', { 'Shuffle Answers': true }),
    quiz(2, '1.09 Module Quiz', { 'Shuffle Answers': false }),
    asgn(3, '2.04 Bird Count', {}),
    asgn(4, '0.02 Introductions', { 'Text Entry': true }),
  ]

  it('names a lone item for its module and kind, lettering repeats, and keeps other titles without the number', () => {
    const plan = proposePlan(items, false, moduleOf)
    expect(plan.tabs.map((t) => t.name)).toEqual(['Course Settings', 'Module 1 Quiz A', 'Module 1 Quiz B', 'Module 2 Assignment', 'Introductions'])
  })

  it('names grouped tabs from the shared words, never the numbers', () => {
    const plan = proposePlan([quiz(1, '1.09 Module Quiz', {}), quiz(2, '2.09 Module Quiz', {})], true, moduleOf)
    expect(plan.tabs.map((t) => t.name)).toEqual(['Module Quizzes'])
  })

  it('reads the module number and strips the activity number', () => {
    expect(moduleNumber('Module 12 - Migration')).toBe(12)
    expect(moduleNumber('Start Here')).toBeUndefined()
    expect(withoutNumbering('1.09 Module Quiz')).toBe('Module Quiz')
    expect(withoutNumbering('Introductions')).toBe('Introductions')
  })

  it('words the content document link for the tab, a letter last', () => {
    expect(settingsTabLinkText('Module 1 Quiz')).toBe('Module 1 Quiz Settings Tab')
    expect(settingsTabLinkText('Module 1 Quiz B')).toBe('Module 1 Quiz Settings Tab B')
    expect(settingsTabLinkText('Discussion Replies')).toBe('Discussion Replies Settings Tab')
  })
})
