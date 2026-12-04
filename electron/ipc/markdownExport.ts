import type { IpcMainInvokeEvent } from 'electron'
import { MSG_BAD_COURSE_URL } from './canvasMessages'
import { mkdirSync, writeFileSync } from 'fs'
import { dirname, join, resolve, sep } from 'path'
import {
  parseCourseUrl,
  canvasGet,
  canvasGetOne,
  courseCodeLabel,
  CourseRef,
  CancelToken,
  ProgressReporter,
  throwIfCancelled,
  beginJob,
  endJob,
  isCancellation,
  mapWithConcurrency,
  CANVAS_CONCURRENCY,
} from './canvasUtils'
import { makeProgressReporter } from './canvasExport'
import type { RawQuiz, RawQuizQuestion } from './markdownQuizzes'
import { restrictToModules } from './markdownSelect'
import { findFileRefs, planFiles, RawFile, RawFolder } from './markdownFiles'
import { downloadFile } from './markdownFileDownload'
import { consumeSaveFolder, rememberExportedFolder } from './savePaths'
import { sanitizeFileName, slugify } from './markdownNames'
import {
  RawAssignment,
  RawCourseData,
  RawIdentified,
  RawModule,
  RawModuleItem,
  ReportNote,
  buildInventory,
  renderReport,
} from './markdownReport'
import { DiscussionInput, FileInput, PageInput, QuizInput, RawAssignmentFull, RawTopic, buildRepo, FORMAT_VERSION, skipReason } from './markdownRepo'

/**
 * Exports a Canvas course as a folder of markdown files.
 *
 * This tool only reads. Every Canvas call here goes through `canvasGet` and `canvasGetOne`,
 * which issue GET requests and nothing else, and a test checks that no other method is used.
 * It never creates, changes or deletes anything in Canvas.
 */

interface MarkdownExportArgs {
  courseUrl: string
  token: string
  /** A folder the folder picker issued. The export makes its own folder inside it. */
  folderPath: string
  /** Canvas module ids to export. Left out, the whole course is written. */
  moduleIds?: string[]
  jobId?: string
}

interface CanvasCourseInfo {
  id: number
  name: string
  course_code?: string | null
  syllabus_body?: string | null
  time_zone?: string | null
}

interface CanvasModuleInfo {
  id: number
  name: string
}

/**
 * Fetch every list the report reads. A list Canvas will not give us (a disabled Pages tab,
 * say) is recorded as unreadable rather than treated as empty: "none" and "could not look"
 * must not read the same in a report.
 */
export async function collectCourseData(
  ref: CourseRef,
  cancel?: CancelToken | null,
  progress?: ProgressReporter | null,
): Promise<RawCourseData> {
  const OPTIONAL_LISTS = 6
  let done = 0
  let total = 2 + OPTIONAL_LISTS
  const tick = () => progress?.(++done, total)
  progress?.(0, total)

  const course = await canvasGetOne<CanvasCourseInfo>(`/courses/${ref.courseId}?include[]=syllabus_body`, ref)
  tick()

  throwIfCancelled(cancel)
  const modules = await canvasGet<CanvasModuleInfo>(`/courses/${ref.courseId}/modules`, ref)
  total += modules.length
  tick()

  const items = await mapWithConcurrency(modules.length, CANVAS_CONCURRENCY, async (i) => {
    throwIfCancelled(cancel)
    const list = await canvasGet<RawModuleItem>(
      `/courses/${ref.courseId}/modules/${modules[i].id}/items`,
      ref,
    )
    tick()
    return list
  })
  const rawModules: RawModule[] = modules.map((m, i) => ({ id: m.id, name: m.name, items: items[i] }))

  const unreadable: RawCourseData['unreadable'] = []
  const optional = async <T>(what: string, path: string): Promise<T[]> => {
    throwIfCancelled(cancel)
    try {
      return await canvasGet<T>(path, ref)
    } catch (err) {
      // Stop must still stop the export.
      if (isCancellation(err)) throw err
      unreadable.push({ what, reason: err instanceof Error ? err.message : 'unknown error' })
      return []
    } finally {
      tick()
    }
  }

  const base = `/courses/${ref.courseId}`
  const assignments = await optional<RawAssignment>('assignments', `${base}/assignments`)
  const pages = await optional<RawIdentified>('pages', `${base}/pages`)
  const discussions = await optional<RawIdentified>('discussions', `${base}/discussion_topics`)
  const quizzes = await optional<RawIdentified>('quizzes', `${base}/quizzes`)
  const rubrics = await optional<RawIdentified>('rubrics', `${base}/rubrics`)
  const files = await optional<RawIdentified>('files', `${base}/files`)

  return {
    courseId: ref.courseId,
    courseName: course.name,
    courseCode: courseCodeLabel(course.course_code),
    syllabusHtml: course.syllabus_body ?? null,
    timezone: course.time_zone ?? null,
    modules: rawModules,
    assignments,
    pages,
    discussions,
    quizzes,
    rubrics,
    files,
    unreadable,
  }
}

