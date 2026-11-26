import { describe, expect, it } from 'vitest'
import { isPartial, linkedFileName, scopeLine, WHOLE_COURSE } from './linkedScope'

describe('scopeLine', () => {
  it('says whole course when nothing was left out', () => {
    expect(scopeLine('items', 38, 38, false)).toBe(WHOLE_COURSE)
  })

  it('counts this file’s own kind when items were chosen', () => {
    expect(scopeLine('rubrics', 6, 8, true)).toBe(
      'Linked extraction · selected rubrics only (6 of 8). This file does not include everything in the course.',
    )
  })

  it('says whole course for a file that ended up with everything, even from a partial selection', () => {
    expect(scopeLine('quizzes', 3, 3, true)).toBe(WHOLE_COURSE)
  })

  it('is only partial when the line says so', () => {
    expect(isPartial(scopeLine('items', 12, 38, true))).toBe(true)
    expect(isPartial(scopeLine('items', 38, 38, true))).toBe(false)
  })
})

describe('linkedFileName', () => {
  it('names the file and marks a partial one', () => {
    expect(linkedFileName('BIO 101', 'Rubrics', false)).toBe('BIO 101 — Linked Extraction — Rubrics')
    expect(linkedFileName('BIO 101', 'Rubrics', true)).toBe('BIO 101 — Linked Extraction — Rubrics (selected items)')
  })
})
