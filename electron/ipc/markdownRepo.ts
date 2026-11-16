import { htmlToMarkdown } from './markdownConvert'
import { buildModules, tomlString, ModuleIn } from './markdownModules'
import { buildQuiz, RawQuiz, RawQuizQuestion, QUESTION_POINTS } from './markdownQuizzes'
import { rewriteCanvasLinks, LinkStats, LinkKind, LEFT_LABELS } from './markdownLinks'
import { DateInput, DatePlan, NO_DUE_DATE, PlannedItem, describePlacement, planDates } from './markdownDates'
import { sanitizeFileName, slugify, uniqueName } from './markdownNames'
import { decodeEntities } from './rubricExport'

/**
 * Builds the files of the markdown course folder from Canvas data: the assignment and
 * discussion files, canvas.toml (term skeleton, date policies, file layout) and the manifest that
 * ties each file to the Canvas object it came from.
 *
 * Pure: it returns the files as a map from repository path to text and touches no disk. The folder
 * follows the layout of an open-source course repository format, pinned at the version named in
 * `FORMAT_VERSION`. Only what was checked against that version is claimed to work.
 */

export const FORMAT_VERSION = 'b6165b0'

// ── Canvas shapes (only the fields read) ────────────────────────────────────

export interface RawRating {
  description?: string | null
  points?: number | null
}

export interface RawCriterion {
  id?: string
  description?: string | null
  long_description?: string | null
  points?: number | null
  ratings?: RawRating[] | null
}

export interface RawAssignmentFull {
  id: number
  name?: string | null
  description?: string | null
  points_possible?: number | null
  due_at?: string | null
  unlock_at?: string | null
  lock_at?: string | null
  submission_types?: string[] | null
  grading_type?: string | null
  is_quiz_lti_assignment?: boolean | null
  rubric?: RawCriterion[] | null
}

export interface RawTopic {
  id: number
  title?: string | null
  message?: string | null
  assignment?: { id: number } | null
}

export interface DiscussionInput {
  topic: RawTopic
  /** The graded discussion's assignment, read for its points, dates and rubric. */
  assignment: RawAssignmentFull | null
}

export interface PageInput {
  /** Canvas's page_id, which the manifest records beside the url slug. */
  id: number
  /** The url slug, which is how Canvas addresses a page and how links to it are written. */
  url: string
  title: string
  body: string | null
  published?: boolean
  front_page?: boolean
}

/** A classic quiz and its questions; `questions` is null when Canvas would not give them. */
export interface QuizInput {
  quiz: RawQuiz
  questions: RawQuizQuestion[] | null
}

/** A course file already downloaded, to be written at `key` (such as files/Images/diagram.png). */
export interface FileInput {
  id: string
  key: string
  title: string
}

export interface RepoInputs {
  files?: FileInput[]
  quizzes?: QuizInput[]
  courseId: string
  /** This Canvas site's address, so links to the course's own pages and assignments can be recognised. */
  baseUrl?: string
  pages?: PageInput[]
  modules?: ModuleIn[]
  timezone: string | null
  /** The course syllabus as Canvas holds it. A push needs a syllabus file, so one is always written. */
  syllabusHtml?: string | null
  assignments: RawAssignmentFull[]
  /**
   * Every assignment Canvas lists, written or not, so each one can be accounted for in the report.
   * `assignments` holds only the ones read in full for writing.
   */
  allAssignments?: RawAssignmentFull[]
  /** The assignment id behind every graded discussion Canvas lists, including any that could not be read. */
  discussionAssignmentIds?: number[]
  discussions: DiscussionInput[]
}

export interface WrittenFile {
  path: string
  kind: 'assignment' | 'discussion' | 'ungraded discussion' | 'page' | 'quiz' | 'file'
  title: string
  placed: boolean
  placement: string
  points: number
  rubricRows: number
}

export interface RepoNote {
  severity: 'info' | 'warning'
  message: string
}

export interface RepoResult {
  files: Map<string, string>
  written: WrittenFile[]
  plan: DatePlan
  notes: RepoNote[]
  keptHtml: Record<string, number>
}

