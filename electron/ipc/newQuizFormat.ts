/**
 * Writing a New Quiz's questions in the quiz questions document.
 *
 * New Quizzes keep their questions in the New Quizzes API (`/api/quiz/v1/…/items`), not with Classic
 * Quizzes. Each entry there is one of:
 *
 *   - Item       a question. `entry.interaction_type_slug` says which kind.
 *   - Stimulus   a reading passage, with its questions after it (their `stimulus_quiz_entry_id`).
 *   - BankEntry  one question pulled in from an item bank.
 *   - Bank       some or all of an item bank's questions.
 *
 * Item bank questions are not in this API, so they are counted, not written.
 *
 * Questions read as Classic Quizzes do ("Points: 1", "1) Question", "*a) Right answer"), with the
 * same red feedback labels. The kinds Classic Quizzes do not have are marked with red build-note
 * tags: [ordering], [categorization], [hot spot] and [stimulus].
 *
 * Pure: it is given what the API returned and returns HTML paragraphs. The field names follow
 * Instructure's New Quiz Items API. A field the API leaves out is skipped, and a question kind
 * this file does not know is named, with a note to check it in Canvas, rather than guessed at.
 */

import { escapeHtml } from './blueprintFormat'
import {
  TYPE,
  blankGroupLines,
  distractorLines,
  feedbackLine,
  feedbackText,
  fileUploadLines,
  indexToLetter,
  line,
  noteLine,
  num,
  numericLines,
  pointsAndType,
  spacer,
  stripHtml,
  taggedLine,
  type NumericRequirement,
} from './quizText'

type Json = Record<string, unknown>

export interface NewQuizChoice {
  id?: string | number
  position?: number
  item_body?: string
}

export interface NewQuizEntry {
  title?: string
  item_body?: string
  interaction_type_slug?: string
  interaction_data?: Json | null
  scoring_data?: Json | null
  properties?: Json | null
  answer_feedback?: Record<string, string> | null
  /** 'none', 'basic' or 'scientific'. */
  calculator_type?: string | null
  feedback?: { neutral?: string | null; correct?: string | null; incorrect?: string | null } | null
  /** Stimulus only. */
  body?: string
  instructions?: string
  passage?: boolean
  /** Bank only, when the API gives it. */
  sample_num?: number
  entry_count?: number
}

export interface NewQuizItem {
  id: string | number
  position?: number
  points_possible?: number
  entry_type?: string
  stimulus_quiz_entry_id?: string | number | null
  properties?: Json | null
  entry?: NewQuizEntry | null
}

export interface NewQuizResult {
  /** The document paragraphs for the quiz's questions. */
  parts: string[]
  /** Questions the document holds. */
  questions: number
  /** Questions held in item banks, which cannot be read. */
  bankQuestions: number
  /** True when a bank's size was not given, so `bankQuestions` is a lower bound. */
  bankCountUnknown: boolean
}

const asArray = (v: unknown): unknown[] => (Array.isArray(v) ? v : [])
const asObject = (v: unknown): Json => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Json) : {})
const str = (v: unknown): string => (v === undefined || v === null ? '' : String(v))

/** Choices in the order Canvas shows them. Some kinds hold a list, others an object keyed by id. */
function choicesOf(v: unknown): NewQuizChoice[] {
  const list = (Array.isArray(v) ? v : Object.values(asObject(v))) as NewQuizChoice[]
  return list
    .filter((c) => c && typeof c === 'object')
    .slice()
    .sort((a, b) => (a.position ?? 0) - (b.position ?? 0))
}

const text = (html: unknown): string => stripHtml(str(html))

/** Answer-specific feedback for one choice, when the quiz has any. */
function answerFeedback(entry: NewQuizEntry, key: unknown, letter: string): string[] {
  const said = feedbackText(entry.answer_feedback?.[str(key)])
  return said ? [feedbackLine(`Feedback for answer ${letter}:`, said)] : []
}

function questionFeedback(entry: NewQuizEntry): string[] {
  const out: string[] = []
  const general = feedbackText(entry.feedback?.neutral)
  const right = feedbackText(entry.feedback?.correct)
  const wrong = feedbackText(entry.feedback?.incorrect)
  if (general) out.push(feedbackLine('General feedback:', general))
  if (right) out.push(feedbackLine('Correct answer feedback:', right))
  if (wrong) out.push(feedbackLine('Incorrect answer feedback:', wrong))
  return out
}

