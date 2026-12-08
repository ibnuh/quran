import { test, expect, mockApi, startFresh, waitForSurahLoad } from './fixtures.js'

const STORAGE_KEY = 'quran-player-prefs'

test.beforeEach(async ({ page }) => {
  mockApi(page)
  await startFresh(page)
})

// Non-English UI messages are a lazily loaded chunk; a saved locale must still
// render translated and mirrored on the first paint after boot.
for (const { code, label } of [
  { code: 'ar', label: 'إظهار العلامات' },
  { code: 'ur', label: null }
]) {
  test(`saved ${code} UI language loads on boot`, async ({ page }) => {
    await page.evaluate(
      ([key, lang]) => localStorage.setItem(key, JSON.stringify({ version: 3, uiLanguage: lang })),
      [STORAGE_KEY, code]
    )
    await page.reload()
    await waitForSurahLoad(page)
    await expect(page.locator('html')).toHaveAttribute('lang', code)
    await expect(page.locator('html')).toHaveAttribute('dir', 'rtl')
    await expect(page.getByLabel('Show bookmarks')).toHaveCount(0)
    if (label) {
      await expect(page.getByLabel(label)).toBeVisible()
    }
  })
}
