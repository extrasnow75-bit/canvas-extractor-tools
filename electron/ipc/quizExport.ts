import { extractionStampText } from './cleanFormat'
import { IpcMainInvokeEvent } from 'electron'
import { writeFileSync } from 'fs'
import {
  parseCourseUrl,
  canvasGet,
  canvasGetOne,
  CourseRef,
  PickerItem,
  CancelToken,
  ProgressReporter,
  throwIfCancelled,
  beginJob,
  endJob,
  isCancellation,
  mapWithConcurrency,
  CANVAS_CONCURRENCY,
} from './canvasUtils'
import { FONT, RED, htmlDocument, escapeHtml, withReadingLayout } from './blueprintFormat'
import { makeProgressReporter } from './canvasExport'
import { consumeSavePath } from './savePaths'

interface QuizExportArgs {
  courseUrl: string
  token: string
  savePath: string
  selectedIds?: string[]
  jobId?: string
}

interface CanvasCourse { id: number; name: string }

interface CanvasModule {
  id: number
  name: string
  items?: CanvasModuleItem[]
}

interface CanvasModuleItem {
  type: string
  content_id: number
}

interface CanvasQuiz {
  id: number
  title: string
  quiz_type: string
}

export interface CanvasQuestion {
  id: number
  question_type: string
  question_text: string
  points_possible: number
  answers?: CanvasAnswer[]
  /** Matching only: the wrong choices offered on the right-hand side, one per line. */
  matching_answer_incorrect_matches?: string | null
  /** Feedback shown after answering: to everyone, for a right answer, for a wrong one. */
  neutral_comments?: string | null
  neutral_comments_html?: string | null
  correct_comments?: string | null
  correct_comments_html?: string | null
  incorrect_comments?: string | null
  incorrect_comments_html?: string | null
}

export interface CanvasAnswer {
  id: number
  /** Feedback shown to a student who chose this answer. */
  comments?: string | null
  comments_html?: string | null
  text?: string
  html?: string
  weight: number
  /** Fill in multiple blanks: which blank this accepted answer is for. */
  blank_id?: string
  /** Matching: the two sides of one pair. */
  left?: string
  right?: string
  /** Numerical: how the accepted answer is given. */
  numerical_answer_type?: 'exact_answer' | 'range_answer' | 'precision_answer'
  exact?: number
  margin?: number
  start?: number
  end?: number
  approximate?: number
  precision?: number
}

/**
 * Question types whose every listed answer is an accepted, correct answer in Canvas: each answer
 * Canvas lists for a fill-in-the-blank or numerical question scores full marks.
 */
const ALL_LISTED_CORRECT = new Set(['short_answer_question', 'fill_in_multiple_blanks_question', 'numerical_question'])

// Matches the set used by the existing quiz extractor
const SUPPORTED_TYPES = new Set([
  'multiple_choice_question',
  'true_false_question',
  'short_answer_question',
  'essay_question',
  'multiple_answers_question',
  'fill_in_multiple_blanks_question',
  'matching_question',
  'numerical_question',
])

function stripHtml(html: string): string {
  return html
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .trim()
}

function indexToLetter(i: number): string {
  return i < 26 ? String.fromCharCode(97 + i) : String(i + 1)
}

function isSurvey(quizType: string): boolean {
  return quizType === 'survey' || quizType === 'graded_survey'
}

function allWeightsEqualAndAmbiguous(answers: CanvasAnswer[], questionType: string): boolean {
  if (questionType === 'multiple_answers_question') return false
  // Every accepted answer to these is correct, so equal scores are expected, not ambiguous.
  if (ALL_LISTED_CORRECT.has(questionType)) return false
  if (answers.length <= 1) return false
  const first = answers[0].weight
  return answers.every((a) => a.weight === first)
}

function answerText(answer: CanvasAnswer): string {
  if (answer.text?.trim()) return answer.text.trim()
  if (answer.html?.trim()) return stripHtml(answer.html)
  return ''
}

