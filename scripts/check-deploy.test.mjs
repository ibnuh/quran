// Unit tests for the pure parts of scripts/check-deploy.mjs.
// Run with `npm run test:scripts` (node:test, no dependencies).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  parseVersion,
  commitMatches,
  checkRoot,
  checkServiceWorker,
  checkManifest,
  checkMissingAsset,
  parseArgs
} from './check-deploy.mjs'

const SHA = '143e5d9a1b2c3d4e5f60718293a4b5c6d7e8f901'

function response(status, headers = {}) {
  return { status, headers: new Headers(headers) }
}

test('parseVersion reads the short hash and rejects anything else', () => {
  assert.equal(parseVersion('{"commit":"143e5d9"}'), '143e5d9')
  assert.equal(parseVersion('{"commit":""}'), null)
  assert.equal(parseVersion('{}'), null)
  assert.equal(parseVersion('{"commit":"not a hash"}'), null)
  assert.equal(parseVersion('<!doctype html><html></html>'), null)
})

test('commitMatches compares the served hash as a prefix of the full SHA', () => {
  assert.equal(commitMatches('143e5d9', SHA), true)
  assert.equal(commitMatches('143E5D9', SHA), true)
  assert.equal(commitMatches('a34dc06', SHA), false)
  assert.equal(commitMatches('', SHA), false)
  assert.equal(commitMatches(null, SHA), false)
})

test('checkRoot requires HTML and the security headers', () => {
  const good = response(200, {
    'content-type': 'text/html; charset=utf-8',
    'content-security-policy': "default-src 'self'",
    'strict-transport-security': 'max-age=31536000',
    'x-content-type-options': 'nosniff'
  })
  assert.deepEqual(checkRoot(good), [])

  const bad = checkRoot(response(500, { 'content-type': 'application/json' }))
  assert.equal(bad.length, 5)
  assert.match(bad.join('\n'), /answered 500/)
  assert.match(bad.join('\n'), /content-security-policy/)
  assert.match(bad.join('\n'), /strict-transport-security/)
  assert.match(bad.join('\n'), /nosniff/)
})

test('checkServiceWorker requires JavaScript served with no-store', () => {
  assert.deepEqual(
    checkServiceWorker(
      response(200, {
        'content-type': 'application/javascript',
        'cache-control': 'no-cache, no-store, must-revalidate'
      })
    ),
    []
  )
  assert.deepEqual(
    checkServiceWorker(
      response(200, {
        'content-type': 'text/javascript; charset=utf-8',
        'cache-control': 'no-store'
      })
    ),
    []
  )
  const failures = checkServiceWorker(
    response(200, { 'content-type': 'text/html', 'cache-control': 'public, max-age=0' })
  )
  assert.equal(failures.length, 2)
})

test('checkManifest requires 200', () => {
  assert.deepEqual(checkManifest(response(200)), [])
  assert.equal(checkManifest(response(404)).length, 1)
})

test('checkMissingAsset requires a 404 that is not immutable', () => {
  const path = '/assets/missing.js'
  assert.deepEqual(checkMissingAsset(path, response(404, { 'content-type': 'text/html' })), [])
  assert.equal(checkMissingAsset(path, response(200, { 'content-type': 'text/html' })).length, 1)
  assert.equal(
    checkMissingAsset(
      path,
      response(404, { 'cache-control': 'public, max-age=31536000, immutable' })
    ).length,
    1
  )
})

test('parseArgs validates usage and reads options', () => {
  assert.deepEqual(parseArgs(['https://example.com/', SHA, '--timeout=5']), {
    origin: 'https://example.com',
    sha: SHA,
    timeout: 5,
    interval: 15
  })
  assert.throws(() => parseArgs(['https://example.com']), /Usage/)
  assert.throws(() => parseArgs(['example.com', SHA]), /Usage/)
  assert.throws(() => parseArgs(['https://example.com', SHA, '--bogus']), /Unknown option/)
})
