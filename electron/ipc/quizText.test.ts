import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ app: { getPath: () => '' }, safeStorage: {}, shell: {}, BrowserWindow: class {} }))
const { stripHtml, decodeHtmlEntities } = await import('./quizText')
const { classicBankNote, quizDoneMessage } = await import('./quizExport')

describe('stripHtml', () => {
  it('keeps the blank line Canvas shows after a paragraph that ends in two line breaks', () => {
    const text = stripHtml('<p>Due Sunday, Mountain Time.<br /><br /></p><h2>Note About Grading</h2>')
    expect(text).toBe('Due Sunday, Mountain Time.\n\nNote About Grading')
  })

  it('decodes named and numeric entities in one pass', () => {
    expect(stripHtml('<p>It&#8217;s 5&deg; &mdash; caf&eacute; &amp; &#x2019;</p>')).toBe('It’s 5° — café & ’')
    expect(decodeHtmlEntities('&amp;lt;')).toBe('&lt;')
    expect(decodeHtmlEntities('&bogus; &#1114112;')).toBe('&bogus; &#1114112;')
  })

  it('keeps an equation image’s LaTeX and marks other images', () => {
    const eq = '<p>Solve <img class="equation_image" alt="LaTeX: x^2 = 4" data-equation-content="x^2 = 4" src="/eq.svg"></p>'
    expect(stripHtml(eq)).toBe('Solve [equation: x^2 = 4]')
    expect(stripHtml('<p>See <img src="a.png" alt="A cell diagram"> here</p>')).toBe('See [image: A cell diagram] here')
    expect(stripHtml('<img src="a.png">')).toBe('[image]')
  })
})

describe('classicBankNote', () => {
  const q = (type: string) => ({ id: 1, question_type: type, question_text: '', points_possible: 1 })
  it('says when Canvas counts more questions than it returned', () => {
    const note = classicBankNote(5, [q('multiple_choice_question'), q('text_only_question'), q('essay_question')])
    expect(note).toMatch(/students get 5 questions .* returned only 2\. The other 3 probably come from a question bank/)
  })
  it('says nothing when the counts agree or Canvas gives none', () => {
    expect(classicBankNote(1, [q('essay_question')])).toBeNull()
    expect(classicBankNote(null, [])).toBeNull()
  })
})

describe('quizDoneMessage', () => {
  it('names the unread quizzes of both kinds and what to do', () => {
    expect(quizDoneMessage({ classicCount: 3, newQuizCount: 1, newQuizUnread: 1, classicUnread: 2 })).toBe(
      'Extracted 3 Classic Quizzes and 1 New Quiz. Canvas did not return the questions for 2 Classic Quizzes and 1 New Quiz. The document marks each one in red; open those quizzes in Canvas to check them.',
    )
  })
})

describe('template markup lines', () => {
  it('writes quiz text in 11-point Arial, and markup in red bold', async () => {
    const { line, markupLine, kindLine } = await import('./quizText')
    expect(line('1) Pick one')).toContain('font-size:11pt')
    expect(markupLine('Quiz type: Graded survey')).toMatch(/font-family:Arial;font-size:11pt.*font-weight:bold;color:#c00000;">Quiz type: Graded survey</)
    expect(kindLine('new')).toContain('>New Quiz<')
    expect(kindLine('classic')).toMatch(/font-size:11pt.*font-weight:bold;color:#c00000;">Classic Quiz</)
  })
})
