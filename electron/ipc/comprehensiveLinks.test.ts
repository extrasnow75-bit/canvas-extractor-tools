import { describe, it, expect } from 'vitest'
import { toolLabel } from './blueprintFormat'
import { linkRuns, rowLayout } from './sheetsLayout'
import { planToolChips } from './docsToolChips'

describe('toolLabel with a settings-tab link', () => {
  it('names the item and styles the link as an ordinary link', () => {
    const html = toolLabel('Quiz (Classic)', { href: 'https://docs.google.com/spreadsheets/d/s/edit#gid=7', itemName: '1.09 Module Quiz' })
    expect(html).toContain('<a href="https://docs.google.com/spreadsheets/d/s/edit#gid=7"')
    expect(html).toMatch(/<a [^>]*color:#0000EE;text-decoration:underline/)
    expect(html).toMatch(/<a [^>]*font-weight:normal/)
    expect(html).toContain('>Link to 1.09 Module Quiz settings tab</span></a>')
  })

  it('is unchanged without a link', () => {
    expect(toolLabel('Discussion')).not.toContain('<a ')
  })

  it('still reads as a tool line to the dropdown-chip pass', () => {
    // The chip pass matches on text only, so a linked phrase must leave the text the same.
    const content = [
      { startIndex: 1, endIndex: 34, paragraph: { elements: [{ startIndex: 1, textRun: { content: 'Quiz (Classic); Link to settings tab\n' } }] } },
      { startIndex: 40, endIndex: 90, paragraph: { elements: [{ startIndex: 40, textRun: { content: 'Quiz (Classic); Link to 1.09 Module Quiz settings tab\n' } }] } },
    ]
    expect(planToolChips(content).chips).toBe(2)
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

describe('rowLayout with a value link', () => {
  it('links an extracted value the way the template links its placeholders', () => {
    const layout = rowLayout(
      { label: 'Link to Rubric', key: 'link_to_rubric', kind: 'text', default: 'Template Rubrics', valueLink: 'https://docs.google.com/document/d/r/edit#heading=h.r' },
      new Map([['link_to_rubric', 'Bird Count Rubric']]),
    )
    expect(layout.link).toBe('https://docs.google.com/document/d/r/edit#heading=h.r')
  })
})
