import type { IpcMainInvokeEvent } from 'electron'
import { CanvasApiError, MSG_BAD_COURSE_URL, canvasUnreachableMessage, whatIsAsked } from './canvasMessages'
import { createWriteStream, renameSync, rmSync } from 'fs'
import { Readable } from 'stream'
import { pipeline } from 'stream/promises'
import {
  parseCourseUrl,
  CourseRef,
  CancelToken,
  ProgressReporter,
  throwIfCancelled,
  beginJob,
  endJob,
  isCancellation,
} from './canvasUtils'
import { makeProgressReporter } from './canvasExport'
import { consumeSavePath } from './savePaths'

/**
 * Exports a whole Canvas course as a Common Cartridge (.imscc) file, using Canvas's own export.
 *
 * Unlike every other tool in this app this one WRITES to Canvas, in exactly one way: it asks
 * Canvas to start an export, which adds an entry to the course's export history. Nothing in the
 * course is created, changed or deleted. That single POST lives in this file and nowhere else, so
 * the tools that only read can keep being checked for never sending anything but a GET.
 *
 * Canvas builds the file itself and can take several minutes for a large course, so the work is:
 * ask for the export, wait for it, then download the finished file.
 */

export interface ImsccArgs {
  courseUrl: string
  token: string
  /** A path the save dialog issued. */
  savePath: string
  jobId?: string
}

interface CanvasExportRecord {
  id: number
  workflow_state: 'created' | 'exporting' | 'exported' | 'failed' | string
  progress_url?: string | null
  attachment?: { url?: string | null } | null
}

const REQUEST_TIMEOUT_MS = 30_000
/** Canvas can take a long while on a big course; past this the export is treated as stuck. */
const MAX_WAIT_MS = 45 * 60_000

export const MSG_EXPORT_FAILED =
  'Canvas could not build the export. Try again in a few minutes. If it keeps happening, tell the person who supports this app.'
export const MSG_EXPORT_TIMEOUT =
  'Canvas is taking too long to build the export, so the app stopped waiting. Canvas may still finish it: check the course’s export history in Canvas, or try again later.'

/** Same-origin check, so the token is never sent to an address Canvas merely handed back. */
function sameOrigin(candidate: string, base: string): boolean {
  try {
    return new URL(candidate).origin === new URL(base).origin
  } catch {
    return false
  }
}

async function canvasRequest(url: string, ref: CourseRef, init?: { method: 'POST'; body: string }): Promise<unknown> {
  let res: Response
  try {
    res = await fetch(url, {
      ...init,
      headers: {
        Authorization: `Bearer ${ref.token}`,
        Accept: 'application/json',
        ...(init ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}),
      },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    })
  } catch (err) {
    throw new Error(canvasUnreachableMessage(err instanceof Error ? err.message : String(err)))
  }
  if (!res.ok) {
    const body = await res.text().catch(() => '')
    let detail = body.trim().slice(0, 200)
    try {
      detail = (JSON.parse(body) as { errors?: Array<{ message?: string }> }).errors?.[0]?.message ?? detail
    } catch {
      /* not JSON: keep the raw text */
    }
    throw new CanvasApiError(res.status, detail, whatIsAsked(url))
  }
  return res.json()
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

export interface WaitOptions {
  intervalMs?: number
  maxWaitMs?: number
}

/** Starts the export and waits until Canvas says it is finished. Returns where to download it. */
export async function requestAndWait(
  ref: CourseRef,
  cancel: CancelToken | null,
  report: ProgressReporter | null,
  { intervalMs = 3000, maxWaitMs = MAX_WAIT_MS }: WaitOptions = {},
): Promise<string> {
  const api = `${ref.baseUrl}/api/v1/courses/${ref.courseId}/content_exports`
  // The only write this app makes to Canvas. skip_notifications stops Canvas emailing the person
  // when the export finishes: they are watching it finish here.
  const started = (await canvasRequest(api, ref, {
    method: 'POST',
    body: 'export_type=common_cartridge&skip_notifications=true',
  })) as CanvasExportRecord
  report?.(0, 100)

  const startedAt = Date.now()
  let record = started
  for (;;) {
    throwIfCancelled(cancel)
    if (record.workflow_state === 'failed') throw new Error(MSG_EXPORT_FAILED)
    if (record.workflow_state === 'exported') {
      const url = record.attachment?.url
      if (!url) throw new Error(MSG_EXPORT_FAILED)
      return url
    }
    if (Date.now() - startedAt > maxWaitMs) throw new Error(MSG_EXPORT_TIMEOUT)
    await sleep(intervalMs)
    throwIfCancelled(cancel)
    record = (await canvasRequest(`${api}/${started.id}`, ref)) as CanvasExportRecord
    if (record.progress_url && sameOrigin(record.progress_url, ref.baseUrl)) {
      try {
        const p = (await canvasRequest(record.progress_url, ref)) as { completion?: number }
        if (typeof p.completion === 'number') report?.(Math.min(99, Math.round(p.completion)), 100)
      } catch {
        // The percentage is a nicety; the state above is what decides.
      }
    }
  }
}

/**
 * Downloads the finished file to `savePath`. The address is signed by Canvas and may sit on
 * another host, so the token is not sent with it.
 */
export async function downloadTo(url: string, savePath: string, cancel: CancelToken | null): Promise<void> {
  if (!/^https:\/\//i.test(url)) throw new Error(MSG_EXPORT_FAILED)
  let res: Response
  try {
    res = await fetch(url)
  } catch {
    throw new Error('Could not download the export from Canvas. Check your network and try again.')
  }
  if (!res.ok || !res.body) throw new Error(`Could not download the export from Canvas (error ${res.status}). Try again.`)
  // Written beside the destination and renamed, so a stopped or broken download never leaves a
  // half-written file under the name the person chose.
  const partial = `${savePath}.part`
  try {
    const input = Readable.fromWeb(res.body as never)
    const watcher = setInterval(() => {
      if (cancel?.cancelled) input.destroy()
    }, 250)
    try {
      await pipeline(input, createWriteStream(partial))
    } finally {
      clearInterval(watcher)
    }
    throwIfCancelled(cancel)
    renameSync(partial, savePath)
  } catch (err) {
    rmSync(partial, { force: true })
    if (cancel?.cancelled) throwIfCancelled(cancel)
    throw err
  }
}

export async function handleImsccExport(
  event: IpcMainInvokeEvent,
  args: ImsccArgs,
): Promise<{ ok: boolean; message: string; cancelled?: boolean }> {
  const parsed = parseCourseUrl(args.courseUrl)
  if (!parsed) {
    return {
      ok: false,
      message:
        MSG_BAD_COURSE_URL,
    }
  }
  const savePath = consumeSavePath(args.savePath)
  const cancel = beginJob(args.jobId)
  const ref: CourseRef = { ...parsed, token: args.token, cancel }
  try {
    const report = makeProgressReporter(event, args.jobId)
    const url = await requestAndWait(ref, cancel, report)
    report?.(100, 100)
    await downloadTo(url, savePath, cancel)
    return { ok: true, message: 'Saved the course as a Common Cartridge file.' }
  } catch (err) {
    if (isCancellation(err)) {
      return {
        ok: false,
        cancelled: true,
        message: 'Stopped. Canvas may still finish building the export; it will appear in the course’s export history.',
      }
    }
    throw err
  } finally {
    endJob(args.jobId)
  }
}
