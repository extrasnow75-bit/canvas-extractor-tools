import { CanvasApiError, canvasUnreachableMessage, whatIsAsked } from './canvasMessages'
import { SUPPORT_CONTACT } from './googleMessages'
export interface CourseRef {
  baseUrl: string
  courseId: string
  token: string
  /**
   * The running extraction's cancel token, if any. It rides along on the ref so that the fetch
   * helpers can abandon a rate-limit backoff the moment Stop is pressed, without every one
   * of their ~25 call sites having to pass it explicitly.
   */
  cancel?: CancelToken | null
  /**
   * For one run that reads the same thing several times (the linked extraction reads the course,
   * its quizzes and its modules in more than one step): each read is made once and shared. Left
   * unset everywhere else, so nothing is ever served from an earlier run.
   */
  memo?: Map<string, Promise<unknown>>
}

/**
 * Share one request per path within a run, when the ref asks for it. Each caller gets its own copy,
 * so one step changing what it was given cannot change what another step sees. A failed request is
 * forgotten, so a retry asks Canvas again.
 */
function remembered<T>(ref: CourseRef, key: string, load: () => Promise<T>): Promise<T> {
  if (!ref.memo) return load()
  let hit = ref.memo.get(key) as Promise<T> | undefined
  if (!hit) {
    hit = load()
    ref.memo.set(key, hit)
    hit.catch(() => ref.memo?.delete(key))
  }
  return hit.then((v) => structuredClone(v))
}

/**
 * Minimal shape of the global `fetch` response we rely on. Annotating explicitly
 * (rather than letting TS infer it) sidesteps a self-referential quirk in
 * @types/node's conditional fetch typings under this project's tsconfig.
 */
interface FetchResponseLike {
  ok: boolean
  status: number
  statusText: string
  json(): Promise<unknown>
  text(): Promise<string>
  headers: { get(name: string): string | null }
}

/** One selectable row in an extraction "choose specific items" picker. */
export interface PickerItem {
  id: string
  label: string
  group?: string
}

/**
 * Cooperative cancellation for long extractions. An extraction is a long sequence of Canvas
 * requests, so it cannot be aborted outright — instead the builders check this flag
 * between items and bail out early when the user presses Stop.
 */
export interface CancelToken {
  cancelled: boolean
  /** Aborted on Stop, so a Canvas request that is still waiting ends at once. */
  abort?: AbortController
}

/**
 * Reports extraction progress so the UI can show elapsed time and a remaining-time estimate.
 * The estimate is derived from measured throughput, so `total` must be known up front.
 */
export type ProgressReporter = (done: number, total: number) => void

export class ExportCancelledError extends Error {
  constructor() {
    super('Extraction cancelled.')
    this.name = 'ExportCancelledError'
  }
}

export function throwIfCancelled(token?: CancelToken | null): void {
  if (token?.cancelled) throw new ExportCancelledError()
}

/** Registry of in-flight extractions, keyed by a renderer-supplied job id. */
const activeJobs = new Map<string, CancelToken>()

export function beginJob(jobId?: string): CancelToken | null {
  if (!jobId) return null
  const token: CancelToken = { cancelled: false, abort: new AbortController() }
  activeJobs.set(jobId, token)
  return token
}

export function endJob(jobId?: string): void {
  if (jobId) activeJobs.delete(jobId)
}

/** Flag a running extraction as cancelled; it stops at its next checkpoint. */
export function cancelJob(jobId: string): boolean {
  const token = activeJobs.get(jobId)
  if (!token) return false
  token.cancelled = true
  token.abort?.abort()
  return true
}

export function isCancellation(err: unknown): boolean {
  return err instanceof ExportCancelledError
}

/**
 * How many Canvas requests an extraction keeps in flight.
 *
 * Canvas meters requests with a leaky bucket rather than a fixed rate, and cost is charged
 * per in-flight request, so concurrency is the dial that decides whether an extraction drains it.
 * Four is deliberately modest: most of the speedup is in escaping the strictly-serial round
 * trip, and pushing higher mainly buys more 403s for `canvasFetch` to sit out.
 */
export const CANVAS_CONCURRENCY = 4

/**
 * Run `worker` for indices 0..count-1 with at most `limit` in flight, returning the results
 * in index order regardless of the order they completed in.
 *
 * On the first failure it stops handing out new work and waits for the already-running
 * workers to settle before rethrowing, so a cancelled or failed extraction never leaves a
 * promise rejecting into nothing.
 */
