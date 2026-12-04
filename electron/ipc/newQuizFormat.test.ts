import { describe, expect, it, vi } from 'vitest'
import { bankNote, formatNewQuiz, formatNewQuizQuestion, type NewQuizItem } from './newQuizFormat'

vi.mock('electron', () => ({ app: { getPath: () => '' }, safeStorage: {}, shell: {}, BrowserWindow: class {} }))
const { mergeQuizLists } = await import('./quizExport')

/** The document's lines as plain text. */
const text = (lines: string[]) =>
  lines.map((l) => l.replace(/<br>/g, '\n').replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/&quot;/g, '"').replace(/&amp;/g, '&'))

const item = (entry: NewQuizItem['entry'], extra: Partial<NewQuizItem> = {}): NewQuizItem => ({
  id: 1,
  position: 1,
  points_possible: 2,
  entry_type: 'Item',
  entry,
  ...extra,
})

describe('formatNewQuizQuestion', () => {
  it('writes a multiple choice question as Classic Quizzes do, with its feedback', () => {
    const out = text(
      formatNewQuizQuestion(
        item({
          interaction_type_slug: 'choice',
          item_body: '<p>Which bird?</p>',
          interaction_data: {
            choices: [
              { id: 'b', position: 2, item_body: '<p>Bat</p>' },
              { id: 'a', position: 1, item_body: '<p>Robin</p>' },
            ],
          },
          scoring_data: { value: 'a' },
          answer_feedback: { a: '<p>Yes, a robin.</p>' },
          feedback: { neutral: '<p>Birds have feathers.</p>', correct: 'Well done', incorrect: '' },
        }),
        1,
      ),
    )
    expect(out).toEqual([
      'Points: 2',
      '1) Which bird?',
      '*a) Robin',
      'Feedback for answer a: Yes, a robin.',
      'b) Bat',
      'General feedback: Birds have feathers.',
      'Correct answer feedback: Well done',
    ])
  })

  it('stars every right answer of a multiple answer question, and the right side of true/false', () => {
    const multi = text(
      formatNewQuizQuestion(
        item({
          interaction_type_slug: 'multi-answer',
          item_body: 'Pick two',
          interaction_data: { choices: [{ id: 1, position: 1, item_body: 'A' }, { id: 2, position: 2, item_body: 'B' }, { id: 3, position: 3, item_body: 'C' }] },
          scoring_data: { value: ['1', '3'] },
        }),
        2,
      ),
    )
    expect(multi).toEqual(['Points: 2', 'Type: MA', '2) Pick two', '*a) A', 'b) B', '*c) C'])
    const tf = text(formatNewQuizQuestion(item({ interaction_type_slug: 'true-false', item_body: 'Sky is blue', scoring_data: { value: false } }), 3))
    expect(tf.slice(2)).toEqual(['a) True', '*b) False'])
  })

  it('marks an essay with Type: E after Points, as the template does', () => {
    expect(text(formatNewQuizQuestion(item({ interaction_type_slug: 'essay', item_body: 'Explain.' }), 4))).toEqual([
      'Points: 2',
      'Type: E',
      '4) Explain.',
    ])
  })

  it('writes ordering between [ordering] tags, items numbered in the right order', () => {
    const lines = formatNewQuizQuestion(
      item({
        interaction_type_slug: 'ordering',
        item_body: 'Put in order',
        interaction_data: { choices: { x: { id: 'x', item_body: 'Second' }, y: { id: 'y', item_body: 'First' } } },
        scoring_data: { value: ['y', 'x'] },
      }),
      1,
    )
    expect(text(lines)).toEqual(['Points: 2', '[ordering] 1) Put in order', '1. First', '2. Second', '[ordering]'])
    expect(lines[1]).toMatch(/font-weight:bold;color:#ff0000;">\[ordering\]<\/span>/)
  })

  it('writes categorization in the template layout, distractors last', () => {
    const out = text(
      formatNewQuizQuestion(
        item({
          interaction_type_slug: 'categorization',
          item_body: 'Sort the animals',
          interaction_data: {
            categories: { c1: { id: 'c1', item_body: 'Birds' }, c2: { id: 'c2', item_body: 'Fish' } },
            distractors: { d1: { id: 'd1', item_body: 'Robin' }, d2: { id: 'd2', item_body: 'Trout' }, d3: { id: 'd3', item_body: 'Rock' } },
            category_order: ['c1', 'c2'],
          },
          scoring_data: { value: [{ id: 'c1', scoring_data: { value: ['d1'] } }, { id: 'c2', scoring_data: { value: ['d2'] } }] },
        }),
        1,
      ),
    )
    expect(out).toEqual([
      'Type: Categorize (manual build)',
      'Points: 2',
      '1) Sort the animals',
      'Category 1: Birds',
      'Robin',
      'Category 2: Fish',
      'Trout',
      'Additional Distractors',
      'Rock',
    ])
  })

  it('writes a hot spot with its image and a note to check the area in Canvas', () => {
    const lines = formatNewQuizQuestion(
      item({ interaction_type_slug: 'hot-spot', item_body: 'Click the heart', interaction_data: { image_url: 'https://example.com/heart.png' } }),
      1,
    )
    expect(text(lines)).toEqual([
      'Points: 2',
      '[hot spot] 1) Click the heart',
      '',
      '[hot spot area] The correct area is drawn on the image in Canvas; check it there.',
    ])
    expect(lines[2]).toContain('<img src="https://example.com/heart.png"')
  })

  it('writes matching pairs and the extra choices', () => {
    const out = text(
      formatNewQuizQuestion(
        item({
          interaction_type_slug: 'matching',
          item_body: 'Match',
          interaction_data: { questions: [{ id: 'q1', item_body: 'Dog' }, { id: 'q2', item_body: 'Cat' }], answers: ['Bark', 'Meow', 'Moo'] },
          scoring_data: { value: { q1: 'Bark', q2: 'Meow' } },
        }),
        1,
      ),
    )
    expect(out).toEqual(['Points: 2', 'Type: MT', '1) Match', 'a) Dog = Bark', 'b) Cat = Meow', 'Additional Distractors', 'Moo'])
  })

  it('writes fill in the blank with a line for each blank and its accepted answers', () => {
    const out = text(
      formatNewQuizQuestion(
        item({
          interaction_type_slug: 'rich-fill-blank',
          item_body: '<p>The sky is <span id="blank_b1"></span> and grass is <span id="blank_b2"></span>.</p>',
          interaction_data: {
            blanks: [
              { id: 'b1', answer_type: 'openEntry' },
              { id: 'b2', answer_type: 'dropdown', choices: [{ id: 'g', position: 1, item_body: 'green' }, { id: 'r', position: 2, item_body: 'red' }] },
            ],
          },
          scoring_data: {
            value: [
              { id: 'b1', scoring_data: { value: 'blue', blank_text: 'blue' } },
              { id: 'b2', scoring_data: { value: 'g' } },
            ],
            working_item_body: '<p>The sky is `blue` and grass is `green`.</p>',
          },
        }),
        1,
      ),
    )
    expect(out).toEqual([
      'Points: 2',
      'Type: F (manual build)',
      '1) The sky is [blank 1] and grass is [blank 2].',
      '[blank 1]',
      'a) blue',
      '[blank 2]',
      '*a) green',
      'b) red',
    ])
  })

  it('shows a single blank as a line, with its accepted answers lettered and unstarred', () => {
    const out = text(
      formatNewQuizQuestion(
        item({
          interaction_type_slug: 'rich-fill-blank',
          item_body: 'x',
          interaction_data: { blanks: [{ id: 'b1', answer_type: 'openEntry' }] },
          scoring_data: { value: [{ id: 'b1', scoring_data: { value: ['blue', 'Blue'] } }], working_item_body: 'The sky is `blue`.' },
        }),
        1,
      ),
    )
    expect(out).toEqual(['Points: 2', 'Type: F (manual build)', '1) The sky is ______.', 'a) blue', 'b) Blue'])
  })

  it('writes file upload settings where the API gives them', () => {
    const out = text(
      formatNewQuizQuestion(
        item({ interaction_type_slug: 'file-upload', item_body: 'Upload it', calculator_type: 'none', interaction_data: { files_count: 2, restrict_count: true } }),
        1,
      ),
    )
    expect(out).toEqual(['Type: File (manual build)', 'Points: 2', '1) Upload it', 'Show on-screen calculator: No', 'Limit File number: 2', 'Restrict File Types:'])
  })

  it('writes numeric answers in the template layout', () => {
    const out = text(
      formatNewQuizQuestion(
        item({
          interaction_type_slug: 'numeric',
          item_body: 'How many?',
          scoring_data: { value: [{ type: 'exactResponse', value: '5' }, { type: 'marginOfError', value: '10', margin: '1', margin_type: 'absolute' }, { type: 'withinARange', start: '1', end: '3' }] },
        }),
        1,
      ),
    )
    expect(out).toEqual([
      'Type: Numeric (manual build)',
      'Points: 2',
      '1) How many?',
      'Requirement: Exact response',
      'Answer = 5',
      'Requirement: Margin of error',
      'Answer = 10',
      '+/- = 1',
      'Type = Absolute',
      'Requirement: Within a range',
      'Range start = 1',
      'Range end = 3',
    ])
  })

  it('names a question kind it does not know rather than guessing', () => {
    const out = text(formatNewQuizQuestion(item({ interaction_type_slug: 'something-new', item_body: 'Q' }), 1))
    expect(out[2]).toMatch(/"something-new" question.*Check it in Canvas/)
  })
})

describe('formatNewQuiz', () => {
  it('numbers questions in quiz order, puts a stimulus before its questions, and counts bank questions', () => {
    const items: NewQuizItem[] = [
      item({ interaction_type_slug: 'essay', item_body: 'Last' }, { id: 'e', position: 4 }),
      { id: 's', position: 2, entry_type: 'Stimulus', entry: { title: 'Passage', body: '<p>Once upon a time.</p>' } },
      item({ interaction_type_slug: 'essay', item_body: 'About the passage' }, { id: 'c', position: 1, stimulus_quiz_entry_id: 's' }),
      item({ interaction_type_slug: 'essay', item_body: 'First' }, { id: 'f', position: 1 }),
      { id: 'b1', position: 3, entry_type: 'BankEntry', entry: {} },
      { id: 'b2', position: 5, entry_type: 'Bank', properties: { sample_num: 3 }, entry: {} },
    ]
    const result = formatNewQuiz(items)
    const out = text(result.parts).filter((l) => l.trim())
    expect(out).toEqual([
      'Points: 2', 'Type: E', '1) First',
      '[stimulus] Passage\nOnce upon a time.',
      '[stimulus]',
      'Points: 2', 'Type: E', '2) About the passage',
      'Points: 2', 'Type: E', '3) Last',
    ])
    expect(result.questions).toBe(3)
    expect(result.bankQuestions).toBe(4)
    expect(result.bankCountUnknown).toBe(false)
  })
})

describe('bankNote', () => {
  it('says how many questions were in item banks', () => {
    expect(bankNote('Quiz 1', { bankQuestions: 0, bankCountUnknown: false })).toBe('')
    expect(bankNote('Quiz 1', { bankQuestions: 1, bankCountUnknown: false })).toBe(
      '1 question in the Quiz 1 New Quiz was stored in item banks, so it could not be extracted.',
    )
    expect(bankNote('Quiz 1', { bankQuestions: 4, bankCountUnknown: false })).toBe(
      '4 questions in the Quiz 1 New Quiz were stored in item banks, so they could not be extracted.',
    )
    expect(bankNote('Quiz 1', { bankQuestions: 0, bankCountUnknown: true })).toMatch(/^Some questions/)
  })
})

describe('mergeQuizLists', () => {
  it('keeps Classic Quizzes by quiz id and New Quizzes by assignment, once each, in quiz order', () => {
    const merged = mergeQuizLists(
      [
        { id: 1, title: 'Classic', quiz_type: 'assignment' },
        { id: 2, title: 'New A', quiz_type: 'quizzes.next', assignment_id: 50 },
      ],
      [
        { id: 50, title: 'New A' },
        { id: 60, title: 'New B' },
      ],
    )
    expect(merged.map((q) => [q.key, q.title, q.kind, q.aliases])).toEqual([
      ['1', 'Classic', 'classic', []],
      ['nq-50', 'New A', 'new', ['2']],
      ['nq-60', 'New B', 'new', []],
    ])
  })
})
