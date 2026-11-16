/**
 * One classic quiz, written as the course repository format's quiz file.
 *
 * The format can describe only some quizzes. Every question is multiple choice (one right answer),
 * multiple answer (several, marked by "Select **all**" in the question), or true/false, worth exactly
 * 2 points, with the options lettered A to E. A push replaces the quiz's questions with what the
 * file says, so a quiz with even one question the format cannot hold is NOT written: writing the
 * rest would make a push delete that question. Such a quiz is reported with the reason, and stays
 * in its module by its Canvas id.
 *
 * Pure: no network, no disk.
 */
import { htmlToMarkdown } from './markdownConvert'

export interface RawQuizAnswer {
  text?: string | null
  html?: string | null
  weight?: number | null
}

export interface RawQuizQuestion {
  id?: number
  question_name?: string | null
  question_text?: string | null
  question_type?: string
  points_possible?: number | null
  quiz_group_id?: number | null
  neutral_comments_html?: string | null
  correct_comments_html?: string | null
  incorrect_comments_html?: string | null
  answers?: RawQuizAnswer[] | null
  position?: number | null
}

export interface RawQuiz {
  id: number
  title?: string | null
  description?: string | null
  quiz_type?: string | null
  points_possible?: number | null
  due_at?: string | null
  unlock_at?: string | null
  lock_at?: string | null
  question_count?: number | null
}

/** Points the format gives every question. */
export const QUESTION_POINTS = 2

const LETTERS = ['A', 'B', 'C', 'D', 'E']
const SELECT_ALL = /Select \*\*all\*\*/i

export type QuizBuild =
  | { ok: true; markdown: string; questions: number; kept: Record<string, number>; notes: string[] }
  | { ok: false; reason: string }

/** One line of markdown from Canvas HTML: paragraph breaks become spaces, as the format reads them. */
function inline(html: string | null | undefined, kept: Record<string, number>): string {
  const c = htmlToMarkdown(html)
  for (const [tag, n] of Object.entries(c.keptHtml)) kept[tag] = (kept[tag] ?? 0) + n
  return c.markdown.replace(/\s*\n+\s*/g, ' ').trim()
}

const TYPE_NAMES: Record<string, string> = {
  essay_question: 'essay',
  fill_in_multiple_blanks_question: 'fill in the blank',
  short_answer_question: 'fill in the blank',
  multiple_dropdowns_question: 'multiple dropdowns',
  matching_question: 'matching',
  numerical_question: 'numeric',
  calculated_question: 'formula',
  file_upload_question: 'file upload',
  text_only_question: 'text-only',
}

/** Why a question cannot be written in the format, or null when it can. */
function questionProblem(q: RawQuizQuestion, n: number): string | null {
  const type = q.question_type ?? ''
  if (!['multiple_choice_question', 'multiple_answers_question', 'true_false_question'].includes(type)) {
    return `question ${n} is a ${TYPE_NAMES[type] ?? type.replace(/_question$/, '').replace(/_/g, ' ') ?? 'different'} question`
  }
  if (q.quiz_group_id) return `question ${n} is in a question group`
  if (Number(q.points_possible ?? 0) !== QUESTION_POINTS) {
    return `question ${n} is worth ${Number(q.points_possible ?? 0)} points, and the format gives every question ${QUESTION_POINTS}`
  }
  const answers = q.answers ?? []
  if (answers.length < 2 || answers.length > LETTERS.length) {
    return `question ${n} has ${answers.length} answer options, and the format allows 2 to ${LETTERS.length}`
  }
  const correct = answers.filter((a) => Number(a.weight ?? 0) > 0).length
  if (correct === 0) return `question ${n} has no correct answer marked`
  if (type !== 'multiple_answers_question' && correct > 1) return `question ${n} has more than one correct answer but is not a multiple-answer question`
  return null
}