// ── Which Canvas assignments are exported here ──────────────────────────────

/** What the format accepts in `submission:`, from its documentation. */
const SUBMISSION_TYPES = new Set([
  'online_text_entry',
  'online_upload',
  'online_url',
  'media_recording',
  'student_annotation',
  'on_paper',
  'external_tool',
  'none',
])
const GRADING_TYPES = new Set(['points', 'pass_fail', 'percent', 'letter_grade', 'gpa_scale', 'not_graded'])

/** Null when the assignment belongs in an assignment file, else why it does not. */
export function skipReason(a: RawAssignmentFull): string | null {
  const types = a.submission_types ?? []
  if (a.is_quiz_lti_assignment) return 'New Quiz'
  if (types.includes('online_quiz')) return 'classic quiz'
  if (types.includes('discussion_topic')) return 'graded discussion'
  if (types.includes('wiki_page')) return 'graded page'
  if (types.includes('external_tool')) return 'external tool'
  if (types.some((t) => !SUBMISSION_TYPES.has(t))) return 'unsupported submission type'
  return null
}

// ── Text helpers ────────────────────────────────────────────────────────────

const oneLine = (s: string): string => s.replace(/\s+/g, ' ').trim()

export function formatNumber(n: number): string {
  if (Number.isInteger(n)) return String(n)
  return String(Math.round(n * 1e6) / 1e6)
}

interface CellText {
  text: string
  /** True when the text written differs from what Canvas holds, beyond escaping. */
  changed: boolean
}

/** One rubric table cell. Canvas HTML-escapes rubric text; the table holds it plain, on one line. */
function cell(raw: string | null | undefined): CellText {
  const decoded = decodeEntities(raw ?? '').replace(/<\/?[a-z][^>]*>/gi, '').trim()
  const text = oneLine(decoded).replace(/\|/g, '/')
  return { text, changed: text !== decoded }
}

// ── Rubric ──────────────────────────────────────────────────────────────────

export interface RubricResult {
  markdown: string
  rows: number
  /** Why a push of this rubric would not give back what Canvas holds. */
  lossy: string[]
}

/**
 * The `## Rubric` table. The format reads three things from each row: a whole number in the first
 * cell, the criterion in the second, and a plain number in the last. Anything between is ignored by
 * it, so the rating levels are written there for people to read.
 */
export function rubricSection(criteria: RawCriterion[] | null | undefined): RubricResult {
  const rows = (criteria ?? []).filter((c) => c && (c.description || c.points !== undefined))
  if (rows.length === 0) return { markdown: '', rows: 0, lossy: [] }

  const lossy: string[] = []
  const lines = ['## Rubric', '', '| # | Criterion | Rating levels | Points |', '| --- | --- | --- | ---: |']
  rows.forEach((c, i) => {
    const desc = cell(c.description)
    const longDesc = cell(c.long_description)
    const levels = (c.ratings ?? [])
      .map((r) => `${cell(r.description).text || 'Level'} (${formatNumber(Number(r.points ?? 0))})`)
      .join(' / ')
    if (longDesc.text) lossy.push(`criterion ${i + 1} has a longer description the table cannot hold`)
    if (desc.changed) lossy.push(`criterion ${i + 1} was reworded to fit one table cell`)
    lines.push(`| ${i + 1} | ${desc.text} | ${levels} | ${formatNumber(Number(c.points ?? 0))} |`)
  })
  return { markdown: lines.join('\n'), rows: rows.length, lossy }
}

// ── Item files ──────────────────────────────────────────────────────────────

const titleOf = (raw: string | null | undefined, fallback: string): string => oneLine(raw ?? '') || fallback

function frontmatter(a: RawAssignmentFull): string {
  const lines: string[] = []
  const types = (a.submission_types ?? []).filter((t) => SUBMISSION_TYPES.has(t))
  if (types.length > 0 && !(types.length === 1 && types[0] === 'online_text_entry')) {
    lines.push(`submission: ${types.join(', ')}`)
  }
  if (a.grading_type && a.grading_type !== 'points' && GRADING_TYPES.has(a.grading_type)) {
    lines.push(`grading: ${a.grading_type}`)
  }
  return lines.length > 0 ? `---\n${lines.join('\n')}\n---\n\n` : ''
}