/** A number as Canvas stores it, without trailing noise: 5, 0.25, -3. */
function num(n: number | undefined): string {
  return n === undefined || n === null ? '?' : String(Number(n))
}

/** A numerical question's accepted answer, in words: "5 (± 0.5)", "between 1 and 3". */
function numericalText(a: CanvasAnswer): string {
  switch (a.numerical_answer_type) {
    case 'range_answer':
      return `between ${num(a.start)} and ${num(a.end)}`
    case 'precision_answer':
      return `${num(a.approximate)} (to ${num(a.precision)} significant digits)`
    default:
      return a.margin ? `${num(a.exact)} (± ${num(a.margin)})` : num(a.exact)
  }
}

/** One line of quiz text as a tight paragraph (preserves internal line breaks). */
function line(text: string): string {
  const safe = escapeHtml(text).replace(/\n/g, '<br>')
  return `<p style="font-family:${FONT};font-size:12pt;margin:0;">${safe}</p>`
}

/** Feedback as Canvas holds it: the formatted copy when there is one, otherwise the plain one. */
function feedbackText(html: string | null | undefined, plain: string | null | undefined): string {
  if (html?.trim()) return stripHtml(html)
  return (plain ?? '').trim()
}

/**
 * One piece of feedback: its kind in bold red, as the build notes are written, then the
 * feedback itself in ordinary black text, word for word.
 */
function feedbackLine(label: string, text: string): string {
  const safe = escapeHtml(text).replace(/\n/g, '<br>')
  return (
    `<p style="font-family:${FONT};font-size:12pt;margin:0;">` +
    `<span style="font-weight:bold;color:${RED};">${escapeHtml(label)}</span> ${safe}</p>`
  )
}

function spacer(): string {
  return '<p style="margin:0;">&nbsp;</p>'
}

/**
 * Formats one question exactly as the existing quiz extractor does:
 *   Type: E          ← essay only
 *   Points: N
 *   N) Question text
 *   *a) Correct      ← asterisk = correct
 *    b) Wrong
 */
export function formatQuestion(
  question: CanvasQuestion,
  num: number,
  suppressCorrect: boolean,
): string[] {
  const out: string[] = []
  const qType = question.question_type
  const points = question.points_possible ?? 1
  const qText = stripHtml(question.question_text)

  if (qType === 'essay_question') out.push(line('Type: E'))
  out.push(line(`Points: ${points}`))
  out.push(line(`${num}) ${qText}`))

  if (qType === 'matching_question') {
    // Canvas keeps each pair's two sides in separate fields; the main text is empty. Each pair is
    // the right answer, so none carries an asterisk.
    const answers = question.answers ?? []
    answers.forEach((ans, idx) => {
      const left = (ans.left ?? answerText(ans)).trim()
      const right = (ans.right ?? '').trim()
      out.push(line(`${indexToLetter(idx)}) ${left} = ${right}`))
      const said = feedbackText(ans.comments_html, ans.comments)
      if (said) out.push(feedbackLine(`Feedback for answer ${indexToLetter(idx)}:`, said))
    })
    const extras = (question.matching_answer_incorrect_matches ?? '')
      .split('\n')
      .map((t) => t.trim())
      .filter(Boolean)
    if (extras.length > 0) out.push(line(`Extra choices that match nothing: ${extras.join('; ')}`))
  } else if (qType !== 'essay_question') {
    const answers = question.answers ?? []
    const hideAsterisks = suppressCorrect || allWeightsEqualAndAmbiguous(answers, qType)
    // Several blanks: say which blank each accepted answer fills, as Canvas groups them.
    const blanks = new Set(answers.map((a) => a.blank_id).filter(Boolean))
    answers.forEach((ans, idx) => {
      const letter = indexToLetter(idx)
      const text = qType === 'numerical_question' ? numericalText(ans) : answerText(ans)
      const blank = blanks.size > 1 && ans.blank_id ? `[${ans.blank_id}] ` : ''
      const correct = !hideAsterisks && ans.weight > 0
      out.push(line(`${correct ? '*' : ''}${letter}) ${blank}${text}`))
      const said = feedbackText(ans.comments_html, ans.comments)
      if (said) out.push(feedbackLine(`Feedback for answer ${letter}:`, said))
    })
  }

  const general = feedbackText(question.neutral_comments_html, question.neutral_comments)
  const right = feedbackText(question.correct_comments_html, question.correct_comments)
  const wrong = feedbackText(question.incorrect_comments_html, question.incorrect_comments)
  if (general) out.push(feedbackLine('General feedback:', general))
  if (right) out.push(feedbackLine('Correct answer feedback:', right))
  if (wrong) out.push(feedbackLine('Incorrect answer feedback:', wrong))

  return out
}

