import { test, expect, mockApi, waitForSurahLoad, startFresh } from './fixtures.js'

const STORAGE_KEY = 'quran-player-prefs'

test.beforeEach(async ({ page }) => {
  mockApi(page)
  await startFresh(page)
})

async function openPlaybackSettings(page) {
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  const modal = page.getByRole('dialog', { name: 'Settings' })
  await modal.getByRole('tab', { name: 'Playback' }).click()
  return modal
}

test('repeat counts and gap persist across reload', async ({ page }) => {
  const modal = await openPlaybackSettings(page)
  await modal.locator('[data-repeat-count="verseRepeatCount"]').getByLabel('Play 3 times').click()
  await modal.locator('[data-repeat-count="rangeRepeatCount"]').getByLabel('Play 5 times').click()
  await modal.locator('[data-repeat-gap]').getByRole('button', { name: '2s' }).click()

  await expect
    .poll(async () => {
      const raw = await page.evaluate(key => localStorage.getItem(key), STORAGE_KEY)
      const prefs = JSON.parse(raw || '{}')
      return [prefs.verseRepeatCount, prefs.rangeRepeatCount, prefs.repeatGap]
    })
    .toEqual([3, 5, 2])

  await page.reload()
  await waitForSurahLoad(page)
  const reopened = await openPlaybackSettings(page)
  await expect(
    reopened.locator('[data-repeat-count="verseRepeatCount"]').getByLabel('Play 3 times')
  ).toHaveAttribute('aria-pressed', 'true')
  await expect(
    reopened.locator('[data-repeat-count="rangeRepeatCount"]').getByLabel('Play 5 times')
  ).toHaveAttribute('aria-pressed', 'true')
  await expect(
    reopened.locator('[data-repeat-gap]').getByRole('button', { name: '2s' })
  ).toHaveAttribute('aria-pressed', 'true')
})

test('A-B range persists across reload', async ({ page }) => {
  await page.getByLabel('Audio tools').click()
  await page.getByRole('button', { name: 'Set A' }).click()
  await page.keyboard.press('Escape')
  await page.getByLabel('Next verse').first().click()
  await page.getByLabel('Next verse').first().click()
  await page.getByLabel('Audio tools').click()
  await page.getByRole('button', { name: 'Set B' }).click()
  await expect(page.getByText('1-3', { exact: true })).toBeVisible()

  await expect
    .poll(async () => {
      const raw = await page.evaluate(key => localStorage.getItem(key), STORAGE_KEY)
      return JSON.parse(raw || '{}').abRepeat
    })
    .toEqual({ surah: 1, start: 0, end: 2 })

  await page.reload()
  await waitForSurahLoad(page)
  await page.getByLabel('Audio tools').click()
  await expect(page.getByText('1-3', { exact: true })).toBeVisible()
  await expect(page.getByLabel('Play range')).toHaveValue('0')
})

test('sleep timer offers end-of-verse and end-of-surah', async ({ page }) => {
  await page.getByLabel('Audio tools').click()
  const endVerse = page.getByRole('button', { name: 'End of verse' })
  await endVerse.click()
  await expect(endVerse).toHaveAttribute('aria-pressed', 'true')
  const endSurah = page.getByRole('button', { name: 'End of surah' })
  await endSurah.click()
  await expect(endSurah).toHaveAttribute('aria-pressed', 'true')
  await expect(endVerse).toHaveAttribute('aria-pressed', 'false')
  // Selecting it again turns the timer off.
  await endSurah.click()
  await expect(endSurah).toHaveAttribute('aria-pressed', 'false')
})