interface BuiltFile {
  text: string
  rubricRows: number
  lossy: string[]
  kept: Record<string, number>
}

function assemble(
  front: string,
  title: string,
  week: number | null,
  points: number,
  descriptionHtml: string | null | undefined,
  rubric: RawCriterion[] | null | undefined,
): BuiltFile {
  const body = htmlToMarkdown(descriptionHtml)
  const r = rubricSection(rubric)
  const parts = [`${front}# ${title}`]
  // The header line is how the format finds an item's week and points. Without a week there is no
  // valid header, and an item with a broken one would stop the whole repository's dates working.
  if (week !== null) parts.push(`**Week ${week} · ${formatNumber(points)} points**`)
  if (body.markdown) parts.push(body.markdown)
  if (r.markdown) parts.push(r.markdown)
  return { text: `${parts.join('\n\n')}\n`, rubricRows: r.rows, lossy: r.lossy, kept: body.keptHtml }
}

// ── canvas.toml and the manifest ────────────────────────────────────────────

export function buildToml(plan: DatePlan, hasUngraded: boolean, modulesToml = '', hasFiles = false): string {
  const lines: string[] = [
    '# Written by Canvas Extractor Tools from the dates Canvas holds.',
    '# The term below is inferred: week 1 is the Monday of the earliest due date.',
    '',
    '[term]',
    `timezone = ${tomlString(plan.timezone)}`,
    `first_monday = ${plan.firstMonday}`,
    `weeks = ${plan.weeks}`,
    `last_day_of_instruction = ${plan.lastDay}`,
    `finals_start = ${plan.finalsStart}`,
    `finals_end = ${plan.finalsEnd}`,
    `total_points = ${formatNumber(plan.totalPoints)}`,
    '',
  ]
  // A repository must have at least one policy, so the common one is always written.
  const kinds = (['lab', 'discussion', 'quiz'] as const).filter((k) => plan.policies[k])
  const written = kinds.length > 0 ? kinds : (['lab'] as const)
  for (const kind of written) {
    const policy = plan.policies[kind] ?? { due: 'sun 23:59', graceDays: 0 }
    lines.push(`[term.policy.${kind}]`, `due = ${tomlString(policy.due)}`)
    if (policy.graceDays > 0) lines.push(`grace_days = ${policy.graceDays}`)
    lines.push('')
  }

  lines.push('[layout]', 'syllabus = "syllabus.md"', 'pages = ["pages/*.md"]')
  // Uploaded as course files. Without this the format would look for files in docs/ and data/ only.
  if (hasFiles) lines.push('files = ["files/**/*"]')
  if (hasUngraded) lines.push('discussions = ["ungraded-discussions/*.md"]')
  lines.push('', '[layout.gradable]', 'lab = "assignments/*.md"', 'discussion = "discussions/*.md"')
  if (plan.policies.quiz) lines.push('quiz = "quizzes/*.md"')
  lines.push('')

  for (const item of plan.items) {
    const o = item.overrides
    if (item.week === null || Object.keys(o).length === 0) continue
    lines.push(`[override.${tomlString(item.key)}]`)
    if (o.due) lines.push(`due = ${tomlString(o.due)}`)
    if (o.unlock) lines.push(`unlock = ${tomlString(o.unlock)}`)
    if (o.grace_days !== undefined) lines.push(`grace_days = ${o.grace_days}`)
    lines.push('')
  }
  if (modulesToml) lines.push('', modulesToml)
  return `${lines.join('\n').trimEnd()}\n`
}

interface ManifestEntry {
  kind: 'assignment' | 'discussion' | 'syllabus' | 'page' | 'quiz' | 'file'
  canvasId: string
  title: string
  assignmentId?: string
  /** A page's url slug; the format addresses pages by it. */
  pageUrl?: string
}

function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeys)
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((k) => [k, sortKeys((value as Record<string, unknown>)[k])]),
    )
  }
  return value
}

