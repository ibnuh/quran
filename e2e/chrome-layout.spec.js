import {
  test,
  expect,
  mockApi,
  startFresh,
  waitForSurahLoad,
  installMockAudio
} from './fixtures.js'

// Layout regressions for the player chrome: header toolbar, transport row,
// jump-to-verse form, floating notices and the desktop quick-settings bar.

const STORAGE_KEY = 'quran-player-prefs'
const TIP_KEY = 'quran-tip-dismissed'
const ANNOUNCED_KEY = 'quran-footnotes-announced'

test.beforeEach(async ({ page }) => {
  mockApi(page)
})

/** Reload with saved prefs (a returning user) and optional extra storage. */
async function bootWith(page, prefs, extra = {}) {
  await installMockAudio(page)
  await page.goto('/')
  await page.evaluate(
    ([key, value, more]) => {
      localStorage.clear()
      localStorage.setItem(key, JSON.stringify(value))
      for (const [k, v] of Object.entries(more)) {
        localStorage.setItem(k, v)
      }
    },
    [STORAGE_KEY, prefs, extra]
  )
  await page.reload()
  await waitForSurahLoad(page)
}

function boxesInViewport(page, selector) {
  return page.evaluate(sel => {
    const vw = document.documentElement.clientWidth
    return [...document.querySelectorAll(sel)]
      .map(el => ({ el, r: el.getBoundingClientRect() }))
      .filter(({ r }) => r.width > 0 && r.height > 0)
      .map(({ el, r }) => ({
        name: el.getAttribute('aria-label') || el.textContent.trim().slice(0, 20),
        left: r.left,
        right: r.right,
        top: r.top,
        bottom: r.bottom,
        width: r.width,
        height: r.height,
        inside: r.left >= -0.5 && r.right <= vw + 0.5
      }))
  }, selector)
}

for (const lang of ['en', 'ar', 'ur']) {
  for (const width of [320, 360, 390]) {
    test(`header buttons fit and stay tappable at ${width}px (${lang})`, async ({ page }) => {
      await page.setViewportSize({ width, height: 800 })
      // Worst case: juz 30 (widest label), Read · Continuous, a bookmark badge.
      await bootWith(
        page,
        {
          version: 3,
          surah: 78,
          verse: 0,
          uiLanguage: lang,
          readMode: true,
          readingMode: true,
          bookmarks: [{ surahNum: 78, verseIndex: 0, verseNumber: 1, timestamp: 1 }]
        },
        { [TIP_KEY]: '1', [ANNOUNCED_KEY]: '1' }
      )
      const boxes = await boxesInViewport(page, 'header button')
      expect(boxes.length).toBeGreaterThanOrEqual(7)
      for (const b of boxes) {
        expect(b.inside, `${b.name} inside viewport`).toBe(true)
        expect(b.width, `${b.name} width`).toBeGreaterThanOrEqual(44)
        expect(b.height, `${b.name} height`).toBeGreaterThanOrEqual(44)
      }
      for (let i = 0; i < boxes.length; i++) {
        for (let j = i + 1; j < boxes.length; j++) {
          const a = boxes[i]
          const b = boxes[j]
          const overlaps =
            a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom && b.top < a.bottom
          expect(overlaps, `${a.name} overlaps ${b.name}`).toBe(false)
        }
      }
      const headerScroll = await page.evaluate(() => {
        const h = document.querySelector('header')
        return h.scrollWidth - h.clientWidth
      })
      expect(headerScroll).toBeLessThanOrEqual(0)
    })
  }
}

test('force-clicking the last header button does not scroll the chrome sideways', async ({
  page
}) => {
  await page.setViewportSize({ width: 320, height: 640 })
  await startFresh(page)
  await page.getByLabel('Show verse list').click({ force: true })
  const scrolled = await page.evaluate(
    () => [...document.querySelectorAll('*')].filter(el => el.scrollLeft !== 0).length
  )
  expect(scrolled).toBe(0)
})

