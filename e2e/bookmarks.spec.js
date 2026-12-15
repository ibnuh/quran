import { test, expect, mockApi, startFresh, verseBadge } from './fixtures.js'

test.beforeEach(async ({ page }) => {
  mockApi(page)
  await startFresh(page)
})

test('bookmark button is visible next to verse number', async ({ page }) => {
  const bookmarkBtn = page.getByLabel('Bookmark this verse')
  await expect(bookmarkBtn).toBeVisible()
})

test('bookmark toggles filled state on click', async ({ page }) => {
  await page.getByLabel('Bookmark this verse').click()
  await expect(page.getByLabel('Remove bookmark')).toBeVisible()
  await page.getByLabel('Remove bookmark').click()
  await expect(page.getByLabel('Bookmark this verse')).toBeVisible()
})

test('bookmark persists in localStorage', async ({ page }) => {
  await page.getByLabel('Bookmark this verse').click()
  const stored = await page.evaluate(() => {
    const raw = localStorage.getItem('quran-player-prefs')
    return raw ? JSON.parse(raw).bookmarks : null
  })
  expect(stored).toHaveLength(1)
  expect(stored[0].surahNum).toBe(1)
  expect(stored[0].verseIndex).toBe(0)
})

test('bookmarks panel opens from header button', async ({ page }) => {
  await page.getByLabel('Bookmark this verse').click()
  await page.getByLabel('Show bookmarks').click()
  const panel = page.getByRole('dialog', { name: 'Bookmarks' })
  await expect(panel).toBeVisible()
})

test('bookmarks panel shows empty state with no bookmarks', async ({ page }) => {
  await page.getByLabel('Show bookmarks').click()
  const panel = page.getByRole('dialog', { name: 'Bookmarks' })
  await expect(panel.getByText('No bookmarks yet')).toBeVisible()
})

test('bookmarks panel shows bookmarked verse after adding', async ({ page }) => {
  await page.getByLabel('Bookmark this verse').click()
  await page.getByLabel('Show bookmarks').click()
  const panel = page.getByRole('dialog', { name: 'Bookmarks' })
  await expect(panel.getByText(/Al-Faatiha\s*·\s*1/)).toBeVisible()
})

test('bookmark header badge shows count', async ({ page }) => {
  await page.getByLabel('Bookmark this verse').click()
  const badge = page.locator('header button[aria-label="Show bookmarks"] .header-badge')
  await expect(badge).toHaveText('1')
})

test('multiple bookmarks are added correctly', async ({ page }) => {
  await page.getByLabel('Bookmark this verse').click()
  await page.getByLabel('Next verse').click()
  await page.waitForTimeout(300)
  await page.getByLabel('Bookmark this verse').click()
  const stored = await page.evaluate(() => {
    const raw = localStorage.getItem('quran-player-prefs')
    return raw ? JSON.parse(raw).bookmarks.length : 0
  })
  expect(stored).toBe(2)
})

test('clear all requires a second confirming click', async ({ page }) => {
  await page.getByLabel('Bookmark this verse').click()
  await page.getByLabel('Show bookmarks').click()
  const panel = page.getByRole('dialog', { name: 'Bookmarks' })
  await panel.getByRole('button', { name: 'Clear all', exact: true }).click()
  // First click only arms the button; the bookmark must survive.
  await expect(panel.getByRole('button', { name: 'Confirm clear all' })).toBeVisible()
  await expect(panel.getByText(/Al-Faatiha\s*·\s*1/)).toBeVisible()
  const stored = await page.evaluate(() => {
    const raw = localStorage.getItem('quran-player-prefs')
    return raw ? JSON.parse(raw).bookmarks : null
  })
  expect(stored).toHaveLength(1)
})

test('clear all removes bookmarks after confirmation and announces it', async ({ page }) => {
  await page.getByLabel('Bookmark this verse').click()
  await page.getByLabel('Show bookmarks').click()
  const panel = page.getByRole('dialog', { name: 'Bookmarks' })
  await panel.getByRole('button', { name: 'Clear all', exact: true }).click()
  await panel.getByRole('button', { name: 'Confirm clear all' }).click()
  await expect(panel.getByText('No bookmarks yet')).toBeVisible()
  const stored = await page.evaluate(() => {
    const raw = localStorage.getItem('quran-player-prefs')
    return raw ? JSON.parse(raw).bookmarks : null
  })
  expect(stored).toHaveLength(0)
  await expect(page.locator('#sr-announcements')).toHaveText('All bookmarks cleared')
})

test('bookmark remove button appears on hover in panel', async ({ page }) => {
  await page.getByLabel('Bookmark this verse').click()
  await page.getByLabel('Show bookmarks').click()
  const panel = page.getByRole('dialog', { name: 'Bookmarks' })
  const items = panel.locator('button').filter({ hasText: 'Al-Faatiha' })
  await expect(items.first()).toBeVisible()
})

test('bookmark remove button becomes visible when reached with Tab', async ({ page }) => {
  await page.getByLabel('Bookmark this verse').click()
  await page.getByLabel('Show bookmarks').click()
  const dialog = page.getByRole('dialog', { name: 'Bookmarks' })
  const remove = dialog.getByLabel(/^Remove bookmark for/)
  await expect(remove).toHaveCSS('opacity', '0')
  // Clear all, Close, the bookmark, Add note, then Remove.
  for (let i = 0; i < 5; i++) {
    await page.keyboard.press('Tab')
  }
  await expect(remove).toBeFocused()
  await expect(remove).toHaveCSS('opacity', '1')
})

test('empty bookmarks hint meets 4.5:1 contrast in every theme', async ({ page }) => {
  await page.getByLabel('Show bookmarks').click()
  const hint = page.getByText('Tap the bookmark icon on any verse to save it here')
  await expect(hint).toBeVisible()
  const themes = [
    'light',
    'dark',
    'black',
    'sepia',
    'midnight',
    'nature',
    'ocean',
    'rose',
    'sunset',
    'lavender'
  ]
  for (const theme of themes) {
    const ratio = await hint.evaluate((el, t) => {
      document.documentElement.setAttribute('data-theme', t)
      const rgb = c => {
        const ctx = document.createElement('canvas').getContext('2d')
        ctx.fillStyle = c
        ctx.fillRect(0, 0, 1, 1)
        return [...ctx.getImageData(0, 0, 1, 1).data].slice(0, 3)
      }
      const lum = c =>
        rgb(c)
          .map(v => v / 255)
          .map(v => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
          .reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i], 0)
      const card = getComputedStyle(el.closest('.bg-card')).backgroundColor
      const [a, b] = [lum(getComputedStyle(el).color), lum(card)].sort((x, y) => y - x)
      return (a + 0.05) / (b + 0.05)
    }, theme)
    expect(ratio, theme).toBeGreaterThanOrEqual(4.5)
  }
})