/** A discussion as the topic list returns it: the title, the body and, when graded, its assignment. */
type TopicListItem = RawTopic

interface CanvasPage {
  page_id: number
  url: string
  title?: string
  body?: string | null
  published?: boolean
  front_page?: boolean
}

export interface ItemDetails {
  pages: PageInput[]
  quizzes: QuizInput[]
  assignments: RawAssignmentFull[]
  discussions: DiscussionInput[]
  /** Items that could not be read in full, and so are left out of the folder. */
  problems: ReportNote[]
}

/**
 * Reads each assignment and graded discussion in full. The assignment itself is what holds a
 * rubric, so it is read for every item that will be written, whatever the list already said:
 * a rubric that went missing because a list left it out would look like an assignment without one.
 */
export async function collectItemDetails(
  ref: CourseRef,
  data: RawCourseData,
  cancel?: CancelToken | null,
  progress?: ProgressReporter | null,
  alreadyDone = 0,
  alreadyTotal = 0,
): Promise<ItemDetails> {
  const assignments = data.assignments.filter((a) => skipReason(a as unknown as RawAssignmentFull) === null)
  const topics = data.discussions as unknown as TopicListItem[]
  const graded = topics.filter((t) => t.assignment)

  const pageList = (data.pages as unknown as Array<{ url?: string; title?: string }>).filter((p) => p.url)
  const quizList = (data.quizzes as unknown as RawQuiz[]).filter((q) => typeof q.id === 'number')
  const needsQuestions = (q: RawQuiz) => (q.quiz_type ?? 'assignment') === 'assignment' || q.quiz_type === 'practice_quiz'
  const total = alreadyTotal + assignments.length + graded.length + pageList.length + quizList.length
  let done = alreadyDone
  const tick = () => progress?.(++done, total)
  progress?.(done, total)

  const problems: ReportNote[] = []
  const read = async (path: string, what: string): Promise<RawAssignmentFull | null> => {
    throwIfCancelled(cancel)
    try {
      return await canvasGetOne<RawAssignmentFull>(path, ref)
    } catch (err) {
      if (isCancellation(err)) throw err
      problems.push({
        severity: 'warning',
        message: `${what} could not be read (${err instanceof Error ? err.message : 'unknown error'}) and is left out.`,
      })
      return null
    } finally {
      tick()
    }
  }

  const base = `/courses/${ref.courseId}/assignments`
  const detailed = await mapWithConcurrency(assignments.length, CANVAS_CONCURRENCY, (i) =>
    read(`${base}/${assignments[i].id}`, `Assignment "${assignments[i].name ?? assignments[i].id}"`),
  )
  const gradedDetail = await mapWithConcurrency(graded.length, CANVAS_CONCURRENCY, (i) =>
    read(`${base}/${(graded[i].assignment as { id: number }).id}`, `The assignment behind discussion "${graded[i].title ?? graded[i].id}"`),
  )

  const pageDetail = await mapWithConcurrency(pageList.length, CANVAS_CONCURRENCY, async (i) => {
    throwIfCancelled(cancel)
    try {
      return await canvasGetOne<CanvasPage>(`/courses/${ref.courseId}/pages/${encodeURIComponent(pageList[i].url as string)}`, ref)
    } catch (err) {
      if (isCancellation(err)) throw err
      problems.push({
        severity: 'warning',
        message: `Page "${pageList[i].title ?? pageList[i].url}" could not be read (${err instanceof Error ? err.message : 'unknown error'}) and is left out.`,
      })
      return null
    } finally {
      tick()
    }
  })
  const pages: PageInput[] = pageDetail
    .filter((p): p is CanvasPage => p !== null)
    .map((p) => ({ id: p.page_id, url: p.url, title: p.title ?? p.url, body: p.body ?? null, published: p.published, front_page: p.front_page }))

  const quizzes: QuizInput[] = await mapWithConcurrency(quizList.length, CANVAS_CONCURRENCY, async (i) => {
    const quiz = quizList[i]
    throwIfCancelled(cancel)
    try {
      // Survey types are decided on their type alone, so their questions are not fetched.
      if (!needsQuestions(quiz)) return { quiz, questions: [] }
      return { quiz, questions: await canvasGet<RawQuizQuestion>(`/courses/${ref.courseId}/quizzes/${quiz.id}/questions`, ref) }
    } catch (err) {
      if (isCancellation(err)) throw err
      return { quiz, questions: null }
    } finally {
      tick()
    }
  })

  const gradedByTopic = new Map<number, RawAssignmentFull | null>(graded.map((t, i) => [t.id, gradedDetail[i]]))
  const discussions: DiscussionInput[] = []
  for (const topic of topics) {
    if (!topic.assignment) {
      discussions.push({ topic, assignment: null })
    } else {
      const detail = gradedByTopic.get(topic.id) ?? null
      // A graded discussion whose assignment could not be read is left out rather than written as an
      // ungraded one, which would drop its points, dates and rubric without saying so.
      if (detail) discussions.push({ topic, assignment: detail })
    }
  }

  return { pages, quizzes, assignments: detailed.filter((a): a is RawAssignmentFull => a !== null), discussions, problems }
}

