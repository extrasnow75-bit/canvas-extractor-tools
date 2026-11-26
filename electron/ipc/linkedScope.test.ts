import { describe, expect, it } from 'vitest'
import { isPartial, ITEMS, linkedFileName, QUIZZES, RUBRICS, scopeLine, SETTINGS_TABLES, WHOLE_COURSE } from './linkedScope'

describe('scopeLine', () => {
  it('says whole course when nothing was left out', () => {
    expect(scopeLine(ITEMS, 38, 38, false)).toBe(WHOLE_COURSE)
  })

  it('counts this file’s own kind when items were chosen', () => {
    expect(scopeLine(RUBRICS, 3, 10, true)).toBe(
      'Linked extraction · selected rubrics only (3 of 10). This document does not include every rubric in the course.',
    )
    expect(scopeLine(SETTINGS_TABLES, 20, 30, true, 'Sheet')).toBe(
      'Linked extraction · selected settings tables only (20 of 30). This Sheet does not include every settings table in the course.',
    )
  })

  it('says whole course for a file that ended up with everything, even from a partial selection', () => {
    expect(scopeLine(QUIZZES, 3, 3, true)).toBe(WHOLE_COURSE)
  })

  it('is only partial when the line says so', () => {
    expect(isPartial(scopeLine(ITEMS, 12, 38, true))).toBe(true)
    expect(isPartial(scopeLine(ITEMS, 38, 38, true))).toBe(false)
  })
})

describe('linkedFileName', () => {
  it('names the file and marks a partial one', () => {
    expect(linkedFileName('BIO 101', 'Rubrics', false)).toBe('BIO 101 — Linked Extraction — Rubrics')
    expect(linkedFileName('BIO 101', 'Rubrics', true)).toBe('BIO 101 — Linked Extraction — Rubrics (selected items)')
  })
})
