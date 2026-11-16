import { describe, it, expect } from 'vitest'
import { buildModules, Targets } from './markdownModules'

const targets: Targets = {
  page: (s) => (s === 'week-1' ? 'pages/week-1.md' : null),
  assignment: (id) => (id === 5 ? 'assignments/essay.md' : null),
  discussion: (id) => (id === 7 ? 'discussions/intro.md' : null),
  quiz: (id) => (id === 45 ? 'quizzes/quiz-2.md' : null),
  file: (id) => (id === 8 ? 'files/slides.pdf' : null),
}

describe('buildModules', () => {
  const m = {
    name: 'Week 1',
    items: [
      { id: 1, type: 'SubHeader', title: 'Read first' },
      { id: 2, type: 'Page', title: 'Welcome', page_url: 'week-1' },
      { id: 3, type: 'Assignment', title: 'Essay', content_id: 5, indent: 1 },
      { id: 4, type: 'Discussion', title: 'Intro', content_id: 7 },
      { id: 5, type: 'Quiz', title: 'Quiz 1', content_id: 44 },
      { id: 6, type: 'File', title: 'Slides', content_id: 8 },
      { id: 7, type: 'ExternalUrl', title: 'Library', external_url: 'https://lib.example.com' },
      { id: 8, type: 'ExternalTool', title: 'Zoom' },
    ],
  }
  const r = buildModules([m], targets)

  it('names written items by path and the rest by id', () => {
    expect(r.toml).toContain('[[module]]\ntitle = "Week 1"')
    expect(r.toml).toContain('{ header = "Read first" }')
    expect(r.toml).toContain('    "pages/week-1.md",')
    expect(r.toml).toContain('    "assignments/essay.md",')
    expect(r.toml).toContain('    "discussions/intro.md",')
    expect(r.toml).toContain('{ quiz = 44, title = "Quiz 1" }')
    expect(r.toml).toContain('"files/slides.pdf",')
    expect(r.toml).toContain('{ url = "https://lib.example.com", title = "Library" }')
  })
  it('names a written quiz by path', () => {
    const out = buildModules([{ name: 'M', items: [{ id: 3, type: 'Quiz', title: 'Quiz 2', content_id: 45 }] }], targets)
    expect(out.toml).toContain('"quizzes/quiz-2.md"')
    expect(out.itemTargets.get('3')).toBe('quizzes/quiz-2.md')
  })
  it('names an unwritten assignment by id', () => {
    const out = buildModules([{ name: 'M', items: [{ type: 'Assignment', title: 'Late', content_id: 99 }] }], targets)
    expect(out.toml).toContain('{ assignment = 99, title = "Late" }')
  })
  it('says what cannot be written', () => {
    expect(r.toml).not.toContain('Zoom')
    const w = r.notes.find((n) => n.severity === 'warning')
    expect(w?.message).toContain('external tool (LTI) item')
    expect(w?.message).toContain('"Zoom" in "Week 1"')
    expect(r.notes.some((n) => n.message.includes('indented'))).toBe(true)
  })
  it('remembers where each module item leads', () => {
    expect(r.itemTargets.get('2')).toBe('pages/week-1.md')
    expect(r.itemTargets.get('3')).toBe('assignments/essay.md')
    expect(r.itemTargets.has('5')).toBe(false)
  })
  it('escapes quotes in titles', () => {
    const out = buildModules([{ name: 'A "b"', items: [] }], targets)
    expect(out.toml).toContain('title = "A \\"b\\""')
  })
})
