/**
 * The comprehensive extraction: the course content, settings tables and quiz questions as three
 * Google files, linked to each other.
 *
 * Two steps, so the person can review the settings tabs between them:
 *
 *   plan   Reads the course's settings from Canvas and proposes the tabs (comprehensivePlan.ts).
 *          The settings read here are kept in memory for the build, so Canvas is not asked twice.
 *   build  1. The quiz questions document. Its quiz headings are read back for their ids.
 *          2. The rubrics document, read back the same way.
 *          3. The settings Sheet, from the reviewed tabs. Quiz Questions and Link to Rubric rows
 *             link to those headings.
 *          4. The content document. Each "Link to settings tab" links to its item's tab.
 *
 * The order matters: each file needs the addresses of the one made before it.
 */
import { MSG_BAD_COURSE_URL } from './canvasMessages'
import type { IpcMainInvokeEvent } from 'electron'
import { randomUUID } from 'crypto'
import {
  parseCourseUrl,
  canvasGet,
  CourseRef,
  beginJob,
  endJob,
  isCancellation,
  throwIfCancelled,
} from './canvasUtils'
import { buildContentHtml, itemKey, makeProgressReporter, readContentList, CanvasModuleItem } from './canvasExport'
import { LOOSE_GROUP } from './looseContent'
import { buildQuizzesHtml, newQuizKey } from './quizExport'
import { buildRubricsHtml } from './rubricExport'
import { buildSettingsData, SettingsData, SettingsTab, ACCESS_CODE_WARNING } from './settingsExport'
import { createSettingsSpreadsheet, updateInfoTab, LinkedCell } from './googleSheets'
import { extractionStampText } from './cleanFormat'
import type { ExtractionInfo } from './sheetsLayout'
import { uploadHtmlAsDoc, openInBrowser } from './googleDrive'
import { applyDueHeaderBorders, applyPageLayout, applyToolChips, assignHeadingIds, readHeading2Ids } from './googleDocs'
import { BLUEPRINT_LINE_SPACING } from './blueprintFormat'
import { verifySignIn } from './googleAuth'
import { MSG_NOT_SIGNED_IN, MSG_SIGN_IN_EXPIRED } from './googleMessages'
import { finishingTouchNote, type FinishingFailure } from './finishingTouches'
import { headingName, itemKeyOf, KIND_COLOR, matchHeadings, mergeGroup, proposePlan, settingsTabLinkText, TAB_NAME_LIMIT, type Plan, type PlanTab } from './comprehensivePlan'
import { blankTemplateTabs, safeTabTitle, templateTabColor } from './settingsExport'
import { PREFIX_KEY, prefixFor, sheetTabName } from '../../shared/linkedTabs'
import { isPartial, ITEMS, linkedFileName, QUIZZES, RUBRICS, scopeLine, SETTINGS_TABLES } from './linkedScope'


interface StoredPlan {
  courseUrl: string
  data: SettingsData
  /** Content picker keys, or null for the whole course. */
  contentIds: string[] | null
  /**
   * How many content items were chosen, of how many in the course, when the picker left some
   * out. Counted here from the course itself, not taken from the screen.
   */
  contentScope: { shown: number; total: number } | null
  /** Settings-bearing items in the whole course, before the picker's selection was applied. */
  settingsTotal: number
  proposed: Plan
}

/**
 * Plans waiting for their build. A new plan for a course replaces that course's earlier ones, and
 * only the newest few are kept: each holds the course's settings, and a review that is cancelled
 * or abandoned is never built.
 */
const plans = new Map<string, StoredPlan>()
const MAX_PLANS = 3

function keepPlan(planId: string, plan: StoredPlan) {
  for (const [id, p] of plans) if (p.courseUrl === plan.courseUrl) plans.delete(id)
  plans.set(planId, plan)
  while (plans.size > MAX_PLANS) plans.delete(plans.keys().next().value as string)
}

/** Which of the four files a build will make, so the screen can say how many. */
export interface PlannedFiles {
  quizzes: boolean
  rubrics: boolean
}