export async function mapWithConcurrency<T>(
  count: number,
  limit: number,
  worker: (index: number) => Promise<T>,
): Promise<T[]> {
  const results = new Array<T>(count)
  let next = 0
  let failure: unknown = null

  const runners = Array.from({ length: Math.max(1, Math.min(limit, count)) }, async () => {
    for (;;) {
      if (failure !== null) return
      const index = next++
      if (index >= count) return
      try {
        results[index] = await worker(index)
      } catch (err) {
        if (failure === null) failure = err
        return
      }
    }
  })

  await Promise.all(runners)
  if (failure !== null) throw failure
  return results
}

/**
 * Hosts this app is willing to send a Canvas token to.
 *
 * Every Canvas request carries the user's token as a Bearer credential, and this function is
 * the only thing deciding where those requests go. Without a host check, any
 * `https://<anything>/courses/<digits>` parsed happily — so a course link pasted from a
 * phishing message would hand the token to whoever sent it.
 *
 * Canvas cloud instances all sit under instructure.com. If eCampus ever moves to a
 * self-hosted Canvas on a boisestate.edu domain, add it here — this is deliberately a
 * short, explicit list rather than a pattern that tries to guess what "looks like" Canvas.
 */
const ALLOWED_CANVAS_HOSTS = [/(^|\.)instructure\.com$/i]

export function isAllowedCanvasHost(hostname: string): boolean {
  return ALLOWED_CANVAS_HOSTS.some((re) => re.test(hostname))
}

/**
 * Where to check a token when no course URL has been entered yet. Every Boise State course
 * lives here, and the renderer prefills the same host in the course field.
 */
export const DEFAULT_CANVAS_ORIGIN = 'https://boisestatecanvas.instructure.com'

export type TokenState = 'valid' | 'expired' | 'unknown'

/**
 * Asks Canvas whether a token actually works, rather than merely whether one was typed in.
 *
 * Canvas expires personal access tokens on a schedule, so a saved token is not a working
 * token — and a setup panel that reports "Complete" for a dead token sends the user hunting
 * through the wrong part of the app when extractions start failing.
 *
 * Returns 'unknown' for anything that is not a clear yes or a clear no: offline, DNS blocked,
 * Canvas down, rate limited. Those say nothing about the token, and claiming otherwise would
 * mean telling people to regenerate a perfectly good one.
 */
export async function verifyToken(token: string, origin?: string): Promise<TokenState> {
  const base = origin ?? DEFAULT_CANVAS_ORIGIN
  try {
    if (!isAllowedCanvasHost(new URL(base).hostname)) return 'unknown'
    const res = await fetch(`${base}/api/v1/users/self`, {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(8000),
    })
    if (res.ok) return 'valid'
    // Canvas answers both "expired" and "revoked" with 401.
    if (res.status === 401) return 'expired'
    return 'unknown'
  } catch {
    return 'unknown'
  }
}

/**
 * Words that look like a department but are not. Canvas course codes routinely carry the
 * term, and `FALL2026-ENGL-416` would otherwise be read as department FALL, number 2026.
 */
const NOT_A_DEPARTMENT = /^(?:spring|summer|fall|winter|term|sem|sect?|sec|online|fa|sp|su|wi)$/i

/**
 * Department and course number pulled out of a Canvas course code — `RESPCARE 560` from
 * `RESPCARE-560-001-FA26`, `ENGL 416` from `FALL2026-ENGL416`.
 *
 * Only this much of the code is wanted. Course codes carry section, term and campus
 * suffixes that make a file name long without making it easier to recognise, and course
 * *names* are worse ("Advanced Respiratory Care Practicum II"). Returns null rather than
 * guessing when nothing matches the shape, so the caller can fall back to a plain name.
 *
 * The number must be three or four digits: two would match the year in every term prefix.
 */
export function courseCodeLabel(code?: string | null): string | null {
  if (!code) return null
  const re = /(?:^|[^A-Za-z0-9])([A-Za-z]{2,12})[\s\-_]?(\d{3,4}[A-Za-z]?)(?![0-9])/g
  for (const m of code.matchAll(re)) {
    if (NOT_A_DEPARTMENT.test(m[1])) continue
    return `${m[1].toUpperCase()} ${m[2].toUpperCase()}`
  }
  return null
}

export function parseCourseUrl(raw: string): { baseUrl: string; courseId: string } | null {
  const match = raw.trim().match(/^(https:\/\/[^/]+)\/courses\/(\d+)/)
  if (!match) return null

  let hostname: string
  try {
    hostname = new URL(match[1]).hostname
  } catch {
    return null
  }
  if (!isAllowedCanvasHost(hostname)) return null

  return { baseUrl: match[1], courseId: match[2] }
}

/**
 * Waits before each successive retry after Canvas reports its request bucket empty.
 * Four attempts, ~37s of patience in total — enough for a leaky bucket to refill, short
 * enough that a genuinely stuck extraction still fails rather than hanging indefinitely.
 */
const RATE_LIMIT_BACKOFF_MS = [2000, 5000, 10000, 20000]

