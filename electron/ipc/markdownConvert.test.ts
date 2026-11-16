import { describe, it, expect } from 'vitest'
import { htmlToMarkdown, tidyHardBreaks } from './markdownConvert'

const md = (html: string) => htmlToMarkdown(html).markdown

describe('plain structure becomes markdown', () => {
  it('headings, emphasis, paragraphs and hard breaks', () => {
    expect(md('<h2>Goals</h2><p>Do <strong>this</strong> and <em>that</em>.<br>Next line</p>')).toBe(
      '## Goals\n\nDo **this** and *that*.\\\nNext line',
    )
  })

  it('lists use one space after the marker, and nest', () => {
    expect(md('<ul><li>One</li><li>Two<ul><li>Nested</li></ul></li></ul>')).toBe('- One\n- Two\n  - Nested')
    expect(md('<ol><li>First</li><li>Second</li></ol>')).toBe('1. First\n2. Second')
    expect(md('<ol start="3"><li>Third</li></ol>')).toBe('3. Third')
  })

  it('links and images keep their targets and drop Canvas-only attributes', () => {
    const out = md(
      '<p>See <a class="instructure_file_link" href="https://x.instructure.com/courses/7/files/5/download?wrap=1" data-api-endpoint="y" data-api-returntype="File">the file</a>' +
        '<img src="/courses/7/files/9/preview" alt="A chart" width="10" data-id="1"></p>',
    )
    expect(out).toBe('See [the file](https://x.instructure.com/courses/7/files/5/download?wrap=1)![A chart](/courses/7/files/9/preview)')
    expect(out).not.toContain('data-')
  })

  it('code blocks are fenced', () => {
    expect(md('<pre><code>let a = 1\n</code></pre>')).toBe('```\nlet a = 1\n```')
  })

  it('drops inline styling, scripts and non-breaking spaces', () => {
    expect(md('<p><span style="color:red">red</span>&nbsp;text</p><script>alert(1)</script>')).toBe('red text')
  })

  it('returns nothing for empty or missing input', () => {
    expect(md('')).toBe('')
    expect(md('   ')).toBe('')
    expect(htmlToMarkdown(null).markdown).toBe('')
    expect(htmlToMarkdown(undefined).keptHtml).toEqual({})
  })
})

describe('tables', () => {
  it('a table with a header row becomes a pipe table', () => {
    expect(
      md('<table><thead><tr><th>A</th><th>B</th></tr></thead><tbody><tr><td>1</td><td>2</td></tr></tbody></table>'),
    ).toBe('| A | B |\n| --- | --- |\n| 1 | 2 |')
  })

  it('escapes a pipe inside a cell so it does not start a new column', () => {
    const out = md('<table><thead><tr><th>A|B</th></tr></thead><tbody><tr><td>x|y</td></tr></tbody></table>')
    expect(out).toContain('| A\\|B |')
    expect(out).toContain('| x\\|y |')
  })

  it('puts a multi-paragraph cell on one line', () => {
    const out = md('<table><thead><tr><th>H</th></tr></thead><tbody><tr><td><p>one</p><p>two</p></td></tr></tbody></table>')
    expect(out.split('\n')).toHaveLength(3)
    expect(out).toContain('| one two |')
  })

  it('keeps a table with merged cells as HTML instead of flattening it', () => {
    const r = htmlToMarkdown('<table><tr><th colspan="2">H</th></tr><tr><td>a</td><td>b</td></tr></table>')
    expect(r.markdown).toContain('<table>')
    expect(r.markdown).toContain('colspan="2"')
    expect(r.keptHtml).toEqual({ table: 1 })
  })

  it('keeps a table whose cells hold a list', () => {
    const r = htmlToMarkdown('<table><thead><tr><th>H</th></tr></thead><tbody><tr><td><ul><li>x</li></ul></td></tr></tbody></table>')
    expect(r.markdown).toContain('<ul>')
    expect(r.keptHtml.table).toBe(1)
  })

  it('keeps a table with no header row', () => {
    const r = htmlToMarkdown('<table><tbody><tr><td>1</td><td>2</td></tr></tbody></table>')
    expect(r.markdown).toContain('<table>')
  })
})

