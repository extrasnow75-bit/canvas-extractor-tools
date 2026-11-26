import { describe, expect, it } from 'vitest'
import { containBody } from './htmlContain'

describe('containBody', () => {
  it('leaves balanced HTML alone', () => {
    const html = '<p>Hello <a href="https://x.test">there</a><br><img src="a.png"></p>'
    expect(containBody(html)).toBe(html)
  })

  it('closes a link left open so it cannot swallow what follows', () => {
    expect(containBody('<p>Read <a href="https://evil.test">this')).toBe('<p>Read <a href="https://evil.test">this</a></p>')
  })

  it('closes a hidden span left open', () => {
    expect(containBody('<div><span style="display:none">gone')).toBe('<div><span style="display:none">gone</span></div>')
  })

  it('treats closing an outer element as closing what is open inside it', () => {
    expect(containBody('<div><b>bold</div><i>x')).toBe('<div><b>bold</div><i>x</i>')
  })

  it('is not fooled by ">" inside an attribute or tags inside a comment', () => {
    expect(containBody('<a title="a > b" href="#">x</a><!-- <div> -->')).toBe('<a title="a > b" href="#">x</a><!-- <div> -->')
  })

  it('ignores tag-like text inside a script', () => {
    expect(containBody('<script>if (a<b) { document.write("<div>") }</script><p>x</p>')).toBe(
      '<script>if (a<b) { document.write("<div>") }</script><p>x</p>',
    )
  })

  it('removes a refresh redirect, in any quoting', () => {
    expect(containBody('<meta http-equiv="refresh" content="0;url=https://evil.test"><p>x</p>')).toBe('<p>x</p>')
    expect(containBody("<META HTTP-EQUIV='Refresh' CONTENT='0'>ok")).toBe('ok')
    expect(containBody('<meta http-equiv=refresh content=0>ok')).toBe('ok')
  })
})
