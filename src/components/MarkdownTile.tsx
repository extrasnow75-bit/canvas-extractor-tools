import React, { useEffect, useRef, useState } from 'react'
import { FolderDown, ChevronDown, Loader2, CheckCircle2, AlertCircle, FolderOpen, Square } from 'lucide-react'
import { ErrorText, cleanErrorMessage } from './ErrorText'

interface Props {
  label: string
  description: string
  icon: React.ReactNode
  tileBg: string
  courseUrl: string
  token: string
  /** Reports status upward so the panel can offer "Start again" at the right moments. */
  onStatusChange?(tool: string, status: Status): void
}

type Status = 'idle' | 'running' | 'success' | 'error' | 'cancelled'

const TOOL_ID = 'markdown'

function formatDuration(seconds: number): string {
  const s = Math.max(0, Math.round(seconds))
  if (s < 60) return `${s}s`
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

/**
 * The folder-of-markdown extraction. Separate from ToolTile because everything ToolTile is
 * built around (Google Drive, a single saved file, the item picker, the local-save notice)
 * does not apply: this tool writes a new folder on disk, chosen with a folder picker.
 */
export function MarkdownTile({ label, description, icon, tileBg, courseUrl, token, onStatusChange }: Props) {
  const [status, setStatus] = useState<Status>('idle')
  const [message, setMessage] = useState('')
  const [folderPath, setFolderPath] = useState<string | null>(null)
  const [openFailed, setOpenFailed] = useState(false)
  const [jobId, setJobId] = useState<string | null>(null)
  const [stopping, setStopping] = useState(false)
  const [startedAt, setStartedAt] = useState<number | null>(null)
  const [elapsed, setElapsed] = useState(0)
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null)

  // Which modules to export. Null until the list has been loaded, which means the whole course.
  const [chooseOpen, setChooseOpen] = useState(false)
  const [modules, setModules] = useState<Array<{ id: string; name: string; itemCount: number }> | null>(null)
  // The course the module list is being loaded for. A list that arrives after the course changed
  // belongs to the previous course, and is dropped rather than shown for the new one.
  const listCourse = useRef(courseUrl)
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [modulesLoading, setModulesLoading] = useState(false)
  const [modulesError, setModulesError] = useState<string | null>(null)

  useEffect(() => {
    onStatusChange?.(TOOL_ID, status)
  }, [status, onStatusChange])

  useEffect(() => {
    if (startedAt === null) return
    setElapsed((Date.now() - startedAt) / 1000)
    const t = setInterval(() => setElapsed((Date.now() - startedAt) / 1000), 1000)
    return () => clearInterval(t)
  }, [startedAt])

  useEffect(() => {
    if (!jobId) return
    return window.api.canvas.onExportProgress((data) => {
      if (data.jobId === jobId) setProgress({ done: data.done, total: data.total })
    })
  }, [jobId])

  // A finished result refers to the course it ran against, so it is stale once the URL changes.
  useEffect(() => {
    listCourse.current = courseUrl
    setStatus((s) => (s === 'running' ? s : 'idle'))
    // A module list belongs to one course.
    setModules(null)
    setModulesLoading(false)
    setSelected(new Set())
    setChooseOpen(false)
    setModulesError(null)
  }, [courseUrl])

  const busy = status === 'running'
  const remaining =
    progress && progress.done >= 2 && progress.total > progress.done && elapsed > 0
      ? (elapsed / progress.done) * (progress.total - progress.done)
      : null

  const everyModule = modules !== null && selected.size === modules.length
  /** Undefined means the whole course; a list means only those modules. */
  const moduleIds = modules !== null && !everyModule ? [...selected] : undefined
  const nothingChosen = modules !== null && selected.size === 0

  async function toggleChoose() {
    const next = !chooseOpen
    setChooseOpen(next)
    if (!next || modules !== null || modulesLoading) return
    await loadModules()
  }

  /** Load the course's modules, or load them again after the course was changed in Canvas. */
  async function loadModules() {
    const forCourse = courseUrl
    setModulesLoading(true)
    setModulesError(null)
    try {
      const res = await window.api.canvas.listModules({ courseUrl: forCourse, token })
      if (listCourse.current !== forCourse) return
      if (res.ok) {
        setModules(res.modules)
        setSelected(new Set(res.modules.map((m) => m.id)))
      } else setModulesError(res.message)
    } catch (err) {
      if (listCourse.current !== forCourse) return
      setModulesError(err instanceof Error ? err.message : 'Could not load the modules.')
    } finally {
      if (listCourse.current === forCourse) setModulesLoading(false)
    }
  }

  async function run() {
    if (nothingChosen) return
    const chosen = await window.api.dialog.chooseFolder({
      title: 'Choose where to put the course folder',
    })
    if (!chosen) return

    const id = crypto.randomUUID()
    setJobId(id)
    setStopping(false)
    setStartedAt(Date.now())
    setElapsed(0)
    setProgress(null)
    setStatus('running')
    setMessage('')
    setFolderPath(null)
    setOpenFailed(false)
    try {
      const result = await window.api.canvas.exportMarkdown({
        courseUrl,
        token,
        folderPath: chosen,
        moduleIds,
        jobId: id,
      })
      if (result.ok) {
        setStatus('success')
        setMessage(result.message)
        setFolderPath(result.folderPath ?? null)
      } else {
        setStatus(result.cancelled ? 'cancelled' : 'error')
        setMessage(result.cancelled ? '' : result.message)
      }
    } catch (err) {
      setStatus('error')
      setMessage(err instanceof Error ? err.message : 'Extraction failed.')
    } finally {
      setJobId(null)
      setStopping(false)
      setStartedAt(null)
    }
  }

  async function stop() {
    if (!jobId) return
    setStopping(true)
    await window.api.canvas.cancelExport(jobId)
  }

  async function openFolder() {
    if (!folderPath) return
    const ok = await window.api.app.showExportedFolder(folderPath).catch(() => false)
    setOpenFailed(!ok)
  }

  // Same focus handling as the other tiles: to Stop when a run starts, to the result when it ends.
  const resultRef = useRef<HTMLDivElement>(null)
  const stopRef = useRef<HTMLButtonElement>(null)
  const prevStatus = useRef<Status>('idle')
  useEffect(() => {
    const was = prevStatus.current
    prevStatus.current = status
    if (status === 'running') {
      if (was !== 'running') stopRef.current?.focus()
    } else if (was === 'running') {
      resultRef.current?.focus()
    }
  }, [status])

  const announcement =
    status === 'running'
      ? stopping
        ? `Stopping ${label}…`
        : `${label} started. Focus is on the Stop button.`
      : status === 'cancelled'
        ? `${label} stopped. Nothing was saved.`
        : status === 'success'
          ? `${label} done. ${message}`
          : status === 'error'
            ? `${label} failed. ${cleanErrorMessage(message)}`
            : ''

  return (
    <section
      aria-labelledby={`${TOOL_ID}-tile-heading`}
      className="bg-white border border-gray-200 rounded-2xl p-4 hover:border-gray-300 hover:shadow-sm transition"
    >
      <div className="flex items-center gap-3">
        <div
          className="w-[42px] h-[42px] rounded-xl flex items-center justify-center flex-shrink-0 text-white"
          style={{ background: tileBg }}
        >
          {icon}
        </div>
        <div className="flex-1 min-w-0">
          <h3 id={`${TOOL_ID}-tile-heading`} className="font-black text-[14.5px] text-gray-900">
            {label}
          </h3>
          <p className="text-xs text-gray-600 mt-0.5">{description}</p>
        </div>
        <span className="text-[10px] font-black tracking-wide px-2.5 py-1 rounded-full bg-gray-100 text-gray-600 flex-shrink-0">
          MARKDOWN FOLDER
        </span>
      </div>

      {busy ? (
        <>
          <div className="flex gap-2 mt-3.5">
            <div className="flex-1 rounded-xl bg-[#4f68a4] text-white font-black text-[13px] py-2.5 flex items-center justify-center gap-2">
              <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
              {stopping ? 'Stopping…' : 'Extracting…'}
            </div>
            {/* aria-disabled rather than disabled, for the same reason as in ToolTile: focus was
                just moved here, and a truly disabled button would drop it to <body>. */}
            <button
              ref={stopRef}
              onClick={() => {
                if (!stopping) void stop()
              }}
              aria-disabled={stopping}
              className={`flex-shrink-0 px-4 rounded-xl border-2 font-black text-[13px] transition flex items-center gap-1.5 ${
                stopping
                  ? 'border-gray-400 text-gray-600 cursor-not-allowed'
                  : 'border-red-500 text-red-600 hover:bg-red-50'
              }`}
            >
              <Square className="w-3.5 h-3.5 fill-current" aria-hidden="true" />
              Stop
            </button>
          </div>
          {progress && progress.total > 0 && (
            <div
              role="progressbar"
              aria-label={`${label} progress`}
              aria-valuemin={0}
              aria-valuemax={progress.total}
              aria-valuenow={progress.done}
              aria-valuetext={`${progress.done} of ${progress.total} steps`}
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
              {progress && progress.total > 0
                ? `${progress.done} of ${progress.total} steps`
                : 'Preparing…'}
            </span>
            <span>
              {formatDuration(elapsed)} elapsed
              {remaining !== null && ` · about ${formatDuration(remaining)} left`}
            </span>
          </div>
        </>
      ) : (
        <>
          {/* The same split button as the other cards: the main button extracts, and the caret opens
              the list of modules to choose from. */}
          <div className="flex mt-3.5">
            <button
              onClick={() => void run()}
              aria-disabled={nothingChosen}
              aria-describedby={nothingChosen ? `${TOOL_ID}-none` : undefined}
              className={`flex-1 rounded-l-xl font-black text-[13px] py-2.5 flex items-center justify-center gap-2 transition ${
                nothingChosen ? 'bg-gray-200 text-gray-700 cursor-not-allowed' : 'bg-[#0033a0] text-white hover:bg-[#002d8f]'
              }`}
            >
              <FolderDown className="w-4 h-4" aria-hidden="true" />
              {moduleIds ? `Choose a folder and extract ${moduleIds.length} module${moduleIds.length === 1 ? '' : 's'}` : 'Choose a folder and extract'}
            </button>
            <button
              onClick={() => void toggleChoose()}
              aria-label="Choose which modules to export"
              aria-expanded={chooseOpen}
              aria-controls={`${TOOL_ID}-module-picker`}
              className="rounded-r-xl bg-[#0033a0] hover:bg-[#002d8f] text-white px-3 border-l border-white/25 transition"
            >
              <ChevronDown className={`w-4 h-4 transition-transform ${chooseOpen ? 'rotate-180' : ''}`} aria-hidden="true" />
            </button>
          </div>
          {nothingChosen && (
            <p id={`${TOOL_ID}-none`} className="text-xs text-gray-700 mt-2 text-center">
              Select at least one module.
            </p>
          )}
          <div id={`${TOOL_ID}-module-picker`} hidden={!chooseOpen} className="mt-2.5 border border-gray-200 rounded-xl p-3 bg-white">
            <p role="status" className={`text-xs text-gray-600 items-center gap-2 ${modulesLoading ? 'flex' : 'sr-only'}`}>
              {modulesLoading && (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" /> Loading…
                </>
              )}
            </p>
            <p role="alert" className={modulesError ? 'text-xs text-red-700' : 'sr-only'}>
              {modulesError}
            </p>
            {modules !== null && (
              <>
                <div className="flex items-center justify-between mb-1.5">
                  <span id={`${TOOL_ID}-picker-label`} className="text-[10px] font-black uppercase tracking-wide text-gray-600">
                    Choose modules to export
                  </span>
                  <span role="status" className="text-[11px] text-gray-600 tabular-nums ml-auto mr-2">
                    {selected.size} of {modules.length} selected
                  </span>
                  <button
                    onClick={() => void loadModules()}
                    disabled={modulesLoading}
                    aria-describedby={`${TOOL_ID}-refresh-note`}
                    className="text-xs font-bold text-blue-600 underline hover:text-blue-800 disabled:text-gray-500 disabled:no-underline rounded mr-2 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0033a0]"
                  >
                    Refresh from Canvas
                  </button>
                  <button
                    onClick={() => setSelected(everyModule ? new Set() : new Set(modules.map((m) => m.id)))}
                    className="text-xs font-bold text-blue-600 underline hover:text-blue-800 rounded focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0033a0]"
                  >
                    {everyModule ? 'Clear all' : 'Select all'}
                  </button>
                </div>
                <p id={`${TOOL_ID}-refresh-note`} className="text-[11px] text-gray-600 mb-1">
                  “Refresh from Canvas” loads the list again from Canvas and resets your ticks.
                </p>
                <p className="text-xs text-gray-600 mb-1.5">
                  Only the chosen modules and what they hold are written. The syllabus is always written. Links to anything left out keep their Canvas addresses.
                </p>
                <div role="group" aria-labelledby={`${TOOL_ID}-picker-label`} className="max-h-52 overflow-y-auto">
                  {modules.map((m) => (
                    <label key={m.id} className="flex items-center gap-2 py-1 px-1 rounded-lg hover:bg-gray-50 text-[13px] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={selected.has(m.id)}
                        onChange={(e) =>
                          setSelected((prev) => {
                            const next = new Set(prev)
                            if (e.target.checked) next.add(m.id)
                            else next.delete(m.id)
                            return next
                          })
                        }
                        className="w-3.5 h-3.5 accent-[#0033a0]"
                      />
                      <span className="min-w-0 break-words">
                        {m.name} <span className="text-gray-600">({m.itemCount} item{m.itemCount === 1 ? '' : 's'})</span>
                      </span>
                    </label>
                  ))}
                  {modules.length === 0 && <p className="text-xs text-gray-700 py-1">This course has no modules.</p>}
                </div>
              </>
            )}
          </div>
          <p className="text-xs text-gray-600 mt-2">
            Makes a new folder inside the one you choose. Nothing is changed in Canvas, and an
            existing folder is never overwritten.
          </p>
        </>
      )}

      <div role="status" aria-live="polite" className="sr-only">
        {announcement}
      </div>

      <div
        ref={resultRef}
        tabIndex={-1}
        className="rounded-xl focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0033a0] focus-visible:ring-offset-2"
      >
        {status === 'cancelled' && (
          <div className="mt-2.5 flex items-start gap-2.5 p-3 bg-gray-50 border border-gray-200 rounded-xl text-[12.5px] text-gray-800">
            <Square className="w-4 h-4 mt-0.5 flex-shrink-0 text-gray-600" aria-hidden="true" />
            <div>
              <p className="font-black">{label} stopped</p>
              <p className="text-gray-700 mt-0.5">Nothing was saved.</p>
            </div>
          </div>
        )}

        {status === 'success' && (
          <div className="mt-2.5 flex items-start gap-2.5 p-3 bg-green-50 border border-green-200 rounded-xl text-[12.5px] text-green-800">
            <CheckCircle2 className="w-4 h-4 mt-0.5 flex-shrink-0 text-green-600" aria-hidden="true" />
            <div className="flex-1 min-w-0">
              <p className="font-black">{label} done</p>
              <p className="text-gray-700 mt-0.5">{message}</p>
              {folderPath && (
                <>
                  <p className="text-gray-700 mt-1 break-all">{folderPath}</p>
                  <button
                    onClick={() => void openFolder()}
                    className="mt-2 inline-flex items-center gap-1.5 text-xs font-black text-blue-700 border border-blue-200 rounded-lg px-2.5 py-1.5 hover:bg-blue-50 transition"
                  >
                    <FolderOpen className="w-3.5 h-3.5" aria-hidden="true" /> Open folder
                  </button>
                  {openFailed && (
                    <p role="alert" className="text-xs text-red-700 mt-1.5">
                      Could not open the folder. It is at the location shown above.
                    </p>
                  )}
                </>
              )}
            </div>
          </div>
        )}

        {status === 'error' && (
          <div className="mt-2.5 flex items-start gap-2.5 p-3 bg-red-50 border border-red-200 rounded-xl text-[12.5px] text-red-800">
            <AlertCircle className="w-4 h-4 mt-0.5 flex-shrink-0 text-red-600" aria-hidden="true" />
            <div className="flex-1 min-w-0">
              <p className="font-black">{label} failed</p>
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
