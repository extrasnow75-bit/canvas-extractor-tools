import { describe, expect, it } from 'vitest'
import { planHeadingIds, planLineSpacing, planPageLayout, BLUEPRINT_MARGIN_PT, type HeadingIdElement } from './docsHeadingIds'

const para = (start: number, text: string, style: Record<string, unknown>, textStyle: Record<string, unknown> = {}): HeadingIdElement => ({
  startIndex: start,
  endIndex: start + text.length,
  paragraph: {
    elements: [{ startIndex: start, endIndex: start + text.length, textRun: { content: text, textStyle } }],
    paragraphStyle: style,
  },
})

const EMPTY_BORDER = { color: {}, dashStyle: 'SOLID', padding: { unit: 'PT' }, width: { unit: 'PT' } }
const BLUE_BORDER = { color: { color: { rgbColor: { blue: 1 } } }, dashStyle: 'SOLID', width: { magnitude: 1.5, unit: 'PT' } }

describe('planHeadingIds', () => {
  it('switches a heading without an id to normal text and back, keeping its look', () => {
    const blue = { foregroundColor: { color: { rgbColor: { blue: 0.6 } } }, weightedFontFamily: { fontFamily: 'Arial', weight: 400 } }
    const content = [
      { endIndex: 1 },
      para(1, '1.01 Quiz\n', { namedStyleType: 'HEADING_2', spaceAbove: { magnitude: 6, unit: 'PT' }, borderTop: EMPTY_BORDER, borderBottom: BLUE_BORDER }, blue),
      para(11, 'Body\n', { namedStyleType: 'NORMAL_TEXT' }),
    ]
    const { requests, headings } = planHeadingIds(content)
    expect(headings).toBe(1)
    expect(requests).toEqual([
      { updateParagraphStyle: { range: { startIndex: 1, endIndex: 10 }, paragraphStyle: { namedStyleType: 'NORMAL_TEXT' }, fields: 'namedStyleType' } },
      {
        updateParagraphStyle: {
          range: { startIndex: 1, endIndex: 10 },
          paragraphStyle: { namedStyleType: 'HEADING_2', spaceAbove: { magnitude: 6, unit: 'PT' }, borderBottom: BLUE_BORDER },
          fields: 'namedStyleType,spaceAbove,borderBottom',
        },
      },
      { updateTextStyle: { range: { startIndex: 1, endIndex: 11 }, textStyle: blue, fields: 'foregroundColor,weightedFontFamily' } },
    ])
  })

  it('leaves headings that already have an id, and empty headings, alone', () => {
    const content = [
      para(1, 'Linked\n', { namedStyleType: 'HEADING_2', headingId: 'h.abc' }),
      para(8, '\n', { namedStyleType: 'HEADING_3' }),
    ]
    expect(planHeadingIds(content)).toEqual({ requests: [], headings: 0 })
  })
})

describe('planLineSpacing', () => {
  it('sets the whole body to the given spacing', () => {
    expect(planLineSpacing([{ endIndex: 1 }, para(1, 'Text\n', {})], 115)).toEqual([
      { updateParagraphStyle: { range: { startIndex: 1, endIndex: 5 }, paragraphStyle: { lineSpacing: 115 }, fields: 'lineSpacing' } },
    ])
  })
})

describe('planPageLayout', () => {
  it('sets 0.3-inch margins, the line spacing, and 35pt above / 1pt below each Heading 4', () => {
    const content = [
      { endIndex: 1 },
      para(1, 'Item\n', { namedStyleType: 'HEADING_4' }),
      para(6, 'Page\n', { namedStyleType: 'NORMAL_TEXT' }),
    ]
    const requests = planPageLayout(content, 115)
    const pt = (magnitude: number) => ({ magnitude, unit: 'PT' })
    expect(BLUEPRINT_MARGIN_PT).toBeCloseTo(0.3 * 72)
    expect(requests).toEqual([
      {
        updateDocumentStyle: {
          documentStyle: { marginTop: pt(21.6), marginBottom: pt(21.6), marginLeft: pt(21.6), marginRight: pt(21.6) },
          fields: 'marginTop,marginBottom,marginLeft,marginRight',
        },
      },
      { updateParagraphStyle: { range: { startIndex: 1, endIndex: 10 }, paragraphStyle: { lineSpacing: 115 }, fields: 'lineSpacing' } },
      { updateParagraphStyle: { range: { startIndex: 1, endIndex: 6 }, paragraphStyle: { spaceAbove: pt(35), spaceBelow: pt(1) }, fields: 'spaceAbove,spaceBelow' } },
    ])
  })

  it('leaves Heading 4 spacing alone when asked (the Clean document), keeping margins and line spacing', () => {
    const content = [{ endIndex: 1 }, para(1, 'Step 1\n', { namedStyleType: 'HEADING_4' })]
    const requests = planPageLayout(content, 115, false)
    expect(requests).toHaveLength(2)
    expect(JSON.stringify(requests)).not.toContain('spaceAbove')
  })

  it('spaces only Heading 4s followed by a tool line, not a large page\'s own <h4>', () => {
    const content = [
      { endIndex: 1 },
      para(1, 'Week 1 Reading\n', { namedStyleType: 'HEADING_4' }),
      para(16, 'Assignment; Link to settings tab\n', { namedStyleType: 'NORMAL_TEXT' }),
      para(49, 'Step 1\n', { namedStyleType: 'HEADING_4' }),
      para(56, 'Pick a topic.\n', { namedStyleType: 'NORMAL_TEXT' }),
      para(70, 'Pages to read\n', { namedStyleType: 'HEADING_4' }),
      para(84, 'Pages 1 to 20\n', { namedStyleType: 'NORMAL_TEXT' }),
    ]
    const spaced = planPageLayout(content, 115).filter((r) => JSON.stringify(r).includes('spaceAbove'))
    expect(spaced).toHaveLength(1)
    expect(JSON.stringify(spaced[0])).toContain('"startIndex":1,')
  })
})
