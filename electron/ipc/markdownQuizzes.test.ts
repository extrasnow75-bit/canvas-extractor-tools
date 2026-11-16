import { describe, it, expect } from 'vitest'
import { buildQuiz, RawQuiz, RawQuizQuestion } from './markdownQuizzes'

const quiz: RawQuiz = { id: 1, title: 'Quiz 1', description: '<p>Open book.</p>', quiz_type: 'assignment' }
const mc = (over: Partial<RawQuizQuestion> = {}): RawQuizQuestion => ({
  question_type: 'multiple_choice_question', points_possible: 2, position: 1, question_text: '<p>Which is <strong>right</strong>?</p>',
  neutral_comments_html: '<p>Because.</p>',
  answers: [{ text: 'Wrong', weight: 0 }, { text: 'Right', weight: 100 }, { html: '<p>Also <em>wrong</em></p>', weight: 0 }], ...over,
})
const build = (qs: RawQuizQuestion[], q = quiz) => buildQuiz(q, qs, 'Quiz 1', '**Week 2 · 4 points**')

describe('buildQuiz', () => {
  it('writes multiple choice, multiple answer and true/false in the format', () => {
    const r = build([
      mc(),
      mc({ position: 2, question_type: 'multiple_answers_question', question_text: '<p>Pick some</p>', answers: [{ text: 'a', weight: 100 }, { text: 'b', weight: 0 }, { text: 'c', weight: 100 }] }),
      mc({ position: 3, question_type: 'true_false_question', question_text: '<p>Sky is blue</p>', answers: [{ text: 'False', weight: 0 }, { text: 'True', weight: 100 }] }),
    ])
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.markdown).toContain('# Quiz 1\n\n**Week 2 · 4 points**\n\nOpen book.\n\n## Questions (Instructor note, not shown to students)\n\nItems 2 are multiple-answer.')
    expect(r.markdown).toContain('**Q1.** Which is **right**?\n\n- A. Wrong\n- B. Right\n- C. Also *wrong*\n\n*Answer:* **B** — Because.')
    expect(r.markdown).toContain('**Q2.** Pick some\n\nSelect **all** that apply.\n\n- A. a\n- B. b\n- C. c\n\n*Answer:* **A, C**')
    expect(r.markdown).toContain('- A. True\n- B. False\n\n*Answer:* **A**')
    expect(r.markdown.split('\n---\n').length).toBe(3)
    expect(r.notes.join(' ')).toContain('Select **all** that apply.')
  })

  it.each([
    ['an essay question', mc({ question_type: 'essay_question' }), 'question 1 is a essay question'],
    ['a matching question', mc({ question_type: 'matching_question' }), 'matching'],
    ['a question worth 3 points', mc({ points_possible: 3 }), 'worth 3 points'],
    ['a question in a group', mc({ quiz_group_id: 9 }), 'question group'],
    ['a list in the question', mc({ question_text: '<ul><li>one</li><li>two</li></ul>' }), 'list in its text'],
    ['more than five options', mc({ answers: Array.from({ length: 6 }, (_, i) => ({ text: `o${i}`, weight: i === 0 ? 100 : 0 })) }), '6 answer options'],
    ['no correct answer', mc({ answers: [{ text: 'a', weight: 0 }, { text: 'b', weight: 0 }] }), 'no correct answer'],
    ['two correct on single choice', mc({ answers: [{ text: 'a', weight: 100 }, { text: 'b', weight: 100 }] }), 'more than one correct'],
  ])('leaves the whole quiz out for %s', (_name, q, why) => {
    const r = build([mc({ position: 1 }), { ...q, position: 2 }])
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.reason).toContain(why.replace('question 1', 'question 2'))
  })

  it('leaves out surveys', () => {
    const r = build([], { ...quiz, quiz_type: 'survey' })
    expect(r.ok).toBe(false)
  })
  it('orders questions by position', () => {
    const r = build([mc({ position: 2, question_text: '<p>second</p>' }), mc({ position: 1, question_text: '<p>first</p>' })])
    if (r.ok) expect(r.markdown.indexOf('first')).toBeLessThan(r.markdown.indexOf('second'))
  })
  it('notes when the correct/incorrect comments are dropped', () => {
    const r = build([mc({ correct_comments_html: '<p>yes</p>' })])
    if (r.ok) expect(r.notes.join(' ')).toContain('general feedback')
  })
})
