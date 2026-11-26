import { describe, it, expect } from 'vitest'
import { freeName, moveItem, renameProblem, type ReviewTab } from './comprehensiveReview'
import type { PlanItem } from '../types'

const items = new Map<string, PlanItem>([
  ['q1', { key: 'q1', label: 'Module 1 Quiz', kind: 'Classic Quiz' }],
  ['q2', { key: 'q2', label: 'Module 2 Quiz', kind: 'Classic Quiz' }],
  ['q8', { key: 'q8', label: 'Module 8 Quiz', kind: 'Classic Quiz' }],
  ['a1', { key: 'a1', label: 'Essay', kind: 'Assignment' }],
])

const tabs: ReviewTab[] = [
  { id: 'quiz', kind: 'Classic Quiz', name: 'Module Quizzes', itemKeys: ['q1', 'q2'] },
  { id: 'm8', kind: 'Classic Quiz', name: 'Module 8 Quiz', itemKeys: ['q8'] },
  { id: 'essay', kind: 'Assignment', name: 'Essay', itemKeys: ['a1'] },
]

describe('moveItem', () => {
  it('moves into another tab and drops the tab it left empty', () => {
    const { tabs: next, openId } = moveItem(tabs, 'q8', 'quiz', items, 'n1')
    expect(next.map((t) => [t.id, t.itemKeys])).toEqual([
      ['quiz', ['q1', 'q2', 'q8']],
      ['essay', ['a1']],
    ])
    expect(openId).toBe('quiz')
  })

  it('gives an item its own tab, named after it, next to the one it left', () => {
    const { tabs: next, openId } = moveItem(tabs, 'q2', 'own', items, 'n1')
    expect(next.map((t) => t.name)).toEqual(['Module Quizzes', 'Module 2 Quiz', 'Module 8 Quiz', 'Essay'])
    expect(openId).toBe('n1')
  })

  it('starts a new tab', () => {
    const { tabs: next } = moveItem(tabs, 'q1', 'new', items, 'n1')
    expect(next.find((t) => t.id === 'n1')).toEqual({ id: 'n1', kind: 'Classic Quiz', name: 'New tab', itemKeys: ['q1'] })
  })

  it('names a second new tab so it does not clash with the first', () => {
    const first = moveItem(tabs, 'q1', 'new', items, 'n1').tabs
    const { tabs: next } = moveItem(first, 'q2', 'new', items, 'n2')
    expect(next.find((t) => t.id === 'n2')?.name).toBe('New tab (2)')
  })

  it('refuses to put an item in a tab of another kind', () => {
    expect(moveItem(tabs, 'a1', 'quiz', items, 'n1').tabs).toBe(tabs)
  })
})

describe('renameProblem', () => {
  it('blocks an empty or duplicate name', () => {
    expect(renameProblem({ ...tabs[0], name: '  ' }, tabs)?.blocking).toBe(true)
    expect(renameProblem({ ...tabs[0], name: 'MODULE 8 QUIZ' }, tabs)?.blocking).toBe(true)
  })

  it('lets tabs of different types share a name, since the Sheet puts their letters in front', () => {
    expect(renameProblem({ ...tabs[0], name: 'Essay' }, tabs)).toBeNull()
  })

  it('warns, without blocking, about a long name or refused characters', () => {
    expect(renameProblem({ ...tabs[0], name: 'CQ - ' + 'A name that is far too long for a tab, even at sixty'.repeat(2) }, tabs)).toMatchObject({ blocking: false })
    expect(renameProblem({ ...tabs[0], name: 'CQ - Week 1/2' }, tabs)).toMatchObject({ blocking: false })
  })

  it('accepts a good name', () => {
    expect(renameProblem({ ...tabs[0], name: 'CQ - Weekly Quizzes' }, tabs)).toBeNull()
  })
})

describe('freeName', () => {
  const taken: ReviewTab[] = [{ id: 'a', kind: 'Assignment', name: 'Course Questions', itemKeys: ['x'] }]

  it('keeps a name nobody has', () => {
    expect(freeName('Discussion', 'Introductions', taken)).toBe('Introductions')
  })

  it('keeps a name only another type has', () => {
    expect(freeName('Discussion', 'Course Questions', taken)).toBe('Course Questions')
  })

  it('numbers a name this type already has', () => {
    expect(freeName('Assignment', 'Course Questions', taken)).toBe('Course Questions (2)')
  })
})