export type ComprehensivePlanResult =
  | ({ ok: true; planId: string; courseName: string; separate: PlanTab[]; files: PlannedFiles } & Plan)
  | { ok: false; message: string; cancelled?: boolean }

export type ComprehensiveBuildResult =
  | {
      ok: true
      message: string
      links: { content: string; settings: string; quizzes?: string; rubrics?: string }
      tabCount: number
    }
  | { ok: false; message: string; cancelled?: boolean }

async function googleReady(): Promise<string | null> {
  const signedIn = await verifySignIn()
  if (signedIn === 'none') return MSG_NOT_SIGNED_IN
  if (signedIn === 'expired') return MSG_SIGN_IN_EXPIRED
  return null
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))

interface HeadingLinks {
  /** Item id → link: its heading when found, otherwise the document itself. */
  links: Map<string, string>
  /** How many went to their heading. */
  matched: number
  total: number
  /** How many Heading 2s Google reported, for the summary when some were not found. */
  headingCount: number
}

/**
 * Links for each quiz (or rubric) in a document just uploaded: the address of its heading, read
 * back from Google. Read up to three times, a moment apart, in case Google is still finishing the
 * new document. Anything not found links to the document itself, so no cell is left without a link.
 */
async function headingLinks(docId: string, docUrl: string, order: Array<{ id: string; title: string }>): Promise<HeadingLinks> {
  let matched = new Map<string, string>()
  let headingCount = 0
  let lastError: unknown = null
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt > 0) await wait(1500 * attempt)
    try {
      const headings = await readHeading2Ids(docId)
      const found = matchHeadings(order, headings)
      // A retry that found no more than the last read will not find more on the next: a title
      // that never matches (blank, or changed by Google) should not cost every remaining wait.
      const stalled = lastError === null && attempt > 0 && found.size <= matched.size
      headingCount = headings.length
      matched = found
      lastError = null
      if (matched.size === order.length || stalled) break
    } catch (err) {
      lastError = err
    }
  }
  if (lastError && matched.size === 0) throw lastError
  const links = new Map<string, string>()
  for (const item of order) {
    const headingId = matched.get(item.id)
    links.set(item.id, headingId ? `https://docs.google.com/document/d/${docId}/edit#heading=${headingId}` : docUrl)
  }
  return { links, matched: matched.size, total: order.length, headingCount }
}

/** One sentence on where the Sheet's quiz and rubric links go. */
function linkSummary(quizzes: HeadingLinks | null, rubrics: HeadingLinks | null): string {
  const parts: string[] = []
  const describe = (h: HeadingLinks, noun: string) =>
    `${h.matched} of ${h.total} ${noun} link${h.total === 1 ? '' : 's'}`
  if (quizzes) parts.push(describe(quizzes, 'quiz'))
  if (rubrics) parts.push(describe(rubrics, 'rubric'))
  if (parts.length === 0) return ''
  const all = [quizzes, rubrics].every((h) => !h || h.matched === h.total)
  if (all) return ` In the Sheet, ${parts.join(' and ')} go straight to their heading.`
  const counts = [quizzes ? `${quizzes.headingCount} in the quiz document` : '', rubrics ? `${rubrics.headingCount} in the rubrics document` : '']
    .filter(Boolean)
    .join(', ')
  return (
    ` In the Sheet, ${parts.join(' and ')} go straight to their heading; the others open their document at the top` +
    ` (Google reported ${counts} Heading 2s).`
  )
}

/** What a content-picker selection means in this course. */
export interface Selection {
  /** The chosen module items and loose items, as (type, content id) pairs. */
  chosen: Array<{ type: string; id: number }>
  /** Whether anything the whole course includes was left out. */
  partial: boolean
  /** How many items were chosen, of how many. Loose items count only when chosen. */
  shown: number
  total: number
}

/**
 * Interpret a selection against the course's own list, the same list the picker showed. Loose
 * items (published but in no module) are matched by their content id like module items, so their
 * settings, quiz and rubric come along. The whole course never includes loose items, so ticking
 * one adds to the run without making it partial.
 */
