import { describe, expect, it } from 'vitest'
import { trailingBreaksAsBlankLines } from './trailingBreaks'
import { formatCleanBody } from './cleanFormat'

describe('trailingBreaksAsBlankLines', () => {
  it('turns breaks past the first at a paragraph end into blank paragraphs', () => {
    expect(trailingBreaksAsBlankLines('<p>a<br /><br /></p><h2>B</h2>', '<p>-</p>')).toBe('<p>a</p><p>-</p><h2>B</h2>')
    expect(trailingBreaksAsBlankLines('<p><b>a<br><br><br></b></p>', '<p>-</p>')).toBe('<p><b>a</b></p><p>-</p><p>-</p>')
  })

  it('leaves one break at the end, and breaks inside a paragraph, alone', () => {
    expect(trailingBreaksAsBlankLines('<p>a<br></p>')).toBe('<p>a<br></p>')
    expect(trailingBreaksAsBlankLines('<p>a<br><br>b</p>')).toBe('<p>a<br><br>b</p>')
  })

  it('applies to the Clean course document too', () => {
    const html = formatCleanBody('<p>Mountain Time.<br /><br /></p><h2>Note About Grading</h2>')
    expect(html).not.toMatch(/<br/i)
    expect(html).toMatch(/Mountain Time\.<\/p><p [^>]*>&nbsp;<\/p>/)
  })
})
