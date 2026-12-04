import { describe, it, expect } from 'vitest'
import { toolLabel } from './blueprintFormat'
import { hyperlinkFormula, infoTabRows, linkRuns, rowLayout, valueCellA1, withoutHeading } from './sheetsLayout'
import { planToolChips } from './docsToolChips'

describe('toolLabel with a settings-tab link', () => {
  it('names the tab and styles the link as an ordinary link', () => {
    const html = toolLabel('Quiz (Classic)', { href: 'https://docs.google.com/spreadsheets/d/s/edit#gid=7', text: 'Module 1 Quiz Settings Tab' })
    expect(html).toContain('<a href="https://docs.google.com/spreadsheets/d/s/edit#gid=7"')
    expect(html).toMatch(/<a [^>]*color:#0000EE;text-decoration:underline/)
    expect(html).toMatch(/<a [^>]*font-weight:normal/)
    expect(html).toContain('>Module 1 Quiz Settings Tab</span></a>')
  })

  it('is unchanged without a link', () => {
    expect(toolLabel('Discussion')).not.toContain('<a ')
  })

  it('still reads as a tool line to the dropdown-chip pass', () => {
    // The chip pass matches on text only, so a linked phrase must leave the text the same.
    const content = [
      { startIndex: 1, endIndex: 34, paragraph: { elements: [{ startIndex: 1, textRun: { content: 'Quiz (Classic); Link to settings tab\n' } }] } },
      { startIndex: 40, endIndex: 90, paragraph: { elements: [{ startIndex: 40, textRun: { content: 'Quiz (Classic); Link to 1.09 Module Quiz settings tab\n' } }] } },
      { startIndex: 100, endIndex: 140, paragraph: { elements: [{ startIndex: 100, textRun: { content: 'Quiz (Classic); Module 1 Quiz Settings Tab B\n' } }] } },
      { startIndex: 150, endIndex: 190, paragraph: { elements: [{ startIndex: 150, textRun: { content: 'Discussion; Discussion Replies Settings Tab\n' } }] } },
    ]
    expect(planToolChips(content).chips).toBe(4)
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
  it('styles an extracted linked value as a link', () => {
    const layout = rowLayout(
      { label: 'Link to Rubric', key: 'link_to_rubric', kind: 'text', default: 'Template Rubrics', valueLink: 'https://docs.google.com/document/d/r/edit#heading=h.r' },
      new Map([['link_to_rubric', 'Bird Count Rubric']]),
    )
    // Styled as a link; the address goes in a HYPERLINK formula, not a cell-level link.
    expect(layout.link).toBeUndefined()
    expect(layout.value.underline).toBe(true)
  })
})

describe('hyperlinkFormula', () => {
  it('writes a heading link as a HYPERLINK formula', () => {
    expect(hyperlinkFormula('https://docs.google.com/document/d/abc_1-2/edit#heading=h.x1y2', '1.01 Syllabus Quiz')).toBe(
      '=HYPERLINK("https://docs.google.com/document/d/abc_1-2/edit#heading=h.x1y2", "1.01 Syllabus Quiz")',
    )
  })

  it('keeps Canvas text inside the quoted string', () => {
    const f = hyperlinkFormula('https://docs.google.com/document/d/abc/edit', 'Say "hi"", IMPORTXML("x')
    expect(f).toBe('=HYPERLINK("https://docs.google.com/document/d/abc/edit", "Say ""hi"""", IMPORTXML(""x")')
  })

  it('refuses any address the app did not build', () => {
    expect(hyperlinkFormula('https://evil.example/x', 'a')).toBeNull()
    expect(hyperlinkFormula('https://docs.google.com/document/d/abc/edit#heading=h.x"),A1', 'a')).toBeNull()
  })

  it('addresses the value cell of a template row', () => {
    expect(valueCellA1("CQ - It's a Quiz", 3)).toBe("'CQ - It''s a Quiz'!B5")
  })
})

describe('withoutHeading', () => {
  it('drops the heading part for rich-text links', () => {
    expect(withoutHeading('https://docs.google.com/document/d/abc/edit#heading=h.1')).toBe('https://docs.google.com/document/d/abc/edit')
  })
})

describe('infoTabRows', () => {
  it('lists the course, its address, the time, and each file, linked', () => {
    const rows = infoTabRows({
      courseName: 'eCampus Demo',
      courseUrl: 'https://boisestatecanvas.instructure.com/courses/1',
      when: 'November 16, 2026, 3:05 AM MST',
      files: [{ label: 'Rubrics', name: 'eCampus Demo Rubrics', url: 'https://docs.google.com/document/d/r/edit' }],
    }) as Array<{ values: Array<{ userEnteredValue: { stringValue: string }; userEnteredFormat: { textFormat: { link?: { uri: string } } } }> }>
    const cells = rows.map((r) => r.values.map((v) => v.userEnteredValue.stringValue))
    expect(cells).toEqual([
      ['Extraction Info', ''],
      ['Course', 'eCampus Demo'],
      ['Canvas course', 'https://boisestatecanvas.instructure.com/courses/1'],
      ['Extracted', 'November 16, 2026, 3:05 AM MST'],
      ['Rubrics', 'eCampus Demo Rubrics'],
    ])
    expect(rows[2].values[1].userEnteredFormat.textFormat.link?.uri).toBe('https://boisestatecanvas.instructure.com/courses/1')
    expect(rows[4].values[1].userEnteredFormat.textFormat.link?.uri).toBe('https://docs.google.com/document/d/r/edit')
  })
})

describe('template placeholder links', () => {
  it('writes the template link as a HYPERLINK formula, not a cell-level link', async () => {
    const { ASSIGNMENT_TEMPLATE, CLASSIC_QUIZ_TEMPLATE } = await import('./settingsTemplates')
    const { formulaLink } = await import('./sheetsLayout')
    const rubric = ASSIGNMENT_TEMPLATE.rows.find((r) => r.key === 'link_to_rubric')!
    const quiz = CLASSIC_QUIZ_TEMPLATE.rows.find((r) => r.key === 'quiz_questions')!
    for (const row of [rubric, quiz]) {
      const link = formulaLink(row, new Map())!
      expect(link).toBe(row.link)
      expect(hyperlinkFormula(link, String(row.default))).toBe(`=HYPERLINK("${row.link}", "${row.default}")`)
      expect(rowLayout(row, new Map()).value.underline).toBe(true)
    }
    // Once a value is extracted, the template link goes away.
    expect(formulaLink(rubric, new Map([['link_to_rubric', 'Essay rubric']]))).toBeUndefined()
  })
})