/** Build quizId → moduleName map (best-effort; swallows errors). */
async function buildModuleMap(ref: CourseRef): Promise<Map<number, string>> {
  const map = new Map<number, string>()
  try {
    const modules = await canvasGet<CanvasModule>(
      `/courses/${ref.courseId}/modules?include[]=items`,
      ref,
    )
    for (const mod of modules) {
      for (const item of mod.items ?? []) {
        if (item.type === 'Quiz') map.set(item.content_id, mod.name)
      }
    }
  } catch { /* module info is optional */ }
  return map
}

/** List every classic-or-not quiz in the course, for the picker UI. */
export async function listQuizItems(ref: CourseRef): Promise<PickerItem[]> {
  const quizzes = await canvasGet<CanvasQuiz>(`/courses/${ref.courseId}/quizzes`, ref)
  return quizzes.map((q) => ({ id: String(q.id), label: q.title }))
}

/**
 * Build the full "Quiz Questions" HTML for a course — one document, each quiz separated
 * by its title heading. Kept separate from the file-write so the Drive path can reuse it.
 * When `selectedIds` is provided, only matching quizzes are included.
 */
export async function buildQuizzesHtml(
  ref: CourseRef,
  selectedIds?: Set<string> | null,
  cancel?: CancelToken | null,
  progress?: ProgressReporter | null,
  /** Linked extraction only: the line saying how much of the course this document holds. */
  scopeFor?: (shown: number, total: number) => string,
): Promise<{
  html: string
  courseName: string
  /** The line scopeFor gave, when given. */
  scope?: string
  classicCount: number
  newQuizCount: number
  /** Each quiz's id, in the order its Heading 2 appears in the document. */
  quizIds: string[]
  /** Each quiz's id and title, in document order, for matching its heading. */
  order: Array<{ id: string; title: string }>
} | null> {
  const course = await canvasGetOne<CanvasCourse>(`/courses/${ref.courseId}`, ref)
  const allQuizzes = await canvasGet<CanvasQuiz>(`/courses/${ref.courseId}/quizzes`, ref)
  const quizzes = selectedIds
    ? allQuizzes.filter((q) => selectedIds.has(String(q.id)))
    : allQuizzes
  if (quizzes.length === 0) return null

  const moduleMap = await buildModuleMap(ref)
  const parts: string[] = []

  parts.push(`<h1 style="font-family:${FONT};">${escapeHtml(`${course.name} Quiz Questions`)}</h1>`)
  // The course address and when this was extracted, as in the content extraction.
  {
    const url = escapeHtml(`${ref.baseUrl}/courses/${ref.courseId}`)
    parts.push(`<p style="font-family:${FONT};"><a href="${url}">${url}</a></p>`)
    parts.push(`<p style="font-family:${FONT};">${escapeHtml(extractionStampText())}</p>`)
  }
  const scope = scopeFor?.(quizzes.length, allQuizzes.length)
  if (scope) parts.push(`<p style="font-family:${FONT};"><b>${escapeHtml(scope)}</b></p>`)

  let done = 0
  progress?.(0, quizzes.length)

  // One question fetch per classic quiz, run concurrently. New Quizzes need no request at
  // all, so they resolve immediately and never occupy a slot in the pool.
  const fetched = await mapWithConcurrency(quizzes.length, CANVAS_CONCURRENCY, async (i) => {
    throwIfCancelled(cancel)
    const quiz = quizzes[i]
    const isNewQuiz = quiz.quiz_type === 'quizzes.next'
    const questions = isNewQuiz
      ? []
      : await canvasGet<CanvasQuestion>(
          `/courses/${ref.courseId}/quizzes/${quiz.id}/questions`,
          ref,
        )
    done++
    progress?.(done, quizzes.length)
    return { isNewQuiz, questions }
  })

  // Ordered pass: quizzes must appear in Canvas's order, and the classic/new tallies that
  // the completion message reports have to count each quiz exactly once.
  let classicCount = 0
  let newQuizCount = 0

  quizzes.forEach((quiz, i) => {
    const { isNewQuiz, questions } = fetched[i]
    parts.push(`<h2 style="font-family:${FONT};">${escapeHtml(quiz.title)}</h2>`)

    const moduleName = moduleMap.get(quiz.id)
    if (moduleName) {
      parts.push(`<h3 style="font-family:${FONT};">${escapeHtml(moduleName)}</h3>`)
    }

    if (isNewQuiz) {
      newQuizCount++
      parts.push(
        `<p style="font-family:${FONT};font-size:12pt;color:#cc0000;font-style:italic;">` +
          'New Quizzes are not supported. Questions for this quiz could not be extracted.</p>',
      )
      parts.push(spacer())
      return
    }

    classicCount++

    const supported = questions.filter((q) => SUPPORTED_TYPES.has(q.question_type))
    const skipped = questions.length - supported.length
    const suppressCorrect = isSurvey(quiz.quiz_type)

    if (supported.length === 0 && questions.length > 0) {
      parts.push(line('No supported question types found in this quiz.'))
    }

    supported.forEach((q, idx) => {
      parts.push(...formatQuestion(q, idx + 1, suppressCorrect))
      parts.push(spacer())
    })

    if (skipped > 0) {
      parts.push(
        `<p style="font-family:${FONT};font-size:11pt;color:#888888;font-style:italic;">` +
          `Note: ${skipped} question${skipped > 1 ? 's were' : ' was'} skipped (unsupported question type).</p>`,
      )
    }

    parts.push(spacer())
  })

  return {
    scope,
    html: htmlDocument(`${course.name} Quiz Questions`, parts),
    courseName: course.name,
    classicCount,
    newQuizCount,
    quizIds: quizzes.map((q) => String(q.id)),
    order: quizzes.map((q) => ({ id: String(q.id), title: q.title })),
  }
}