/**
 * The manifest in the exact text form the format writes: keys sorted, two-space indent and every
 * non-ASCII character escaped, as Python's json.dumps does, so the file diffs cleanly against one
 * the format wrote itself. Without it, the first push would create duplicates of everything.
 */
export function buildManifest(entries: Map<string, ManifestEntry>): string {
  const out: Record<string, unknown> = {}
  for (const [key, e] of entries) {
    out[key] = {
      kind: e.kind,
      canvas_id: e.canvasId,
      page_url: e.pageUrl ?? '',
      title: e.title,
      extra: e.kind === 'discussion' ? { assignment_id: e.assignmentId ?? '' } : {},
    }
  }
  const json = JSON.stringify(sortKeys({ entries: out }), null, 2).replace(
    /[\u0080-￿]/g,
    (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`,
  )
  return `${json}\n`
}

// ── The whole folder ────────────────────────────────────────────────────────

/** A name no other file in the folder has, and that the format will not read as another kind. */
function fileName(title: string, fallback: string, taken: Set<string>): string {
  let slug = slugify(title, 60, fallback)
  // The format treats an assignments file ending in -exam-guide as an exam page, whatever the layout.
  if (slug.endsWith('-exam-guide')) slug = `${slug}-assignment`
  return uniqueName(sanitizeFileName(`${slug}.md`), taken)
}

/** With fewer dated items than this, the inferred schedule is not worth trusting. */
const FEW_DATED = 3

const plural = (n: number, one: string): string => `${n} ${one}${n === 1 ? '' : 's'}`

/** Links in the written markdown that go to a different course than the one exported. */
export function linksToOtherCourses(
  files: Map<string, string>,
  courseId: string,
): { links: number; files: number; courseIds: string[] } {
  let links = 0
  let fileCount = 0
  const ids = new Set<string>()
  for (const [path, text] of files) {
    if (!path.endsWith('.md')) continue
    let here = 0
    for (const m of text.matchAll(/\/courses\/(\d+)(?=[/?#)"'\s]|$)/g)) {
      if (m[1] === courseId) continue
      here++
      ids.add(m[1])
    }
    if (here > 0) {
      links += here
      fileCount++
    }
  }
  return { links, files: fileCount, courseIds: [...ids].sort() }
}

export function buildRepo(inputs: RepoInputs, today = new Date()): RepoResult {
  const notes: RepoNote[] = []
  const keptHtml: Record<string, number> = {}
  const addKept = (k: Record<string, number>) => {
    for (const [tag, n] of Object.entries(k)) keptHtml[tag] = (keptHtml[tag] ?? 0) + n
  }

  const exportable = inputs.assignments.filter((a) => skipReason(a) === null)

  // Account for every assignment Canvas lists, so the counts add up and nothing goes missing quietly.
  const census = inputs.allAssignments ?? inputs.assignments
  const knownDiscussionIds = new Set(
    inputs.discussionAssignmentIds ?? inputs.discussions.map((d) => d.topic.assignment?.id).filter((id): id is number => id !== undefined),
  )
  const byReason = new Map<string, RawAssignmentFull[]>()
  for (const a of census) {
    const why = skipReason(a)
    if (why) byReason.set(why, [...(byReason.get(why) ?? []), a])
  }
  const names = (list: RawAssignmentFull[]): string =>
    list.slice(0, 5).map((a) => `"${titleOf(a.name, `Assignment ${a.id}`)}"`).join(', ') + (list.length > 5 ? ', and more' : '')

  const orphanDiscussions = (byReason.get('graded discussion') ?? []).filter((a) => !knownDiscussionIds.has(a.id))
  const backedDiscussions = (byReason.get('graded discussion') ?? []).length - orphanDiscussions.length
  const quizBacked = (byReason.get('classic quiz') ?? []).length
  let notWritten = orphanDiscussions.length

  for (const [why, list] of byReason) {
    if (why === 'graded discussion' || why === 'classic quiz') continue
    notWritten += list.length
    notes.push({
      severity: 'warning',
      message: `${list.length} assignment${list.length === 1 ? '' : 's'} not written (${why}): the markdown format has no form for ${list.length === 1 ? 'it' : 'them'}. ${names(list)}.`,
    })
  }
  if (orphanDiscussions.length > 0) {
    notes.push({
      severity: 'warning',
      message: `${orphanDiscussions.length} graded-discussion assignment${orphanDiscussions.length === 1 ? '' : 's'} not written: Canvas lists no matching discussion topic for ${orphanDiscussions.length === 1 ? 'it' : 'them'} (a group or hidden discussion, perhaps). ${names(orphanDiscussions)}.`,
    })
  }
  if (quizBacked > 0) {
    notes.push({
      severity: 'info',
      message: `${quizBacked} assignment${quizBacked === 1 ? '' : 's'} belong${quizBacked === 1 ? 's' : ''} to classic quizzes, which are written separately under quizzes/ when the format can hold them.`,
    })
  }
  if (census.length > 0) {
    notes.push({
      severity: 'info',
      message:
        `Of ${census.length} assignment${census.length === 1 ? '' : 's'} in Canvas: ${exportable.length} written as assignment files, ` +
        `${backedDiscussions} are the graded discussions written under discussions, ${quizBacked} belong to classic quizzes, ` +
        `${notWritten} not written.`,
    })
  }

  // Names first, so the dates can be planned against the final file paths.
  const taken = { quizzes: new Set<string>(), pages: new Set<string>(), assignments: new Set<string>(), discussions: new Set<string>(), ungraded: new Set<string>(), unplaced: new Set<string>() }
  interface Pending {
    key: string
    kind: 'assignment' | 'discussion' | 'quiz'
    title: string
    canvasId: string
    assignmentId: string
    detail: RawAssignmentFull | null
    quizInput?: QuizInput
    html: string | null | undefined
    front: string
    unplacedKey: string
    dates: DateInput
  }
  const pending: Pending[] = []

  for (const a of exportable) {
    const title = titleOf(a.name, `Assignment ${a.id}`)
    const name = fileName(title, `assignment-${a.id}`, taken.assignments)
    pending.push({
      key: `assignments/${name}`,
      kind: 'assignment',
      title,
      canvasId: String(a.id),
      assignmentId: '',
      detail: a,
      html: a.description,
      front: frontmatter(a),
      unplacedKey: `unplaced/assignments/${name}`,
      dates: { key: `assignments/${name}`, kind: 'lab', points: Number(a.points_possible ?? 0), dueAt: a.due_at ?? null, unlockAt: a.unlock_at ?? null, lockAt: a.lock_at ?? null },
    })
  }

  const ungraded: Array<{ key: string; title: string; topic: RawTopic }> = []
  for (const d of inputs.discussions) {
    const title = titleOf(d.topic.title, `Discussion ${d.topic.id}`)
    if (!d.topic.assignment || !d.assignment) {
      const name = fileName(title, `discussion-${d.topic.id}`, taken.ungraded)
      ungraded.push({ key: `ungraded-discussions/${name}`, title, topic: d.topic })
      continue
    }
    const name = fileName(title, `discussion-${d.topic.id}`, taken.discussions)
    const a = d.assignment
    pending.push({
      key: `discussions/${name}`,
      kind: 'discussion',
      title,
      canvasId: String(d.topic.id),
      assignmentId: String(d.topic.assignment.id),
      detail: a,
      html: d.topic.message,
      front: '',
      unplacedKey: `unplaced/discussions/${name}`,
      dates: { key: `discussions/${name}`, kind: 'discussion', points: Number(a.points_possible ?? 0), dueAt: a.due_at ?? null, unlockAt: a.unlock_at ?? null, lockAt: a.lock_at ?? null },
    })
  }

  // Quizzes: only those the format can hold in full are written, since a push replaces a quiz's questions.
  const quizSkipped: Array<{ title: string; reason: string }> = []
  let quizzesWritten = 0
  for (const qi of inputs.quizzes ?? []) {
    const title = titleOf(qi.quiz.title, `Quiz ${qi.quiz.id}`)
    if (qi.questions === null) {
      quizSkipped.push({ title, reason: 'its questions could not be read' })
      continue
    }
    const trial = buildQuiz(qi.quiz, qi.questions, title, '')
    if (!trial.ok) {
      quizSkipped.push({ title, reason: trial.reason })
      continue
    }
    const name = fileName(title, `quiz-${qi.quiz.id}`, taken.quizzes)
    pending.push({
      key: `quizzes/${name}`,
      kind: 'quiz',
      title,
      canvasId: String(qi.quiz.id),
      assignmentId: '',
      detail: null,
      html: null,
      front: '',
      unplacedKey: `unplaced/quizzes/${name}`,
      quizInput: qi,
      dates: { key: `quizzes/${name}`, kind: 'quiz', points: trial.questions * QUESTION_POINTS, dueAt: qi.quiz.due_at ?? null, unlockAt: qi.quiz.unlock_at ?? null, lockAt: qi.quiz.lock_at ?? null },
    })
  }

  const plan = planDates(pending.map((p) => p.dates), inputs.timezone, today)
  const byKey = new Map<string, PlannedItem>(plan.items.map((i) => [i.key, i]))

  const files = new Map<string, string>()
  const written: WrittenFile[] = []
  const manifest = new Map<string, ManifestEntry>()

  const assignmentPath = new Map<string, string>()
  const discussionPath = new Map<string, string>()
  const pagePath = new Map<string, string>()
  const filePath = new Map<string, string>()
  const quizPath = new Map<string, string>()
  const undatedTitles: string[] = []
  for (const p of pending) {
    const item = byKey.get(p.key) as PlannedItem
    const placed = item.week !== null
    let built: BuiltFile
    if (p.kind === 'quiz' && p.quizInput) {
      const header = placed ? `**Week ${item.week} · ${formatNumber(item.points)} points**` : ''
      const q = buildQuiz(p.quizInput.quiz, p.quizInput.questions as RawQuizQuestion[], p.title, header)
      if (!q.ok) continue // checked above; cannot differ the second time
      built = { text: q.markdown, rubricRows: 0, lossy: [], kept: q.kept }
      for (const n of q.notes) notes.push({ severity: 'info', message: `${p.title}: ${n}` })
      quizzesWritten++
    } else {
      built = assemble(p.front, p.title, item.week, item.points, p.html, (p.detail as RawAssignmentFull).rubric)
    }
    addKept(built.kept)

    const path = placed ? p.key : p.unplacedKey
    files.set(path, built.text)
    written.push({
      path,
      kind: p.kind,
      title: p.title,
      placed,
      placement: describePlacement(item),
      points: item.points,
      rubricRows: built.rubricRows,
    })
    if (placed) {
      manifest.set(p.key, { kind: p.kind, canvasId: p.canvasId, title: p.title, assignmentId: p.assignmentId })
      ;(p.kind === 'assignment' ? assignmentPath : p.kind === 'quiz' ? quizPath : discussionPath).set(p.canvasId, p.key)
    }

    for (const problem of item.problems) {
      // Said once for all undated items below; repeating it for each buried the other warnings.
      if (problem === NO_DUE_DATE) undatedTitles.push(p.title)
      else notes.push({ severity: 'warning', message: `${p.title}: ${problem}` })
    }
    if (built.lossy.length > 0) {
      notes.push({
        severity: 'warning',
        message: `${p.title}: rubric ${built.lossy.join('; ')}. Pushing this rubric would replace its rating levels with full marks or no marks.`,
      })
    }
  }

  if (undatedTitles.length > 0) {
    const dated = pending.length - undatedTitles.length
    notes.push({
      severity: 'warning',
      message:
        `${undatedTitles.length} of ${pending.length} assignments and graded discussions have no due date in Canvas. ` +
        'The format places every graded item in a week by its due date, so these are written in unplaced/ and a push will not touch them: ' +
        `${undatedTitles.join('; ')}.`,
    })
    if (dated < FEW_DATED) {
      notes.push({
        severity: 'warning',
        message:
          dated === 0
            ? 'No assignment has a due date, so no schedule could be worked out and every date-based setting in canvas.toml is a placeholder.'
            : `Only ${dated} of ${pending.length} graded items ${dated === 1 ? 'has' : 'have'} a due date, so the schedule in canvas.toml (week 1, number of weeks) comes from ${dated === 1 ? 'that one date' : 'those few dates'} and probably does not match the real term. Add due dates in Canvas, or edit canvas.toml, before relying on it.`,
      })
    }
  }

  for (const u of ungraded) {
    const body = htmlToMarkdown(u.topic.message)
    addKept(body.keptHtml)
    files.set(u.key, `# ${u.title}\n\n${body.markdown ? `${body.markdown}\n` : ''}`.replace(/\n\n$/, '\n'))
    written.push({ path: u.key, kind: 'ungraded discussion', title: u.title, placed: true, placement: 'ungraded', points: 0, rubricRows: 0 })
    manifest.set(u.key, { kind: 'discussion', canvasId: String(u.topic.id), title: u.title, assignmentId: '' })
    discussionPath.set(String(u.topic.id), u.key)
  }

  // Pages. The format has no setting for which page is the front page, so it is written like the others.
  const pages = inputs.pages ?? []
  for (const pg of pages) {
    const title = titleOf(pg.title, pg.url)
    const key = `pages/${fileName(title, `page-${pg.id}`, taken.pages)}`
    const body = htmlToMarkdown(pg.body)
    addKept(body.keptHtml)
    files.set(key, `# ${title}\n${body.markdown ? `\n${body.markdown}\n` : ''}`)
    written.push({ path: key, kind: 'page', title, placed: true, placement: pg.front_page ? 'front page' : 'page', points: 0, rubricRows: 0 })
    manifest.set(key, { kind: 'page', canvasId: String(pg.id), title, pageUrl: pg.url })
    pagePath.set(pg.url, key)
  }
  if (pages.some((pg) => pg.front_page)) {
    notes.push({
      severity: 'info',
      message: 'The course front page is written as an ordinary page. The format does not record which page is the front page.',
    })
  }
  const hidden = pages.filter((pg) => pg.published === false).length
  if (hidden > 0) {
    notes.push({
      severity: 'info',
      message: `${hidden} page${hidden === 1 ? ' is' : 's are'} unpublished in Canvas. ${hidden === 1 ? 'It is' : 'They are'} written like the others; the format does not record published state.`,
    })
  }

  for (const f of inputs.files ?? []) {
    manifest.set(f.key, { kind: 'file', canvasId: f.id, title: f.title })
    filePath.set(f.id, f.key)
    written.push({ path: f.key, kind: 'file', title: f.title, placed: true, placement: 'file', points: 0, rubricRows: 0 })
  }

  // Modules, named by file path where the item was written and by Canvas id where it was not.
  const modules = buildModules(inputs.modules ?? [], {
    page: (slug) => pagePath.get(slug) ?? null,
    assignment: (id) => assignmentPath.get(String(id)) ?? null,
    discussion: (id) => discussionPath.get(String(id)) ?? null,
    quiz: (id) => quizPath.get(String(id)) ?? null,
    file: (id) => filePath.get(String(id)) ?? null,
  })
  notes.push(...modules.notes)

  if (quizSkipped.length > 0) {
    notes.push({
      severity: 'warning',
      message:
        `${plural(quizSkipped.length, 'classic quiz')} not written. A push replaces a quiz's questions with the file's, so a quiz the format cannot hold in full is left out rather than half written, and stays in its module by Canvas id: ` +
        quizSkipped.map((q) => `"${q.title}" (${q.reason})`).join('; ') + '.',
    })
  }
  if (quizzesWritten > 0) {
    notes.push({
      severity: 'info',
      message:
        `${plural(quizzesWritten, 'classic quiz')} written under quizzes/ with the questions in a section that a push keeps out of the quiz description. ` +
        'Quiz settings (time limit, attempts, shuffling, access codes, feedback timing) are not written; a push gives a quiz one attempt and keeps the highest score.',
    })
  }
  if (written.some((w) => w.rubricRows > 0)) {
    notes.push({
      severity: 'info',
      message:
        'Rubrics are written as a table of criteria and points, with the rating levels beside each for reading. The table is also part of the assignment description when pushed. The format keeps only the criterion and points: if you edit one of these rubrics and push it, its rating levels become full marks and no marks.',
    })
  }
  if (written.some((w) => w.placed && w.kind !== 'ungraded discussion')) {
    notes.push({
      severity: 'info',
      message:
        'Each assignment and graded discussion starts with a header line (**Week N · P points**) because the format needs it to place the item. A push adds that line to the description in Canvas.',
    })
  }
  const keptTotal = Object.values(keptHtml).reduce((a, b) => a + b, 0)
  if (keptTotal > 0) {
    const list = Object.entries(keptHtml).map(([tag, n]) => `${n} ${tag}`).join(', ')
    notes.push({
      severity: 'info',
      message: `Left as raw HTML because markdown cannot say it: ${list}.`,
    })
  }

  // The syllabus is not a Canvas object with an id of its own: the format records it against the course.
  const syllabus = htmlToMarkdown(inputs.syllabusHtml)
  addKept(syllabus.keptHtml)
  files.set('syllabus.md', `# Syllabus\n${syllabus.markdown ? `\n${syllabus.markdown}\n` : ''}`)
  manifest.set('syllabus.md', { kind: 'syllabus', canvasId: inputs.courseId, title: 'Syllabus' })
  if (!syllabus.markdown) {
    notes.push({
      severity: 'warning',
      message: 'The course has no syllabus. An empty syllabus.md is written because a push needs one, and a push would leave the Canvas syllabus empty.',
    })
  }

  // Links between the course's own objects become links between the files just written.
  if (inputs.baseUrl) {
    const stats: LinkStats = { rewritten: 0, left: {} }
    const resolve = (kind: LinkKind, ident: string): string | null => {
      if (kind === 'page') return pagePath.get(ident) ?? null
      if (kind === 'assignment') return assignmentPath.get(ident) ?? null
      if (kind === 'discussion') return discussionPath.get(ident) ?? null
      if (kind === 'quiz') return quizPath.get(ident) ?? null
      if (kind === 'file') return filePath.get(ident) ?? null
      if (kind === 'moduleItem') return modules.itemTargets.get(ident) ?? null
      return null
    }
    for (const [path, text] of files) {
      if (!path.endsWith('.md')) continue
      files.set(path, rewriteCanvasLinks(text, path, inputs.courseId, inputs.baseUrl, resolve, stats))
    }
    if (stats.rewritten > 0) {
      notes.push({ severity: 'info', message: `${plural(stats.rewritten, 'link')} between pages, assignments and discussions were changed into links between the files, so they keep working after a push.` })
    }
    const left = Object.entries(stats.left)
    if (left.length > 0) {
      const total = left.reduce((n, [, c]) => n + c, 0)
      notes.push({
        severity: 'warning',
        message: `${plural(total, 'link')} to this course's own content could not be changed into file links and still use Canvas addresses: ${left.map(([k, c]) => `${c} to ${LEFT_LABELS[k] ?? k}`).join(', ')}.`,
      })
    }
  }

  const elsewhere = linksToOtherCourses(files, inputs.courseId)
  if (elsewhere.links > 0) {
    notes.push({
      severity: 'warning',
      message:
        `${plural(elsewhere.links, 'link')} in ${plural(elsewhere.files, 'file')} point${elsewhere.links === 1 && elsewhere.files === 1 ? 's' : ''} at another Canvas course ` +
        `(course ${elsewhere.courseIds.join(', ')}), usually because this course was copied from it. They work only while that course exists and you can open it. Images and files are not downloaded yet.`,
    })
  }

  files.set('canvas.toml', buildToml(plan, ungraded.length > 0, modules.toml, (inputs.files ?? []).length > 0))
  files.set(`.canvas/manifest-${inputs.courseId}.json`, buildManifest(manifest))

  return { files, written, plan, notes, keptHtml }
}
