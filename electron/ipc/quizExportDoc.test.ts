import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ app: { getPath: () => '' }, safeStorage: {}, shell: {}, BrowserWindow: class {} }))

/** A small course: a Classic graded survey in a module, a New Quiz, and a Classic quiz Canvas will not hand over. */
vi.mock('./canvasUtils', async (original) => {
  const real = await original<typeof import('./canvasUtils')>()
  const get = async (path: string) => {
    if (path.endsWith('/quizzes')) {
      return [
        { id: 1, title: 'Midway survey', quiz_type: 'graded_survey' },
        { id: 2, title: 'Unit quiz', quiz_type: 'quizzes.next', assignment_id: 20 },
        { id: 3, title: 'Broken quiz', quiz_type: 'assignment' },
      ]
    }
    if (path.includes('/modules')) return [{ id: 7, name: 'Module 1', items: [{ type: 'Quiz', content_id: 1 }] }]
    if (path.endsWith('/quizzes/1/questions')) {
      return [{ id: 11, question_type: 'essay_question', question_text: '<p>How is it going?</p>', points_possible: 0, answers: [] }]
    }
    if (path.endsWith('/quizzes/3/questions')) throw new Error('Canvas said no')
    return []
  }
  return {
    ...real,
    canvasGet: vi.fn(get),
    canvasGetOne: vi.fn(async () => ({ id: 5, name: 'BIOL 101' })),
    quizApiGet: vi.fn(async (path: string) => (path.endsWith('/quizzes') ? [{ id: 20, title: 'Unit quiz' }] : [])),
  }
})

const { buildQuizzesHtml } = await import('./quizExport')

/** The body's paragraphs and headings as plain text, in order. */
const blocks = (html: string) =>
  [...html.matchAll(/<(h\d|p)\b[^>]*>([\s\S]*?)<\/\1>/g)].map((m) => `${m[1]}:${m[2].replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').trim()}`)

describe('the quiz questions document', () => {
  it('writes "Classic Quiz" or "New Quiz", then the survey line, under each title and module, before the questions', async () => {
    const built = await buildQuizzesHtml({ baseUrl: 'https://school.instructure.com', courseId: '5', token: 't' } as never)
    const out = blocks(built!.html)
    const at = (s: string) => out.indexOf(s)
    // A graded survey in a module: title, module, kind, survey line, then the first question.
    expect(at('h2:Midway survey')).toBeGreaterThan(-1)
    expect(out.slice(at('h2:Midway survey'), at('h2:Midway survey') + 4)).toEqual([
      'h2:Midway survey',
      'h3:Module 1',
      'p:Classic Quiz',
      'p:Quiz type: Graded survey',
    ])
    expect(out[at('p:Quiz type: Graded survey') + 1]).toMatch(/^p:Points: 0/)
    // A New Quiz: its kind only (surveys are a Classic Quizzes setting).
    expect(out[at('h2:Unit quiz') + 1]).toBe('p:New Quiz')
    expect(out).not.toContain('p:Quiz type: Survey')
    // A quiz that could not be read still says which kind it was, above the warning.
    expect(out[at('h2:Broken quiz') + 1]).toBe('p:Classic Quiz')
    // Both lines are the template's red bold 11-point markup.
    expect(built!.html).toMatch(/font-size:11pt;margin:0;"><span style="font-weight:bold;color:#ff0000;">Quiz type: Graded survey</)
    expect(built!.html).not.toMatch(/font-size:12pt/)
  })
})