export function interpretSelection(
  list: { picker: Array<{ id: string; group?: string }>; moduleItems: CanvasModuleItem[]; loose: CanvasModuleItem[] },
  ids: Set<string>,
  looseGroup: string,
): Selection {
  const chosen: Array<{ type: string; id: number }> = []
  for (const it of [...list.moduleItems, ...list.loose]) {
    if (ids.has(itemKey(it)) && it.content_id != null) chosen.push({ type: it.type, id: Number(it.content_id) })
  }
  const course = list.picker.filter((i) => i.group !== looseGroup)
  const looseChosen = list.picker.filter((i) => i.group === looseGroup && ids.has(i.id)).length
  const courseChosen = course.filter((i) => ids.has(i.id)).length
  return {
    chosen,
    partial: courseChosen < course.length,
    shown: courseChosen + looseChosen,
    total: course.length + looseChosen,
  }
}

/** The name of the module each settings tab's item sits in, read from the course's module list. */
function moduleLookup(list: { picker: Array<{ id: string; group?: string }>; moduleItems: CanvasModuleItem[] }): (tab: SettingsTab) => string | undefined {
  const groupOf = new Map(list.picker.map((p) => [p.id, p.group]))
  const placed = list.moduleItems
    .filter((m) => m.content_id != null && (m.type === 'Assignment' || m.type === 'Discussion' || m.type === 'Quiz'))
    .map((m) => ({ type: m.type, id: Number(m.content_id), module: groupOf.get(itemKey(m)) }))
  return (tab) => placed.find((p) => describes(tab, p.type, p.id))?.module
}

/** Whether a settings tab describes a module item of this type and content id. */
function describes(tab: SettingsTab, type: string, id: number): boolean {
  const s = tab.source
  if (!s) return false
  if (type === 'Assignment') return s.assignmentId === id && s.kind !== 'quiz'
  if (type === 'Discussion') return s.discussionId === id
  if (type === 'Quiz') return s.quizId === id
  return false
}

/**
 * The key the quiz questions document knows a tab's quiz by (see QuizRef in quizExport.ts): a New
 * Quiz by its assignment, a Classic Quiz by its quiz id. Undefined for a tab that is not a quiz.
 */
export function quizKeyOf(tab: SettingsTab): string | undefined {
  const s = tab.source
  if (!s) return undefined
  if (s.kind === 'newquiz') {
    if (s.assignmentId != null) return newQuizKey(s.assignmentId)
    return s.quizId != null ? String(s.quizId) : undefined
  }
  if (s.kind === 'quiz' && s.quizId != null) return String(s.quizId)
  return undefined
}

