/**
 * Reproduce: accepting an app update reloads the page at verse 1 instead of the
 * verse that was playing.
 *
 * applyWaitingServiceWorker() dispatches quran-before-sw-update, then reloads
 * once the new worker takes control (about 0.4 s in production, at most 8 s).
 * This opens /36/10, plays, waits for the playhead to move on, dispatches the
 * event, reloads after RELOAD_DELAYS ms and checks the verse after the reload.
 * No service worker is needed for the position part, so workers are blocked.
 *
 * Usage: BASE_URL=http://127.0.0.1:4189 node scripts/repro-update-reload-verse.mjs
 * RELOAD_DELAYS=400,2000 (comma separated). RECITER=jibreel for per-verse audio.
 * Exit code 1 when any reload lands on another verse.
 */
import { chromium } from '@playwright/test'

const BASE = process.env.BASE_URL || 'http://127.0.0.1:4189'
const RECITER = process.env.RECITER || 'alafasy'
const DELAYS = (process.env.RELOAD_DELAYS || '400,2000').split(',').map(Number)
const STORE = `document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('player')`

const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] })
let failed = false
for (const delay of DELAYS) {
  const context = await browser.newContext({ serviceWorkers: 'block' })
  await context.addInitScript(reciter => {
    if (!sessionStorage.getItem('seeded')) {
      sessionStorage.setItem('seeded', '1')
      localStorage.setItem('quran-player-prefs', JSON.stringify({ version: 2, reciter }))
    }
  }, RECITER)
  const page = await context.newPage()
  await page.goto(`${BASE}/36/10`, { waitUntil: 'networkidle', timeout: 60000 })
  await page.waitForFunction(`!${STORE}.isLoading && ${STORE}.canPlayAudio`, null, {
    timeout: 30000
  })
  await page.locator('button.play-btn').click()
  // Let it play into the next verse so the position is not just the deep link.
  await page.waitForFunction(`${STORE}.currentVerse?.number >= 11`, null, { timeout: 60000 })
  const before = await page.evaluate(`${STORE}.currentVerse.number`)
  await page.evaluate(() => window.dispatchEvent(new Event('quran-before-sw-update')))
  await page.waitForTimeout(delay)
  const atReload = await page.evaluate(
    `({ verse: ${STORE}.currentVerse?.number, url: location.pathname })`
  )
  await page.reload({ waitUntil: 'networkidle' })
  await page.waitForFunction(`!${STORE}.isLoading && ${STORE}.totalVerses > 0`, null, {
    timeout: 30000
  })
  await page.waitForTimeout(1000)
  const after = await page.evaluate(
    `({ verse: ${STORE}.currentVerse?.number, url: location.pathname })`
  )
  await context.close()
  const ok = after.verse === before
  failed = failed || !ok
  console.log(
    `${ok ? 'PASS' : 'FAIL'} reload after ${delay} ms`,
    JSON.stringify({ playing: before, atReload, after })
  )
}
await browser.close()
process.exitCode = failed ? 1 : 0