export interface FilesResult {
  files: FileInput[]
  /** The bytes to write, by path in the folder. */
  binaries: Map<string, Uint8Array>
  notes: ReportNote[]
}

/**
 * Downloads the course files the exported content uses: those it links to or shows, and those a
 * module lists. Everything else in the course's files is left alone and counted.
 */
export async function collectFiles(
  ref: CourseRef,
  data: RawCourseData,
  details: ItemDetails,
  cancel?: CancelToken | null,
  progress?: ProgressReporter | null,
): Promise<FilesResult> {
  const text = JSON.stringify([
    data.syllabusHtml,
    details.pages.map((p) => p.body),
    details.assignments.map((a) => a.description),
    details.discussions.map((d) => d.topic.message),
    details.quizzes,
  ])
  const wanted = findFileRefs(text, ref.courseId)
  for (const m of data.modules) {
    for (const item of m.items) if (item.type === 'File' && typeof item.content_id === 'number') wanted.add(String(item.content_id))
  }
  const notes: ReportNote[] = []
  const none: FilesResult = { files: [], binaries: new Map(), notes }
  if (wanted.size === 0) {
    if (data.files.length > 0) notes.push({ severity: 'info', message: `The course has ${data.files.length} file${data.files.length === 1 ? '' : 's'}; none is used by the exported content, so none was downloaded.` })
    return none
  }

  let folders: RawFolder[] = []
  try {
    throwIfCancelled(cancel)
    folders = await canvasGet<RawFolder>(`/courses/${ref.courseId}/folders`, ref)
  } catch (err) {
    if (isCancellation(err)) throw err
    notes.push({ severity: 'info', message: 'Canvas would not list the course folders, so downloaded files are all written directly under files/.' })
  }

  const plan = planFiles(wanted, data.files as unknown as RawFile[], folders)
  const binaries = new Map<string, Uint8Array>()
  const written: FileInput[] = []
  const failed: Array<{ title: string; reason: string }> = [...plan.left]
  let done = 0
  progress?.(0, plan.download.length)
  await mapWithConcurrency(plan.download.length, CANVAS_CONCURRENCY, async (i) => {
    const f = plan.download[i]
    throwIfCancelled(cancel)
    try {
      binaries.set(f.key, await downloadFile(f.url))
      written.push({ id: f.id, key: f.key, title: f.title })
    } catch (err) {
      failed.push({ title: f.title, reason: err instanceof Error ? err.message : 'unknown error' })
    } finally {
      progress?.(++done, plan.download.length)
    }
  })
  written.sort((a, b) => a.key.localeCompare(b.key))

  const unused = Math.max(0, data.files.length - wanted.size)
  notes.push({
    severity: 'info',
    message:
      `${written.length} of the ${data.files.length} course file${data.files.length === 1 ? '' : 's'} downloaded to files/, the ones the exported content links to or shows or a module lists. ` +
      `${unused > 0 ? `The other ${unused} are not used by it and were not downloaded.` : ''}`.trim(),
  })
  if (failed.length > 0) {
    notes.push({
      severity: 'warning',
      message: `${failed.length} file${failed.length === 1 ? '' : 's'} used by the content could not be downloaded, so links to ${failed.length === 1 ? 'it' : 'them'} still point at Canvas: ${failed.map((f) => `"${f.title}" (${f.reason})`).join('; ')}.`,
    })
  }
  return { files: written, binaries, notes }
}

