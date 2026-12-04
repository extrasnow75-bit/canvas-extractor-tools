import React, { useEffect, useRef, useState } from 'react'
import { Archive, Loader2, CheckCircle2, AlertCircle, Square } from 'lucide-react'
import { ErrorText, cleanErrorMessage } from './ErrorText'
import { localFileName } from './fileNames'

interface Props {
  label: string
  description: string
  icon: React.ReactNode
  tileBg: string
  courseUrl: string
  courseCode: string | null
  courseName: string | null
  token: string
  /** Reports status upward so the panel can offer "Start again" at the right moments. */
  onStatusChange?(tool: string, status: Status): void
}

type Status = 'idle' | 'running' | 'success' | 'error' | 'cancelled'

const TOOL_ID = 'imscc'

function formatDuration(seconds: number): string {
  const s = Math.max(0, Math.round(seconds))
  if (s < 60) return `${s}s`
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

/**
 * The whole-course export. Canvas builds the file itself, so there is no item picker and no
 * Google Drive route: the file is saved straight to the computer through an ordinary Save dialog.
 * It is the one tool that writes to Canvas (an entry in the course's export history), and the
 * card says so before it starts.
 */
export function ImsccTile({ label, description, icon, tileBg, courseUrl, courseCode, courseName, token, onStatusChange }: Props) {
  const [status, setStatus] = useState<Status>('idle')
  const [message, setMessage] = useState('')
  const [jobId, setJobId] = useState<string | null>(null)
  const [stopping, setStopping] = useState(false)
  const [startedAt, setStartedAt] = useState<number | null>(null)
  const [elapsed, setElapsed] = useState(0)
  const [percent, setPercent] = useState<number | null>(null)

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
      if (data.jobId === jobId && data.total > 0) setPercent(Math.round((data.done / data.total) * 100))
    })
  }, [jobId])

  // A finished result refers to the course it ran against, so it is stale once the URL changes.
  useEffect(() => {
    setStatus((s) => (s === 'running' ? s : 'idle'))
  }, [courseUrl])

  const busy = status === 'running'
  // Canvas reports 0 to 99 while it builds; the app then reports 100 as the download starts.
  const downloading = percent === 100

  async function run() {
    let code = courseCode
    let name = courseName
    if (!code && !name) {
      const res = await window.api.canvas.getCourseName({ courseUrl, token }).catch(() => null)
      if (res?.ok) {
        code = res.code ?? null
        name = res.name ?? null
      }
    }
    const savePath = await window.api.dialog.saveFile({
      defaultName: localFileName('course_export.imscc', code, name),
      ext: 'imscc',
      label: 'Course export file (.imscc cartridge)',
    })
    if (!savePath) return

    const id = crypto.randomUUID()
    setJobId(id)
    setStopping(false)
    setStartedAt(Date.now())
    setElapsed(0)
    setPercent(null)
    setStatus('running')
    setMessage('')
    try {
      const result = await window.api.canvas.exportImscc({ courseUrl, token, savePath, jobId: id })
      if (result.ok) {
        setStatus('success')
        setMessage(result.message)
      } else {
        setStatus(result.cancelled ? 'cancelled' : 'error')
        setMessage(result.message)
      }
    } catch (err) {
      setStatus('error')
      setMessage(err instanceof Error ? err.message : 'The export failed.')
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

  const phase = downloading ? 'Downloading…' : 'Canvas is preparing your export…'
  const announcement =
    status === 'running'
      ? stopping
        ? `Stopping ${label}…`
        : `${label} started. Focus is on the Stop button.`
      : status === 'cancelled'
        ? `${label} stopped. ${message}`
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
          CANVAS FILE
        </span>
      </div>

      {busy ? (
        <>
          <div className="flex gap-2 mt-3.5">
            <div className="flex-1 rounded-xl bg-[#4f68a4] text-white font-black text-[13px] py-2.5 flex items-center justify-center gap-2">
              <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
              {stopping ? 'Stopping…' : phase}
            </div>
            {/* aria-disabled rather than disabled, so the focus just moved here is not dropped. */}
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
          {percent !== null && (
            <div
              role="progressbar"
              aria-label={`${label} progress`}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={percent}
              className="mt-2 h-1.5 bg-gray-100 rounded-full overflow-hidden"
            >
              <div className="h-full bg-[#0033a0] transition-all duration-300" style={{ width: `${percent}%` }} />
            </div>
          )}
          <p className="mt-1.5 text-right text-[11px] text-gray-600 tabular-nums">{formatDuration(elapsed)} elapsed</p>
        </>
      ) : (
        <>
          <button
            onClick={() => void run()}
            className="w-full mt-3.5 rounded-xl bg-[#0033a0] hover:bg-[#002d8f] text-white font-black text-[13px] py-2.5 flex items-center justify-center gap-2 transition"
          >
            <Archive className="w-4 h-4" aria-hidden="true" />
            Export course file
          </button>
          <p className="text-xs text-gray-600 mt-2">
            Canvas will build the file, which can take a few minutes for a large course. This adds an entry to the
            course’s export history in Canvas. It changes nothing else.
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
              <p className="text-gray-700 mt-0.5">{message}</p>
            </div>
          </div>
        )}

        {status === 'success' && (
          <div className="mt-2.5 flex items-start gap-2.5 p-3 bg-green-50 border border-green-200 rounded-xl text-[12.5px] text-green-800">
            <CheckCircle2 className="w-4 h-4 mt-0.5 flex-shrink-0 text-green-600" aria-hidden="true" />
            <div className="flex-1 min-w-0">
              <p className="font-black">{label} done</p>
              <p className="text-gray-700 mt-0.5">{message}</p>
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
