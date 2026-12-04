import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest'
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync, existsSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import type { IpcMainInvokeEvent } from 'electron'
import { handleMarkdownExport, collectCourseData, exportFolderName, writeFolder } from './markdownExport'
import { rememberSaveFolder, isExportedFolder } from './savePaths'
import { cancelJob } from './canvasUtils'

const BASE = 'https://school.instructure.com'
const COURSE_URL = `${BASE}/courses/7`
const TOKEN = 'secret-token-123'

const RUBRIC = [{ id: 'c1', description: 'Clear thesis', points: 4, ratings: [{ description: 'Full', points: 4 }, { description: 'None', points: 0 }] }]

const routes: Record<string, unknown> = {
  '/courses/7': {
    id: 7,
    name: 'SAMPLE 101',
    course_code: 'SAMPLE-101-001-FA26',
    time_zone: 'America/Denver',
    syllabus_body: '<h2>Policies</h2><p>Be kind.</p>',
  },
  '/courses/7/modules': [
    { id: 1, name: 'Module 1' },
    { id: 2, name: 'Module 2' },
  ],
  '/courses/7/modules/1/items': [
    { id: 11, type: 'SubHeader', title: 'Due by Friday' },
    { id: 12, type: 'Page', title: 'Welcome', page_url: 'welcome' },
    { id: 13, type: 'Assignment', title: 'Reflection', content_id: 200 },
  ],
  '/courses/7/modules/2/items': [
    { id: 21, type: 'Discussion', title: 'Intro', content_id: 100 },
    { id: 22, type: 'Quiz', title: 'Quiz 1', content_id: 400 },
    { id: 23, type: 'ExternalTool', title: 'Zoom' },
  ],
  '/courses/7/assignments': [
    { id: 200, name: 'Reflection', due_at: '2026-09-12T05:59:00Z', rubric: RUBRIC, rubric_settings: { id: 9 } },
    { id: 201, name: 'No date' },
    { id: 300, name: 'Intro', submission_types: ['discussion_topic'], due_at: '2026-09-13T05:59:00Z' },
  ],
  '/courses/7/assignments/200': {
    id: 200,
    name: 'Reflection',
    description: '<p>Write <strong>one</strong> page.</p>',
    points_possible: 10,
    due_at: '2026-09-12T05:59:00Z',
    lock_at: '2026-09-14T05:59:00Z',
    submission_types: ['online_text_entry'],
    grading_type: 'points',
    rubric: RUBRIC,
  },
  '/courses/7/assignments/201': {
    id: 201,
    name: 'No date',
    description: '<p>Whenever.</p>',
    points_possible: 5,
    submission_types: ['online_text_entry'],
    grading_type: 'points',
  },
  '/courses/7/assignments/300': {
    id: 300,
    name: 'Intro',
    points_possible: 5,
    due_at: '2026-09-13T05:59:00Z',
    lock_at: '2026-09-13T05:59:00Z',
    submission_types: ['discussion_topic'],
    grading_type: 'points',
  },
  '/courses/7/pages': [{ url: 'welcome', title: 'Welcome' }, { url: 'stray', title: 'Stray' }],
  '/courses/7/pages/welcome': {
    page_id: 55,
    url: 'welcome',
    title: 'Welcome',
    front_page: true,
    published: true,
    body: '<p>Start with <a href="/courses/7/assignments/200">the reflection</a> and the <a href="/courses/7/modules/items/21">intro</a>. See <a href="/courses/7/quizzes/400">the quiz</a>. <img src="/courses/7/files/21/preview" alt="Diagram"></p>',
  },
  '/courses/7/pages/stray': { page_id: 56, url: 'stray', title: 'Stray', published: false, body: '<p>Loose page</p>' },
  '/courses/7/discussion_topics': [
    { id: 100, title: 'Intro', message: '<p>Say hi</p>', assignment: { id: 300 } },
    { id: 101, title: 'Board', message: '<p>Ask here</p>', assignment: null },
  ],
  '/courses/7/quizzes': [{ id: 400 }],
  '/courses/7/rubrics': [{ id: 9 }, { id: 10 }],
  '/courses/7/files': [
    { id: 1 }, { id: 2 }, { id: 3 },
    { id: 21, display_name: 'diagram.png', folder_id: 5, size: 7, url: 'https://school.instructure.com/files/21/download?verifier=v' },
  ],
  '/courses/7/folders': [{ id: 5, full_name: 'course files/Images' }],
  '/files/21/download': 'PNGDATA',
}

