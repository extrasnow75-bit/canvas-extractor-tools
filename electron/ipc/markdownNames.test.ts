import { describe, it, expect } from 'vitest'
import { sanitizeFileName, slugify, uniqueName, repoKey } from './markdownNames'

// The rules Windows enforces, checked independently of the code under test.
function windowsLegal(name: string): boolean {
  if (!name || /[<>:"/\\|?*\u0000-\u001f]/.test(name)) return false
  if (/[. ]$/.test(name)) return false
  return !/^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(name.split('.')[0].trim())
}

describe('sanitizeFileName', () => {
  it('replaces every character Windows refuses', () => {
    const out = sanitizeFileName('Week 1: What? <Why> "now" | a/b\\c*')
    expect(windowsLegal(out)).toBe(true)
    expect(out).not.toMatch(/[<>:"/\\|?*]/)
  })

  it('removes trailing dots and spaces, which Windows silently strips', () => {
    expect(sanitizeFileName('Intro...')).toBe('Intro')
    expect(sanitizeFileName('Intro   ')).toBe('Intro')
    expect(sanitizeFileName('Intro. . ')).toBe('Intro')
  })

  it('removes leading dots, so a name can be neither hidden nor a parent folder', () => {
    expect(sanitizeFileName('..')).toBe('untitled')
    expect(sanitizeFileName('../../etc/passwd')).toBe('-..-etc-passwd')
    expect(sanitizeFileName('.hidden')).toBe('hidden')
  })

  it('prefixes reserved device names, with or without an extension', () => {
    for (const name of ['CON', 'nul', 'AUX.txt', 'com1', 'LPT9.md', 'Prn ']) {
      const out = sanitizeFileName(name)
      expect(out.startsWith('_')).toBe(true)
      expect(windowsLegal(out)).toBe(true)
    }
    // Only the exact device names; a name that merely starts with one is fine.
    expect(sanitizeFileName('console')).toBe('console')
    expect(sanitizeFileName('com10')).toBe('com10')
  })

  it('removes control characters', () => {
    expect(windowsLegal(sanitizeFileName('a\u0000b\u001fc\nd'))).toBe(true)
  })

  it('falls back when nothing usable is left', () => {
    expect(sanitizeFileName('')).toBe('untitled')
    expect(sanitizeFileName('???')).toBe('---')
    expect(sanitizeFileName('...', 'page')).toBe('page')
    expect(sanitizeFileName('   ', 'page')).toBe('page')
  })

  it('applies the reserved-name rule to the fallback too', () => {
    expect(sanitizeFileName('', 'nul')).toBe('_nul')
  })

  it('shortens long names without splitting a character or leaving a trailing dot', () => {
    const out = sanitizeFileName(`${'a'.repeat(79)}. tail`)
    expect(Array.from(out).length).toBeLessThanOrEqual(80)
    expect(windowsLegal(out)).toBe(true)
    const emoji = sanitizeFileName('😀'.repeat(200))
    expect(Array.from(emoji).length).toBe(80)
    expect(emoji).not.toMatch(/[\ud800-\udbff](?![\udc00-\udfff])/)
  })
})

describe('slugify', () => {
  it('makes a readable lower-case slug', () => {
    expect(slugify('Lab 3: Café Ordering!')).toBe('lab-3-cafe-ordering')
    expect(slugify('  --A  B--  ')).toBe('a-b')
  })

  it('falls back for text with no letters or digits', () => {
    expect(slugify('???')).toBe('item')
    expect(slugify('', 60, 'page')).toBe('page')
  })

  it('shortens without leaving a trailing hyphen', () => {
    const out = slugify('aaaa bbbb cccc', 9)
    expect(out).toBe('aaaa-bbbb')
    expect(out.endsWith('-')).toBe(false)
  })
})

describe('uniqueName', () => {
  it('adds a numeric suffix before the extension, ignoring letter case', () => {
    const taken = new Set<string>()
    expect(uniqueName('Lab.md', taken)).toBe('Lab.md')
    expect(uniqueName('lab.md', taken)).toBe('lab-2.md')
    expect(uniqueName('LAB.MD', taken)).toBe('LAB-3.MD')
  })

  it('handles names with no extension and dotfiles', () => {
    const taken = new Set<string>()
    expect(uniqueName('docs', taken)).toBe('docs')
    expect(uniqueName('docs', taken)).toBe('docs-2')
    expect(uniqueName('.gitkeep', taken)).toBe('.gitkeep')
    expect(uniqueName('.gitkeep', taken)).toBe('.gitkeep-2')
  })

  it('does not collide with a name that already looks like a suffixed one', () => {
    const taken = new Set<string>(['a-2.md'])
    expect(uniqueName('a.md', taken)).toBe('a.md')
    expect(uniqueName('a.md', taken)).toBe('a-3.md')
  })
})

describe('repoKey', () => {
  it('always uses forward slashes', () => {
    expect(repoKey('assignments', 'lab-01.md')).toBe('assignments/lab-01.md')
    expect(repoKey('assignments\\lab-01.md')).toBe('assignments/lab-01.md')
    expect(repoKey('./a//b')).toBe('a/b')
  })
})
