#!/usr/bin/env node
// Verify that a commit actually went live on Cloudflare Pages.
//
// Usage: node scripts/check-deploy.mjs <origin> <full commit sha> [--timeout=<seconds>] [--interval=<seconds>]
//   e.g. node scripts/check-deploy.mjs https://quran.ibnuhx.com "$GITHUB_SHA"
//
// 1. Polls <origin>/version.json (written by the build as {"commit":"<short hash>"})
//    until its commit is a prefix of the given SHA, or times out (default 600 s).
// 2. Checks the live response headers of /, /sw.js and /manifest.webmanifest.
// 3. Checks that a missing /assets/ file is answered with a 404 that is not
//    cacheable, never with the app's index.html: a tab still running an older
//    build must not receive (and cache) HTML in place of a JavaScript chunk.
//
// Plain Node (>= 22), no dependencies. Importing this module has no side
// effects; the pure helpers below are exported for scripts/check-deploy.test.mjs.

import { pathToFileURL } from 'node:url'

const REQUEST_TIMEOUT_MS = 15000

/** The commit served in version.json, or null when the body is not usable. */
export function parseVersion(body) {
  try {
    const data = JSON.parse(body)
    const commit = data && typeof data.commit === 'string' ? data.commit.trim() : ''
    return /^[0-9a-f]{4,40}$/i.test(commit) ? commit : null
  } catch {
    return null
  }
}

/** True when the served short hash is a prefix of the full SHA being checked. */
export function commitMatches(served, sha) {
  if (typeof served !== 'string' || typeof sha !== 'string' || !served || !sha) {
    return false
  }
  return sha.toLowerCase().startsWith(served.toLowerCase())
}

function header(response, name) {
  return response.headers.get(name) || ''
}

function mediaType(response) {
  return header(response, 'content-type').split(';')[0].trim().toLowerCase()
}

/** Failures (strings) for the document at /. Empty array means it passed. */
export function checkRoot(response) {
  const failures = []
  if (response.status !== 200) {
    failures.push(`/ answered ${response.status}, expected 200`)
  }
  if (mediaType(response) !== 'text/html') {
    failures.push(`/ content-type is "${header(response, 'content-type')}", expected text/html`)
  }
  for (const name of ['content-security-policy', 'strict-transport-security']) {
    if (!header(response, name)) {
      failures.push(`/ is missing the ${name} header`)
    }
  }
  if (header(response, 'x-content-type-options').toLowerCase() !== 'nosniff') {
    failures.push(
      `/ x-content-type-options is "${header(response, 'x-content-type-options')}", expected nosniff`
    )
  }
  return failures
}

/** Failures for /sw.js: it must never be served from an HTTP cache. */
export function checkServiceWorker(response) {
  const failures = []
  if (response.status !== 200) {
    failures.push(`/sw.js answered ${response.status}, expected 200`)
  }
  if (!/^(text|application)\/(x-)?javascript$/.test(mediaType(response))) {
    failures.push(
      `/sw.js content-type is "${header(response, 'content-type')}", expected a JavaScript type`
    )
  }
  if (!/\bno-store\b/i.test(header(response, 'cache-control'))) {
    failures.push(
      `/sw.js cache-control is "${header(response, 'cache-control')}", expected it to contain no-store`
    )
  }
  return failures
}

/** Failures for /manifest.webmanifest. */
export function checkManifest(response) {
  return response.status === 200
    ? []
    : [`/manifest.webmanifest answered ${response.status}, expected 200`]
}

/** Failures for a path under /assets/ that cannot exist. */
export function checkMissingAsset(path, response) {
  const failures = []
  if (response.status !== 404) {
    failures.push(`${path} answered ${response.status}, expected 404 for a missing asset`)
  }
  if (/\bimmutable\b/i.test(header(response, 'cache-control'))) {
    failures.push(
      `${path} cache-control is "${header(response, 'cache-control')}", a missing asset must not be immutable`
    )
  }
  return failures
}

export function parseArgs(argv) {
  const options = { timeout: 600, interval: 15 }
  const positional = []
  for (const arg of argv) {
    const match = /^--(timeout|interval)=(\d+(?:\.\d+)?)$/.exec(arg)
    if (match) {
      options[match[1]] = Number(match[2])
    } else if (arg.startsWith('--')) {
      throw new Error(`Unknown option ${arg}`)
    } else {
      positional.push(arg)
    }
  }
  const [origin, sha] = positional
  if (positional.length !== 2 || !/^https?:\/\//.test(origin) || !/^[0-9a-f]{7,40}$/i.test(sha)) {
    throw new Error(
      'Usage: node scripts/check-deploy.mjs <origin> <full commit sha> [--timeout=<seconds>] [--interval=<seconds>]'
    )
  }
  return { origin: origin.replace(/\/+$/, ''), sha, ...options }
}

function request(url) {
  return fetch(url, {
    cache: 'no-store',
    headers: { 'cache-control': 'no-cache' },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
  })
}

/** What version.json currently serves, described for log and timeout messages. */
async function readServedVersion(origin) {
  const url = `${origin}/version.json?t=${Date.now()}`
  try {
    const response = await request(url)
    const body = await response.text()
    if (response.status !== 200) {
      return { commit: null, note: `HTTP ${response.status}` }
    }
    const commit = parseVersion(body)
    if (!commit) {
      return {
        commit: null,
        note: `no usable commit (content-type ${header(response, 'content-type') || 'none'}: ${JSON.stringify(body.slice(0, 60))})`
      }
    }
    return { commit, note: `commit ${commit}` }
  } catch (error) {
    return { commit: null, note: `request failed: ${error.message}` }
  }
}

async function waitForCommit({ origin, sha, timeout, interval }) {
  const deadline = Date.now() + timeout * 1000
  let last
  for (;;) {
    last = await readServedVersion(origin)
    if (commitMatches(last.commit, sha)) {
      console.log(`ok   ${origin}/version.json serves ${last.commit} (${sha})`)
      return true
    }
    console.log(`...  ${origin}/version.json: ${last.note}; waiting for ${sha.slice(0, 12)}`)
    if (Date.now() + interval * 1000 > deadline) {
      break
    }
    await new Promise(resolve => setTimeout(resolve, interval * 1000))
  }
  console.error(
    `FAIL ${sha} did not go live within ${timeout} s: ${origin}/version.json still serves ${last.note}.`
  )
  return false
}

async function main() {
  let args
  try {
    args = parseArgs(process.argv.slice(2))
  } catch (error) {
    console.error(error.message)
    process.exit(2)
  }

  if (!(await waitForCommit(args))) {
    process.exit(1)
  }

  const { origin } = args
  const missingAsset = `/assets/check-deploy-missing-${Date.now()}.js`
  const failures = []
  const checks = [
    ['/', checkRoot, failures],
    ['/sw.js', checkServiceWorker, failures],
    ['/manifest.webmanifest', checkManifest, failures],
    [missingAsset, response => checkMissingAsset(missingAsset, response), failures]
  ]

  for (const [path, check, sink] of checks) {
    let result
    try {
      const response = await request(`${origin}${path}`)
      await response.arrayBuffer()
      result = check(response)
    } catch (error) {
      result = [`${path} request failed: ${error.message}`]
    }
    sink.push(...result)
    const label = result.length ? 'FAIL' : 'ok  '
    console.log(`${label} ${path}`)
  }

  if (failures.length) {
    console.error(`\nDeploy check failed:\n${failures.map(f => `  - ${f}`).join('\n')}`)
    process.exit(1)
  }
  console.log(`\nDeploy check passed for ${args.sha}.`)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main()
}