export async function handleComprehensivePlan(
  e: IpcMainInvokeEvent,
  args: {
    courseUrl: string
    token: string
    selectedIds?: string[]
    jobId?: string
  },
): Promise<ComprehensivePlanResult> {
  const parsed = parseCourseUrl(args.courseUrl)
  if (!parsed) return { ok: false, message: MSG_BAD_COURSE_URL }
  const notReady = await googleReady()
  if (notReady) return { ok: false, message: notReady }

  const cancel = beginJob(args.jobId)
  const ref: CourseRef = { ...parsed, token: args.token, cancel, memo: new Map() }
  try {
    // The course's settings, its content list (only when the picker was used) and its rubrics
    // (only to know whether a whole-course run makes a rubrics document), side by side.
    const [data, list, courseRubrics] = await Promise.all([
      buildSettingsData(ref, null, cancel, makeProgressReporter(e, args.jobId)),
      // Always read: besides the picker's choices, it says which module each item is in, which
      // names the settings tabs ("Module 1 Quiz").
      readContentList(ref),
      canvasGet<{ id: number }>(`/courses/${ref.courseId}/rubrics`, ref).catch((err) => {
        if (isCancellation(err)) throw err
        return [] as Array<{ id: number }>
      }),
    ])
    const settingsTotal = data.tabs.filter((t) => t.source?.kind !== 'course').length
    const selection = args.selectedIds ? interpretSelection(list, new Set(args.selectedIds), LOOSE_GROUP) : null
    // Only a partial selection narrows the settings. A selection that keeps every module item (and
    // perhaps adds loose ones) is the whole course, whose settings already cover loose items.
    if (selection?.partial) {
      data.tabs = data.tabs.filter(
        (t) => t.source?.kind === 'course' || selection.chosen.some((c) => describes(t, c.type, c.id)),
      )
    }
    const files: PlannedFiles = {
      quizzes: data.tabs.some((t) => quizKeyOf(t) != null),
      rubrics: selection?.partial ? data.tabs.some((t) => t.source?.rubricId != null) : courseRubrics.length > 0,
    }
    // Both arrangements, so the review step can switch between them without asking Canvas again.
    const moduleOf = moduleLookup(list)
    const proposed = proposePlan(data.tabs, true, moduleOf)
    const separate = proposePlan(data.tabs, false, moduleOf).tabs
    const planId = randomUUID()
    keepPlan(planId, {
      courseUrl: args.courseUrl,
      data,
      contentIds: args.selectedIds ?? null,
      contentScope: selection?.partial ? { shown: selection.shown, total: selection.total } : null,
      settingsTotal,
      proposed,
    })
    return { ok: true, planId, courseName: data.courseName, ...proposed, separate, files }
  } catch (err) {
    if (isCancellation(err)) return { ok: false, message: 'Stopped. Nothing was made.', cancelled: true }
    throw err
  } finally {
    endJob(args.jobId)
  }
}