let calls: Array<{ url: string; init?: { method?: string; headers?: Record<string, string> } }>
let failPaths: Set<string>
let onCall: ((n: number) => void) | null

function install() {
  calls = []
  failPaths = new Set()
  onCall = null
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: { method?: string; headers?: Record<string, string> }): Promise<unknown> => {
      calls.push({ url, init })
      onCall?.(calls.length)
      const path = new URL(url).pathname.replace('/api/v1', '')
      if (failPaths.has(path) || !(path in routes)) {
        return { ok: false, status: 404, statusText: 'Not Found', headers: new Headers(), json: async () => ({}), text: async () => 'nope' }
      }
      const body = routes[path]
      return {
        ok: true, status: 200, statusText: 'OK', headers: new Headers(),
        json: async () => body, text: async () => '',
        arrayBuffer: async () => new TextEncoder().encode(String(body)).buffer,
      }
    }),
  )
}

function fakeEvent() {
  const send = vi.fn()
  return { event: { sender: { isDestroyed: () => false, send } } as unknown as IpcMainInvokeEvent, send }
}

function listFiles(root: string, dir = ''): string[] {
  const out: string[] = []
  for (const e of readdirSync(join(root, dir), { withFileTypes: true })) {
    const rel = dir ? `${dir}/${e.name}` : e.name
    if (e.isDirectory()) out.push(...listFiles(root, rel))
    else out.push(rel)
  }
  return out.sort()
}

let parent: string
beforeEach(() => {
  parent = mkdtempSync(join(tmpdir(), 'md-export-'))
  install()
})
afterEach(() => {
  vi.unstubAllGlobals()
  rmSync(parent, { recursive: true, force: true })
})

async function run(extra: { jobId?: string; moduleIds?: string[] } = {}) {
  rememberSaveFolder(parent)
  const { event } = fakeEvent()
  return handleMarkdownExport(event, { courseUrl: COURSE_URL, token: TOKEN, folderPath: parent, ...extra })
}