/**
 * How long to wait on a single Canvas request before giving up on it.
 *
 * Generous, because a large Modules page genuinely can take a while to come back; the point
 * is not to be strict but to guarantee that the request *ends*. Without it a stalled socket
 * never settles and the extraction hangs with a Stop button that cannot help.
 */
const REQUEST_TIMEOUT_MS = 30000

/** Retries for a request that never completed, as opposed to one Canvas actively refused. */
const NETWORK_RETRY_BACKOFF_MS = [1000, 3000]

/** Canvas briefly unavailable (a gateway or restart hiccup): worth the same short retries. */
const TRANSIENT_STATUSES = new Set([502, 503, 504])

/** The longest a Retry-After header is allowed to make the app wait for one request. */
const MAX_RETRY_AFTER_MS = 60_000

/** Canvas's Retry-After, in milliseconds, when it sends one in seconds. */
function retryAfterMs(header: string | null): number | null {
  if (!header) return null
  const seconds = Number(header)
  if (!Number.isFinite(seconds) || seconds < 0) return null
  return Math.min(seconds * 1000, MAX_RETRY_AFTER_MS)
}

/**
 * True when a response is Canvas throttling us rather than refusing us.
 *
 * Canvas signals an exhausted request bucket with **403**, not the 429 you would expect,
 * and the body is the bare string "403 Forbidden (Rate Limit Exceeded)". A permissions
 * failure carries the same 403, so status alone cannot tell them apart — retrying a real
 * permission error would just stall the extraction behind pointless waiting. Hence the body
 * and the remaining-quota header, either of which is conclusive.
 */
function isRateLimited(status: number, body: string, remaining: string | null): boolean {
  // Some Canvas instances (and the proxies in front of them) do send a real 429.
  if (status === 429) return true
  if (status !== 403) return false
  if (/rate limit/i.test(body)) return true
  const left = remaining === null ? NaN : Number(remaining)
  return Number.isFinite(left) && left <= 0
}

/** Pull a human-readable message out of a Canvas error body, which may or may not be JSON. */
function errorDetail(body: string): string {
  try {
    const parsed = JSON.parse(body) as { errors?: Array<{ message?: string }> }
    const message = parsed?.errors?.[0]?.message
    if (message) return message
  } catch { /* not JSON — fall through and use the raw text */ }
  return body.trim().slice(0, 200)
}

/** Sleep in slices, so a Stop press is noticed *during* a long backoff rather than after it. */
async function sleepCancellable(ms: number, cancel?: CancelToken | null): Promise<void> {
  const SLICE_MS = 250
  for (let waited = 0; waited < ms; waited += SLICE_MS) {
    throwIfCancelled(cancel)
    await new Promise((resolve) => setTimeout(resolve, Math.min(SLICE_MS, ms - waited)))
  }
  throwIfCancelled(cancel)
}

/**
 * One authenticated Canvas GET, retried while Canvas is throttling us.
 *
 * Extracting a large course is hundreds of sequential requests, which is enough to drain
 * Canvas's leaky bucket. Before this retried, one 403 discarded a run that had already
 * been running for minutes and the user had no recourse but to start over.
 */
async function canvasFetch(url: string, ref: CourseRef): Promise<FetchResponseLike> {
  for (let attempt = 0; ; attempt++) {
    throwIfCancelled(ref.cancel)

    let response: FetchResponseLike
    try {
      response = await fetch(url, {
        headers: {
          Authorization: `Bearer ${ref.token}`,
          Accept: 'application/json',
        },
        signal: ref.cancel?.abort
          ? AbortSignal.any([AbortSignal.timeout(REQUEST_TIMEOUT_MS), ref.cancel.abort.signal])
          : AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      })
    } catch (err) {
      // Stop pressed while this request was waiting.
      throwIfCancelled(ref.cancel)
      // Without a timeout a single stalled connection — dropped VPN, flaky campus wifi —
      // hung the whole extraction permanently, and Stop could not rescue it: cancellation is
      // only checked between requests, so a fetch that never settles is never interrupted.
      // An extraction is hundreds of requests, so the odds of meeting one compound.
      if (isCancellation(err)) throw err
      if (attempt < NETWORK_RETRY_BACKOFF_MS.length) {
        await sleepCancellable(NETWORK_RETRY_BACKOFF_MS[attempt], ref.cancel)
        continue
      }
      throw new Error(canvasUnreachableMessage(err instanceof Error ? err.message : String(err)))
    }

    if (response.ok) return response

    // Reading the body consumes it, so this only happens on the failure path where the
    // body is wanted anyway — either to recognise throttling or to explain the error.
    const body = await response.text().catch(() => '')
    const throttled = isRateLimited(
      response.status,
      body,
      response.headers.get('x-rate-limit-remaining'),
    )

    if (throttled && attempt < RATE_LIMIT_BACKOFF_MS.length) {
      const asked = retryAfterMs(response.headers.get('retry-after'))
      await sleepCancellable(Math.max(RATE_LIMIT_BACKOFF_MS[attempt], asked ?? 0), ref.cancel)
      continue
    }

    if (TRANSIENT_STATUSES.has(response.status) && attempt < NETWORK_RETRY_BACKOFF_MS.length) {
      await sleepCancellable(NETWORK_RETRY_BACKOFF_MS[attempt], ref.cancel)
      continue
    }

    // The wording lives in canvasMessages.ts. A throttle that outlasted its retries is a 429
    // however Canvas phrased it (some instances answer 403 for it).
    throw new CanvasApiError(
      throttled ? 429 : response.status,
      errorDetail(body) || response.statusText,
      whatIsAsked(url),
    )
  }
}

