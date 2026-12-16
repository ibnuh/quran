/**
 * Reproduce: continuous playback stops at the end of a surah. The next surah
 * loads but stays paused (Play button, no error). Seen when the next surah was
 * already in the in-memory cache (preloaded near the end of the current one),
 * which is always the case for short surahs and for pages opened at /S/A.
 *
 * Each case opens a path, presses Play, lets the audio run to the end of the
 * surah and checks that the following surah(s) actually play.
 *
 * Usage: BASE_URL=http://127.0.0.1:4189 node scripts/repro-auto-advance.mjs [case ...]
 *   case = <path>[@<surah>:<verseIndex>]   (prefs seeded before the first load)
 *   default cases: /112 (next surah cached), /112/4, and /@1:6 (next surah not cached)
 * RECITER=jibreel selects a per-verse reciter (default alafasy, full surah).
 * ADVANCES=2 also waits for the second advance (112 -> 113 -> 114).
 * Service workers are blocked. Exit code 1 when any case fails.
 */
import { chromium } from '@playwright/test'

const BASE = process.env.BASE_URL || 'http://127.0.0.1:4189'
const RECITER = process.env.RECITER || 'alafasy'
const ADVANCES = Number(process.env.ADVANCES || 1)
const CASES = process.argv.slice(2).length ? process.argv.slice(2) : ['/112', '/112/4', '/@1:6']

const STORE = `document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('player')`

async function runCase(browser, spec) {
  const [path, seed = '112:0'] = spec.split('@')
  const [seedSurah, seedVerse] = seed.split(':').map(Number)
  const context = await browser.newContext({ serviceWorkers: 'block' })
  await context.addInitScript(
    ({ reciter, seedSurah, seedVerse }) => {
      // Keep every Audio element the app creates reachable from the test.
      const Orig = window.Audio
      window.__audios = []
      window.Audio = function (...args) {
        const a = new Orig(...args)
        window.__audios.push(a)
        return a
      }
      window.Audio.prototype = Orig.prototype
      localStorage.setItem('quran-debug-audio', '1')
      if (!sessionStorage.getItem('seeded')) {
        sessionStorage.setItem('seeded', '1')
        localStorage.setItem(
          'quran-player-prefs',
          JSON.stringify({ version: 2, surah: seedSurah, verse: seedVerse, reciter })
        )
      }
    },
    { reciter: RECITER, seedSurah, seedVerse }
  )
  const page = await context.newPage()
  const logs = []
  page.on('console', m => {
    const t = m.text()
    if (t.includes('[audio]') || t.includes('[playback]')) {
      logs.push(t.slice(0, 160))
    }
  })
  page.on('requestfailed', r => {
    if (/\.mp3/.test(r.url())) {
      logs.push(`requestfailed ${r.url().slice(-50)} ${r.failure()?.errorText}`)
    }
  })
  await page.goto(BASE + path, { waitUntil: 'networkidle', timeout: 60000 })
  await page.waitForFunction(`!${STORE}.isLoading && ${STORE}.canPlayAudio`, null, {
    timeout: 30000
  })
  const startSurah = await page.evaluate(`${STORE}.currentSurahNum`)
  await page.locator('button.play-btn').click()
  const steps = []
  for (let i = 1; i <= ADVANCES; i++) {
    const target = startSurah + i
    const reached = await page
      .waitForFunction(`${STORE}.currentSurahNum === ${target}`, null, { timeout: 120000 })
      .then(
        () => true,
        () => false
      )
    // Give the next surah time to start, then require audible progress.
    await page.waitForTimeout(6000)
    const state = await page.evaluate(`(() => {
      const st = ${STORE}
      const playing = window.__audios.filter(a => !a.paused && a.currentTime > 0.5)
      return {
        surah: st.currentSurahNum,
        url: location.pathname,
        playingSrc: playing.map(a => (a.currentSrc || '').slice(-30)),
        label: document.querySelector('button.play-btn')?.getAttribute('aria-label')
      }
    })()`)
    const ok =
      reached && state.surah === target && state.playingSrc.length > 0 && state.label === 'Pause'
    steps.push({ target, ok, ...state })
    if (!ok) {
      break
    }
  }
  await context.close()
  return { spec, ok: steps.length === ADVANCES && steps.every(s => s.ok), steps, logs }
}

const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] })
let failed = false
for (const c of CASES) {
  const r = await runCase(browser, c)
  console.log(`${r.ok ? 'PASS' : 'FAIL'} ${RECITER} ${c}`, JSON.stringify(r.steps))
  if (!r.ok) {
    failed = true
    console.log(
      r.logs
        .slice(-14)
        .map(l => '   ' + l)
        .join('\n')
    )
  }
}
await browser.close()
process.exitCode = failed ? 1 : 0
