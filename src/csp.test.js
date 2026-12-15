// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

// The Content-Security-Policy in public/_headers allows inline scripts only by
// hash. Editing an inline script in an HTML page changes its hash, and a stale
// hash makes the browser block the script on Cloudflare Pages (local dev and
// the e2e suite never see _headers). This test keeps the two in step.

const root = fileURLToPath(new URL('..', import.meta.url))
const read = path => readFileSync(root + path, 'utf8')

// Script types the browser executes. Anything else (application/ld+json,
// importmap aside) is a data block and is not subject to script-src.
const EXECUTABLE_TYPES = new Set([
  '',
  'module',
  'text/javascript',
  'application/javascript',
  'text/ecmascript',
  'application/ecmascript'
])

function inlineScripts(html) {
  const scripts = []
  for (const match of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)) {
    const attrs = match[1]
    if (/\bsrc\s*=/i.test(attrs)) {
      continue
    }
    const type = (/\btype\s*=\s*["']?([^"'\s>]+)/i.exec(attrs)?.[1] ?? '').toLowerCase()
    scripts.push({ type, body: match[2], executable: EXECUTABLE_TYPES.has(type) })
  }
  return scripts
}

function sha256(text) {
  return `'sha256-${createHash('sha256').update(text, 'utf8').digest('base64')}'`
}

function scriptSrc() {
  const headers = read('public/_headers')
  const csp = /^\s*Content-Security-Policy:\s*(.+)$/im.exec(headers)?.[1]
  expect(csp, 'public/_headers sets a Content-Security-Policy').toBeTruthy()
  const directive = csp
    .split(';')
    .map(part => part.trim().split(/\s+/))
    .find(([name]) => name === 'script-src')
  expect(directive, 'the policy has a script-src directive').toBeTruthy()
  return directive.slice(1)
}

describe('Content-Security-Policy script hashes', () => {
  const sources = scriptSrc()

  it('does not allow arbitrary inline scripts', () => {
    expect(sources).not.toContain("'unsafe-inline'")
    expect(sources).not.toContain("'unsafe-eval'")
  })

  it.each(['index.html', 'public/404.html'])(
    'lists the hash of every inline script in %s',
    file => {
      const executable = inlineScripts(read(file)).filter(script => script.executable)
      for (const script of executable) {
        expect(sources, `script-src is missing the hash of an inline script in ${file}`).toContain(
          sha256(script.body)
        )
      }
    }
  )

  it('lists no hash that matches no inline script', () => {
    const known = ['index.html', 'public/404.html'].flatMap(file =>
      inlineScripts(read(file))
        .filter(script => script.executable)
        .map(script => sha256(script.body))
    )
    const hashes = sources.filter(source => source.startsWith("'sha256-"))
    expect(hashes.filter(hash => !known.includes(hash))).toEqual([])
  })

  it('finds the theme bootstrap script in index.html', () => {
    const executable = inlineScripts(read('index.html')).filter(script => script.executable)
    expect(executable).toHaveLength(1)
    expect(executable[0].body).toContain('THEME_PRIMARY')
  })
})