/** Lettered choices, an asterisk on each right one, with each choice's own feedback. */
function choiceLines(entry: NewQuizEntry, choices: NewQuizChoice[], right: (c: NewQuizChoice) => boolean): string[] {
  const out: string[] = []
  choices.forEach((c, i) => {
    const letter = indexToLetter(i)
    out.push(line(`${right(c) ? '*' : ''}${letter}) ${text(c.item_body)}`))
    out.push(...answerFeedback(entry, c.id, letter))
  })
  return out
}

/** A numeric question's accepted answer, in the template's Numeric layout. */
function numericRequirement(a: Json): NumericRequirement {
  switch (a.type) {
    case 'marginOfError':
      return { kind: 'margin', answer: num(a.value as number), margin: num(a.margin as number), type: a.margin_type === 'percent' ? 'Percent' : 'Absolute' }
    case 'withinARange':
      return { kind: 'range', start: num(a.start as number), end: num(a.end as number) }
    case 'preciseResponse':
      return {
        kind: 'precise',
        answer: num(a.value as number),
        precision: num(a.precision as number),
        type: a.precision_type === 'decimals' ? 'Decimal places' : 'Significant digits',
      }
    default:
      return { kind: 'exact', answer: num(a.value as number) }
  }
}

/**
 * Fill in the blank in the template's layout. One blank shows as "______" with its accepted answers
 * lettered beneath; several show as [blank 1], [blank 2] … with each blank's answers under its name.
 * A dropdown or word bank blank lists every choice, the right one starred.
 */
