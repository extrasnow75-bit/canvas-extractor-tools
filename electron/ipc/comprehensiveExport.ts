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
import { buildContentHtml, itemKey, makeProgressReporter, CanvasModule, CanvasModuleItem } from './canvasExport'
import { buildQuizzesHtml } from './quizExport'
import { buildRubricsHtml } from './rubricExport'
import { buildSettingsData, SettingsData, SettingsTab, ACCESS_CODE_WARNING } from './settingsExport'
import { createSettingsSpreadsheet, updateInfoTab, LinkedCell } from './googleSheets'
import { extractionStampText } from './cleanFormat'
import type { ExtractionInfo } from './sheetsLayout'
import { uploadHtmlAsDoc, openInBrowser } from './googleDrive'
import { applyDueHeaderBorders, applyToolChips, readHeading2Ids } from './googleDocs'
import { verifySignIn } from './googleAuth'
import { MSG_NOT_SIGNED_IN, MSG_SIGN_IN_EXPIRED } from './googleMessages'
import { finishingTouchNote, type FinishingFailure } from './finishingTouches'
import { headingName, itemKeyOf, KIND_COLOR, matchHeadings, mergeGroup, proposePlan, TAB_NAME_LIMIT, type Plan, type PlanTab } from './comprehensivePlan'
import { safeTabTitle } from './settingsExport'
import { isPartial, linkedFileName, scopeLine } from './linkedScope'

const BAD_URL = 'That is not a recognized Canvas course URL. It must look like https://yourschool.instructure.com/courses/12345'

interface StoredPlan {
  courseUrl: string
  data: SettingsData
  /** Content picker keys, or null for the whole course. */
  contentIds: string[] | null
  /** How many content items were chosen, of how many in the course, when the picker left some out. */
  contentScope: { shown: number; total: number } | null
  /** Settings-bearing items in the whole course, before the picker's selection was applied. */
  settingsTotal: number
  proposed: Plan
}

/** Plans waiting for their build. Kept for one build each; a new plan replaces nothing else. */
const plans = new Map<string, StoredPlan>()

export type ComprehensivePlanResult =
  | ({ ok: true; planId: string; courseName: string; separate: PlanTab[] } & Plan)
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
      headingCount = headings.length
      matched = matchHeadings(order, headings)
      lastError = null
      if (matched.size === order.length) break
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

