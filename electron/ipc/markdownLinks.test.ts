import { describe, it, expect } from 'vitest'
import { rewriteCanvasLinks, LinkStats, Resolver } from './markdownLinks'

const BASE = 'https://school.instructure.com'
const fresh = (): LinkStats => ({ rewritten: 0, left: {} })
const known: Record<string, string> = { 'page:week-1': 'pages/week-1.md', 'assignment:5': 'assignments/essay.md', 'moduleItem:900': 'pages/week-1.md', 'discussion:7': 'discussions/intro.md' }
const resolver: Resolver = (kind, ident) => known[`${kind}:${ident}`] ?? null

const run = (text: string, from = 'assignments/essay.md', stats = fresh()) => ({
  out: rewriteCanvasLinks(text, from, '123', BASE, resolver, stats),
  stats,
})

describe('rewriteCanvasLinks', () => {
  it('turns a Canvas page address into a path relative to the file', () => {
    expect(run('[Week 1](/courses/123/pages/week-1)').out).toBe('[Week 1](../pages/week-1.md)')
    expect(run('[Week 1](https://school.instructure.com/courses/123/pages/week-1)').out).toBe('[Week 1](../pages/week-1.md)')
  })
  it('works from the folder root and from a sibling folder', () => {
    expect(run('[x](/courses/123/assignments/5)', 'syllabus.md').out).toBe('[x](assignments/essay.md)')
    expect(run('[x](/courses/123/discussions/7)', 'pages/a.md').out).toBe('[x](/courses/123/discussions/7)')
    expect(run('[x](/courses/123/discussion_topics/7)', 'pages/a.md').out).toBe('[x](../discussions/intro.md)')
  })
  it('keeps a heading fragment and drops the module-item query', () => {
    expect(run('[x](/courses/123/pages/week-1?module_item_id=9#goals)').out).toBe('[x](../pages/week-1.md#goals)')
  })
  it('follows a module item link to what it holds', () => {
    expect(run('[x](/courses/123/modules/items/900)').out).toBe('[x](../pages/week-1.md)')
  })
  it('rewrites an href in raw HTML', () => {
    expect(run('<a href="/courses/123/pages/week-1">x</a>').out).toBe('<a href="../pages/week-1.md">x</a>')
  })
  it('leaves and counts a link whose target was not written', () => {
    const { out, stats } = run('[q](/courses/123/quizzes/44) [f](/courses/123/files/8/download)')
    expect(out).toBe('[q](/courses/123/quizzes/44) [f](/courses/123/files/8/download)')
    expect(stats.left).toEqual({ quiz: 1, file: 1 })
    expect(stats.rewritten).toBe(0)
  })
  it('does not touch another course or another site', () => {
    const t = '[a](/courses/999/pages/week-1) [b](https://other.instructure.com/courses/123/pages/week-1)'
    expect(run(t).out).toBe(t)
  })
  it('does not touch plain text that mentions an address', () => {
    expect(run('see /courses/123/pages/week-1 for more').out).toBe('see /courses/123/pages/week-1 for more')
  })
})
