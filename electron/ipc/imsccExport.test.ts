import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mkdtempSync, readFileSync, existsSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { requestAndWait, downloadTo, MSG_EXPORT_FAILED } from './imsccExport'

const BASE = 'https://school.instructure.com'
const ref = { baseUrl: BASE, courseId: '77', token: 'SECRET' }
let calls: Array<{ url: string; init?: RequestInit }>
let script: Array<(url: string, init?: RequestInit) => Response>

beforeEach(() => {
  calls = []
  script = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, init })
      const next = script.shift()
      if (!next) throw new Error(`unexpected request ${url}`)
      return next(url, init)
    }),
  )
})
afterEach(() => vi.unstubAllGlobals())

const json = (body: unknown, status = 200) => () => new Response(JSON.stringify(body), { status })
const fast = { intervalMs: 1 }

describe('requestAndWait', () => {
  it('asks for a Common Cartridge, waits, and returns the download address', async () => {
    script = [
      json({ id: 5, workflow_state: 'created', progress_url: `${BASE}/api/v1/progress/9` }),
      json({ id: 5, workflow_state: 'exporting', progress_url: `${BASE}/api/v1/progress/9` }),
      json({ completion: 40 }),
      json({ id: 5, workflow_state: 'exported', attachment: { url: 'https://files.example.com/x.imscc?v=1' } }),
    ]
    const seen: number[] = []
    const url = await requestAndWait(ref, null, (d) => seen.push(d), fast)
    expect(url).toBe('https://files.example.com/x.imscc?v=1')
    expect(calls[0].url).toBe(`${BASE}/api/v1/courses/77/content_exports`)
    expect(calls[0].init?.method).toBe('POST')
    expect(String(calls[0].init?.body)).toBe('export_type=common_cartridge&skip_notifications=true')
    expect(seen).toContain(40)
  })

  it('makes exactly one write, and every other request is a read', async () => {
    script = [json({ id: 5, workflow_state: 'created' }), json({ id: 5, workflow_state: 'exported', attachment: { url: 'https://f.example.com/a' } })]
    await requestAndWait(ref, null, null, fast)
    expect(calls.filter((c) => (c.init?.method ?? 'GET') !== 'GET')).toHaveLength(1)
  })

  it('does not follow a progress address on another host', async () => {
    script = [
      json({ id: 5, workflow_state: 'created' }),
      json({ id: 5, workflow_state: 'exporting', progress_url: 'https://evil.example.com/p' }),
      json({ id: 5, workflow_state: 'exported', attachment: { url: 'https://f.example.com/a' } }),
    ]
    await requestAndWait(ref, null, null, fast)
    expect(calls.some((c) => c.url.includes('evil.example.com'))).toBe(false)
  })

  it('says so when Canvas reports the export failed', async () => {
    script = [json({ id: 5, workflow_state: 'created' }), json({ id: 5, workflow_state: 'failed' })]
    await expect(requestAndWait(ref, null, null, fast)).rejects.toThrow(MSG_EXPORT_FAILED)
  })

  it('stops waiting when asked to', async () => {
    script = [json({ id: 5, workflow_state: 'created' })]
    const cancel = { cancelled: true }
    await expect(requestAndWait(ref, cancel, null, fast)).rejects.toThrow('cancelled')
  })

  it('gives up after the time limit', async () => {
    script = [json({ id: 5, workflow_state: 'created' })]
    await expect(requestAndWait(ref, null, null, { intervalMs: 1, maxWaitMs: -1 })).rejects.toThrow('taking too long')
  })

  it('reports a refusal with Canvas’s own words', async () => {
    script = [json({ errors: [{ message: 'user not authorized' }] }, 401)]
    await expect(requestAndWait(ref, null, null, fast)).rejects.toThrow(/no longer accepts your saved access token.*What to do.*Details for support: Canvas replied with status 401: user not authorized/)
  })
})

describe('downloadTo', () => {
  it('writes the file and sends no token', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'imscc-'))
    const out = join(dir, 'course.imscc')
    script = [() => new Response('PK-zip-bytes')]
    await downloadTo('https://files.example.com/x', out, null)
    expect(readFileSync(out, 'utf-8')).toBe('PK-zip-bytes')
    expect(JSON.stringify(calls[0].init ?? {})).not.toContain('SECRET')
    expect(existsSync(`${out}.part`)).toBe(false)
  })

  it('refuses a non-https address', async () => {
    await expect(downloadTo('http://x.example.com/a', join(tmpdir(), 'n.imscc'), null)).rejects.toThrow()
  })

  it('leaves nothing behind when the download fails', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'imscc-'))
    const out = join(dir, 'course.imscc')
    script = [() => new Response('nope', { status: 500 })]
    await expect(downloadTo('https://files.example.com/x', out, null)).rejects.toThrow('error 500')
    expect(existsSync(out)).toBe(false)
    expect(existsSync(`${out}.part`)).toBe(false)
  })
})
