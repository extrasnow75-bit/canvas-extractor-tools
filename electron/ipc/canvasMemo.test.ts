import { afterEach, describe, expect, it, vi } from 'vitest'
import { canvasGet, canvasGetOne, type CourseRef } from './canvasUtils'

const reply = (body: unknown) =>
  new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } })

afterEach(() => vi.unstubAllGlobals())

describe('shared reads within one run', () => {
  const base = { baseUrl: 'https://school.instructure.com', courseId: '1', token: 't' }

  it('asks Canvas once for the same path and gives each caller its own copy', async () => {
    const fetchMock = vi.fn(async () => reply({ name: 'Course' }))
    vi.stubGlobal('fetch', fetchMock)
    const ref: CourseRef = { ...base, memo: new Map() }
    const a = await canvasGetOne<{ name: string }>('/courses/1', ref)
    a.name = 'changed'
    const b = await canvasGetOne<{ name: string }>('/courses/1', ref)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(b.name).toBe('Course')
  })

  it('asks every time when the run does not share reads', async () => {
    const fetchMock = vi.fn(async () => reply([{ id: 1 }]))
    vi.stubGlobal('fetch', fetchMock)
    await canvasGet('/courses/1/quizzes', base)
    await canvasGet('/courses/1/quizzes', base)
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })
})