describe('markup markdown cannot say is kept as raw HTML', () => {
  it('keeps a styled box whole, and counts it', () => {
    const r = htmlToMarkdown(
      '<div class="callout" style="border:1px solid red"><p>Hello</p><p>World</p></div><p>After</p>',
    )
    expect(r.keptHtml).toEqual({ div: 1 })
    expect(r.markdown).toContain('<div class="callout" style="border:1px solid red">')
    expect(r.markdown).toContain('<p>Hello</p>')
    expect(r.markdown.endsWith('After')).toBe(true)
  })

  it('removes blank lines and indentation inside kept HTML, which would split the block', () => {
    const r = htmlToMarkdown('<div style="color:red">\n\n    <p>One</p>\n\n\n    <p>Two</p>\n</div>')
    const block = r.markdown
    expect(block).not.toMatch(/\n\s*\n/)
    expect(block.split('\n').every((l) => l === l.trimStart())).toBe(true)
  })

  it('unwraps a plain div with no styling', () => {
    const r = htmlToMarkdown('<div><p>Just text</p></div>')
    expect(r.markdown).toBe('Just text')
    expect(r.keptHtml).toEqual({})
  })

  it('keeps embeds that would otherwise vanish', () => {
    const r = htmlToMarkdown('<p>Watch:</p><iframe src="https://youtu.be/x" width="560"></iframe>')
    expect(r.markdown).toContain('<iframe src="https://youtu.be/x" width="560"></iframe>')
    expect(r.keptHtml).toEqual({ iframe: 1 })
  })

  it('strips data-* attributes from kept HTML too', () => {
    const r = htmlToMarkdown('<div style="color:red" data-canvas-id="9"><p>x</p></div>')
    expect(r.markdown).not.toContain('data-')
  })
})

describe('line breaks that break nothing', () => {
  it('drops a break ending a list item, as Canvas editors leave them', () => {
    expect(md('<ol><li>Be kind.<br></li><li>Next</li></ol>')).toBe('1. Be kind.\n2. Next')
  })

  it('drops a break before a nested list', () => {
    const out = md('<ul><li>Birds identified<br><ul><li>sub one</li></ul></li></ul>')
    expect(out).not.toMatch(/\\$/m)
    expect(out).toContain('- Birds identified\n  - sub one')
  })

  it('drops a break at the end of a paragraph and a paragraph made only of a break', () => {
    expect(md('<p>Prerequisites: PRO 323<br></p><p><br></p><p>Next</p>')).toBe('Prerequisites: PRO 323\n\nNext')
  })

  it('keeps a break between two lines of text', () => {
    expect(md('<p>Line one<br>Line two</p>')).toBe('Line one\\\nLine two')
  })

  it('tidyHardBreaks handles the patterns found in a real export', () => {
    const before = [
      '3. Feel free to include references to the readings.\\',
      '   \\',
      '4. Done.',
      '',
      'Prerequisites: PRO 323, ENGL 777\\',
      '\\',
      '',
      '- Birds Identified: species and notes.\\',
      '    \\',
      '  - sub item',
      '',
      'Keep this break\\',
      'between two lines.',
    ].join('\n')
    expect(tidyHardBreaks(before)).toBe(
      [
        '3. Feel free to include references to the readings.',
        '4. Done.',
        '',
        'Prerequisites: PRO 323, ENGL 777',
        '',
        '- Birds Identified: species and notes.',
        '  - sub item',
        '',
        'Keep this break\\',
        'between two lines.',
      ].join('\n'),
    )
  })

  it('leaves an escaped backslash and code blocks alone', () => {
    expect(tidyHardBreaks('Path C:\\\\')).toBe('Path C:\\\\')
    expect(tidyHardBreaks('```\nline\\\n\\\n```')).toBe('```\nline\\\n\\\n```')
  })

  it('joins a heading that a leading break split from its words', () => {
    expect(tidyHardBreaks('Intro\n\n### \\\nAssignment Weight\n\nBody')).toBe('Intro\n\n### Assignment Weight\n\nBody')
    expect(md('<h3><br>Grading Scale</h3><p>Text</p>')).toBe('### Grading Scale\n\nText')
  })

  it('removes a break at the very end of the text', () => {
    expect(tidyHardBreaks('Last line\\')).toBe('Last line')
  })
})