function fillBlank(entry: NewQuizEntry, n: number): { question: string; answers: string[] } {
  const data = asObject(entry.interaction_data)
  const scoring = asObject(entry.scoring_data)
  const blanks = asArray(data.blanks).map(asObject)
  const values = asArray(scoring.value).map(asObject)
  const order = blanks.length > 0 ? blanks : values
  const many = order.length > 1
  let count = 0
  const mark = () => (many ? `[blank${++count}]` : '______')
  // The working copy marks each blank with its answer between backticks: "The `sky` is blue."
  const working = str(scoring.working_item_body)
  const body = working
    ? text(working).replace(/`[^`]*`/g, mark)
    : text(str(entry.item_body).replace(/<span\b[^>]*\bid=["']blank_[^"']*["'][^>]*>[\s\S]*?<\/span>/gi, mark))

  const groups = order.map((b, i) => {
    const id = str(b.id)
    const blank = blanks.find((x) => str(x.id) === id) ?? b
    const scored = values.find((v) => str(v.id) === id) ?? values[i] ?? {}
    const scoredData = asObject(scored.scoring_data)
    const choices = choicesOf(blank.choices)
    const name = `blank${i + 1}`
    if (choices.length > 0) {
      const right = str(scoredData.value)
      return {
        name,
        answers: choices.map((c) => ({
          text: text(c.item_body),
          star: str(c.id) === right,
          feedback: feedbackText(entry.answer_feedback?.[str(c.id)]) || undefined,
        })),
      }
    }
    const accepted = Array.isArray(scoredData.value)
      ? scoredData.value.map(str)
      : [str(scoredData.blank_text) || str(scoredData.value)]
    return { name, answers: accepted.filter(Boolean).map((t) => ({ text: t })) }
  })
  return { question: `${n}) ${body}`, answers: blankGroupLines(groups, { lettered: true }) }
}

/** What the File Upload layout's settings lines can say, from what the API gives. */
function fileSettings(entry: NewQuizEntry): { calculator?: string; fileCount?: string; fileTypes?: string } {
  const data = asObject(entry.interaction_data)
  const props = asObject(entry.properties)
  const calc = str(entry.calculator_type)
  const types = data.allowed_types ?? data.file_types ?? props.allowed_types
  const list = Array.isArray(types) ? types.map(str).filter(Boolean).join(', ') : str(types)
  return {
    calculator: calc ? (calc === 'none' ? 'No' : calc.charAt(0).toUpperCase() + calc.slice(1)) : undefined,
    fileCount: data.restrict_count === false ? undefined : data.files_count != null ? str(data.files_count) : undefined,
    fileTypes: list || undefined,
  }
}

/** One question, numbered `n`. Its Points line, the question, its answers and its feedback. */
export function formatNewQuizQuestion(item: NewQuizItem, n: number): string[] {
  const entry = item.entry ?? {}
  const kind = str(entry.interaction_type_slug)
  const data = asObject(entry.interaction_data)
  const scoring = asObject(entry.scoring_data)
  const question = `${n}) ${text(entry.item_body)}`
  const out: string[] = []
  const points = item.points_possible ?? 1

  switch (kind) {
    case 'choice': {
      out.push(line(`Points: ${points}`), line(question))
      const right = str(scoring.value)
      out.push(...choiceLines(entry, choicesOf(data.choices), (c) => str(c.id) === right))
      break
    }
    case 'multi-answer': {
      out.push(...pointsAndType(points, TYPE.multipleAnswer), line(question))
      const right = new Set(asArray(scoring.value).map(str))
      out.push(...choiceLines(entry, choicesOf(data.choices), (c) => right.has(str(c.id))))
      break
    }
    case 'true-false': {
      out.push(line(`Points: ${points}`), line(question))
      const value = scoring.value === true || scoring.value === 'true'
      const sides: Array<[boolean, string]> = [
        [true, str(data.true_choice) || 'True'],
        [false, str(data.false_choice) || 'False'],
      ]
      sides.forEach(([side, label], i) => {
        const letter = indexToLetter(i)
        out.push(line(`${side === value ? '*' : ''}${letter}) ${label}`))
        out.push(...answerFeedback(entry, side, letter))
      })
      break
    }
    case 'essay':
      out.push(...pointsAndType(points, TYPE.essay), line(question))
      break
    case 'file-upload':
      out.push(...pointsAndType(points, TYPE.file), line(question), ...fileUploadLines(fileSettings(entry)))
      break
    case 'matching': {
      out.push(...pointsAndType(points, TYPE.matching), line(question))
      const pairs = asObject(scoring.value)
      const prompts = choicesOf(data.questions)
      const used = new Set<string>()
      prompts.forEach((p, i) => {
        const answer = str(pairs[str(p.id)])
        used.add(answer)
        out.push(line(`${indexToLetter(i)}) ${text(p.item_body)} = ${answer}`))
      })
      const editData = asObject(scoring.edit_data)
      const extras = (asArray(editData.distractors).length > 0 ? asArray(editData.distractors) : asArray(data.answers))
        .map(str)
        .filter((a) => a && !used.has(a))
      out.push(...distractorLines(extras))
      break
    }
    case 'categorization': {
      // The template's layout: "Category 1: Name", its items, then "Additional Distractors".
      out.push(...pointsAndType(points, TYPE.categorize), line(question))
      const categories = asObject(data.categories)
      const items = asObject(data.distractors)
      const itemText = (id: unknown) => text(asObject(items[str(id)]).item_body)
      const placed = new Set<string>()
      const groups = asArray(scoring.value).map(asObject)
      const order = asArray(data.category_order).map(str)
      const ids = order.length > 0 ? order : groups.map((g) => str(g.id))
      ids.forEach((id, i) => {
        out.push(line(`Category ${i + 1}: ${text(asObject(categories[id]).item_body)}`))
        const group = groups.find((g) => str(g.id) === id)
        for (const itemId of asArray(asObject(group?.scoring_data).value)) {
          placed.add(str(itemId))
          out.push(line(itemText(itemId)))
        }
      })
      out.push(...distractorLines(Object.keys(items).filter((id) => !placed.has(id)).map(itemText)))
      break
    }
    case 'ordering': {
      out.push(line(`Points: ${points}`), taggedLine('ordering', question))
      const choices = asObject(data.choices)
      const props = asObject(entry.properties)
      const top = str(props.top_label)
      const bottom = str(props.bottom_label)
      if (top) out.push(line(`Top label: ${top}`))
      asArray(scoring.value).forEach((id, i) => {
        out.push(line(`${i + 1}. ${text(asObject(choices[str(id)]).item_body)}`))
      })
      if (bottom) out.push(line(`Bottom label: ${bottom}`))
      out.push(taggedLine('ordering'))
      break
    }
    case 'fill-blank':
    case 'rich-fill-blank': {
      const blank = fillBlank(entry, n)
      out.push(...pointsAndType(points, TYPE.fillBlank), line(blank.question), ...blank.answers)
      break
    }
    case 'numeric': {
      out.push(...pointsAndType(points, TYPE.numeric), line(question))
      for (const a of asArray(scoring.value).map(asObject)) {
        out.push(...numericLines(numericRequirement(a)))
        const said = feedbackText(entry.answer_feedback?.[str(a.id)])
        if (said) out.push(feedbackLine('Feedback for this answer:', said))
      }
      break
    }
    case 'formula': {
      out.push(line(`Points: ${points}`), line(question))
      const value = asObject(scoring.value)
      if (value.formula) out.push(line(`Formula: ${str(value.formula)}`))
      for (const v of asArray(value.variables).map(asObject)) {
        out.push(line(`Variable ${str(v.name)}: from ${num(v.min as number)} to ${num(v.max as number)}`))
      }
      const margin = asObject(value.numeric)
      if (margin.margin !== undefined) {
        out.push(line(`Answers within ± ${num(margin.margin as number)}${margin.margin_type === 'percent' ? '%' : ''} are accepted`))
      }
      break
    }
    case 'hot-spot': {
      out.push(line(`Points: ${points}`), taggedLine('hot spot', question))
      const url = str(data.image_url)
      if (/^https:\/\//i.test(url)) out.push(`<p style="margin:0;"><img src="${escapeHtml(url)}" alt="Hot spot image" style="max-width:500px;"></p>`)
      out.push(taggedLine('hot spot area', 'The correct area is drawn on the image in Canvas; check it there.'))
      break
    }
    default:
      out.push(line(`Points: ${points}`), line(question))
      out.push(noteLine(`This is a "${kind || 'unknown'}" question, which the app cannot write out yet. Check it in Canvas.`))
  }

  out.push(...questionFeedback(entry))
  return out
}

const isBank = (item: NewQuizItem) => item.entry_type === 'Bank' || item.entry_type === 'BankEntry'

/** How many questions a bank entry stands for, or undefined when the API does not say. */
function bankSize(item: NewQuizItem): number | undefined {
  if (item.entry_type === 'BankEntry') return 1
  const props = asObject(item.properties)
  const n = props.sample_num ?? item.entry?.sample_num ?? item.entry?.entry_count
  return typeof n === 'number' && n > 0 ? n : undefined
}

/** Every entry of one New Quiz, in quiz order, with stimuli followed by their own questions. */
export function formatNewQuiz(items: NewQuizItem[]): NewQuizResult {
  const byPosition = (a: NewQuizItem, b: NewQuizItem) => (a.position ?? 0) - (b.position ?? 0)
  const inStimulus = (item: NewQuizItem) => item.stimulus_quiz_entry_id != null && item.stimulus_quiz_entry_id !== ''
  const top = items.filter((i) => !inStimulus(i)).sort(byPosition)
  const childrenOf = (id: NewQuizItem['id']) =>
    items.filter((i) => inStimulus(i) && str(i.stimulus_quiz_entry_id) === str(id)).sort(byPosition)

  const parts: string[] = []
  let n = 0
  let bankQuestions = 0
  let bankCountUnknown = false

  const write = (item: NewQuizItem) => {
    if (isBank(item)) {
      const size = bankSize(item)
      if (size === undefined) bankCountUnknown = true
      bankQuestions += size ?? 0
      return
    }
    if (item.entry_type === 'Stimulus') {
      const entry = item.entry ?? {}
      const title = str(entry.title).trim()
      const passage = [text(entry.instructions), text(entry.body)].filter(Boolean).join('\n\n')
      parts.push(taggedLine('stimulus', [title, passage].filter(Boolean).join('\n')))
      parts.push(taggedLine('stimulus'))
      parts.push(spacer())
      for (const child of childrenOf(item.id)) write(child)
      return
    }
    parts.push(...formatNewQuizQuestion(item, ++n))
    parts.push(spacer())
  }

  for (const item of top) write(item)
  // A question whose stimulus is missing from the list is still written, after the rest.
  const known = new Set(top.map((i) => str(i.id)))
  for (const orphan of items.filter((i) => inStimulus(i) && !known.has(str(i.stimulus_quiz_entry_id))).sort(byPosition)) {
    write(orphan)
  }

  return { parts, questions: n, bankQuestions, bankCountUnknown }
}

/** The line saying item bank questions were left out, or '' when there were none. */
export function bankNote(quizTitle: string, result: Pick<NewQuizResult, 'bankQuestions' | 'bankCountUnknown'>): string {
  const { bankQuestions: count, bankCountUnknown } = result
  if (count === 0 && !bankCountUnknown) return ''
  if (bankCountUnknown) {
    return `${count > 0 ? `At least ${count}` : 'Some'} questions in the ${quizTitle} New Quiz were stored in item banks, so they could not be extracted.`
  }
  return `${count} question${count === 1 ? '' : 's'} in the ${quizTitle} New Quiz ${count === 1 ? 'was' : 'were'} stored in item banks, so ${count === 1 ? 'it' : 'they'} could not be extracted.`
}
