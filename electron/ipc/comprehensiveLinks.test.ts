import { describe, it, expect } from 'vitest'
import { toolLabel } from './blueprintFormat'
import { linkRuns } from './sheetsLayout'
import { planToolChips } from './docsToolChips'

describe('toolLabel with a settings-tab link', () => {
  it('links the phrase and keeps it red', () => {
    const html = toolLabel('Quiz (Classic)', 'https://docs.google.com/spreadsheets/d/s/edit#gid=7')
    expect(html).toContain('<a href="https://docs.google.com/spreadsheets/d/s/edit#gid=7"')
    expect(html).toMatch(/<a [^>]*color:#ff0000/i)
    expect(html).toContain('>Link to settings tab</span></a>')
  })

  it('is unchanged without a link', () => {
    expect(toolLabel('Discussion')).not.toContain('<a ')
  })

  it('still reads as a tool line to the dropdown-chip pass', () => {
    // The chip pass matches on text only, so a linked phrase must leave the text the same.
    const content = [
      { startIndex: 1, endIndex: 34, paragraph: { elements: [{ startIndex: 1, textRun: { content: 'Quiz (Classic); Link to settings tab\n' } }] } },
    ]
    expect(planToolChips(content).chips).toBe(1)
  })
})

describe('linkRuns', () => {
  it('links each run and returns to plain text after it', () => {
    const text = 'Module 1 Quiz\nModule 2 Quiz'
    expect(
      linkRuns({ text, links: [{ start: 0, end: 13, uri: 'u1' }, { start: 14, end: 27, uri: 'u2' }] }).map((r) => [
        r.startIndex,
        (r.format.link as { uri: string } | undefined)?.uri ?? null,
      ]),
    ).toEqual([
      [0, 'u1'],
      [13, null],
      [14, 'u2'],
    ])
  })
})