/** Writes downloaded files, with the same refusal to leave the folder as `writeFolder`. */
export function writeBinaries(folder: string, binaries: Map<string, Uint8Array>): void {
  const root = resolve(folder)
  for (const [path, bytes] of binaries) {
    const target = resolve(root, path)
    if (!target.startsWith(root + sep)) throw new Error(`Refusing to write outside the export folder: ${path}`)
    mkdirSync(dirname(target), { recursive: true })
    writeFileSync(target, bytes)
  }
}

/**
 * Write the folder's files. Every path comes from this app, not from Canvas, but one that would
 * leave the folder is refused anyway: the check is cheap and the alternative is writing elsewhere.
 */
export function writeFolder(folder: string, files: Map<string, string>): void {
  const root = resolve(folder)
  for (const [path, text] of files) {
    const target = resolve(root, path)
    if (!target.startsWith(root + sep)) throw new Error(`Refusing to write outside the export folder: ${path}`)
    mkdirSync(dirname(target), { recursive: true })
    writeFileSync(target, text, 'utf-8')
  }
}

/**
 * Make a new folder inside `parent`. If the name is taken, the next free one is used
 * ("name-2", "name-3"), so an earlier export is never written into or overwritten.
 */
export function createExportFolder(parent: string, baseName: string): string {
  for (let n = 1; n < 1000; n++) {
    const full = join(parent, n === 1 ? baseName : `${baseName}-${n}`)
    try {
      mkdirSync(full)
      return full
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err
    }
  }
  throw new Error('The app couldn’t find a free folder name in the folder you chose. What to do: choose a different folder, or move older extractions out of this one.')
}

/** "respcare-560-markdown", from the course code if it has one, else the course name. */
export function exportFolderName(data: Pick<RawCourseData, 'courseCode' | 'courseName'>): string {
  return sanitizeFileName(`${slugify(data.courseCode ?? data.courseName, 50, 'course')}-markdown`)
}

