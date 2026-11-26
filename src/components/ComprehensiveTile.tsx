import React, { useEffect, useMemo, useRef, useState } from 'react'
import { AlertCircle, CheckCircle2, ChevronDown, ChevronRight, Circle, Download, ExternalLink, Loader2, Square } from 'lucide-react'
import { ErrorText } from './ErrorText'
import { ModuleSelectRow } from './ModuleSelectRow'
import { LOOSE_GROUP } from './pickerGroups'
import { withGroup } from './pickerSelection'
import { renameProblem, moveItem, TAB_TITLE_LIMIT, type ReviewTab } from './comprehensiveReview'
import type { NearMatch, PickerItem, PlanItem } from '../types'

type Phase = 'idle' | 'planning' | 'review' | 'building' | 'success' | 'error' | 'cancelled'

interface Props {
  courseUrl: string
  token: string
  googleReady: boolean
  onStatusChange?(tool: string, status: string): void
}

const TOOL_ID = 'comprehensive'

/** Four overlapping files in the content, quiz, rubric and settings tiles' colours. */
export const ComprehensiveIcon = () => (
  <svg width="30" height="30" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
    <rect x="0.8" y="1" width="8.6" height="11.6" rx="1.4" fill="#EA4335" stroke="#202124" strokeWidth="1" />
    <line x1="2.6" y1="4.2" x2="7.6" y2="4.2" stroke="#ffffff" strokeWidth="1" strokeLinecap="round" />
    <line x1="2.6" y1="6.4" x2="6.4" y2="6.4" stroke="#ffffff" strokeWidth="1" strokeLinecap="round" />
    <rect x="4.9" y="4" width="8.6" height="11.6" rx="1.4" fill="#FBBC05" stroke="#202124" strokeWidth="1" />
    <line x1="6.7" y1="7.2" x2="11.7" y2="7.2" stroke="#202124" strokeWidth="1" strokeLinecap="round" />
    <line x1="6.7" y1="9.4" x2="10.5" y2="9.4" stroke="#202124" strokeWidth="1" strokeLinecap="round" />
    <rect x="9" y="7" width="8.6" height="11.6" rx="1.4" fill="#4285F4" stroke="#202124" strokeWidth="1" />
    <line x1="10.8" y1="10.2" x2="15.8" y2="10.2" stroke="#ffffff" strokeWidth="1" strokeLinecap="round" />
    <line x1="10.8" y1="12.4" x2="14.6" y2="12.4" stroke="#ffffff" strokeWidth="1" strokeLinecap="round" />
    <rect x="13.1" y="10" width="8.6" height="11.6" rx="1.4" fill="#34A853" stroke="#202124" strokeWidth="1" />
    <line x1="13.1" y1="13.8" x2="21.7" y2="13.8" stroke="#ffffff" strokeWidth="0.9" />
    <line x1="13.1" y1="17.6" x2="21.7" y2="17.6" stroke="#ffffff" strokeWidth="0.9" />
    <line x1="16.9" y1="10" x2="16.9" y2="21.6" stroke="#ffffff" strokeWidth="0.9" />
  </svg>
)

const STEPS = [
  { title: 'Quiz questions doc', detail: 'Each quiz heading is recorded so the Sheet can link to it.' },
  { title: 'Rubrics doc', detail: 'Each rubric heading is recorded so the Sheet can link to it.' },
  { title: 'Settings Sheet', detail: 'Tabs link to their quiz questions and rubrics.' },
  { title: 'Content doc', detail: 'Each “Link to settings tab” points at its tab.' },
]

const KIND_LABEL: Record<string, string> = {
  'Course Settings': 'Course',
  Assignment: 'Assignment',
  Discussion: 'Discussion',
  'Classic Quiz': 'Classic quiz',
  'New Quiz': 'New Quiz',
}

type TabMode = 'group' | 'each'
const MODE_KEY = 'linkedExtraction.tabMode'

/** The arrangement chosen last time, so someone who always wants one tab per item keeps it. */
function loadMode(): TabMode {
  try {
    return localStorage.getItem(MODE_KEY) === 'each' ? 'each' : 'group'
  } catch {
    return 'group'
  }
}

function saveMode(mode: TabMode) {
  try {
    localStorage.setItem(MODE_KEY, mode)
  } catch {
    // Not remembered; the choice still applies to this run.
  }
}

