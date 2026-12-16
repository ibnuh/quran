/**
 * Real-browser regression pass over the main player controls, for one
 * full-surah reciter and one per-verse reciter.
 *
 * Steps: play, pause, resume, next verse, previous verse, jump to a later verse
 * (seek), next surah, then (from /112) auto-advance 112 -> 113 -> 114, repeat
 * verse, and a reciter switch mid-play. Each step records the verse, the
 * button label and whether audio is actually advancing.
 *
 * Usage: BASE_URL=http://127.0.0.1:4189 node scripts/repro-player-regression.mjs [reciter ...]
 * (default reciters: alafasy jibreel). Service workers are blocked. Exit code 1
 * when a step fails.
 */
import { chromium } from '@playwright/test'

const BASE = process.env.BASE_URL || 'http://127.0.0.1:4189'
const RECITERS = process.argv.slice(2).length ? process.argv.slice(2) : ['alafasy', 'jibreel']
const SWITCH_TO = { alafasy: 'sudais', jibreel: 'alafasy' }
const STORE = `document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('player')`

async function state(page) {
  const a = await page.evaluate(`(() => {
    const st = ${STORE}
    return {
      surah: st.currentSurahNum,
      verse: st.currentVerse?.number,
      reciter: st.currentReciter,
      label: document.querySelector('button.play-btn')?.getAttribute('aria-label'),
      times: window.__audios.filter(x => !x.paused).map(x => x.currentTime),
      failed: !!Array.from(document.querySelectorAll('button')).find(b => /retry/i.test(b.getAttribute('aria-label') || ''))
    }
  })()`)
  await page.waitForTimeout(1500)
  const later = await page.evaluate(
    'window.__audios.filter(x => !x.paused).map(x => x.currentTime)'
  )
  // Either direction: a repeat seeks back.
  a.advancing = later.some(t => a.times.some(t0 => Math.abs(t - t0) > 0.5))
  delete a.times
  return a
}

async function runReciter(browser, reciter) {
  const context = await browser.newContext({ serviceWorkers: 'block' })
  await context.addInitScript(r => {
    const Orig = window.Audio
    window.__audios = []
    window.Audio = function (...args) {
      const a = new Orig(...args)
      window.__audios.push(a)
      return a
    }
    window.Audio.prototype = Orig.prototype
    if (!sessionStorage.getItem('seeded')) {
      sessionStorage.setItem('seeded', '1')
      localStorage.setItem('quran-player-prefs', JSON.stringify({ reciter: r }))
    }
  }, reciter)
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', e => errors.push(e.message))
  const results = []
  const check = async (name, expect, settleMs = 3000) => {
    await page.waitForTimeout(settleMs)
    const s = await state(page)
    const problems = Object.entries(expect)
      .filter(([k, v]) => (typeof v === 'function' ? !v(s[k], s) : s[k] !== v))
      .map(([k]) => k)
    if (s.failed) {
      problems.push('failed-banner')
    }
    results.push({ name, ok: problems.length === 0, problems, ...s })
  }
  const ready = () =>
    page.waitForFunction(`!${STORE}.isLoading && ${STORE}.canPlayAudio`, null, { timeout: 30000 })
  // Controls auto-hide (inert) while playing; a mouse move brings them back.
  let wiggle = 0
  const tap = async locator => {
    wiggle = (wiggle + 1) % 2
    await page.mouse.move(200 + wiggle * 40, 300 + wiggle * 40)
    await page.waitForTimeout(400)
    await locator.click()
  }
  const btn = () => page.locator('button.play-btn')

  await page.goto(`${BASE}/36/5`, { waitUntil: 'networkidle', timeout: 60000 })
  await ready()
  await tap(btn())
  await check('play', { label: 'Pause', advancing: true, verse: 5 })
  await tap(btn())
  await check('pause', { label: 'Play', advancing: false }, 1000)
  await tap(btn())
  await check('resume', { label: 'Pause', advancing: true, verse: v => v >= 5 && v <= 6 })
  const v0 = (await state(page)).verse
  await tap(page.getByLabel('Next verse'))
  await check('next verse', {
    label: 'Pause',
    advancing: true,
    verse: v => v === v0 + 1 || v === v0 + 2
  })
  const v1 = (await state(page)).verse
  await tap(page.getByLabel('Previous verse'))
  await check('previous verse', {
    label: 'Pause',
    advancing: true,
    verse: v => v === v1 - 1 || v === v1
  })
  await tap(page.getByLabel('Jump to verse'))
  await page.locator('#jump-verse-input').fill('40')
  await page.locator('#jump-verse-input').press('Enter')
  await check('jump to verse 40', {
    label: 'Pause',
    advancing: true,
    verse: v => v === 40 || v === 41
  })
  await tap(page.getByLabel('Next surah'))
  await ready()
  await check('next surah (stops, shows Play)', { surah: 37, label: 'Play', advancing: false })
  await tap(btn())
  await check('play after next surah', { surah: 37, label: 'Pause', advancing: true })

  // Auto-advance across two surah boundaries after opening at a surah address.
  await page.goto(`${BASE}/112`, { waitUntil: 'networkidle', timeout: 60000 })
  await ready()
  await tap(btn())
  for (const target of [113, 114]) {
    await page
      .waitForFunction(`${STORE}.currentSurahNum === ${target}`, null, { timeout: 150000 })
      .catch(() => {})
    await check(
      `auto-advance into ${target}`,
      { surah: target, label: 'Pause', advancing: true },
      5000
    )
  }

  // Repeat verse on 114:1 (short): the verse must play again, not move on.
  await page.goto(`${BASE}/114/1`, { waitUntil: 'networkidle', timeout: 60000 })
  await ready()
  while ((await page.evaluate(`${STORE}.repeatMode`)) !== 'verse') {
    await tap(page.getByLabel('Cycle repeat mode'))
  }
  await tap(btn())
  await check(
    'repeat verse (after 12 s still verse 1)',
    { verse: 1, surah: 114, label: 'Pause', advancing: true },
    12000
  )
  while ((await page.evaluate(`${STORE}.repeatMode`)) !== 'none') {
    await tap(page.getByLabel('Cycle repeat mode'))
  }

  // Reciter switch mid-play.
  await page.goto(`${BASE}/36/5`, { waitUntil: 'networkidle', timeout: 60000 })
  await ready()
  await tap(btn())
  await page.waitForTimeout(3000)
  await page.evaluate(`${STORE}.setReciter('${SWITCH_TO[reciter]}')`)
  await ready()
  await check('reciter switch mid-play (stops at the verse)', {
    reciter: SWITCH_TO[reciter],
    verse: v => v >= 5 && v <= 6,
    label: 'Play'
  })
  await tap(btn())
  await check('play after reciter switch', {
    label: 'Pause',
    advancing: true,
    verse: v => v >= 5 && v <= 7
  })

  await context.close()
  return { reciter, results, errors }
}

const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] })
let failed = false
for (const r of RECITERS) {
  const out = await runReciter(browser, r)
  for (const s of out.results) {
    failed = failed || !s.ok
    const { name, ok, problems, ...rest } = s
    console.log(
      `${ok ? 'PASS' : 'FAIL'} ${r} ${name}${ok ? '' : ` (${problems.join(', ')})`}`,
      JSON.stringify(rest)
    )
  }
  if (out.errors.length) {
    failed = true
    console.log(`page errors (${r}):`, out.errors)
  }
}
await browser.close()
process.exitCode = failed ? 1 : 0