/** True when two URLs share scheme, host and port. Malformed input is treated as not matching. */
function isSameOrigin(candidate: string, expected: string): boolean {
  try {
    return new URL(candidate).origin === new URL(expected).origin
  } catch {
    return false
  }
}

/** At 100 items a page this is 100,000 items, far beyond any real course. */
const MAX_PAGES = 1000

/**
 * GET a Canvas API endpoint, following pagination automatically.
 */
export async function canvasGet<T>(
  path: string,
  ref: CourseRef,
  perPage = 100,
  /** Stop quietly after this many pages. All pages when omitted. */
  maxPages = Infinity,
): Promise<T[]> {
  return remembered(ref, `list ${perPage} ${maxPages} ${path}`, async () => (await fetchPages<T>(path, ref, perPage, '/api/v1', maxPages)).items)
}

/**
 * Like canvasGet, but stops after `maxPages` pages and says whether Canvas had more, and how many
 * pages were read. For lists that may be far longer than anyone needs, such as an admin's courses.
 */
export async function canvasGetLimited<T>(
  path: string,
  ref: CourseRef,
  maxPages: number,
  perPage = 100,
): Promise<{ items: T[]; more: boolean; pages: number }> {
  return remembered(ref, `limited ${perPage} ${maxPages} ${path}`, () => fetchPages<T>(path, ref, perPage, '/api/v1', maxPages))
}

/**
 * GET a New Quizzes API endpoint (`/api/quiz/v1…`), following pagination the same way.
 *
 * New Quizzes keep their questions outside the ordinary Canvas API, under their own prefix on the
 * same Canvas address and with the same token. `path` starts after the prefix:
 * `/courses/1/quizzes/22/items`.
 */
export async function quizApiGet<T>(path: string, ref: CourseRef, perPage = 100): Promise<T[]> {
  return remembered(ref, `quiz ${perPage} ${path}`, async () => (await fetchPages<T>(path, ref, perPage, '/api/quiz/v1')).items)
}

async function fetchPages<T>(
  path: string,
  ref: CourseRef,
  perPage: number,
  prefix = '/api/v1',
  maxPages = Infinity,
): Promise<{ items: T[]; more: boolean; pages: number }> {
  const all: T[] = []
  let url: string | null =
    `${ref.baseUrl}${prefix}${path}${path.includes('?') ? '&' : '?'}per_page=${perPage}`

  let pages = 0
  while (url && pages < maxPages) {
    // A site that keeps answering with another "next" page would otherwise run until memory ran out.
    if (++pages > MAX_PAGES) {
      throw new Error(
        `Canvas sent far more pages of results than expected, so the app stopped. What to do: try again. If it happens again, contact ${SUPPORT_CONTACT}.`,
      )
    }
    const response = await canvasFetch(url, ref)

    const data = await response.json()
    if (Array.isArray(data)) {
      all.push(...(data as T[]))
    } else {
      return { items: [data as T], more: false, pages }
    }

    // Follow the Link: <url>; rel="next" pagination header.
    //
    // The next-page URL is chosen by the server and refetched with the Authorization header
    // still attached, so a host that returned `Link: <https://elsewhere/…>; rel="next"` could
    // walk the user's Canvas token off to another origin. Only follow it if it stays on the
    // origin we were configured to talk to; a cross-origin hop ends pagination instead.
    const link: string = response.headers.get('link') ?? ''
    const next: RegExpMatchArray | null = link.match(/<([^>]+)>;\s*rel="next"/)
    url = next && isSameOrigin(next[1], ref.baseUrl) ? next[1] : null
  }

  return { items: all, more: url !== null, pages }
}

export async function canvasGetOne<T>(path: string, ref: CourseRef): Promise<T> {
  return remembered(ref, `one ${path}`, async () => {
    const response = await canvasFetch(`${ref.baseUrl}/api/v1${path}`, ref)
    return response.json() as Promise<T>
  })
}
