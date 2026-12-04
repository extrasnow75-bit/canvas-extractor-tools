import { extractionStampText } from './cleanFormat'
import { IpcMainInvokeEvent } from 'electron'
import { writeFileSync } from 'fs'
import {
  parseCourseUrl,
  canvasGet,
  canvasGetOne,
  quizApiGet,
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
import { FONT, htmlDocument, escapeHtml, withReadingLayout } from './blueprintFormat'
import { feedbackLine, feedbackText, indexToLetter, line, noteLine, num, spacer, stripHtml, warningLine } from './quizText'
import { bankNote, formatNewQuiz, type NewQuizItem } from './newQuizFormat'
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
  /** Set for a graded quiz, and for a New Quiz listed among the quizzes. */
  assignment_id?: number | null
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

/**
 * Each quiz's module name, by the quiz's key (see QuizRef). A Classic Quiz sits in a module as a
 * Quiz item; a New Quiz sits there as an Assignment item. Best effort: module names are optional.
 */
async function buildModuleMap(ref: CourseRef): Promise<Map<string, string>> {
  const map = new Map<string, string>()
  try {
    const modules = await canvasGet<CanvasModule>(
      `/courses/${ref.courseId}/modules?include[]=items`,
      ref,
    )
    for (const mod of modules) {
      for (const item of mod.items ?? []) {
        if (item.type === 'Quiz') map.set(String(item.content_id), mod.name)
        if (item.type === 'Assignment') map.set(newQuizKey(item.content_id), mod.name)
      }
    }
  } catch { /* module info is optional */ }
  return map
}

/**
 * One quiz in the course, Classic or New.
 *
 * `key` is how the picker and the linked extraction name it: a Classic Quiz by its quiz id ("12"),
 * a New Quiz by its assignment id ("nq-34"). New Quizzes are read by assignment id, and some Canvas
 * sites list them among the quizzes with an id of their own while others do not list them there
 * at all, so `aliases` holds every other id that names the same quiz.
 */
export interface QuizRef {
  key: string
  title: string
  kind: 'classic' | 'new'
  /** Classic Quizzes only. */
  quiz?: CanvasQuiz
  /** New Quizzes only. */
  assignmentId?: number
  aliases: string[]
}

/** The key of the New Quiz whose assignment is `assignmentId`. */
export function newQuizKey(assignmentId: number | string): string {
  return `nq-${assignmentId}`
}

interface NewQuizListed {
  id: number | string
  title?: string
}

interface CanvasAssignmentLite {
  id: number
  name: string
  is_quiz_lti_assignment?: boolean | null
}

/**
 * Every quiz in the course, in Canvas's quiz order, then any New Quiz the quiz list left out.
 *
 * New Quizzes come from the New Quizzes API's own list. If that cannot be read, from the
 * assignments Canvas marks as New Quizzes instead.
 */
export async function listAllQuizzes(ref: CourseRef): Promise<QuizRef[]> {
  const listed = await canvasGet<CanvasQuiz>(`/courses/${ref.courseId}/quizzes`, ref)
  let fromApi: Array<{ id: number; title: string }>
  try {
    const raw = await quizApiGet<NewQuizListed>(`/courses/${ref.courseId}/quizzes`, ref)
    fromApi = raw.map((q) => ({ id: Number(q.id), title: q.title ?? '' })).filter((q) => Number.isFinite(q.id))
  } catch (err) {
    if (isCancellation(err)) throw err
    const assignments = await canvasGet<CanvasAssignmentLite>(`/courses/${ref.courseId}/assignments`, ref)
    fromApi = assignments.filter((a) => a.is_quiz_lti_assignment).map((a) => ({ id: a.id, title: a.name }))
  }
  return mergeQuizLists(listed, fromApi)
}

/** Pure part of listAllQuizzes: the quiz list and the New Quiz list, one entry per quiz. */
export function mergeQuizLists(listed: CanvasQuiz[], newQuizzes: Array<{ id: number; title: string }>): QuizRef[] {
  const out: QuizRef[] = []
  const seen = new Set<number>()
  const newTitles = new Map(newQuizzes.map((q) => [q.id, q.title]))
  for (const q of listed) {
    if (q.quiz_type !== 'quizzes.next') {
      out.push({ key: String(q.id), title: q.title, kind: 'classic', quiz: q, aliases: [] })
      continue
    }
    const assignmentId = q.assignment_id ?? undefined
    if (assignmentId == null) continue
    if (seen.has(assignmentId)) continue
    seen.add(assignmentId)
    out.push({
      key: newQuizKey(assignmentId),
      title: q.title || newTitles.get(assignmentId) || '',
      kind: 'new',
      assignmentId,
      aliases: [String(q.id)],
    })
  }
  for (const q of newQuizzes) {
    if (seen.has(q.id)) continue
    seen.add(q.id)
    out.push({ key: newQuizKey(q.id), title: q.title, kind: 'new', assignmentId: q.id, aliases: [] })
  }
  return out
}

/** List every quiz in the course, Classic and New, for the picker. */
export async function listQuizItems(ref: CourseRef): Promise<PickerItem[]> {
  const quizzes = await listAllQuizzes(ref)
  return quizzes.map((q) => ({
    id: q.key,
    label: q.title,
    group: q.kind === 'new' ? 'New Quizzes' : 'Classic Quizzes',
  }))
}

const isPicked = (q: QuizRef, picked: Set<string>) => picked.has(q.key) || q.aliases.some((a) => picked.has(a))

/** Why Canvas did not hand over a New Quiz's questions, in a sentence for the document. */
function unreadNewQuizLine(err: unknown): string {
  const reason = err instanceof Error && err.message ? ` Canvas said: ${err.message}` : ''
  return `Canvas did not return this New Quiz’s questions, so they could not be extracted. Check them in Canvas.${reason}`
}

/**
 * Build the full "Quiz Questions" HTML for a course — one document, each quiz separated
 * by its title heading. Kept separate from the file-write so the Drive path can reuse it.
 * When `selectedIds` is provided, only matching quizzes are included (see QuizRef for the keys).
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
  /** New Quizzes whose questions Canvas did not return. */
  newQuizUnread: number
  /** Each quiz's key, in the order its Heading 2 appears in the document. */
  quizIds: string[]
  /** Each quiz's key and title, in document order, for matching its heading. */
  order: Array<{ id: string; title: string }>
} | null> {
  const course = await canvasGetOne<CanvasCourse>(`/courses/${ref.courseId}`, ref)
  const allQuizzes = await listAllQuizzes(ref)
  const quizzes = selectedIds ? allQuizzes.filter((q) => isPicked(q, selectedIds)) : allQuizzes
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

  // One question fetch per quiz, run concurrently. A New Quiz that Canvas will not hand over is
  // noted in the document rather than stopping every other quiz.
  type Fetched =
    | { kind: 'classic'; questions: CanvasQuestion[] }
    | { kind: 'new'; items: NewQuizItem[] }
    | { kind: 'new'; failed: unknown }
  const fetched = await mapWithConcurrency<Fetched>(quizzes.length, CANVAS_CONCURRENCY, async (i) => {
    throwIfCancelled(cancel)
    const quiz = quizzes[i]
    let result: Fetched
    if (quiz.kind === 'classic') {
      result = {
        kind: 'classic',
        questions: await canvasGet<CanvasQuestion>(`/courses/${ref.courseId}/quizzes/${quiz.quiz!.id}/questions`, ref),
      }
    } else {
      try {
        result = {
          kind: 'new',
          items: await quizApiGet<NewQuizItem>(`/courses/${ref.courseId}/quizzes/${quiz.assignmentId}/items`, ref),
        }
      } catch (err) {
        if (isCancellation(err)) throw err
        result = { kind: 'new', failed: err }
      }
    }
    done++
    progress?.(done, quizzes.length)
    return result
  })

  // Ordered pass: quizzes must appear in Canvas's order, and the tallies that the completion
  // message reports have to count each quiz exactly once.
  let classicCount = 0
  let newQuizCount = 0
  let newQuizUnread = 0

  quizzes.forEach((quiz, i) => {
    const got = fetched[i]
    parts.push(`<h2 style="font-family:${FONT};">${escapeHtml(quiz.title)}</h2>`)

    const moduleName = moduleMap.get(quiz.key)
    if (moduleName) {
      parts.push(`<h3 style="font-family:${FONT};">${escapeHtml(moduleName)}</h3>`)
    }

    if (got.kind === 'new') {
      newQuizCount++
      if ('failed' in got) {
        newQuizUnread++
        parts.push(warningLine(unreadNewQuizLine(got.failed)))
        parts.push(spacer())
        return
      }
      const written = formatNewQuiz(got.items)
      if (written.questions === 0 && written.bankQuestions === 0 && !written.bankCountUnknown) {
        parts.push(line('This New Quiz has no questions.'))
      }
      parts.push(...written.parts)
      const note = bankNote(quiz.title, written)
      if (note) parts.push(warningLine(note))
      parts.push(spacer())
      return
    }

    classicCount++
    const questions = got.questions
    const supported = questions.filter((q) => SUPPORTED_TYPES.has(q.question_type))
    const skipped = questions.length - supported.length
    const suppressCorrect = isSurvey(quiz.quiz!.quiz_type)

    if (supported.length === 0 && questions.length > 0) {
      parts.push(line('No supported question types found in this quiz.'))
    }

    supported.forEach((q, idx) => {
      parts.push(...formatQuestion(q, idx + 1, suppressCorrect))
      parts.push(spacer())
    })

    if (skipped > 0) {
      parts.push(noteLine(`Note: ${skipped} question${skipped > 1 ? 's were' : ' was'} skipped (unsupported question type).`))
    }

    parts.push(spacer())
  })

  return {
    scope,
    html: htmlDocument(`${course.name} Quiz Questions`, parts),
    courseName: course.name,
    classicCount,
    newQuizCount,
    newQuizUnread,
    quizIds: quizzes.map((q) => q.key),
    order: quizzes.map((q) => ({ id: q.key, title: q.title })),
  }
}

/** The completion message for a quiz extraction. */
export function quizDoneMessage(r: { classicCount: number; newQuizCount: number; newQuizUnread: number }): string {
  const parts: string[] = []
  if (r.classicCount > 0) parts.push(`${r.classicCount} Classic Quiz${r.classicCount !== 1 ? 'zes' : ''}`)
  if (r.newQuizCount > 0) parts.push(`${r.newQuizCount} New Quiz${r.newQuizCount !== 1 ? 'zes' : ''}`)
  const unread =
    r.newQuizUnread > 0
      ? ` Canvas did not return the questions for ${r.newQuizUnread} New Quiz${r.newQuizUnread !== 1 ? 'zes' : ''}; the document says which.`
      : ''
  return `Extracted ${parts.join(' and ') || 'no quizzes'}.${unread}`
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
    return { ok: true, message: quizDoneMessage(result) }
  } catch (err) {
    if (isCancellation(err)) return { ok: false, message: 'Extraction cancelled.', cancelled: true }
    throw err
  } finally {
    endJob(args.jobId)
  }
}