/** Builds the quiz file's text, or says why the quiz cannot be written. `header` is the week and points line, or ''. */
export function buildQuiz(quiz: RawQuiz, questions: RawQuizQuestion[], title: string, header: string): QuizBuild {
  const type = quiz.quiz_type ?? 'assignment'
  if (type !== 'assignment' && type !== 'practice_quiz') {
    return { ok: false, reason: `it is a ${type.replace(/_/g, ' ')}, and the format writes only graded quizzes and practice quizzes` }
  }
  const sorted = [...questions].sort((a, b) => Number(a.position ?? 0) - Number(b.position ?? 0))
  for (let i = 0; i < sorted.length; i++) {
    const problem = questionProblem(sorted[i], i + 1)
    if (problem) return { ok: false, reason: problem }
  }

  const kept: Record<string, number> = {}
  const notes: string[] = []
  const blocks: string[] = []
  const multi: number[] = []
  let addedSelectAll = 0

  for (let i = 0; i < sorted.length; i++) {
    const q = sorted[i]
    const n = i + 1
    const stemMd = htmlToMarkdown(q.question_text)
    for (const [tag, c] of Object.entries(stemMd.keptHtml)) kept[tag] = (kept[tag] ?? 0) + c
    let stem = stemMd.markdown.trim()
    // The format reads a stem up to the first "- " line and splits questions at "---", so neither can appear in one.
    if (/^- /m.test(stem) || /^\* /m.test(stem) || /^\d+\. /m.test(stem)) return { ok: false, reason: `question ${n} has a list in its text, which the format cannot read` }
    if (/^---+\s*$/m.test(stem)) return { ok: false, reason: `question ${n} has a horizontal line in its text, which the format reads as the end of the question` }
    const isMulti = q.question_type === 'multiple_answers_question'
    if (!isMulti && SELECT_ALL.test(stem)) return { ok: false, reason: `question ${n} says "Select all" but is not a multiple-answer question` }
    if (isMulti) {
      multi.push(n)
      if (!SELECT_ALL.test(stem)) {
        stem = `${stem}${stem ? '\n\n' : ''}Select **all** that apply.`
        addedSelectAll++
      }
    }

    let answers = [...(q.answers ?? [])]
    if (q.question_type === 'true_false_question') {
      const names = answers.map((a) => (a.text ?? '').trim().toLowerCase())
      if (!(names.length === 2 && names.includes('true') && names.includes('false'))) {
        return { ok: false, reason: `question ${n} is true/false but its options are not True and False` }
      }
      answers = [answers[names.indexOf('true')], answers[names.indexOf('false')]]
    }
    const options = answers.map((a, k) => {
      const text = inline(a.html ?? a.text ?? '', kept) || (a.text ?? '').trim()
      return { letter: LETTERS[k], text, correct: Number(a.weight ?? 0) > 0 }
    })
    if (options.some((o) => !o.text)) return { ok: false, reason: `question ${n} has an empty answer option` }

    const rationale = inline(q.neutral_comments_html, kept)
    const right = options.filter((o) => o.correct).map((o) => o.letter).join(', ')
    blocks.push(
      `**Q${n}.** ${stem}\n\n${options.map((o) => `- ${o.letter}. ${o.text}`).join('\n')}\n\n*Answer:* **${right}**${rationale ? ` — ${rationale}` : ''}`,
    )
    if (q.correct_comments_html || q.incorrect_comments_html) {
      notes.push(`question ${n}: the separate comments for a correct and an incorrect answer are not written; only the general feedback is.`)
    }
  }

  if (addedSelectAll > 0) {
    notes.push(`${addedSelectAll} multiple-answer question${addedSelectAll === 1 ? '' : 's'} had "Select **all** that apply." added, because the format tells question types apart by that wording.`)
  }

  const description = htmlToMarkdown(quiz.description)
  for (const [tag, c] of Object.entries(description.keptHtml)) kept[tag] = (kept[tag] ?? 0) + c

  const parts = [`# ${title}`]
  if (header) parts.push(header)
  if (description.markdown) parts.push(description.markdown)
  if (blocks.length > 0) {
    // The marker keeps the questions, and their answers, out of the quiz description a push writes.
    const marker = multi.length > 0 ? `\n\nItems ${multi.join(', ')} are multiple-answer.` : ''
    parts.push(`## Questions (Instructor note, not shown to students)${marker}`)
    parts.push(blocks.join('\n\n---\n\n'))
  }
  return { ok: true, markdown: `${parts.join('\n\n')}\n`, questions: sorted.length, kept, notes }
}