function formatDuration(seconds: number): string {
  const s = Math.max(0, Math.round(seconds))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

export function ComprehensiveTile({ courseUrl, token, googleReady, onStatusChange }: Props) {
  const [phase, setPhase] = useState<Phase>('idle')
  const [mode, setMode] = useState<TabMode>(loadMode)
  const [advancedOpen, setAdvancedOpen] = useState(false)
  const [edited, setEdited] = useState(false)
  const [message, setMessage] = useState('')
  const [links, setLinks] = useState<{ content: string; settings: string; quizzes?: string; rubrics?: string } | null>(null)

  const [jobId, setJobId] = useState<string | null>(null)
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null)
  const [startedAt, setStartedAt] = useState<number | null>(null)
  const [elapsed, setElapsed] = useState(0)

  const [pickerOpen, setPickerOpen] = useState(false)
  const [items, setItems] = useState<PickerItem[] | null>(null)
  const [itemsError, setItemsError] = useState<string | null>(null)
  const [loadingItems, setLoadingItems] = useState(false)
  const [selected, setSelected] = useState<Set<string>>(new Set())

  const [planId, setPlanId] = useState<string | null>(null)
  const [planItems, setPlanItems] = useState<PlanItem[]>([])
  const [near, setNear] = useState<NearMatch[]>([])
  const [proposals, setProposals] = useState<{ group: ReviewTab[]; each: ReviewTab[] }>({ group: [], each: [] })
  const [tabs, setTabs] = useState<ReviewTab[]>([])
  const [openTabs, setOpenTabs] = useState<Set<string>>(new Set())
  const seq = useRef(0)
  // The course the item list is being loaded for, so a list that arrives after the course
  // changed is dropped rather than shown for the new course.
  const listCourse = useRef(courseUrl)

  const reviewRef = useRef<HTMLDivElement>(null)
  const resultRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const s = phase === 'planning' || phase === 'building' ? 'running' : phase === 'review' ? 'idle' : phase
    onStatusChange?.(TOOL_ID, s)
  }, [phase, onStatusChange])

  // Everything chosen or proposed so far belongs to one course. When the course changes, the item
  // list, selection, review and result go back to the start. A run in progress is left alone: its
  // progress and Stop button must survive an edit to the course field, and it finishes on its own.
  useEffect(() => {
    listCourse.current = courseUrl
    setPickerOpen(false)
    setItems(null)
    setItemsError(null)
    setLoadingItems(false)
    setSelected(new Set())
    setPlanId(null)
    setPhase((p) => (p === 'planning' || p === 'building' ? p : 'idle'))
  }, [courseUrl])

  useEffect(() => {
    if (startedAt === null) return
    const t = setInterval(() => setElapsed((Date.now() - startedAt) / 1000), 1000)
    return () => clearInterval(t)
  }, [startedAt])

  useEffect(() => {
    if (!jobId) return
    return window.api.canvas.onExportProgress((data) => {
      if (data.jobId === jobId) setProgress({ done: data.done, total: data.total })
    })
  }, [jobId])

  useEffect(() => {
    if (phase === 'review') reviewRef.current?.focus()
    if (phase === 'success' || phase === 'error' || phase === 'cancelled') resultRef.current?.focus()
  }, [phase])

  const itemsByKey = useMemo(() => new Map(planItems.map((i) => [i.key, i])), [planItems])
  const hasSelection = items !== null
  // Published content outside modules is offered in the picker but is never part of the whole
  // course, so only a module item (or the home page or syllabus) left unticked makes a partial run.
  const courseItems = (items ?? []).filter((i) => i.group !== LOOSE_GROUP)
  const looseChosen = (items ?? []).filter((i) => i.group === LOOSE_GROUP && selected.has(i.id)).length
  const isSubset = hasSelection && courseItems.some((i) => !selected.has(i.id))
  const nothingSelected = hasSelection && selected.size === 0

  const grouped = useMemo(() => {
    const map = new Map<string, PickerItem[]>()
    for (const it of items ?? []) {
      const g = it.group ?? ''
      if (!map.has(g)) map.set(g, [])
      map.get(g)!.push(it)
    }
    return Array.from(map.entries())
  }, [items])

  async function openPicker() {
    setPickerOpen((o) => !o)
    if (items || loadingItems) return
    await loadItems()
  }

  /** Load the course's items, or load them again after the course was changed in Canvas. */
  async function loadItems() {
    const forCourse = courseUrl
    setLoadingItems(true)
    setItemsError(null)
    try {
      const res = await window.api.canvas.listItems({ tool: 'content', courseUrl: forCourse, token })
      if (listCourse.current !== forCourse) return
      if (res.ok && res.items) {
        setItems(res.items)
        setSelected(new Set(res.items.filter((i) => i.group !== LOOSE_GROUP).map((i) => i.id)))
      } else setItemsError(res.message ?? 'Could not load the items.')
    } catch (err) {
      if (listCourse.current !== forCourse) return
      setItemsError(err instanceof Error ? err.message : 'Could not load the items.')
    } finally {
      if (listCourse.current === forCourse) setLoadingItems(false)
    }
  }

  function beginRun(): string {
    const id = crypto.randomUUID()
    setJobId(id)
    setProgress(null)
    setStartedAt(Date.now())
    setElapsed(0)
    return id
  }

  function endRun() {
    setJobId(null)
    setStartedAt(null)
  }

  async function start() {
    if (nothingSelected || !googleReady) return
    setMessage('')
    setLinks(null)
    setPhase('planning')
    const id = beginRun()
    try {
      const res = await window.api.canvas.comprehensivePlan({
        courseUrl,
        token,
        selectedIds: isSubset || looseChosen > 0 ? Array.from(selected) : undefined,
        contentScope: isSubset ? { shown: selected.size, total: courseItems.length + looseChosen } : undefined,
        jobId: id,
      })
      if (!res.ok) {
        setPhase(res.cancelled ? 'cancelled' : 'error')
        setMessage(res.message)
        endRun()
        return
      }
      setPlanId(res.planId)
      setPlanItems(res.items)
      setNear(res.near)
      const group = res.tabs.map((t) => ({ ...t }))
      const each = res.separate.map((t) => ({ ...t }))
      setProposals({ group, each })
      setTabs(mode === 'group' ? group : each)
      setEdited(false)
      setAdvancedOpen(false)
      // Shared tabs start open, since they are the ones worth checking.
      setOpenTabs(new Set(group.filter((t) => t.itemKeys.length > 1).map((t) => t.id)))
      endRun()
      setPhase('review')
    } catch (err) {
      setPhase('error')
      setMessage(err instanceof Error ? err.message : 'The extraction failed.')
      endRun()
    }
  }

  async function build(id = planId, reviewed = tabs) {
    if (!id) return
    setPhase('building')
    const job = beginRun()
    try {
      const res = await window.api.canvas.comprehensiveBuild({
        planId: id,
        courseUrl,
        token,
        tabs: reviewed.filter((t) => t.itemKeys.length > 0).map((t) => ({ name: t.name, itemKeys: t.itemKeys })),
        jobId: job,
      })
      if (res.ok) {
        setPhase('success')
        setMessage(res.message)
        setLinks(res.links)
      } else {
        setPhase(res.cancelled ? 'cancelled' : 'error')
        setMessage(res.message)
      }
    } catch (err) {
      setPhase('error')
      setMessage(err instanceof Error ? err.message : 'The extraction failed.')
    } finally {
      endRun()
    }
  }

  async function stop() {
    if (jobId) await window.api.canvas.cancelExport(jobId)
  }

  function move(itemKey: string, target: string) {
    if (!target) return
    seq.current += 1
    const next = moveItem(tabs, itemKey, target, itemsByKey, `new${seq.current}`)
    setTabs(next.tabs)
    setEdited(true)
    setOpenTabs((prev) => new Set(prev).add(next.openId))
  }

  function switchMode(next: TabMode) {
    if (next === mode) return
    setMode(next)
    saveMode(next)
    setTabs((next === 'group' ? proposals.group : proposals.each).map((t) => ({ ...t })))
    setEdited(false)
  }

  const problems = tabs.map((t) => renameProblem(t, tabs))
  const blocked = problems.some((p) => p?.blocking)
  const busy = phase === 'planning' || phase === 'building'
  const shownNear =
    mode === 'group' ? near.filter((n) => tabs.some((t) => t.id === n.tabId) || tabs.some((t) => t.itemKeys.includes(n.itemKey))) : []

  const announcement =
    phase === 'planning'
      ? 'Reading the course settings…'
      : phase === 'building'
        ? 'Making the four files…'
        : phase === 'review'
          ? `Settings tabs: ${tabs.length} for ${planItems.length} items.`
          : phase === 'success'
            ? 'Linked extraction done.'
            : phase === 'error'
              ? 'Linked extraction failed.'
              : phase === 'cancelled'
                ? 'Linked extraction stopped.'
                : ''

  return (
    <section
      aria-labelledby="comprehensive-tile-heading"
      className="bg-white border-2 border-[#0033a0] rounded-2xl p-4 shadow-sm transition"
    >
      <div role="status" aria-live="polite" className="sr-only">
        {announcement}
      </div>

      <div className="flex items-center gap-3">
        <div className="w-[42px] h-[42px] rounded-xl flex items-center justify-center flex-shrink-0 bg-[#202124]">
          <ComprehensiveIcon />
        </div>
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2">
            <h3 id="comprehensive-tile-heading" className="font-black text-[14.5px] text-gray-900">
              Linked extraction
            </h3>
            <span className="text-[10px] font-black tracking-wide px-2 py-0.5 rounded-full bg-[#0033a0] text-white">PROTOTYPE</span>
          </div>
          <p className="text-xs text-gray-600 mt-0.5">
            Content, settings tables, classic quizzes, and rubrics → four Google files, linked to each other
          </p>
        </div>
        <span className="text-[10px] font-black tracking-wide px-2.5 py-1 rounded-full bg-gray-100 text-gray-600 flex-shrink-0">
          4 GOOGLE FILES
        </span>
      </div>

      {busy ? (
        <>
          <div className="flex gap-2 mt-3.5">
            <div className="flex-1 rounded-xl bg-[#4f68a4] text-white font-black text-[13px] py-2.5 flex items-center justify-center gap-2">
              <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
              {phase === 'planning' ? 'Reading the course settings…' : 'Making the files…'}
            </div>
            <button
              onClick={() => void stop()}
              className="flex-shrink-0 px-4 rounded-xl border-2 border-red-500 text-red-600 hover:bg-red-50 font-black text-[13px] transition flex items-center gap-1.5"
            >
              <Square className="w-3.5 h-3.5 fill-current" aria-hidden="true" />
              Stop
            </button>
          </div>
          {progress && progress.total > 0 && (
            <div
              role="progressbar"
              aria-label="Linked extraction progress"
              aria-valuemin={0}
              aria-valuemax={progress.total}
              aria-valuenow={progress.done}
              className="mt-2 h-1.5 bg-gray-100 rounded-full overflow-hidden"
            >
              <div
                className="h-full bg-[#0033a0] transition-all duration-300"
                style={{ width: `${Math.round((progress.done / progress.total) * 100)}%` }}
              />
            </div>
          )}
          <div className="mt-1.5 flex items-center justify-between text-[11px] text-gray-600 tabular-nums">
            <span>
              {phase === 'building'
                ? `Step ${Math.min((progress?.done ?? 0) + 1, STEPS.length)} of ${STEPS.length}`
                : progress && progress.total > 0
                  ? `${progress.done} of ${progress.total} settings read`
                  : 'Preparing…'}
            </span>
            <span>{formatDuration(elapsed)} elapsed</span>
          </div>
          {phase === 'building' && (
            <ol className="mt-3.5 space-y-2.5">
              {STEPS.map((step, i) => {
                const done = (progress?.done ?? 0) > i
                const current = (progress?.done ?? 0) === i
                return (
                  <li key={step.title} className="flex items-start gap-2.5">
                    {done ? (
                      <CheckCircle2 className="w-[18px] h-[18px] text-green-600 flex-shrink-0 mt-px" aria-hidden="true" />
                    ) : current ? (
                      <Loader2 className="w-[18px] h-[18px] text-[#0033a0] animate-spin flex-shrink-0 mt-px" aria-hidden="true" />
                    ) : (
                      <Circle className="w-[18px] h-[18px] text-gray-400 flex-shrink-0 mt-px" aria-hidden="true" />
                    )}
                    <div>
                      <p className={`text-[13px] font-black ${done || current ? 'text-gray-900' : 'text-gray-600'}`}>
                        {step.title}
                        <span className="sr-only">{done ? ', done' : current ? ', in progress' : ', waiting'}</span>
                      </p>
                      <p className="text-xs text-gray-600">{step.detail}</p>
                    </div>
                  </li>
                )
              })}
            </ol>
          )}
        </>
      ) : phase === 'review' ? (
        <div ref={reviewRef} tabIndex={-1} className="mt-3.5 focus:outline-none" aria-labelledby="comprehensive-review-heading">
          <h4 id="comprehensive-review-heading" className="text-[15px] font-black text-gray-900">
            Settings tabs
          </h4>
          <p className="text-[12.5px] text-gray-600 mt-0.5">
            Nothing has been made yet. Choose how to arrange the settings tabs, then press Build.
          </p>

          <div className="mt-3 rounded-xl border border-gray-200 px-4 py-3 space-y-3">
            <p className="flex items-baseline gap-2.5">
              <span className="text-[24px] font-black text-[#0033a0] tabular-nums leading-none">{tabs.length}</span>
              <span className="text-[13px] text-gray-700">
                {mode === 'group'
                  ? `settings tabs for ${planItems.length} items`
                  : `settings tabs, one for each of the ${planItems.length} items`}
              </span>
            </p>

            <div role="radiogroup" aria-label="How to arrange the settings tabs" className="grid grid-cols-2 gap-1 rounded-[10px] border border-gray-400 bg-gray-100 p-1">
              {(
                [
                  { value: 'group', label: 'Group matching settings', count: proposals.group.length },
                  { value: 'each', label: 'One tab per item', count: proposals.each.length },
                ] as const
              ).map((o) => (
                <label
                  key={o.value}
                  className={`relative grid gap-px rounded-lg px-2.5 py-1.5 text-center cursor-pointer has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-[#0033a0] ${
                    mode === o.value ? 'bg-white shadow' : ''
                  }`}
                >
                  <input
                    type="radio"
                    name="comprehensive-tab-mode"
                    value={o.value}
                    checked={mode === o.value}
                    onChange={() => switchMode(o.value)}
                    className="sr-only"
                  />
                  <span className={`text-[12.5px] font-black ${mode === o.value ? 'text-[#0033a0]' : 'text-gray-800'}`}>{o.label}</span>
                  <span className="text-[11.5px] text-gray-600 tabular-nums">{o.count} tabs</span>
                </label>
              ))}
            </div>
            <p className="text-xs text-gray-600 -mt-1">
              {mode === 'group'
                ? 'Items with identical settings share a tab, so there are fewer tabs to check. A row that differs, such as Points, lists each item’s value.'
                : 'Every assignment, discussion and quiz gets its own tab, even when its settings match another one.'}
              {edited && <span className="text-amber-800"> Switching resets the renames and moves you made under Advanced.</span>}
            </p>

            {shownNear.length > 0 && !advancedOpen && (
              <p className="flex items-start gap-2 rounded-lg bg-amber-50 border border-amber-200 px-2.5 py-1.5 text-xs text-amber-900">
                <AlertCircle className="w-3.5 h-3.5 mt-px flex-shrink-0" aria-hidden="true" />
                <span>
                  <span className="font-black">
                    {shownNear.length} {shownNear.length === 1 ? 'item almost matches' : 'items almost match'} a grouped tab.
                  </span>{' '}
                  They have their own tabs for now.{' '}
                  <button
                    onClick={() => setAdvancedOpen(true)}
                    className="font-bold underline rounded focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0033a0]"
                  >
                    Decide under Advanced
                  </button>
                </span>
              </p>
            )}

            <button
              onClick={() => setAdvancedOpen((o) => !o)}
              aria-expanded={advancedOpen}
              aria-controls={advancedOpen ? 'comprehensive-review-advanced' : undefined}
              className="flex items-center gap-1 text-[12.5px] font-black text-[#0033a0] rounded focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0033a0]"
            >
              <ChevronRight className={`w-3.5 h-3.5 transition-transform ${advancedOpen ? 'rotate-90' : ''}`} aria-hidden="true" />
              Advanced
              <span className="font-semibold text-gray-600">· rename tabs, move items{mode === 'group' ? ', near matches' : ''}</span>
            </button>
          </div>

          {advancedOpen && (
          <div id="comprehensive-review-advanced">
          <div className="mt-3 flex items-baseline gap-2">
            <h5 className="text-[13.5px] font-black text-gray-900">Proposed tabs</h5>
            <span className="ml-auto text-xs text-gray-600">
              <button
                onClick={() => setOpenTabs(new Set(tabs.map((t) => t.id)))}
                className="font-bold text-blue-700 underline rounded focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0033a0]"
              >
                Expand all
              </button>
              {' · '}
              <button
                onClick={() => setOpenTabs(new Set())}
                className="font-bold text-blue-700 underline rounded focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0033a0]"
              >
                Collapse all
              </button>
            </span>
          </div>
          <p className="text-xs text-gray-600 mt-0.5">
            Items can only move between tabs of the same kind. Tab names can be up to {TAB_TITLE_LIMIT} characters.
          </p>

          <div className="mt-2 space-y-2">
            {tabs.map((t, ti) => {
              const isOpen = openTabs.has(t.id)
              const problem = problems[ti]
              const isCourse = t.kind === 'Course Settings'
              return (
                <div key={t.id} className="rounded-xl border border-gray-200">
                  <button
                    onClick={() =>
                      setOpenTabs((prev) => {
                        const next = new Set(prev)
                        if (next.has(t.id)) next.delete(t.id)
                        else next.add(t.id)
                        return next
                      })
                    }
                    aria-expanded={isOpen}
                    className="w-full flex items-center gap-2.5 px-3 py-2.5 text-left rounded-xl focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0033a0]"
                  >
                    {isOpen ? (
                      <ChevronDown className="w-4 h-4 text-gray-700 flex-shrink-0" aria-hidden="true" />
                    ) : (
                      <ChevronRight className="w-4 h-4 text-gray-700 flex-shrink-0" aria-hidden="true" />
                    )}
                    <span className="text-[10.5px] font-black uppercase tracking-wide text-gray-700 bg-gray-100 rounded-md px-1.5 py-0.5 flex-shrink-0">
                      {KIND_LABEL[t.kind] ?? t.kind}
                    </span>
                    <span className="flex-1 min-w-0 truncate text-[13.5px] font-black text-gray-900">{t.name || 'Untitled'}</span>
                    {problem && <AlertCircle className="w-4 h-4 text-amber-700 flex-shrink-0" aria-label="Name needs attention" />}
                    <span className="text-[11px] font-black text-[#0a2a6b] bg-[#dbe7fb] rounded-full px-2 py-0.5 flex-shrink-0">
                      {t.itemKeys.length} {t.itemKeys.length === 1 ? 'item' : 'items'}
                    </span>
                  </button>

                  {isOpen && (
                    <div className="border-t border-gray-100 px-3 pb-3 pt-2.5 pl-9 space-y-2">
                      {!isCourse && (
                        <div>
                          <label className="flex items-center gap-2 text-xs font-bold text-gray-700">
                            Tab name
                            <input
                              type="text"
                              value={t.name}
                              onChange={(e) => {
                                const v = e.target.value
                                setTabs((prev) => prev.map((x) => (x.id === t.id ? { ...x, name: v } : x)))
                                setEdited(true)
                              }}
                              aria-invalid={!!problem?.blocking}
                              aria-describedby={problem ? `${t.id}-problem` : undefined}
                              className="flex-1 min-w-0 border-2 border-gray-500 rounded-lg px-2.5 py-1.5 text-[13px] font-normal focus:outline-none focus:border-[#0033a0] focus:ring-2 focus:ring-blue-200"
                            />
                          </label>
                          {problem && (
                            <p id={`${t.id}-problem`} className={`text-xs mt-1 ${problem.blocking ? 'text-red-700' : 'text-amber-800'}`}>
                              {problem.text}
                            </p>
                          )}
                        </div>
                      )}
                      <ul className="space-y-0.5">
                        {t.itemKeys.map((key) => {
                          const item = itemsByKey.get(key)
                          const targets = tabs.filter((x) => x.kind === t.kind && x.id !== t.id)
                          return (
                            <li key={key} className="flex items-center gap-2.5 py-1 text-[13px]">
                              <span className="flex-1 min-w-0">{item?.label ?? key}</span>
                              {!isCourse && (
                                <label className="flex-shrink-0">
                                  <span className="sr-only">Move {item?.label ?? key} to</span>
                                  <select
                                    value=""
                                    onChange={(e) => move(key, e.target.value)}
                                    className="text-xs border border-gray-500 rounded-md px-1.5 py-1 bg-white text-gray-800 max-w-[230px]"
                                  >
                                    <option value="">Move to…</option>
                                    {targets.map((x) => (
                                      <option key={x.id} value={x.id}>
                                        {x.name || 'Untitled'} ({x.itemKeys.length})
                                      </option>
                                    ))}
                                    {t.itemKeys.length > 1 && <option value="own">Its own tab</option>}
                                    <option value="new">New tab…</option>
                                  </select>
                                </label>
                              )}
                            </li>
                          )
                        })}
                      </ul>
                    </div>
                  )}
                </div>
              )
            })}
          </div>

          {shownNear.length > 0 && (
            <div className="mt-4">
              <h5 className="text-[13.5px] font-black text-gray-900">Near matches</h5>
              <p className="text-xs text-gray-600 mt-0.5">
                These items differ from a shared tab by one or two settings, so they were kept separate. If you add one, the
                rows that differ list each item’s value.
              </p>
              <div className="mt-2 space-y-2">
                {shownNear.map((n) => {
                  const item = itemsByKey.get(n.itemKey)
                  const target = tabs.find((t) => t.id === n.tabId)
                  const joined = !!target?.itemKeys.includes(n.itemKey)
                  return (
                    <div key={n.itemKey} className="rounded-xl border border-gray-200 p-3 space-y-2">
                      <p className="text-[13px]">
                        <span className="font-black">{item?.label ?? n.itemKey}</span>{' '}
                        <span className="text-gray-600">is like</span>{' '}
                        <span className="font-bold">{target?.name ?? 'a shared tab'}</span>{' '}
                        <span className="text-gray-600">except:</span>
                      </p>
                      <ul className="rounded-lg bg-gray-50 px-3 py-2 text-xs space-y-0.5">
                        {n.diffs.map((d) => (
                          <li key={d.label}>
                            <span className="font-bold">{d.label}</span>: this item {d.here}; the tab {d.there}
                          </li>
                        ))}
                      </ul>
                      {target && (
                        <label className="flex items-center gap-2 text-xs font-bold text-gray-700">
                          Put in
                          <select
                            value={joined ? 'join' : 'own'}
                            onChange={(e) => {
                              if (e.target.value === 'join' && !joined) move(n.itemKey, target.id)
                              if (e.target.value === 'own' && joined) move(n.itemKey, 'own')
                            }}
                            className="text-[12.5px] font-normal border border-gray-500 rounded-md px-1.5 py-1 bg-white text-gray-800"
                          >
                            <option value="own">Its own tab (recommended)</option>
                            <option value="join">Add to {target.name || 'the shared tab'}</option>
                          </select>
                        </label>
                      )}
                    </div>
                  )
                })}
              </div>
            </div>
          )}
          </div>
          )}

          <div className="mt-4 flex gap-2">
            <button
              onClick={() => {
                if (!blocked) void build()
              }}
              aria-disabled={blocked}
              aria-describedby={blocked ? 'comprehensive-blocked' : undefined}
              className={`flex-1 rounded-xl font-black text-[13px] py-2.5 transition ${
                blocked ? 'bg-gray-200 text-gray-700 cursor-not-allowed' : 'bg-[#0033a0] hover:bg-[#002d8f] text-white'
              }`}
            >
              Build 4 linked Google files ({tabs.length} settings tabs)
            </button>
            <button
              onClick={() => {
                setPhase('idle')
                setPlanId(null)
              }}
              className="flex-shrink-0 px-4 rounded-xl border border-gray-600 text-gray-800 font-bold text-[13px] hover:bg-gray-50 transition"
            >
              Cancel
            </button>
          </div>
          {blocked && (
            <p id="comprehensive-blocked" className="text-xs text-red-700 mt-2">
              Fix the tab names marked under Advanced before building.
            </p>
          )}
        </div>
      ) : (
        <>
          <div className="flex gap-[2px] mt-3.5">
            <button
              onClick={() => void start()}
              aria-disabled={nothingSelected || !googleReady}
              aria-describedby={!googleReady ? 'comprehensive-google' : nothingSelected ? 'comprehensive-nothing' : undefined}
              className={`flex-1 rounded-l-xl font-black text-[13px] py-2.5 flex items-center justify-center gap-2 transition ${
                nothingSelected || !googleReady
                  ? 'bg-gray-200 text-gray-700 cursor-not-allowed'
                  : 'bg-[#0033a0] hover:bg-[#002d8f] text-white'
              }`}
            >
              <Download className="w-4 h-4" aria-hidden="true" />
              {nothingSelected
                ? 'Nothing selected'
                : isSubset
                  ? 'Start linked extraction of selected items'
                  : 'Start linked extraction'}
            </button>
            <button
              onClick={() => void openPicker()}
              aria-label="Choose specific items"
              aria-expanded={pickerOpen}
              aria-controls="comprehensive-item-picker"
              className="rounded-r-xl bg-[#0033a0] hover:bg-[#002d8f] text-white px-3 border-l border-white/25 transition"
            >
              <ChevronDown className={`w-4 h-4 transition-transform ${pickerOpen ? 'rotate-180' : ''}`} aria-hidden="true" />
            </button>
          </div>
          {nothingSelected && (
            <p id="comprehensive-nothing" className="text-xs text-gray-700 mt-2 text-center">
              Select at least one item below to extract.
            </p>
          )}

          <p className="text-xs text-gray-700 mt-2">
            {isSubset ? (
              <>
                <span className="font-bold tabular-nums">
                  {selected.size} of {courseItems.length + looseChosen} items selected.
                </span>{' '}
                Each file will say it holds selected items only.{' '}
              </>
            ) : (
              <span className="font-bold">Whole course. </span>
            )}
            <button
              onClick={() => void openPicker()}
              aria-expanded={pickerOpen}
              aria-controls="comprehensive-item-picker"
              className="font-bold text-blue-700 underline hover:text-blue-900 rounded focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0033a0]"
            >
              {pickerOpen ? 'Hide the item list' : isSubset ? 'Change the selection' : 'Choose specific items'}
            </button>
          </p>

          <p id="comprehensive-google" className="text-xs text-gray-600 mt-2">
            {googleReady
              ? 'Google only: the links between the files need Google addresses, so this tool has no local-copy option.'
              : 'Sign in to Google under Initial setup to use this tool. It makes Google files only, because the links between them need Google addresses.'}
          </p>

          <div id="comprehensive-item-picker" hidden={!pickerOpen} className="mt-2.5 border border-gray-200 rounded-xl p-3 bg-white">
            <div className={`text-xs text-gray-600 items-center gap-2 ${loadingItems ? 'flex' : 'sr-only'}`} role="status">
              {loadingItems && (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" /> Loading…
                </>
              )}
            </div>
            {itemsError && (
              <div className="text-xs text-red-700">
                <ErrorText message={itemsError} />
              </div>
            )}
            {items && (
              <>
                <div className="flex items-center justify-between mb-1.5">
                  <span id="comprehensive-picker-label" className="text-[10px] font-black uppercase tracking-wide text-gray-600">
                    Choose items
                  </span>
                  <span role="status" className="text-[11px] text-gray-600 tabular-nums ml-auto mr-2">
                    {selected.size} of {items.length} selected
                  </span>
                  <button
                    onClick={() => void loadItems()}
                    title="Load the list again after changing the course in Canvas. Your ticks are reset."
                    className="text-xs font-bold text-blue-700 underline hover:text-blue-900 rounded mr-2 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0033a0]"
                  >
                    Reload list
                  </button>
                  <button
                    onClick={() => setSelected(selected.size === items.length ? new Set() : new Set(items.map((i) => i.id)))}
                    className="text-xs font-bold text-blue-700 underline hover:text-blue-900 rounded focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0033a0]"
                  >
                    {selected.size === items.length ? 'Deselect all' : 'Select all'}
                  </button>
                </div>
                <p className="text-[11.5px] text-gray-600 mb-1.5">
                  Only the settings tables, quizzes and rubrics that belong to the items you choose are made. Course
                  Settings is always included. If you leave items out, each file says at the top that it holds selected
                  items only.
                </p>
                <div role="group" aria-labelledby="comprehensive-picker-label" className="max-h-64 overflow-y-auto">
                  {grouped.map(([group, rows]) => (
                    <div key={group || 'none'}>
                      {group && (
                        <div className="sticky top-0 z-10 mt-2 mb-0.5 rounded-md bg-[#dbe7fb] px-2.5 py-1.5 text-[12px] font-black uppercase tracking-wider text-[#0a2a6b]">
                          {group}
                        </div>
                      )}
                      {group && rows.length > 1 && (
                        <ModuleSelectRow
                          moduleName={group}
                          noun={group === LOOSE_GROUP ? 'group' : 'module'}
                          ids={rows.map((r) => r.id)}
                          selected={selected}
                          onChange={(on) => setSelected((prev) => withGroup(prev, rows.map((r) => r.id), on))}
                        />
                      )}
                      {rows.map((row) => (
                        <label key={row.id} className="flex items-center gap-2 py-1 px-1 rounded-lg hover:bg-gray-50 text-[13px] cursor-pointer">
                          <input
                            type="checkbox"
                            checked={selected.has(row.id)}
                            onChange={(e) =>
                              setSelected((prev) => {
                                const next = new Set(prev)
                                if (e.target.checked) next.add(row.id)
                                else next.delete(row.id)
                                return next
                              })
                            }
                            className="w-3.5 h-3.5 accent-[#0033a0]"
                          />
                          <span className="truncate">{row.label}</span>
                        </label>
                      ))}
                    </div>
                  ))}
                </div>
                <button
                  onClick={() => setPickerOpen(false)}
                  className="w-full mt-2.5 py-2 rounded-lg font-black text-xs border-2 border-[#0033a0] text-[#0033a0] hover:bg-blue-50 transition"
                >
                  Done choosing
                </button>
              </>
            )}
          </div>
        </>
      )}

      <div ref={resultRef} tabIndex={-1} className="rounded-xl focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0033a0] focus-visible:ring-offset-2">
        {phase === 'success' && (
          <div className="mt-2.5 flex items-start gap-2.5 p-3 bg-green-50 border border-green-200 rounded-xl text-[12.5px] text-green-800">
            <CheckCircle2 className="w-4 h-4 mt-0.5 flex-shrink-0 text-green-600" aria-hidden="true" />
            <div className="flex-1 min-w-0">
              <p className="font-black">Linked extraction done</p>
              <p className="text-gray-700 mt-0.5 break-words">
                <ErrorText message={message} />
              </p>
              {links && (
                <ul className="mt-2.5 space-y-1.5">
                  {[
                    { name: 'Course content (Google Doc)', url: links.content, color: '#EA4335' },
                    { name: 'Settings tables (Google Sheet)', url: links.settings, color: '#34A853' },
                    ...(links.quizzes ? [{ name: 'Quiz questions (Google Doc)', url: links.quizzes, color: '#FBBC05' }] : []),
                    ...(links.rubrics ? [{ name: 'Rubrics (Google Doc)', url: links.rubrics, color: '#4285F4' }] : []),
                  ].map((f) => (
                    <li key={f.name} className="flex items-center gap-2.5 bg-white border border-gray-200 rounded-lg px-2.5 py-2">
                      <span className="w-3 h-[15px] rounded-sm flex-shrink-0" style={{ background: f.color }} aria-hidden="true" />
                      <span className="flex-1 min-w-0 font-bold text-gray-900">{f.name}</span>
                      <button
                        onClick={() => window.open(f.url, '_blank')}
                        className="inline-flex items-center gap-1.5 text-xs font-black text-blue-700 border border-blue-200 rounded-lg px-2.5 py-1.5 hover:bg-blue-50 transition"
                      >
                        <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" /> Open<span className="sr-only"> {f.name}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              <button
                onClick={() => setPhase('idle')}
                className="mt-2.5 text-xs font-bold text-gray-700 underline underline-offset-2 hover:text-gray-900"
              >
                Run again
              </button>
            </div>
          </div>
        )}
        {phase === 'cancelled' && (
          <div className="mt-2.5 flex items-start gap-2.5 p-3 bg-gray-50 border border-gray-200 rounded-xl text-[12.5px] text-gray-800">
            <Square className="w-4 h-4 mt-0.5 flex-shrink-0 text-gray-600" aria-hidden="true" />
            <div>
              <p className="font-black">Linked extraction stopped</p>
              <p className="text-gray-700 mt-0.5">{message}</p>
            </div>
          </div>
        )}
        {phase === 'error' && (
          <div className="mt-2.5 flex items-start gap-2.5 p-3 bg-red-50 border border-red-200 rounded-xl text-[12.5px] text-red-800">
            <AlertCircle className="w-4 h-4 mt-0.5 flex-shrink-0 text-red-600" aria-hidden="true" />
            <div className="flex-1 min-w-0">
              <p className="font-black">Linked extraction failed</p>
              <p className="text-gray-700 mt-0.5 break-words">
                <ErrorText message={message} />
              </p>
            </div>
          </div>
        )}
      </div>
    </section>
  )
}
