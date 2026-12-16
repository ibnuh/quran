/**
 * Reproduce: the Play button stays labelled "Seeking audio" after Pause, then
 * Next surah (also after Pause, surah away and back). Tapping it starts audio
 * but the label never changes.
 *
 * Usage: BASE_URL=http://127.0.0.1:4189 node scripts/repro-seeking-label.mjs
 * RECITER=jibreel selects a per-verse reciter (default alafasy, full surah).
 * Exit code 1 when a label is wrong. Service workers are blocked.
 */
import { chromium } from '@playwright/test'

const BASE = process.env.BASE_URL || 'http://127.0.0.1:4189'
const RECITER = process.env.RECITER || 'alafasy'

// The main button's label changes (Play, Pause, Loading audio, Seeking audio).
const label = page =>
  page.evaluate(() => document.querySelector('button.play-btn')?.getAttribute('aria-label'))
const mainBtn = page => page.locator('button.play-btn')

async function scenario(browser, name, steps) {
  const context = await browser.newContext({ serviceWorkers: 'block' })
  await context.addInitScript(reciter => {
    localStorage.setItem('quran-debug-audio', '1')
    if (!sessionStorage.getItem('seeded')) {
      sessionStorage.setItem('seeded', '1')
      localStorage.setItem(
        'quran-player-prefs',
        JSON.stringify({ version: 2, surah: 112, verse: 0, reciter })
      )
    }
  }, RECITER)
  const page = await context.newPage()
  await page.goto(`${BASE}/112`, { waitUntil: 'networkidle', timeout: 60000 })
  await page.getByRole('button', { name: 'Play', exact: true }).waitFor({ timeout: 30000 })
  const out = await steps(page)
  await context.close()
  return { name, ...out }
}

const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] })

const results = []
results.push(
  await scenario(browser, 'pause, next surah', async page => {
    await mainBtn(page).click()
    await page.waitForTimeout(3000)
    await page.mouse.move(200, 300)
    await mainBtn(page).click()
    await page.waitForTimeout(500)
    await page.getByLabel('Next surah').click()
    await page.waitForTimeout(4000)
    const afterNext = await label(page)
    await mainBtn(page).click()
    await page.waitForTimeout(4000)
    const afterPlay = await label(page)
    return { afterNext, afterPlay, ok: afterNext === 'Play' && afterPlay === 'Pause' }
  })
)
results.push(
  await scenario(browser, 'pause, next surah, previous surah', async page => {
    await mainBtn(page).click()
    await page.waitForTimeout(3000)
    await page.mouse.move(200, 300)
    await mainBtn(page).click()
    await page.waitForTimeout(500)
    await page.getByLabel('Next surah').click()
    await page.waitForTimeout(3000)
    await page.getByLabel('Previous surah').click()
    await page.waitForTimeout(4000)
    const afterBack = await label(page)
    await mainBtn(page).click()
    await page.waitForTimeout(4000)
    const afterPlay = await label(page)
    return { afterBack, afterPlay, ok: afterBack === 'Play' && afterPlay === 'Pause' }
  })
)
results.push(
  await scenario(browser, 'offline: pause, next surah, previous surah', async page => {
    await mainBtn(page).click()
    await page.waitForTimeout(3000)
    await page.mouse.move(200, 300)
    await mainBtn(page).click()
    await page.waitForTimeout(500)
    await page.context().setOffline(true)
    await page.getByLabel('Next surah').click()
    await page.waitForTimeout(3000)
    await page.getByLabel('Previous surah').click()
    await page.waitForTimeout(4000)
    const afterBack = await label(page)
    await page.context().setOffline(false)
    return { afterBack, ok: afterBack === 'Play' }
  })
)
await browser.close()
let failed = false
for (const r of results) {
  console.log(`${r.ok ? 'PASS' : 'FAIL'} ${r.name}`, JSON.stringify(r))
  failed = failed || !r.ok
}
process.exitCode = failed ? 1 : 0