export async function handleMarkdownExport(
  event: IpcMainInvokeEvent,
  args: MarkdownExportArgs,
): Promise<{ ok: boolean; message: string; cancelled?: boolean; folderPath?: string }> {
  const parsed = parseCourseUrl(args.courseUrl)
  if (!parsed) {
    return {
      ok: false,
      message:
        MSG_BAD_COURSE_URL,
    }
  }
  const parent = consumeSaveFolder(args.folderPath)
  const cancel = beginJob(args.jobId)
  const ref: CourseRef = { ...parsed, token: args.token, cancel }
  try {
    const report = makeProgressReporter(event, args.jobId)
    const everything = await collectCourseData(ref, cancel, report)
    const partial = args.moduleIds !== undefined
    const data = partial ? restrictToModules(everything, new Set(args.moduleIds)) : everything
    const partialNote: ReportNote[] = partial
      ? [{
          severity: 'info',
          message:
            `Partial export: ${data.modules.length} of ${everything.modules.length} modules, with the pages, assignments, discussions and quizzes they hold. ` +
            'Weeks are counted from the earliest due date among what was written, so they may not match a full export. Links to anything left out keep their Canvas addresses.',
        }]
      : []
    const details = await collectItemDetails(ref, data, cancel, report, 8 + data.modules.length, 8 + data.modules.length)

    const downloaded = await collectFiles(ref, data, details, cancel, report)
    const repo = buildRepo({
      courseId: data.courseId,
      files: downloaded.files,
      baseUrl: ref.baseUrl,
      pages: details.pages,
      quizzes: details.quizzes,
      modules: data.modules,
      timezone: data.timezone ?? null,
      syllabusHtml: data.syllabusHtml,
      assignments: details.assignments,
      allAssignments: data.assignments as unknown as RawAssignmentFull[],
      discussionAssignmentIds: (data.discussions as unknown as RawTopic[])
        .map((t) => t.assignment?.id)
        .filter((id): id is number => id !== undefined),
      discussions: details.discussions,
    })
    const inventory = buildInventory(data, { itemNotes: false })
    const reportText = renderReport(inventory, new Date(), {
      written: repo.written,
      term: repo.plan.items.some((i) => i.week !== null)
        ? { timezone: repo.plan.timezone, firstMonday: repo.plan.firstMonday, weeks: repo.plan.weeks, lastDay: repo.plan.lastDay }
        : null,
      notes: [...partialNote, ...details.problems, ...downloaded.notes, ...repo.notes],
      formatVersion: FORMAT_VERSION,
    })

    const folder = createExportFolder(parent, exportFolderName(data))
    repo.files.set('export-report.md', reportText)
    writeFolder(folder, repo.files)
    writeBinaries(folder, downloaded.binaries)
    rememberExportedFolder(folder)

    const count = (kind: string) => repo.written.filter((w) => w.kind === kind).length
    const a = count('assignment')
    const d = count('discussion') + count('ungraded discussion')
    const rubrics = repo.written.filter((w) => w.rubricRows > 0).length
    const lists = data.unreadable.length
    const items = details.problems.length
    const unread = [
      lists > 0 ? `${lists} list${lists === 1 ? '' : 's'}` : '',
      items > 0 ? `${items} item${items === 1 ? '' : 's'}` : '',
    ].filter(Boolean)
    return {
      ok: true,
      folderPath: folder,
      message:
        `Wrote ${count('page')} page${count('page') === 1 ? '' : 's'}, ${a} assignment${a === 1 ? '' : 's'}, ${d} discussion${d === 1 ? '' : 's'} (${rubrics} with a rubric table), ` +
        `${data.modules.length} module${data.modules.length === 1 ? '' : 's'} (in canvas.toml), ${count('quiz')} classic quiz${count('quiz') === 1 ? '' : 'zes'}, the syllabus, the manifest and export-report.md. ${downloaded.files.length} course file${downloaded.files.length === 1 ? '' : 's'} used by the content downloaded.` +
        (unread.length > 0 ? ` ${unread.join(' and ')} could not be read; the report says which.` : ''),
    }
  } catch (err) {
    if (isCancellation(err)) return { ok: false, message: 'Extraction cancelled.', cancelled: true }
    throw err
  } finally {
    endJob(args.jobId)
  }
}
