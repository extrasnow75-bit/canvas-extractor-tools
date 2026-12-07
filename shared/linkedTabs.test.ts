import { describe, expect, it } from 'vitest'
import { KIND_COLOR, prefixFor, sheetTabName, withoutPrefix } from './linkedTabs'

describe('linked extraction tab names', () => {
  it('puts the type letters in front of the name', () => {
    expect(sheetTabName('Assignment', 'Essay')).toBe('A - Essay')
    expect(sheetTabName('Classic Quiz', 'Module 1 Quiz')).toBe('CQ - Module 1 Quiz')
    expect(sheetTabName('Course Settings', 'Course Settings')).toBe('Course Settings')
  })

  it('tells an assignment and a discussion with the same name apart', () => {
    expect(sheetTabName('Assignment', 'Course Questions')).not.toBe(sheetTabName('Discussion', 'Course Questions'))
  })

  it('takes the letters off again for the heading', () => {
    expect(withoutPrefix('D - Group Discussions')).toBe('Group Discussions')
    expect(withoutPrefix('Assignment Text Entry (Journal)')).toBe('Assignment Text Entry (Journal)')
  })

  it('has no letters for Course Settings', () => {
    expect(prefixFor('Course Settings')).toBe('')
  })

  it('colours assignments blue, discussions green and quizzes red, as the template does; course settings none', () => {
    expect(KIND_COLOR['Course Settings']).toBeUndefined()
    expect(KIND_COLOR.Assignment).toBe('3C78D8')
    expect(KIND_COLOR.Discussion).toBe('93C47D')
    expect(KIND_COLOR['Classic Quiz']).toBe('E06666')
  })
})
