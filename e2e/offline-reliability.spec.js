import {
  test,
  expect,
  mockApi,
  installMockAudio,
  waitForSurahLoad,
  startFresh,
  playButton,
  pauseButton
} from './fixtures.js'

const STORAGE_KEY = 'quran-player-prefs'
// minshawi-kids has no everyayah fallback, so failed audio stays unavailable.
const NO_FALLBACK_RECITER = 'minshawi-kids'

async function openWithReciter(page, reciter) {
  await installMockAudio(page)
  await page.goto('/')
  await page.evaluate(
    ([key, prefs]) => localStorage.setItem(key, JSON.stringify(prefs)),
    [STORAGE_KEY, { version: 3, reciter }]
  )
  await page.reload()
  await waitForSurahLoad(page)
}

// Fail both audio APIs the way a dropped connection does.
async function failAudioApis(page) {
  await page.route(/api\.qurancdn\.com/, route => route.abort('internetdisconnected'))
  await page.route(/api\.alquran\.cloud\/v1\/surah\/\d+\/ar\./, route =>
    route.abort('internetdisconnected')
  )
}

async function restoreAudioApis(page) {
  await page.unroute(/api\.qurancdn\.com/)
  await page.unroute(/api\.alquran\.cloud\/v1\/surah\/\d+\/ar\./)
  mockApi(page)
}

test('verses show while the audio API is still hanging', async ({ page }) => {
  mockApi(page)
  // Never answer the audio metadata request.
  await page.route(/api\.qurancdn\.com/, () => {})
  await installMockAudio(page)
  await page.goto('/')

  await expect(page.locator('.verse-arabic').first()).toBeVisible({ timeout: 5000 })
  await expect(page.locator('.skeleton-container')).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Loading audio' })).toBeVisible()
  await expect(page.locator('.audio-unavailable')).toHaveCount(0)
})

test('Retry reloads audio that failed on a network error', async ({ page }) => {
  mockApi(page)
  await failAudioApis(page)
  await openWithReciter(page, NO_FALLBACK_RECITER)

  const banner = page.locator('.audio-unavailable')
  await expect(banner).toBeVisible({ timeout: 30000 })
  await expect(playButton(page)).toBeDisabled()

  await restoreAudioApis(page)
  await banner.getByRole('button', { name: 'Retry loading audio' }).click()

  await expect(banner).toHaveCount(0)
  await expect(playButton(page)).toBeEnabled()
  await expect(page.locator('.verse-arabic').first()).toBeVisible()
})

test('coming back online reloads unavailable audio', async ({ page, context }) => {
  mockApi(page)
  await failAudioApis(page)
  await openWithReciter(page, NO_FALLBACK_RECITER)
  await expect(page.locator('.audio-unavailable')).toBeVisible({ timeout: 30000 })

  await restoreAudioApis(page)
  await context.setOffline(true)
  await context.setOffline(false)

  await expect(page.locator('.audio-unavailable')).toHaveCount(0)
  await expect(playButton(page)).toBeEnabled()
})

test('a stale downloads entry is dropped on boot', async ({ page }) => {
  mockApi(page)
  await installMockAudio(page)
  await page.goto('/')
  // Listed as downloaded, but nothing is in the download cache (for example
  // files that lived in the runtime caches an app update purged).
  await page.evaluate(
    key =>
      localStorage.setItem(
        key,
        JSON.stringify({ version: 3, downloadedSurahs: [{ reciter: 'alafasy', surah: 1 }] })
      ),
    STORAGE_KEY
  )
  await page.reload()
  await waitForSurahLoad(page)

  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  const modal = page.getByRole('dialog', { name: 'Settings' })
  await modal.getByRole('tab', { name: 'App' }).click()
  await expect(modal.getByRole('button', { name: /Download this surah/ })).toBeVisible()
})

test('continuous playback waits for the next surah audio that loads after its text', async ({
  page
}) => {
  mockApi(page)
  // Hold surah 2's audio metadata until the test releases it.
  const held = []
  await page.route(/api\.qurancdn\.com\/.*chapter=2\b/, route => held.push(route))
  await startFresh(page)

  await playButton(page).click()
  await expect(pauseButton(page)).toBeVisible()
  // Jump to the last verse (60s into the 70s mock file) so the surah ends soon.
  for (let i = 0; i < 6; i++) {
    await page.getByLabel('Next verse').click()
  }

  await expect(page.locator('header p')).not.toContainText('Al-Faatiha', { timeout: 30000 })
  await expect(page.locator('.verse-arabic').first()).toBeVisible()
  await expect(page.getByRole('button', { name: 'Loading audio' })).toBeVisible()

  await expect.poll(() => held.length).toBeGreaterThan(0)
  await page.unroute(/api\.qurancdn\.com\/.*chapter=2\b/)
  for (const route of held) {
    await route.fallback()
  }
  await expect(pauseButton(page)).toBeVisible()
})
