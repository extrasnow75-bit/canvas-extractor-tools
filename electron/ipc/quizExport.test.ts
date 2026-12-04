import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ app: { getPath: () => '' }, safeStorage: {}, shell: {}, BrowserWindow: class {} }))
const { formatQuestion } = await import('./quizExport')

/** The document's lines as plain text. */
const text = (lines: string[]) => lines.map((l) => l.replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&'))

describe('formatQuestion', () => {
  it('copies question and answer feedback word for word, each labelled in bold red', () => {
    const lines = formatQuestion(
      {
        id: 9,
        question_type: 'multiple_choice_question',
        question_text: 'Which bird?',
        points_possible: 1,
        neutral_comments_html: '<p>Birds have feathers.</p>',
        correct_comments: 'Well done',
        incorrect_comments_html: '<p>See 1.02 Reading</p>',
        answers: [
          { id: 1, text: 'Robin', weight: 100, comments_html: '<p>Yes, a robin.</p>' },
          { id: 2, text: 'Bat', weight: 0, comments: '' },
        ],
      },
      1,
      false,
    )
    const out = text(lines)
    expect(out).toEqual([
      'Points: 1',
      '1) Which bird?',
      '*a) Robin',
      'Feedback for answer a: Yes, a robin.',
      'b) Bat',
      'General feedback: Birds have feathers.',
      'Correct answer feedback: Well done',
      'Incorrect answer feedback: See 1.02 Reading',
    ])
    const general = lines.find((l) => l.includes('General feedback:'))!
    expect(general).toMatch(/<span style="font-weight:bold;color:#ff0000;">General feedback:<\/span> Birds/)
  })

  it('adds no feedback lines when Canvas holds none', () => {
    const out = text(
      formatQuestion({ id: 1, question_type: 'essay_question', question_text: 'Q', points_possible: 2 }, 1, false),
    )
    expect(out.some((l) => /feedback/i.test(l))).toBe(false)
  })

  it('marks every accepted answer to a fill-in-the-blank question as correct, as Canvas does', () => {
    const out = text(
      formatQuestion(
        {
          id: 5,
          question_type: 'short_answer_question',
          question_text: 'This is an example of a fill in the blank question.',
          points_possible: 1,
          answers: [
            { id: 1, text: 'Example', weight: 100 },
            { id: 2, text: 'example', weight: 100 },
          ],
        },
        5,
        false,
      ),
    )
    expect(out).toContain('*a) Example')
    expect(out).toContain('*b) example')
  })

  it('says which blank each answer fills when there are several', () => {
    const out = text(
      formatQuestion(
        {
          id: 6,
          question_type: 'fill_in_multiple_blanks_question',
          question_text: 'Roses are [color1], violets are [color2]',
          points_possible: 1,
          answers: [
            { id: 1, text: 'red', weight: 100, blank_id: 'color1' },
            { id: 2, text: 'blue', weight: 100, blank_id: 'color2' },
          ],
        },
        6,
        false,
      ),
    )
    expect(out).toContain('*a) [color1] red')
    expect(out).toContain('*b) [color2] blue')
  })

  it('shows both sides of each matching pair, and the extra wrong choices', () => {
    const out = text(
      formatQuestion(
        {
          id: 7,
          question_type: 'matching_question',
          question_text: 'This is an example of a matching question.',
          points_possible: 1,
          answers: [
            { id: 1, left: 'Possible Answer 1', right: 'Match 1', weight: 100 },
            { id: 2, left: 'Possible Answer 2', right: 'Match 2', weight: 100 },
          ],
          matching_answer_incorrect_matches: 'Distractor A\nDistractor B',
        },
        6,
        false,
      ),
    )
    expect(out).toContain('a) Possible Answer 1 = Match 1')
    expect(out).toContain('b) Possible Answer 2 = Match 2')
    expect(out).toContain('Extra choices that match nothing: Distractor A; Distractor B')
  })

  it('writes out numerical answers instead of leaving them blank', () => {
    const out = text(
      formatQuestion(
        {
          id: 8,
          question_type: 'numerical_question',
          question_text: 'How many?',
          points_possible: 1,
          answers: [
            { id: 1, weight: 100, numerical_answer_type: 'exact_answer', exact: 5, margin: 0.5 },
            { id: 2, weight: 100, numerical_answer_type: 'range_answer', start: 1, end: 3 },
          ],
        },
        1,
        false,
      ),
    )
    expect(out).toContain('*a) 5 (± 0.5)')
    expect(out).toContain('*b) between 1 and 3')
  })

  it('still shows Canvas’s empty answer slots as Canvas reports them', () => {
    const out = text(
      formatQuestion(
        {
          id: 9,
          question_type: 'true_false_question',
          question_text: 'Two days of participation.',
          points_possible: 1,
          answers: [
            { id: 1, text: 'True', weight: 100 },
            { id: 2, text: 'No answer text provided.', weight: 0 },
            { id: 3, text: 'False', weight: 0 },
          ],
        },
        6,
        false,
      ),
    )
    expect(out).toEqual(expect.arrayContaining(['*a) True', 'b) No answer text provided.', 'c) False']))
  })

  it('still hides the asterisks on a survey', () => {
    const out = text(
      formatQuestion(
        { id: 10, question_type: 'short_answer_question', question_text: 'Q', points_possible: 0, answers: [{ id: 1, text: 'x', weight: 100 }] },
        1,
        true,
      ),
    )
    expect(out).toContain('a) x')
  })
})