for (const lang of ['en', 'ar']) {
  for (const width of [320, 360]) {
    test(`transport row and its popovers fit at ${width}px (${lang})`, async ({ page }) => {
      await page.setViewportSize({ width, height: 700 })
      await bootWith(
        page,
        { version: 3, surah: 1, verse: 0, uiLanguage: lang, playbackSpeed: 1.25 },
        { [TIP_KEY]: '1', [ANNOUNCED_KEY]: '1' }
      )
      const row = await boxesInViewport(page, '.transport-row button')
      expect(row.length).toBeGreaterThanOrEqual(8)
      for (const b of row) {
        expect(b.inside, `${b.name} inside viewport`).toBe(true)
      }

      const tools = page.locator('.tools-wrapper > button')
      await tools.click()
      // Start a sleep timer: the widest tools-button state.
      await page.locator('.tools-wrapper [class*="grid-cols-3"] button').first().click()
      const toolsPopover = await boxesInViewport(page, '.tools-wrapper > div')
      expect(toolsPopover[0].inside).toBe(true)
      for (const b of await boxesInViewport(page, '.transport-row > div > div > div > button')) {
        expect(b.inside, `${b.name} inside viewport with timer`).toBe(true)
      }

      await page.locator('.speed-wrapper > button').click()
      const speed = await boxesInViewport(page, '.speed-wrapper [role="menu"]')
      expect(speed[0].inside).toBe(true)
    })
  }
}

for (const [lang, width, height] of [
  ['en', 1280, 800],
  ['ar', 390, 844],
  ['ur', 320, 640]
]) {
  test(`jump-to-verse form does not cover Play (${lang}, ${width}px)`, async ({ page }) => {
    await page.setViewportSize({ width, height })
    await bootWith(
      page,
      { version: 3, surah: 1, verse: 0, uiLanguage: lang },
      { [TIP_KEY]: '1', [ANNOUNCED_KEY]: '1' }
    )
    const chip = page.locator('.verse-chip')
    await chip.click()
    const form = page.locator('.jump-form')
    await expect(form).toBeVisible()
    const [f] = await boxesInViewport(page, '.jump-form')
    const [play] = await boxesInViewport(page, '.play-btn')
    expect(f.inside).toBe(true)
    expect(f.top).toBeGreaterThanOrEqual(play.bottom)
    // "Go to" label stays on one line.
    const labelHeight = await form
      .locator('label')
      .evaluate(el => el.getBoundingClientRect().height)
    expect(labelHeight).toBeLessThan(24)
    await expect(page.locator('#jump-verse-input')).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(form).toHaveCount(0)
    await expect(chip).toBeFocused()
  })
}

test('footnotes announcement hides while a panel or header menu is open', async ({ page }) => {
  await bootWith(page, { version: 3, surah: 1, verse: 0 })
  const card = page.getByRole('status', { name: 'New: translation footnotes' })
  await expect(card).toBeVisible({ timeout: 5000 })

  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await expect(page.getByRole('dialog').first()).toBeVisible()
  await expect(card).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(card).toBeVisible()

  await page.getByLabel('Change theme').click()
  await expect(page.locator('.theme-picker-wrapper [role="menu"]')).toBeVisible()
  await expect(card).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(card).toBeVisible()
  // Hiding it is not dismissing it.
  expect(await page.evaluate(k => localStorage.getItem(k), ANNOUNCED_KEY)).toBeNull()
})

test('phones show one floating notice at a time', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await bootWith(page, { version: 3, surah: 1, verse: 0 })
  const card = page.getByRole('status', { name: 'New: translation footnotes' })
  const tip = page.locator('.mobile-tip')
  await expect(card).toBeVisible({ timeout: 5000 })
  await expect(tip).toHaveCount(0)
  await card.getByRole('button', { name: 'Got it' }).click()
  await expect(tip).toBeVisible()
  await expect(card).toHaveCount(0)
})

test('first-run tip does not cover the verse on a 320px phone', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 })
  await startFresh(page)
  const tip = page.locator('.mobile-tip')
  await expect(tip).toBeVisible()
  // Wait for the main padding transition to settle.
  await page.waitForTimeout(400)
  const overlap = await page.evaluate(() => {
    const t = document.querySelector('.mobile-tip').getBoundingClientRect()
    const v = document.querySelector('.verse-arabic').getBoundingClientRect()
    return t.bottom > v.top && t.top < v.bottom
  })
  expect(overlap).toBe(false)
})

