import {
  test,
  expect,
  mockApi,
  mockMp3QuranTimings,
  startFresh,
  playButton,
  pauseButton,
  jumpVerseButton,
  expectVerseChip
} from './fixtures.js'

// Audio source order: qurancdn, then mp3quran.net full surah, then per-verse
// audio. The default reciter (alafasy) has all of them.

async function enableAudioSnapshot(page, failSrc = []) {
  await page.addInitScript(fail => {
    localStorage.setItem('quran-debug-audio', '1')
    window.__mockAudioFailSrc = fail
  }, failSrc)
}

function audioSnapshot(page) {
  return page.evaluate(() => window.__getAudioSnapshot?.())
}

async function goToVerse(page, n) {
  await jumpVerseButton(page).click()
  await page.locator('input[type="number"]').fill(String(n))
  await page.locator('button:has-text("Go")').click()
  await expectVerseChip(page, n)
}

test.beforeEach(async ({ page }) => {
  mockApi(page)
  await mockMp3QuranTimings(page)
})

test('uses mp3quran full-surah audio when the qurancdn API fails', async ({ page }) => {
  await page.route(/api\.qurancdn\.com/, route => route.fulfill({ status: 404, body: '' }))
  await enableAudioSnapshot(page)
  await startFresh(page)

  await goToVerse(page, 3)
  await playButton(page).click()
  await expect(pauseButton(page)).toBeVisible()
  const snap = await audioSnapshot(page)
  expect(snap.src).toContain('cdn.mp3quran.net/audio/mishary-alafasy/r1/001.mp3')
  // Verse 3 starts at 2s intro + 2 * 9s.
  expect(snap.currentTime).toBeGreaterThanOrEqual(20)
  expect(snap.currentTime).toBeLessThan(29)
  await expectVerseChip(page, 3)
})

test('switches a failing qurancdn file to mp3quran at the current verse', async ({ page }) => {
  await enableAudioSnapshot(page, ['quranicaudio.com'])
  await startFresh(page)

  await goToVerse(page, 3)
  await playButton(page).click()
  await expect(pauseButton(page)).toBeVisible()
  await expect
    .poll(async () => (await audioSnapshot(page)).src)
    .toContain('cdn.mp3quran.net/audio/mishary-alafasy/r1/001.mp3')
  const snap = await audioSnapshot(page)
  expect(snap.currentTime).toBeGreaterThanOrEqual(20)
  expect(snap.currentTime).toBeLessThan(29)
  await expectVerseChip(page, 3)
})

test('falls back to everyayah per verse when mp3quran fails too', async ({ page }) => {
  await enableAudioSnapshot(page, ['quranicaudio.com', 'mp3quran.net'])
  await startFresh(page)

  await goToVerse(page, 3)
  await playButton(page).click()
  await expect(pauseButton(page)).toBeVisible()
  await expect
    .poll(async () => (await audioSnapshot(page)).src)
    .toContain('everyayah.com/data/Alafasy_128kbps/001003.mp3')
  await expectVerseChip(page, 3)
})

test('does not loop when every source fails', async ({ page }) => {
  await enableAudioSnapshot(page, ['quranicaudio.com', 'mp3quran.net', 'everyayah.com'])
  await startFresh(page)

  await playButton(page).click()
  // Every tier is tried once, ending on everyayah, then playback gives up.
  await expect
    .poll(async () => (await audioSnapshot(page)).src, { timeout: 30000 })
    .toContain('everyayah.com/data/Alafasy_128kbps/001001.mp3')
  await expect(playButton(page)).toBeVisible({ timeout: 30000 })
  // No switch back to an earlier source afterwards.
  await page.waitForTimeout(1000)
  expect((await audioSnapshot(page)).src).toContain('everyayah.com')
  await expect(playButton(page)).toBeVisible()
})