export async function handleQuizExport(
  event: IpcMainInvokeEvent,
  args: QuizExportArgs,
): Promise<{ ok: boolean; message: string; cancelled?: boolean }> {
  const parsed = parseCourseUrl(args.courseUrl)
  if (!parsed) return { ok: false, message: 'That is not a recognized Canvas course URL. It must look like https://yourschool.instructure.com/courses/12345' }

  const selectedIds = args.selectedIds ? new Set(args.selectedIds) : null
  const cancel = beginJob(args.jobId)
  const ref: CourseRef = { ...parsed, token: args.token, cancel }
  try {
    const result = await buildQuizzesHtml(
      ref,
      selectedIds,
      cancel,
      makeProgressReporter(event, args.jobId),
    )
    if (!result) return { ok: false, message: 'No quizzes found in this course.' }

    writeFileSync(consumeSavePath(args.savePath), withReadingLayout(result.html), 'utf-8')

    const { classicCount, newQuizCount } = result
    return {
      ok: true,
      message:
        `Extracted ${classicCount} classic quiz${classicCount !== 1 ? 'zes' : ''}` +
        (newQuizCount > 0
          ? ` (${newQuizCount} New Quiz${newQuizCount !== 1 ? 'zes' : ''} noted but not extracted)`
          : '') +
        '.',
    }
  } catch (err) {
    if (isCancellation(err)) return { ok: false, message: 'Extraction cancelled.', cancelled: true }
    throw err
  } finally {
    endJob(args.jobId)
  }
}
