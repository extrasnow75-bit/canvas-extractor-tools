import { describe, expect, it, vi } from 'vitest'

// comprehensiveExport pulls in Electron-only modules through Google sign-in; only the pure
// selection logic is tested here.
vi.mock('electron', () => ({ app: { getPath: () => '' }, safeStorage: {}, shell: {}, BrowserWindow: class {} }))

const { interpretSelection } = await import('./comprehensiveExport')

const LOOSE = 'Published content not in a module'
const list = {
  picker: [
    { id: 'home' },
    { id: 'mi-1', group: 'Module 1' },
    { id: 'mi-2', group: 'Module 1' },
    { id: 'as-50', group: LOOSE },
  ],
  moduleItems: [
    { id: 1, title: 'Essay', type: 'Assignment', content_id: 10 },
    { id: 2, title: 'Intro', type: 'Discussion', content_id: 20 },
  ],
  loose: [{ id: 50, key: 'as-50', title: 'Extra credit', type: 'Assignment', content_id: 50 }],
}

describe('interpretSelection', () => {
  it('matches a ticked item outside the modules to its assignment, so its settings come along', () => {
    const s = interpretSelection(list as never, new Set(['mi-1', 'as-50']), LOOSE)
    expect(s.chosen).toEqual([
      { type: 'Assignment', id: 10 },
      { type: 'Assignment', id: 50 },
    ])
  })

  it('counts a run as partial only when something the whole course includes is left out', () => {
    expect(interpretSelection(list as never, new Set(['home', 'mi-1', 'mi-2']), LOOSE).partial).toBe(false)
    expect(interpretSelection(list as never, new Set(['home', 'mi-1', 'mi-2', 'as-50']), LOOSE).partial).toBe(false)
    expect(interpretSelection(list as never, new Set(['home', 'mi-1']), LOOSE).partial).toBe(true)
  })

  it('counts chosen items against the course, plus any loose items ticked', () => {
    const s = interpretSelection(list as never, new Set(['mi-1', 'as-50']), LOOSE)
    expect([s.shown, s.total]).toEqual([2, 4])
  })
})