export async function handleComprehensiveBuild(
  e: IpcMainInvokeEvent,
  args: {
    planId: string
    courseUrl: string
    token: string
    tabs: Array<{ name: string; itemKeys: string[] }>
    jobId?: string
  },
): Promise<ComprehensiveBuildResult> {
  const stored = plans.get(args.planId)
  if (!stored || stored.courseUrl !== args.courseUrl) {
    return { ok: false, message: 'These settings tabs are out of date, so the files can’t be built from them. This happens when another linked extraction has started since. What to do: press Cancel and start the linked extraction again.' }
  }
  const parsed = parseCourseUrl(args.courseUrl)
  if (!parsed) return { ok: false, message: MSG_BAD_COURSE_URL }
  const notReady = await googleReady()
  if (notReady) return { ok: false, message: notReady }

  // The reviewed tabs must cover the planned items exactly once each, and a tab may hold only one
  // kind of item: the renderer is not trusted to have kept to that.
  const byKey = new Map<string, SettingsTab>()
  stored.data.tabs.forEach((t, i) => byKey.set(itemKeyOf(t, i), t))
  const seen = new Set<string>()
  for (const tab of args.tabs) {
    if (tab.itemKeys.length === 0) continue
    const kind = byKey.get(tab.itemKeys[0])?.template.kind
    for (const key of tab.itemKeys) {
      const t = byKey.get(key)
      if (!t || seen.has(key) || t.template.kind !== kind) {
        return { ok: false, message: 'The settings tabs no longer match the course, so the files can’t be built from them. What to do: press Cancel and start the linked extraction again.' }
      }
      seen.add(key)
    }
  }
  if (seen.size !== byKey.size) {
    return { ok: false, message: 'Some items aren’t in any settings tab, so the Sheet can’t be built. What to do: press Cancel and start the linked extraction again.' }
  }

  const cancel = beginJob(args.jobId)
  const ref: CourseRef = { ...parsed, token: args.token, cancel, memo: new Map() }
  const progress = makeProgressReporter(e, args.jobId)
  const unfinished: FinishingFailure[] = []
  const courseName = stored.data.courseName

  // Whether the picker left anything out. Each file then counts its own kind against the course.
  const partial = stored.contentScope !== null
  const settingsItems = stored.data.tabs.filter((t) => t.source?.kind !== 'course')
  const settingsScope = scopeLine(SETTINGS_TABLES, settingsItems.length, stored.settingsTotal, partial, 'Sheet')
  const contentScope = stored.contentScope
    ? scopeLine(ITEMS, stored.contentScope.shown, stored.contentScope.total, true)
    : scopeLine(ITEMS, 0, 0, false)
  const settingsName = linkedFileName(courseName, 'Settings Tables', isPartial(settingsScope))
  const contentName = linkedFileName(courseName, 'Course Content', isPartial(contentScope))

  try {
    progress?.(0, 4)

    // 1 and 2 are independent of each other (only the Sheet needs both), so they run together.
    // Either one failing leaves its document out and is reported, rather than stopping the Sheet.

    // 1. Quiz questions, then the id Google gave each quiz's heading.
    const quizIds = stored.data.tabs.map((t) => quizKeyOf(t)).filter((id): id is string => id != null)
    const quizLinks = new Map<string, string>()
    let quizzesLink: string | undefined
    let quizzesName = ''
    let quizHeadings: HeadingLinks | null = null
    let rubricHeadings: HeadingLinks | null = null
    const quizStep = async (): Promise<void> => {
      if (quizIds.length === 0) return
      let built: Awaited<ReturnType<typeof buildQuizzesHtml>>
      try {
        built = await buildQuizzesHtml(ref, new Set(quizIds), cancel, null, (shown, total) =>
          scopeLine(QUIZZES, shown, total, partial),
        )
      } catch (err) {
        if (isCancellation(err)) throw err
        unfinished.push({ missing: 'the quiz questions document, because Canvas did not return the quizzes', error: err, rerunWith: 'Quiz extraction' })
        return
      }
      throwIfCancelled(cancel)
      if (!built) return
      quizzesName = linkedFileName(courseName, 'Quiz Questions', !!built.scope && isPartial(built.scope))
      const doc = await uploadHtmlAsDoc(built.html, quizzesName)
      quizzesLink = doc.webViewLink
      try {
        await assignHeadingIds(doc.id)
      } catch (err) {
        unfinished.push({ missing: 'the links to each heading in the quiz questions document', error: err })
      }
      try {
        await applyPageLayout(doc.id, BLUEPRINT_LINE_SPACING)
      } catch (err) {
        unfinished.push({ missing: 'the 0.3-inch margins and 1.15 line spacing in the quiz questions document', error: err })
      }
      try {
        quizHeadings = await headingLinks(doc.id, doc.webViewLink, built.order)
        for (const [id, url] of quizHeadings.links) quizLinks.set(id, url)
      } catch (err) {
        for (const q of built.order) quizLinks.set(q.id, doc.webViewLink)
        unfinished.push({ missing: 'the links from the Sheet to each quiz’s heading (they open the quiz document instead)', error: err })
      }
      // A settings tab may know a New Quiz by another of its ids.
      for (const q of built.order) {
        const url = quizLinks.get(q.id)
        if (url) for (const a of q.aliases) if (!quizLinks.has(a)) quizLinks.set(a, url)
      }
    }

    // 2. Rubrics: every rubric in the course for a whole-course run, otherwise those attached to the
    // chosen items. Then each rubric heading's id, for the Link to Rubric rows.
    const rubricIds = stored.contentScope
      ? new Set(stored.data.tabs.map((t) => t.source?.rubricId).filter((id): id is number => id != null).map(String))
      : null
    const rubricInfo = new Map<number, { title: string; uri?: string }>()
    let rubricsLink: string | undefined
    let rubricsName = ''
    const rubricStep = async (): Promise<void> => {
      if (rubricIds && rubricIds.size === 0) return
      let built: Awaited<ReturnType<typeof buildRubricsHtml>>
      try {
        built = await buildRubricsHtml(ref, rubricIds, cancel, null, (shown, total) =>
          scopeLine(RUBRICS, shown, total, partial),
        )
      } catch (err) {
        if (isCancellation(err)) throw err
        unfinished.push({ missing: 'the rubrics document, because Canvas did not return the rubrics', error: err, rerunWith: 'Rubric extraction' })
        return
      }
      throwIfCancelled(cancel)
      if (!built) return
      for (const r of built.order) rubricInfo.set(Number(r.id), { title: r.title })
      rubricsName = linkedFileName(courseName, 'Rubrics', !!built.scope && isPartial(built.scope))
      const doc = await uploadHtmlAsDoc(built.html, rubricsName)
      rubricsLink = doc.webViewLink
      try {
        await assignHeadingIds(doc.id)
      } catch (err) {
        unfinished.push({ missing: 'the links to each heading in the rubrics document', error: err })
      }
      try {
        await applyPageLayout(doc.id, BLUEPRINT_LINE_SPACING)
      } catch (err) {
        unfinished.push({ missing: 'the 0.3-inch margins and 1.15 line spacing in the rubrics document', error: err })
      }
      try {
        rubricHeadings = await headingLinks(doc.id, doc.webViewLink, built.order)
        for (const [id, url] of rubricHeadings.links) rubricInfo.get(Number(id))!.uri = url
      } catch (err) {
        for (const r of built.order) rubricInfo.get(Number(r.id))!.uri = doc.webViewLink
        unfinished.push({ missing: 'the links from the Sheet to each rubric’s heading (they open the rubrics document instead)', error: err })
      }
    }

    let stepsDone = 0
    const counted = (step: () => Promise<void>) => step().then(() => progress?.(++stepsDone, 4))
    await Promise.all([counted(quizStep), counted(rubricStep)])
    throwIfCancelled(cancel)

    // 3. The settings Sheet, one tab per reviewed tab.
    const used = new Set<string>()
    const linkedCells: LinkedCell[] = []
    const tabs: SettingsTab[] = []
    const tabOfKey = new Map<string, number>()
    /** Each tab's name as the person left it, without its type letters, for the content document's links. */
    const tabNames: string[] = []
    const proposedNames = new Map(stored.proposed.tabs.map((t) => [t.itemKeys.join('|'), t.name]))
    for (const reviewed of args.tabs) {
      if (reviewed.itemKeys.length === 0) continue
      const members = reviewed.itemKeys.map((k) => byKey.get(k)!)
      const kind = members[0].template.kind
      const name = reviewed.name.trim() || headingName(members[0].title)
      // The type letters go in front of the name in the Sheet: "A - Essay". They are added here,
      // never typed, so a rename cannot remove or misspell them.
      const title = safeTabTitle(sheetTabName(kind, name), used, TAB_NAME_LIMIT + prefixFor(kind).length)
      // A single item under its proposed name keeps its full title in the heading: the tab name
      // may have been shortened to fit, the heading need not be.
      const label = members[0].source?.label
      const unchanged =
        proposedNames.get(reviewed.itemKeys.join('|')) === reviewed.name ||
        (label !== undefined && reviewed.name.trim() === label.slice(0, TAB_NAME_LIMIT).trim())
      const headingText = members.length === 1 && unchanged && label ? label : name
      const merged = mergeGroup(
        members,
        title,
        headingText,
        (m) => {
          const key = quizKeyOf(m)
          return key != null ? quizLinks.get(key) : undefined
        },
        (m) => (m.source?.rubricId != null ? rubricInfo.get(m.source.rubricId) : undefined),
      )
      const index = tabs.length
      tabs.push(merged.tab)
      tabNames[index] = name
      for (const row of merged.linkedRows) linkedCells.push({ tab: index, ...row })
      for (const key of reviewed.itemKeys) tabOfKey.set(key, index)
    }
    // The blank template tabs go last. They are not course items: no content-document links point
    // to them, and the Scope line and the tab count leave them out.
    const courseTabCount = tabs.length
    tabs.push(...blankTemplateTabs(used, TAB_NAME_LIMIT))
    const info: ExtractionInfo = {
      courseName,
      courseUrl: `${ref.baseUrl}/courses/${ref.courseId}`,
      when: extractionStampText().replace(/^Extracted /, ''),
      files: [
        ...(quizzesLink ? [{ label: 'Quiz questions', name: quizzesName, url: quizzesLink }] : []),
        ...(rubricsLink ? [{ label: 'Rubrics', name: rubricsName, url: rubricsLink }] : []),
      ],
      scope: settingsScope,
      prefixKey: PREFIX_KEY,
      included: isPartial(settingsScope) ? settingsItems.map((t) => t.source?.label ?? t.title) : undefined,
    }
    const sheet = await createSettingsSpreadsheet(
      { courseName, tabs, containsAccessCode: stored.data.containsAccessCode },
      settingsName,
      linkedCells,
      info,
      (index) => (tabs[index].blankTemplate ? templateTabColor(tabs[index].template.kind) : KIND_COLOR[tabs[index].template.kind]),
    )
    const tabUrl = (index: number) => `https://docs.google.com/spreadsheets/d/${sheet.id}/edit#gid=${sheet.sheetIds[index]}`
    progress?.(3, 4)
    throwIfCancelled(cancel)

    // 4. The content document, each settings-bearing item linked to its tab.
    const built = await buildContentHtml(
      ref,
      stored.contentIds ? new Set(stored.contentIds) : null,
      cancel,
      null,
      false,
      (type, id) => {
        const i = stored.data.tabs.findIndex((t) => describes(t, type, id))
        if (i < 0) return undefined
        const index = tabOfKey.get(itemKeyOf(stored.data.tabs[i], i))
        return index === undefined ? undefined : { href: tabUrl(index), text: settingsTabLinkText(tabNames[index]) }
      },
      contentScope,
    )
    const content = await uploadHtmlAsDoc(built.html, contentName)
    // Heading ids first: it rewrites each heading's settings, which the passes below then add to.
    try {
      await assignHeadingIds(content.id)
    } catch (err) {
      unfinished.push({ missing: 'the links to each heading in the content document', error: err })
    }
    try {
      await applyPageLayout(content.id, BLUEPRINT_LINE_SPACING)
    } catch (err) {
      unfinished.push({ missing: 'the 0.3-inch margins and 1.15 line spacing in the content document', error: err })
    }
    try {
      await applyDueHeaderBorders(content.id)
    } catch (err) {
      unfinished.push({ missing: 'the blue lines above and below the Due by and section headings', error: err })
    }
    try {
      await applyToolChips(content.id)
    } catch (err) {
      unfinished.push({ missing: 'the dropdown menus on the Canvas tool names, icons and headings (they show as red text in square brackets, such as [Text Header in Canvas])', error: err })
    }
    // Now that the content document exists, the Sheet's Extraction Info tab can link to it too.
    if (sheet.infoSheetId !== undefined) {
      try {
        await updateInfoTab(sheet.id, sheet.infoSheetId, {
          ...info,
          files: [{ label: 'Course content', name: contentName, url: content.webViewLink }, ...(info.files ?? [])],
        })
      } catch (err) {
        unfinished.push({ missing: 'the link to the content document on the Sheet’s Extraction Info tab', error: err })
      }
    }
    progress?.(4, 4)

    plans.delete(args.planId)
    await openInBrowser(content.webViewLink)
    const shared = courseTabCount < stored.data.tabs.length ? ` ${stored.data.tabs.length} items share ${courseTabCount} settings tabs.` : ''
    return {
      ok: true,
      message:
        `Made ${[
          'the content document',
          'the settings tables Sheet',
          quizzesLink ? 'the quiz questions document' : '',
          rubricsLink ? 'the rubrics document' : '',
        ]
          .filter(Boolean)
          .join(', ')
          .replace(/, ([^,]*)$/, ' and $1')}, linked to each other.` +
        shared +
        linkSummary(quizHeadings, rubricHeadings) +
        (stored.data.containsAccessCode ? ACCESS_CODE_WARNING : '') +
        finishingTouchNote(unfinished, 'files'),
      links: { content: content.webViewLink, settings: sheet.webViewLink, quizzes: quizzesLink, rubrics: rubricsLink },
      tabCount: courseTabCount,
    }
  } catch (err) {
    if (isCancellation(err)) {
      return { ok: false, message: 'Stopped. Files already made stay in your Drive.', cancelled: true }
    }
    throw err
  } finally {
    endJob(args.jobId)
  }
}
