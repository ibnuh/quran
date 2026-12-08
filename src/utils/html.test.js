import { describe, it, expect } from 'vitest'
import { sanitizeHtml, sanitizeHighlight, htmlToPlainText } from './html.js'

describe('htmlToPlainText', () => {
  it('returns empty string for empty input', () => {
    expect(htmlToPlainText('')).toBe('')
    expect(htmlToPlainText(null)).toBe('')
  })

  it('strips tags and decodes entities', () => {
    expect(htmlToPlainText('Allah is a <i>proper</i> name &amp; title.')).toBe(
      'Allah is a proper name & title.'
    )
  })

  it('turns br and p into newlines', () => {
    expect(htmlToPlainText('Line one<br>Line two</p><p>Line three')).toBe(
      'Line one\nLine two\nLine three'
    )
  })

  it('decodes BMP numeric entities', () => {
    expect(htmlToPlainText('&#65;&#x62;')).toBe('Ab')
    // Arabic ornate parenthesis U+FD3E via decimal reference.
    expect(htmlToPlainText('&#64830;')).toBe('\uFD3E')
  })

  it('decodes astral numeric entities as whole code points', () => {
    // U+1EE00 ARABIC MATHEMATICAL ALEF is above the BMP; fromCharCode would
    // truncate it to a lone surrogate.
    expect(htmlToPlainText('&#x1EE00;')).toBe('\u{1EE00}')
    expect(htmlToPlainText('&#125440;')).toBe('\u{1EA00}')
  })

  it('leaves out-of-range numeric entities untouched', () => {
    expect(htmlToPlainText('&#x110000;')).toBe('&#x110000;')
    expect(htmlToPlainText('&#99999999;')).toBe('&#99999999;')
  })
})

describe('sanitizeHtml', () => {
  it('returns empty string for empty input', () => {
    expect(sanitizeHtml('')).toBe('')
    expect(sanitizeHtml(null)).toBe('')
  })

  it('strips script tags', () => {
    // Script element is removed; its text content may remain (DOMPurify default).
    const out = sanitizeHtml('Hello <script>alert(1)</script>world')
    expect(out).not.toMatch(/<script/i)
    expect(out).toContain('Hello')
    expect(out).toContain('world')
  })

  it('strips inline event handlers', () => {
    const out = sanitizeHtml('<p onclick="alert(1)">safe</p>')
    expect(out).not.toMatch(/onclick/i)
    expect(out).toContain('safe')
  })

  it('neutralizes javascript: URLs', () => {
    const out = sanitizeHtml('<a href="javascript:alert(1)">x</a>')
    expect(out).not.toMatch(/javascript:/i)
  })

  it('strips iframe and object tags', () => {
    const out = sanitizeHtml('<iframe src="https://evil.test"></iframe><p>ok</p>')
    expect(out).not.toMatch(/iframe/i)
    expect(out).toContain('ok')
  })

  it('strips style tags', () => {
    const out = sanitizeHtml('<style>body{display:none}</style><p>text</p>')
    expect(out).not.toMatch(/<style/i)
    expect(out).toContain('text')
  })

  it('keeps safe formatting tags used by tafsir', () => {
    const out = sanitizeHtml('<p><strong>Title</strong> and <em lang="ar">كلمة</em></p>')
    expect(out).toContain('<strong>')
    expect(out).toContain('<em')
    expect(out).toContain('lang="ar"')
  })

  it('blocks data: URLs in href', () => {
    const out = sanitizeHtml('<a href="data:text/html,<script>alert(1)</script>">x</a>')
    expect(out).not.toMatch(/data:/i)
  })
})

describe('sanitizeHighlight', () => {
  it('returns empty string for empty input', () => {
    expect(sanitizeHighlight('')).toBe('')
    expect(sanitizeHighlight(null)).toBe('')
  })

  it('keeps em match markers', () => {
    expect(sanitizeHighlight('Have <em>mercy</em> on me')).toBe('Have <em>mercy</em> on me')
  })

  it('strips attributes from em', () => {
    expect(sanitizeHighlight('<em class="x" onclick="alert(1)">a</em>')).toBe('<em>a</em>')
  })

  it('strips scripts, event handlers and other tags but keeps their text', () => {
    const out = sanitizeHighlight(
      '<a href="javascript:alert(1)">link</a><img src=x onerror="alert(1)"><script>alert(1)</script><b>bold</b>'
    )
    expect(out).toBe('linkbold')
  })

  it('drops footnote markers together with their digits', () => {
    expect(sanitizeHighlight('Allah<sup foot_note="123">1</sup> is <em>merciful</em>')).toBe(
      'Allah is <em>merciful</em>'
    )
  })
})
