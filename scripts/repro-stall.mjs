/**
 * Reproduce: a CDN that stops sending bytes in the middle of a surah leaves the
 * player spinning forever. No other source is tried and no Retry appears.
 *
 * Chromium resolves download.quranicaudio.com (qurancdn, the first source for
 * Alafasy) to a local HTTPS server that sends the real file's first STALL_BYTES
 * and then holds every request open without sending more. The page opens /36,
 * presses Play and watches for WATCH_MS after the audio stops advancing.
 *
 * PASS when the player leaves the stall by itself: it plays again (another
 * source) or shows the "Playback failed" state with Retry.
 *
 * Usage: BASE_URL=http://127.0.0.1:4189 STALL_PORT=4191 node scripts/repro-stall.mjs
 * STALL_ALL=1 stalls mp3quran and everyayah too (WATCH_MS=180000 recommended).
 * Needs openssl (for a throwaway self-signed certificate). Service workers are
 * blocked. Exit code 1 when the player is still stuck at the end.
 */
import { chromium } from '@playwright/test'
import https from 'node:https'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const BASE = process.env.BASE_URL || 'http://127.0.0.1:4189'
const PORT = Number(process.env.STALL_PORT || 4191)
const STALL_BYTES = Number(process.env.STALL_BYTES || 250000)
const WATCH_MS = Number(process.env.WATCH_MS || 60000)
const SURAH = 36
// STALL_ALL=1 stalls every audio host (no fallback left): the player must end
// in the failed state with Retry.
const HOSTS = process.env.STALL_ALL
  ? ['download.quranicaudio.com', 'cdn.mp3quran.net', 'everyayah.com']
  : ['download.quranicaudio.com']
const REAL_URL = `https://download.quranicaudio.com/qdc/mishari_al_afasy/murattal/${SURAH}.mp3`
const STORE = `document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('player')`

// The real bytes for the head of the file, and its full size.
const head = await fetch(REAL_URL, {
  headers: { Range: `bytes=0-${STALL_BYTES - 1}`, 'User-Agent': 'audit-client' }
})
const prefix = Buffer.from(await head.arrayBuffer())
const total = Number((head.headers.get('content-range') || '').split('/')[1])
if (!total || prefix.length !== STALL_BYTES) {
  throw new Error(`could not fetch the file head (${head.status})`)
}

const dir = mkdtempSync(join(tmpdir(), 'stall-cert-'))
execFileSync(
  'openssl',
  [
    'req',
    '-x509',
    '-newkey',
    'rsa:2048',
    '-nodes',
    '-days',
    '1',
    '-subj',
    '/CN=localhost',
    '-keyout',
    join(dir, 'key.pem'),
    '-out',
    join(dir, 'cert.pem')
  ],
  { stdio: 'ignore' }
)
const held = new Set()
const requests = []
const server = https.createServer(
  { key: readFileSync(join(dir, 'key.pem')), cert: readFileSync(join(dir, 'cert.pem')) },
  (req, res) => {
    const m = /bytes=(\d+)-/.exec(req.headers.range || '')
    const start = m ? Number(m[1]) : 0
    requests.push(`${req.url} ${req.headers.range || '-'}`)
    const headers = { 'Content-Type': 'audio/mpeg', 'Accept-Ranges': 'bytes' }
    if (m) {
      res.writeHead(206, {
        ...headers,
        'Content-Range': `bytes ${start}-${total - 1}/${total}`,
        'Content-Length': total - start
      })
    } else {
      res.writeHead(200, { ...headers, 'Content-Length': total })
    }
    if (start < prefix.length) {
      res.write(prefix.subarray(start))
    }
    // Never send the rest and never close: the CDN went quiet.
    held.add(res)
  }
)
await new Promise(r => server.listen(PORT, '127.0.0.1', r))

const browser = await chromium.launch({
  args: [
    '--autoplay-policy=no-user-gesture-required',
    `--host-resolver-rules=${HOSTS.map(h => `MAP ${h} 127.0.0.1:${PORT}`).join(', ')}`,
    '--ignore-certificate-errors'
  ]
})
const context = await browser.newContext({ serviceWorkers: 'block', ignoreHTTPSErrors: true })
await context.addInitScript(surah => {
  const Orig = window.Audio
  window.__audios = []
  window.Audio = function (...args) {
    const a = new Orig(...args)
    window.__audios.push(a)
    return a
  }
  window.Audio.prototype = Orig.prototype
  localStorage.setItem('quran-debug-audio', '1')
  localStorage.setItem(
    'quran-player-prefs',
    JSON.stringify({ version: 2, surah, verse: 0, reciter: 'alafasy' })
  )
}, SURAH)
const page = await context.newPage()
const logs = []
page.on('console', m => {
  const t = m.text()
  if (t.includes('[audio]')) {
    logs.push(t.slice(0, 150))
  }
})

const probe = () =>
  page.evaluate(`(() => {
    const live = window.__audios.filter(x => !x.paused)
    return {
      label: document.querySelector('button.play-btn')?.getAttribute('aria-label'),
      failed: !!document.querySelector('.audio-play-failed'),
      src: live.map(x => (x.currentSrc || '').replace(/^https?:\\/\\//, '').slice(0, 60)),
      time: live.map(x => Math.round(x.currentTime * 10) / 10),
      fallbacks: ${STORE}.audioFallbacksTried
    }
  })()`)

let ok = false
try {
  await page.goto(`${BASE}/${SURAH}`, { waitUntil: 'networkidle', timeout: 60000 })
  await page.waitForFunction(`!${STORE}.isLoading && ${STORE}.canPlayAudio`, null, {
    timeout: 30000
  })
  await page.locator('button.play-btn').click()
  // Wait until the head is played out and time stops moving.
  let last = -1
  let still = 0
  const t0 = Date.now()
  while (Date.now() - t0 < 120000 && still < 3) {
    await page.waitForTimeout(1000)
    const t = await page.evaluate('Math.max(0, ...window.__audios.map(a => a.currentTime))')
    still = t > 1 && Math.abs(t - last) < 0.05 ? still + 1 : 0
    last = t
  }
  console.log(`stalled at ${last.toFixed(1)} s`, JSON.stringify(await probe()))
  const t1 = Date.now()
  let state = null
  while (Date.now() - t1 < WATCH_MS) {
    await page.waitForTimeout(2000)
    state = await probe()
    const playingElsewhere = state.src.some(s => !HOSTS.some(h => s.startsWith(h)))
    if (playingElsewhere || state.failed) {
      ok = true
      console.log(`left the stall after ${Math.round((Date.now() - t1) / 1000)} s`)
      break
    }
  }
  console.log(`${ok ? 'PASS' : 'FAIL'} stall`, JSON.stringify(state))
  if (state?.failed) {
    // Record what Retry does once every source has failed.
    await page.locator('.audio-play-failed button').first().click()
    await page.waitForTimeout(5000)
    console.log('after Retry (5 s)', JSON.stringify(await probe()))
  }
  if (!ok || process.env.VERBOSE) {
    console.log(
      logs
        .slice(-15)
        .map(l => '   ' + l)
        .join('\n')
    )
    console.log('   requests:', requests.join(' | '))
  }
} finally {
  await browser.close()
  for (const res of held) {
    res.destroy()
  }
  server.close()
  rmSync(dir, { recursive: true, force: true })
}
process.exitCode = ok ? 0 : 1