/** The module items a content-picker selection names, as (type, content id) pairs. */
async function selectedContent(ref: CourseRef, ids: Set<string>): Promise<Array<{ type: string; id: number }>> {
  const modules = await canvasGet<CanvasModule>(`/courses/${ref.courseId}/modules`, ref)
  const out: Array<{ type: string; id: number }> = []
  for (const mod of modules) {
    throwIfCancelled(ref.cancel)
    const items = await canvasGet<CanvasModuleItem>(`/courses/${ref.courseId}/modules/${mod.id}/items`, ref)
    for (const it of items) {
      if (ids.has(itemKey(it)) && it.content_id != null) out.push({ type: it.type, id: Number(it.content_id) })
    }
  }
  return out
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

export async function handleComprehensivePlan(
  e: IpcMainInvokeEvent,
  args: {
    courseUrl: string
    token: string
    selectedIds?: string[]
    contentScope?: { shown: number; total: number }
    jobId?: string
  },
): Promise<ComprehensivePlanResult> {
  const parsed = parseCourseUrl(args.courseUrl)
  if (!parsed) return { ok: false, message: BAD_URL }
  const notReady = await googleReady()
  if (notReady) return { ok: false, message: notReady }

  const cancel = beginJob(args.jobId)
  const ref: CourseRef = { ...parsed, token: args.token, cancel }
  try {
    const data = await buildSettingsData(ref, null, cancel, makeProgressReporter(e, args.jobId))
    const settingsTotal = data.tabs.filter((t) => t.source?.kind !== 'course').length
    if (args.selectedIds) {
      const chosen = await selectedContent(ref, new Set(args.selectedIds))
      data.tabs = data.tabs.filter(
        (t) => t.source?.kind === 'course' || chosen.some((c) => describes(t, c.type, c.id)),
      )
    }
    // Both arrangements, so the review step can switch between them without asking Canvas again.
    const proposed = proposePlan(data.tabs, true)
    const separate = proposePlan(data.tabs, false).tabs
    const planId = randomUUID()
    plans.set(planId, {
      courseUrl: args.courseUrl,
      data,
      contentIds: args.selectedIds ?? null,
      contentScope: args.contentScope ?? null,
      settingsTotal,
      proposed,
    })
    return { ok: true, planId, courseName: data.courseName, ...proposed, separate }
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
    return { ok: false, message: 'This review is out of date. Start the linked extraction again.' }
  }
  const parsed = parseCourseUrl(args.courseUrl)
  if (!parsed) return { ok: false, message: BAD_URL }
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
        return { ok: false, message: 'The reviewed tabs do not match the course. Start the linked extraction again.' }
      }
      seen.add(key)
    }
  }
  if (seen.size !== byKey.size) {
    return { ok: false, message: 'Some items were left out of every tab. Start the linked extraction again.' }
  }

  const cancel = beginJob(args.jobId)
  const ref: CourseRef = { ...parsed, token: args.token, cancel }
  const progress = makeProgressReporter(e, args.jobId)
  const unfinished: FinishingFailure[] = []
  const courseName = stored.data.courseName

  // Whether the picker left anything out. Each file then counts its own kind against the course.
  const partial = stored.contentScope !== null
  const settingsItems = stored.data.tabs.filter((t) => t.source?.kind !== 'course')
  const settingsScope = scopeLine('settings tables', settingsItems.length, stored.settingsTotal, partial)
  const contentScope = stored.contentScope
    ? scopeLine('items', stored.contentScope.shown, stored.contentScope.total, true)
    : scopeLine('items', 0, 0, false)
  const settingsName = linkedFileName(courseName, 'Settings Tables', isPartial(settingsScope))
  const contentName = linkedFileName(courseName, 'Course Content', isPartial(contentScope))

  try {
    progress?.(0, 4)

    // 1. Quiz questions, then the id Google gave each quiz's heading.
    const quizIds = stored.data.tabs.map((t) => t.source?.quizId).filter((id): id is number => id != null)
    const quizLinks = new Map<number, string>()
    let quizzesLink: string | undefined
    let quizzesName = ''
    let quizHeadings: HeadingLinks | null = null
    let rubricHeadings: HeadingLinks | null = null
    if (quizIds.length > 0) {
      const built = await buildQuizzesHtml(ref, new Set(quizIds.map(String)), cancel, null, (shown, total) =>
        scopeLine('quizzes', shown, total, partial),
      )
      throwIfCancelled(cancel)
      if (built) {
        quizzesName = linkedFileName(courseName, 'Quiz Questions', !!built.scope && isPartial(built.scope))
        const doc = await uploadHtmlAsDoc(built.html, quizzesName)
        quizzesLink = doc.webViewLink
        try {
          quizHeadings = await headingLinks(doc.id, doc.webViewLink, built.order)
          for (const [id, url] of quizHeadings.links) quizLinks.set(Number(id), url)
        } catch (err) {
          for (const q of built.order) quizLinks.set(Number(q.id), doc.webViewLink)
          unfinished.push({ missing: 'the links from the Sheet to each quiz’s heading (they open the quiz document instead)', error: err })
        }
      }
    }
    progress?.(1, 4)
    throwIfCancelled(cancel)

    // 2. Rubrics: every rubric in the course for a whole-course run, otherwise those attached to the
    // chosen items. Then each rubric heading's id, for the Link to Rubric rows.
    const rubricIds = stored.contentIds
      ? new Set(stored.data.tabs.map((t) => t.source?.rubricId).filter((id): id is number => id != null).map(String))
      : null
    const rubricInfo = new Map<number, { title: string; uri?: string }>()
    let rubricsLink: string | undefined
    let rubricsName = ''
    if (!rubricIds || rubricIds.size > 0) {
      const built = await buildRubricsHtml(ref, rubricIds, cancel, null, (shown, total) =>
        scopeLine('rubrics', shown, total, partial),
      )
      throwIfCancelled(cancel)
      if (built) {
        for (const r of built.order) rubricInfo.set(Number(r.id), { title: r.title })
        rubricsName = linkedFileName(courseName, 'Rubrics', !!built.scope && isPartial(built.scope))
        const doc = await uploadHtmlAsDoc(built.html, rubricsName)
        rubricsLink = doc.webViewLink
        try {
          rubricHeadings = await headingLinks(doc.id, doc.webViewLink, built.order)
          for (const [id, url] of rubricHeadings.links) rubricInfo.get(Number(id))!.uri = url
        } catch (err) {
          for (const r of built.order) rubricInfo.get(Number(r.id))!.uri = doc.webViewLink
          unfinished.push({ missing: 'the links from the Sheet to each rubric’s heading (they open the rubrics document instead)', error: err })
        }
      }
    }
    progress?.(2, 4)
    throwIfCancelled(cancel)

    // 3. The settings Sheet, one tab per reviewed tab.
    const used = new Set<string>()
    const linkedCells: LinkedCell[] = []
    const tabs: SettingsTab[] = []
    const tabOfKey = new Map<string, number>()
    const proposedNames = new Map(stored.proposed.tabs.map((t) => [t.itemKeys.join('|'), t.name]))
    for (const reviewed of args.tabs) {
      if (reviewed.itemKeys.length === 0) continue
      const members = reviewed.itemKeys.map((k) => byKey.get(k)!)
      const title = safeTabTitle(reviewed.name.trim() || members[0].title, used, TAB_NAME_LIMIT)
      // A single item under its proposed name keeps its full title in the heading: the tab name
      // may have been shortened to fit, the heading need not be.
      const unchanged = proposedNames.get(reviewed.itemKeys.join('|')) === reviewed.name
      const headingText =
        members.length === 1 && unchanged ? members[0].source?.label ?? headingName(title) : headingName(reviewed.name.trim() || title)
      const merged = mergeGroup(
        members,
        title,
        headingText,
        (m) => (m.source?.quizId != null ? quizLinks.get(m.source.quizId) : undefined),
        (m) => (m.source?.rubricId != null ? rubricInfo.get(m.source.rubricId) : undefined),
      )
      const index = tabs.length
      tabs.push(merged.tab)
      for (const row of merged.linkedRows) linkedCells.push({ tab: index, ...row })
      for (const key of reviewed.itemKeys) tabOfKey.set(key, index)
    }
    const info: ExtractionInfo = {
      courseName,
      courseUrl: `${ref.baseUrl}/courses/${ref.courseId}`,
      when: extractionStampText().replace(/^Extracted /, ''),
      files: [
        ...(quizzesLink ? [{ label: 'Quiz questions', name: quizzesName, url: quizzesLink }] : []),
        ...(rubricsLink ? [{ label: 'Rubrics', name: rubricsName, url: rubricsLink }] : []),
      ],
      scope: settingsScope,
      included: isPartial(settingsScope) ? settingsItems.map((t) => t.source?.label ?? t.title) : undefined,
    }
    const sheet = await createSettingsSpreadsheet(
      { courseName, tabs, containsAccessCode: stored.data.containsAccessCode },
      settingsName,
      linkedCells,
      info,
      (index) => KIND_COLOR[tabs[index].template.kind],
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
        return index === undefined ? undefined : tabUrl(index)
      },
      contentScope,
    )
    const content = await uploadHtmlAsDoc(built.html, contentName)
    try {
      await applyDueHeaderBorders(content.id)
    } catch (err) {
      unfinished.push({ missing: 'the blue lines above and below the “Due by” headings', error: err })
    }
    try {
      await applyToolChips(content.id)
    } catch (err) {
      unfinished.push({ missing: 'the dropdown menus on the Canvas tool names and icons (they stay plain red text)', error: err })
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
    const shared = tabs.length < stored.data.tabs.length ? ` ${stored.data.tabs.length} items share ${tabs.length} settings tabs.` : ''
    return {
      ok: true,
      message:
        `Made ${[
          'the content document',
          'the settings Sheet',
          quizzesLink ? 'the quiz questions document' : '',
          rubricsLink ? 'the rubrics document' : '',
        ]
          .filter(Boolean)
          .join(', ')
          .replace(/, ([^,]*)$/, ' and $1')}, linked to each other.` +
        shared +
        linkSummary(quizHeadings, rubricHeadings) +
        (stored.data.containsAccessCode ? ACCESS_CODE_WARNING : '') +
        finishingTouchNote(unfinished),
      links: { content: content.webViewLink, settings: sheet.webViewLink, quizzes: quizzesLink, rubrics: rubricsLink },
      tabCount: tabs.length,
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