describe('handleMarkdownExport', () => {
  it('makes a new folder inside the chosen one and writes the course files there', async () => {
    const result = await run()
    expect(result.ok).toBe(true)
    expect(result.folderPath).toBe(join(parent, 'sample-101-markdown'))
    expect(readdirSync(parent)).toEqual(['sample-101-markdown'])

    const written = listFiles(result.folderPath!)
    expect(written).toEqual([
      '.canvas/manifest-7.json',
      'assignments/reflection.md',
      'canvas.toml',
      'discussions/intro.md',
      'export-report.md',
      'files/Images/diagram.png',
      'pages/stray.md',
      'pages/welcome.md',
      'syllabus.md',
      'ungraded-discussions/board.md',
      'unplaced/assignments/no-date.md',
    ])
    expect(isExportedFolder(result.folderPath!)).toBe(true)
  })

  it('writes assignment content, its rubric, a manifest and a term the format can read', async () => {
    const { folderPath } = await run()
    const read = (p: string) => readFileSync(join(folderPath!, p), 'utf-8')

    expect(read('assignments/reflection.md')).toContain('**Week 1 · 10 points**')
    expect(read('assignments/reflection.md')).toContain('Write **one** page.')
    expect(read('assignments/reflection.md')).toContain('| 1 | Clear thesis | Full (4) / None (0) | 4 |')
    expect(read('discussions/intro.md')).toContain('Say hi')
    expect(read('syllabus.md')).toBe('# Syllabus\n\n## Policies\n\nBe kind.\n')
    expect(read('canvas.toml')).toContain('first_monday = 2026-09-07')
    expect(read('canvas.toml')).toContain('timezone = "America/Denver"')

    const manifest = JSON.parse(read('.canvas/manifest-7.json'))
    expect(manifest.entries['assignments/reflection.md'].canvas_id).toBe('200')
    expect(manifest.entries['discussions/intro.md']).toMatchObject({ canvas_id: '100', extra: { assignment_id: '300' } })
    expect(manifest.entries['ungraded-discussions/board.md'].extra.assignment_id).toBe('')
    expect(manifest.entries['unplaced/assignments/no-date.md']).toBeUndefined()
  })

  it('writes pages, the modules, and links between files instead of Canvas addresses', async () => {
    const { folderPath } = await run()
    const read = (p: string) => readFileSync(join(folderPath!, p), 'utf-8')
    expect(read('pages/welcome.md')).toBe(
      '# Welcome\n\nStart with [the reflection](../assignments/reflection.md) and the [intro](../discussions/intro.md). See [the quiz](/courses/7/quizzes/400). ![Diagram](../files/Images/diagram.png)\n',
    )
    const manifest = JSON.parse(read('.canvas/manifest-7.json'))
    expect(manifest.entries['pages/welcome.md']).toMatchObject({ kind: 'page', canvas_id: '55', page_url: 'welcome' })

    const toml = read('canvas.toml')
    expect(toml).toContain('[[module]]\ntitle = "Module 1"')
    expect(toml).toContain('{ header = "Due by Friday" }')
    expect(toml).toContain('"pages/welcome.md",')
    expect(toml).toContain('"assignments/reflection.md",')
    expect(toml).toContain('"discussions/intro.md",')
    expect(toml).toContain('{ quiz = 400, title = "Quiz 1" }')
    expect(toml).not.toContain('Zoom')

    const report = read('export-report.md')
    expect(report).toContain('external tool (LTI) item')
    expect(report).toContain('could not be changed into file links')
    expect(report).toContain('The course front page is written as an ordinary page')
  })

  it('downloads the files the content uses and links to them by path', async () => {
    const { folderPath } = await run()
    const read = (p: string) => readFileSync(join(folderPath!, p))
    expect(read('files/Images/diagram.png').toString()).toBe('PNGDATA')
    expect(read('pages/welcome.md').toString()).toContain('![Diagram](../files/Images/diagram.png)')
    const manifest = JSON.parse(read('.canvas/manifest-7.json').toString())
    expect(manifest.entries['files/Images/diagram.png']).toMatchObject({ kind: 'file', canvas_id: '21' })
    expect(read('canvas.toml').toString()).toContain('files = ["files/**/*"]')
    expect(read('export-report.md').toString()).toContain('1 of the 4 course files downloaded')
  })

  it('writes only the chosen modules and what they hold', async () => {
    const { folderPath } = await run({ moduleIds: ['1'] })
    const written = listFiles(folderPath!)
    expect(written).toContain('pages/welcome.md')
    expect(written).toContain('assignments/reflection.md')
    expect(written).not.toContain('discussions/intro.md')
    expect(written).not.toContain('pages/stray.md')
    expect(written).toContain('syllabus.md')
    const toml = readFileSync(join(folderPath!, 'canvas.toml'), 'utf-8')
    expect(toml).toContain('title = "Module 1"')
    expect(toml).not.toContain('Module 2')
    expect(readFileSync(join(folderPath!, 'export-report.md'), 'utf-8')).toContain('Partial export: 1 of 2 modules')
  })

  it('reports what was written, the inferred schedule, and what will not carry over', async () => {
    const { folderPath } = await run()
    const report = readFileSync(join(folderPath!, 'export-report.md'), 'utf-8')
    expect(report).toContain('# Export report: SAMPLE 101')
    expect(report).toContain('| assignments/reflection.md | assignment | Week 1, fri 23:59 | 10 | 1 |')
    expect(report).toContain('| unplaced/assignments/no-date.md | assignment | not placed |')
    expect(report).toContain('Week 1 starts on Monday 2026-09-07')
    expect(report).toContain('| Modules | 2 |')
    expect(report).toContain('have no due date in Canvas')
    expect(report).toContain('1 rubric is not attached')
    expect(report).toContain('1 page is not in any module.')
    // said once, by the builder, not again by the inventory
    expect(report.match(/no due date/gi)?.length).toBe(1)
  })

  it('only ever reads from Canvas', async () => {
    await run()
    expect(calls.length).toBeGreaterThan(0)
    for (const { url, init } of calls) {
      expect((init?.method ?? 'GET').toUpperCase()).toBe('GET')
      expect(init).not.toHaveProperty('body')
      if (url.includes('/files/21/download')) {
        // A file download: a signed address, fetched without the Canvas token.
        expect(init?.headers?.Authorization).toBeUndefined()
      } else {
        expect(url.startsWith(`${BASE}/api/v1/`)).toBe(true)
      }
    }
  })

  it('has no way to send anything but a GET in its own source', () => {
    for (const file of ['markdownExport.ts', 'markdownReport.ts', 'markdownNames.ts', 'markdownFiles.ts', 'markdownQuizzes.ts', 'markdownLinks.ts', 'markdownModules.ts']) {
      const source = readFileSync(join(__dirname, file), 'utf-8')
      expect(source, file).not.toMatch(/\bfetch\s*\(/)
      expect(source, file).not.toMatch(/\bmethod\s*:/)
      expect(source, file).not.toMatch(/['"`](POST|PUT|PATCH|DELETE)['"`]/)
    }
  })

  it('does not put the token in anything it writes', async () => {
    const result = await run()
    const report = readFileSync(join(result.folderPath!, 'export-report.md'), 'utf-8')
    expect(report).not.toContain(TOKEN)
    expect(result.message).not.toContain(TOKEN)
  })

  it('never writes into an existing folder; it takes the next free name', async () => {
    const first = await run()
    const sentinel = join(first.folderPath!, 'my-notes.md')
    writeFileSync(sentinel, 'keep me')

    const second = await run()
    expect(second.folderPath).toBe(join(parent, 'sample-101-markdown-2'))
    expect(readFileSync(sentinel, 'utf-8')).toBe('keep me')
    expect(readdirSync(first.folderPath!)).toContain('my-notes.md')
    expect(listFiles(second.folderPath!)).toContain('export-report.md')
  })

  it('refuses a folder the picker did not issue', async () => {
    const { event } = fakeEvent()
    await expect(
      handleMarkdownExport(event, { courseUrl: COURSE_URL, token: TOKEN, folderPath: parent }),
    ).rejects.toThrow(/only save in a folder you chose/)
    expect(readdirSync(parent)).toEqual([])
    expect(calls).toHaveLength(0)
  })

  it('lets a picked folder be used once', async () => {
    await run()
    const { event } = fakeEvent()
    await expect(
      handleMarkdownExport(event, { courseUrl: COURSE_URL, token: TOKEN, folderPath: parent }),
    ).rejects.toThrow(/only save in a folder you chose/)
  })

  it('rejects an unrecognised course URL before touching Canvas or the disk', async () => {
    rememberSaveFolder(parent)
    const { event } = fakeEvent()
    const result = await handleMarkdownExport(event, {
      courseUrl: 'https://evil.example.com/courses/7',
      token: TOKEN,
      folderPath: parent,
    })
    expect(result.ok).toBe(false)
    expect(calls).toHaveLength(0)
    expect(readdirSync(parent)).toEqual([])
  })

  it('reports a list it could not read as unknown, and still finishes', async () => {
    failPaths.add('/courses/7/pages')
    const result = await run()
    expect(result.ok).toBe(true)
    expect(result.message).toMatch(/1 list could not be read/)
    const report = readFileSync(join(result.folderPath!, 'export-report.md'), 'utf-8')
    expect(report).toContain('| Pages | unknown |')
    expect(report).toContain("Could not read the course's pages")
  })

  it('fails, and writes nothing, when the course itself cannot be read', async () => {
    failPaths.add('/courses/7')
    await expect(run()).rejects.toThrow(/status 404/)
    expect(readdirSync(parent)).toEqual([])
  })

  it('stops when asked, leaving no folder behind', async () => {
    const { event } = fakeEvent()
    rememberSaveFolder(parent)
    onCall = (n) => {
      if (n === 2) cancelJob('job-1')
    }
    const result = await handleMarkdownExport(event, {
      courseUrl: COURSE_URL,
      token: TOKEN,
      folderPath: parent,
      jobId: 'job-1',
    })
    expect(result).toMatchObject({ ok: false, cancelled: true })
    expect(readdirSync(parent)).toEqual([])
  })

  it('reports progress to the window that asked', async () => {
    rememberSaveFolder(parent)
    const { event, send } = fakeEvent()
    await handleMarkdownExport(event, { courseUrl: COURSE_URL, token: TOKEN, folderPath: parent, jobId: 'job-2' })
    const events = send.mock.calls.filter(([channel]) => channel === 'canvas:exportProgress')
    expect(events.length).toBeGreaterThan(2)
    const last = events[events.length - 1][1]
    expect(last.jobId).toBe('job-2')
    expect(last.done).toBe(last.total)
  })
})

describe('items that cannot be read', () => {
  it('leaves one assignment out, says so, and still writes the rest', async () => {
    failPaths.add('/courses/7/assignments/200')
    const result = await run()
    expect(result.ok).toBe(true)
    expect(result.message).toMatch(/1 item could not be read/)
    const files = listFiles(result.folderPath!)
    expect(files).not.toContain('assignments/reflection.md')
    expect(files).toContain('discussions/intro.md')
    const report = readFileSync(join(result.folderPath!, 'export-report.md'), 'utf-8')
    expect(report).toContain('Assignment "Reflection" could not be read')
  })

  it('leaves a graded discussion out rather than writing it as an ungraded one', async () => {
    failPaths.add('/courses/7/assignments/300')
    const result = await run()
    const files = listFiles(result.folderPath!)
    expect(files).not.toContain('discussions/intro.md')
    expect(files).not.toContain('ungraded-discussions/intro.md')
    expect(files).toContain('ungraded-discussions/board.md')
    expect(readFileSync(join(result.folderPath!, 'export-report.md'), 'utf-8')).toContain('The assignment behind discussion "Intro" could not be read')
  })
})

describe('writeFolder', () => {
  it('refuses a path that would leave the folder', () => {
    expect(() => writeFolder(parent, new Map([['../escape.md', 'x']]))).toThrow(/outside the export folder/)
    expect(() => writeFolder(parent, new Map([['a/../../escape.md', 'x']]))).toThrow(/outside the export folder/)
    expect(readdirSync(parent)).toEqual([])
  })

  it('creates the folders a path needs', () => {
    writeFolder(parent, new Map([['a/b/c.md', 'x']]))
    expect(readFileSync(join(parent, 'a/b/c.md'), 'utf-8')).toBe('x')
  })
})

describe('collectCourseData', () => {
  it('reads each module’s items once', async () => {
    const ref = { baseUrl: BASE, courseId: '7', token: TOKEN }
    const data = await collectCourseData(ref)
    expect(data.modules.map((m) => m.items.length)).toEqual([3, 3])
    const itemCalls = calls.filter((c) => /\/modules\/\d+\/items/.test(c.url))
    expect(itemCalls).toHaveLength(2)
    expect(data.courseCode).toBe('SAMPLE 101')
    expect(data.timezone).toBe('America/Denver')
    expect(data.syllabusHtml).toContain('Be kind.')
  })
})

describe('exportFolderName', () => {
  it('uses the course code, else the name, and is always a safe name', () => {
    expect(exportFolderName({ courseCode: 'ENGL 416', courseName: 'x' })).toBe('engl-416-markdown')
    expect(exportFolderName({ courseCode: null, courseName: 'Intro: to Things?' })).toBe('intro-to-things-markdown')
    expect(exportFolderName({ courseCode: null, courseName: '???' })).toBe('course-markdown')
  })

  it('exists only as a name, not as a path', () => {
    expect(existsSync(exportFolderName({ courseCode: null, courseName: '../..' }))).toBe(false)
    expect(exportFolderName({ courseCode: null, courseName: '../..' })).not.toMatch(/[/\\]/)
  })
})
