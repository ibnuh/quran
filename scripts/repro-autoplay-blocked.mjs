/**
 * Reproduce: a play() the autoplay policy refuses (no user gesture) ran the
 * whole recovery chain, ending in loadViaBlob, which downloads the complete
 * MP3 (up to ~143 MB for a long surah) into memory and then fails anyway.
 *
 * Runs Chromium with its own autoplay policy (no --autoplay-policy flag). An in-page
 * timer clicks Play, which carries no user activation, so play() must reject
 * with NotAllowedError. A real click afterwards must start playback. The harness must not evaluate in the page before that
 * click: Playwright evaluates with a user gesture. PASS when the rejection was seen, no fetch() of the
 * MP3 happened, and the button settles on a tappable "Play".
 *
 * Usage: BASE_URL=http://127.0.0.1:4189 node scripts/repro-autoplay-blocked.mjs [path]
 * (default path /2, a 143 MB full-surah file for Alafasy). Service workers are blocked.
 */
import { chromium } from '@playwright/test'

const BASE = process.env.BASE_URL || 'http://127.0.0.1:4189'
const PATH = process.argv[2] || '/2'
const RECITER = process.env.RECITER || 'alafasy'

// No --autoplay-policy flag: Chromium's own policy applies.
const browser = await chromium.launch({ headless: process.env.HEADED !== '1' })
const context = await browser.newContext({ serviceWorkers: 'block' })
await context.addInitScript(reciter => {
  localStorage.setItem('quran-debug-audio', '1')
  localStorage.setItem('quran-player-prefs', JSON.stringify({ version: 2, reciter }))
  // Click Play from a timer once audio is ready: no user activation.
  const timer = setInterval(() => {
    try {
      const st = document
        .querySelector('#app')
        ?.__vue_app__?.config.globalProperties.$pinia._s.get('player')
      const btn = document.querySelector('button.play-btn')
      if (st && !st.isLoading && st.canPlayAudio && btn && !btn.disabled) {
        clearInterval(timer)
        window.__clickedAt = Date.now()
        window.__activation = navigator.userActivation && {
          hasBeenActive: navigator.userActivation.hasBeenActive,
          isActive: navigator.userActivation.isActive
        }
        console.info('[autoplay-test] clicked', JSON.stringify(window.__activation))
        btn.click()
      }
    } catch {
      // not mounted yet
    }
  }, 250)
}, RECITER)
const page = await context.newPage()
const logs = []
page.on('console', m => {
  if (m.text().includes('[audio]')) {
    logs.push(m.text().slice(0, 140))
  }
})
const mp3Fetches = []
page.on('request', r => {
  if (/\.mp3/.test(r.url()) && r.resourceType() === 'fetch') {
    mp3Fetches.push(r.url())
  }
})
// Nothing may run page.evaluate()/waitForFunction() before the click:
// Playwright evaluates with a user gesture, which would allow the play().
const clicked = page.waitForEvent('console', {
  predicate: m => m.text().startsWith('[autoplay-test] clicked'),
  timeout: 60000
})
await page.goto(BASE + PATH, { waitUntil: 'commit', timeout: 60000 })
console.log((await clicked).text())
await page.waitForTimeout(15000)
const state = await page.evaluate(`({
  label: document.querySelector('button.play-btn')?.getAttribute('aria-label'),
  activation: window.__activation,
  failedBanner: !!Array.from(document.querySelectorAll('button')).find(b => /retry/i.test(b.getAttribute('aria-label') || ''))
})`)

// The blocked state must be tappable: a real click (user activation) plays,
// at the verse the page was opened at.
await page.mouse.move(200, 300)
await page.locator('button.play-btn').click()
await page.waitForTimeout(4000)
const tapped = await page.evaluate(() => {
  const st = document
    .querySelector('#app')
    .__vue_app__.config.globalProperties.$pinia._s.get('player')
  return {
    label: document.querySelector('button.play-btn')?.getAttribute('aria-label'),
    verse: st.currentVerse?.number
  }
})
await page.waitForTimeout(1500)
const tappedLabelLater = await page.evaluate(() =>
  document.querySelector('button.play-btn')?.getAttribute('aria-label')
)
state.afterTap = { ...tapped, labelLater: tappedLabelLater }
await browser.close()

const rejected = logs.some(l => /NotAllowedError/.test(l))
const blob = logs.filter(l => /loadViaBlob/.test(l))
const ok =
  rejected &&
  mp3Fetches.length === 0 &&
  blob.length === 0 &&
  state.label === 'Play' &&
  tapped.label === 'Pause'
console.log(
  `${ok ? 'PASS' : 'FAIL'} ${PATH}`,
  JSON.stringify({ rejected, mp3Fetches, blobLogs: blob, ...state })
)
if (!ok || process.env.VERBOSE) {
  console.log(
    logs
      .slice(-14)
      .map(l => '   ' + l)
      .join('\n')
  )
}
if (!rejected) {
  console.log('play() was not refused: this run does not exercise the autoplay path')
}
process.exitCode = ok ? 0 : 1
