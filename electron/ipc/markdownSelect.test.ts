import { describe, it, expect } from 'vitest'
import { restrictToModules } from './markdownSelect'
import type { RawCourseData } from './markdownReport'

const data: RawCourseData = {
  courseId: '7', courseName: 'C', courseCode: null, unreadable: [],
  modules: [
    { id: 1, name: 'One', items: [{ type: 'Page', page_url: 'a' }, { type: 'Assignment', content_id: 10 }, { type: 'Discussion', content_id: 100 }, { type: 'Quiz', content_id: 400 }] },
    { id: 2, name: 'Two', items: [{ type: 'Page', page_url: 'b' }, { type: 'Assignment', content_id: 20 }] },
  ],
  pages: [{ url: 'a' }, { url: 'b' }, { url: 'loose' }],
  assignments: [{ id: 10 }, { id: 20 }, { id: 30 }, { id: 300 }],
  discussions: [{ id: 100, assignment: { id: 300 } }, { id: 101 }],
  quizzes: [{ id: 400 }, { id: 401 }],
  rubrics: [], files: [],
}

describe('restrictToModules', () => {
  it('keeps the chosen module and only what it holds', () => {
    const r = restrictToModules(data, new Set(['1']))
    expect(r.modules.map((m) => m.name)).toEqual(['One'])
    expect(r.pages.map((p) => p.url)).toEqual(['a'])
    expect(r.assignments.map((a) => a.id).sort()).toEqual([10, 300])
    expect(r.discussions.map((d) => d.id)).toEqual([100])
    expect(r.quizzes.map((q) => q.id)).toEqual([400])
  })
  it('keeps several modules, and nothing when none is chosen', () => {
    expect(restrictToModules(data, new Set(['1', '2'])).pages.map((p) => p.url)).toEqual(['a', 'b'])
    const none = restrictToModules(data, new Set())
    expect(none.modules).toEqual([])
    expect(none.pages).toEqual([])
  })
})