test('desktop: the first line of a long verse starts below the quick-settings bar', async ({
  page
}) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  const longText = 'بِسْمِ ٱللَّهِ ٱلرَّحْمَٰنِ ٱلرَّحِيمِ '.repeat(20).trim()
  await page.route(/api\.quran\.com\/api\/v4\/verses\/by_chapter\//, route =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        verses: [
          { verse_number: 1, text_uthmani: longText, translations: [{ text: 'A long verse.' }] }
        ]
      })
    })
  )
  await page.route(/api\.alquran\.cloud\/v1\/surah/, route =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        code: 200,
        data: [
          {
            edition: { identifier: 'quran-uthmani' },
            ayahs: [{ numberInSurah: 1, text: longText }]
          },
          {
            edition: { identifier: 'en.itani' },
            ayahs: [{ numberInSurah: 1, text: 'A long verse.' }]
          }
        ]
      })
    })
  )
  await startFresh(page)

  const gap = () =>
    page.evaluate(() => {
      const main = document.querySelector('main')
      main.scrollTop = 0
      const bar = document.querySelector('header').parentElement.querySelector('.top-full')
      const barBottom = Math.max(
        document.querySelector('header').getBoundingClientRect().bottom,
        bar.getBoundingClientRect().bottom
      )
      return document.querySelector('.verse-arabic').getBoundingClientRect().top - barBottom
    })

  // Bar shown (default).
  await expect.poll(gap).toBeGreaterThanOrEqual(0)
  // Display row open (taller bar).
  await page.getByLabel('Toggle display settings').click()
  await page.waitForTimeout(450)
  await expect.poll(gap).toBeGreaterThanOrEqual(0)
  // Bar collapsed.
  await page.getByLabel('Toggle quick settings bar').click()
  await page.waitForTimeout(450)
  await expect.poll(gap).toBeGreaterThanOrEqual(0)
})

test('desktop: a short verse stays centred when the quick-settings bar changes', async ({
  page
}) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  await startFresh(page)
  const top = () =>
    page.evaluate(() =>
      Math.round(document.querySelector('.verse-arabic').getBoundingClientRect().top)
    )
  await page.waitForTimeout(400)
  const initial = await top()
  await page.getByLabel('Toggle quick settings bar').click()
  await page.waitForTimeout(450)
  expect(Math.abs((await top()) - initial)).toBeLessThanOrEqual(2)
})

test('header labels are translated (juz and theme names)', async ({ page }) => {
  await bootWith(
    page,
    { version: 3, surah: 1, verse: 0, uiLanguage: 'ar' },
    { [TIP_KEY]: '1', [ANNOUNCED_KEY]: '1' }
  )
  await expect(page.getByLabel('الانتقال إلى جزء')).toContainText('الجزء 1')
  await page.getByLabel('تغيير السمة').click()
  const menu = page.locator('.theme-picker-wrapper [role="menu"]')
  await expect(menu).not.toContainText('Midnight')
})

test('auto-hide exposes its on/off state on desktop and in the mobile More menu', async ({
  page
}) => {
  await bootWith(
    page,
    { version: 3, surah: 1, verse: 0, autoHideControls: false },
    { [TIP_KEY]: '1', [ANNOUNCED_KEY]: '1' }
  )
  const desktop = page.getByLabel('Toggle auto-hide controls')
  await expect(desktop).toHaveAttribute('aria-pressed', 'false')
  await desktop.click()
  await expect(desktop).toHaveAttribute('aria-pressed', 'true')

  await page.setViewportSize({ width: 390, height: 844 })
  await page.getByLabel('More').click()
  const item = page.getByRole('menuitemcheckbox', { name: 'Auto-hide' })
  await expect(item).toHaveAttribute('aria-checked', 'true')
  await item.click()
  await page.getByLabel('More').click()
  await expect(item).toHaveAttribute('aria-checked', 'false')
})

test('bookmark count badge is readable on the header', async ({ page }) => {
  await bootWith(
    page,
    {
      version: 3,
      surah: 1,
      verse: 0,
      bookmarks: [{ surahNum: 1, verseIndex: 0, verseNumber: 1, timestamp: 1 }]
    },
    { [TIP_KEY]: '1', [ANNOUNCED_KEY]: '1' }
  )
  const badge = page.getByLabel('Show bookmarks').locator('.header-badge')
  await expect(badge).toHaveText('1')
  const style = await badge.evaluate(el => {
    const cs = getComputedStyle(el)
    let opacity = 1
    for (let n = el; n; n = n.parentElement) {
      opacity *= Number(getComputedStyle(n).opacity)
    }
    return { fontSize: parseFloat(cs.fontSize), height: el.getBoundingClientRect().height, opacity }
  })
  expect(style.fontSize).toBeGreaterThanOrEqual(10)
  expect(style.height).toBeGreaterThanOrEqual(16)
  expect(style.opacity).toBe(1)
})
