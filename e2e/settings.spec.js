import { test, expect, mockApi, waitForSurahLoad, startFresh } from './fixtures.js'

test.beforeEach(async ({ page }) => {
  mockApi(page)
  await startFresh(page)
})

test('settings button opens settings modal', async ({ page }) => {
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  const modal = page.getByRole('dialog', { name: 'Settings' })
  await expect(modal).toBeVisible()
})

test('theme picker dropdown opens and shows themes', async ({ page }) => {
  await page.getByLabel('Change theme').click()
  const menu = page.getByRole('menu')
  await expect(menu).toBeVisible()
  const buttons = menu.locator('button')
  const count = await buttons.count()
  // 10 built-in themes plus the Auto (follow OS) option.
  expect(count).toBe(11)
})

test('theme selection changes data-theme attribute', async ({ page }) => {
  await page.getByLabel('Change theme').click()
  await page.getByRole('menu').getByText('dark').click()
  const theme = await page.evaluate(() => document.documentElement.getAttribute('data-theme'))
  expect(theme).toBe('dark')
})

test('theme changes body background color', async ({ page }) => {
  await page.getByLabel('Change theme').click()
  await page.getByRole('menu').getByText('sepia').click()
  const bg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor)
  expect(bg).not.toBe('')
})

test('auto-hide toggle button changes state', async ({ page }) => {
  const autoHideBtn = page.getByLabel('Toggle auto-hide controls')
  await autoHideBtn.click()
  await expect(autoHideBtn.locator('svg')).toBeVisible()
})

test('desktop quick settings bar can be toggled (lg+ viewport)', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.goto('/')
  await waitForSurahLoad(page)
  const toggleBtn = page.getByLabel('Toggle quick settings bar')
  await expect(toggleBtn).toBeVisible()
  await toggleBtn.click()
})

test('keyboard shortcuts modal opens from header button', async ({ page }) => {
  await page.getByLabel('Show keyboard shortcuts').click()
  const modal = page.getByRole('dialog', { name: 'Keyboard shortcuts' })
  await expect(modal).toBeVisible()
})

async function openReciterPicker(page) {
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  const modal = page.getByRole('dialog', { name: 'Settings' })
  await expect(modal).toBeVisible()
  await modal.getByRole('tab', { name: 'Playback' }).click()
  await modal.getByRole('button', { name: 'Reciter' }).click()
}

test('typing in the reciter picker highlights the first match', async ({ page }) => {
  await openReciterPicker(page)
  await page.getByRole('searchbox').fill('sudais')
  const firstOption = page.getByRole('option').first()
  await expect(firstOption).toContainText('as-Sudais')
  await expect(firstOption).toHaveClass(/option-highlighted/)
})

test('pressing Enter in the reciter picker selects the first match', async ({ page }) => {
  await openReciterPicker(page)
  await page.getByRole('searchbox').fill('sudais')
  await page.keyboard.press('Enter')
  await expect(page.getByRole('searchbox')).not.toBeVisible()
  await waitForSurahLoad(page)
  const stored = await page.evaluate(() => {
    const raw = localStorage.getItem('quran-player-prefs')
    return raw ? JSON.parse(raw).reciter : null
  })
  expect(stored).toBe('sudais')
})

async function openSettings(page) {
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  const modal = page.getByRole('dialog', { name: 'Settings' })
  await expect(modal).toBeVisible()
  return modal
}

test('switching settings tabs starts the new tab at the top', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 600 })
  const modal = await openSettings(page)
  const scroller = modal.getByTestId('settings-scroll')
  await scroller.evaluate(el => (el.scrollTop = 400))
  expect(await scroller.evaluate(el => el.scrollTop)).toBeGreaterThan(0)

  await modal.getByRole('tab', { name: 'Display' }).click()
  await expect.poll(() => scroller.evaluate(el => el.scrollTop)).toBe(0)

  // Arrow-key tab navigation resets too.
  await scroller.evaluate(el => (el.scrollTop = 300))
  await page.keyboard.press('ArrowRight')
  await expect(modal.getByRole('tab', { name: 'Reading' })).toHaveAttribute('aria-selected', 'true')
  await expect.poll(() => scroller.evaluate(el => el.scrollTop)).toBe(0)
})

test('the settings tab strip divider spans the full panel width', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  const modal = await openSettings(page)
  const tablist = modal.getByRole('tablist')
  const header = tablist.locator('xpath=..')
  const panel = tablist.locator('xpath=../../..')
  // Poll: the drawer slides in, so compare once both boxes have settled.
  await expect
    .poll(async () => {
      const [h, p] = [await header.boundingBox(), await panel.boundingBox()]
      return [Math.round(h.x - p.x), Math.round(h.width - p.width), Math.round(p.x)]
    })
    .toEqual([0, 0, 0])
})

test('all settings toggle labels share one style', async ({ page }) => {
  const modal = await openSettings(page)
  await modal.getByRole('tab', { name: 'Display' }).click()
  const color = name =>
    modal
      .locator('label', { has: page.getByRole('checkbox') })
      .filter({ hasText: name })
      .locator('span')
      .first()
      .evaluate(el => getComputedStyle(el).color)
  expect(await color('Animations')).toBe(await color('Justify Arabic text'))
  expect(await color('Animations')).toBe(await color('End-of-verse ornament'))
})

test('repeat count buttons use singular and plural names', async ({ page }) => {
  const modal = await openSettings(page)
  const row = modal.locator('[data-repeat-count="verseRepeatCount"]')
  await expect(row.getByLabel('Play 1 time', { exact: true })).toBeVisible()
  await expect(row.getByLabel('Play 2 times', { exact: true })).toBeVisible()
})

test('theme names are translated in the Arabic UI', async ({ page }) => {
  await page.evaluate(() =>
    localStorage.setItem('quran-player-prefs', JSON.stringify({ version: 3, uiLanguage: 'ar' }))
  )
  await page.reload()
  await waitForSurahLoad(page)
  await page.getByRole('button', { name: 'الإعدادات', exact: true }).click()
  const modal = page.getByRole('dialog', { name: 'الإعدادات' })
  await modal.getByRole('tab', { name: 'العرض' }).click()
  await expect(modal.getByText('داكن', { exact: true })).toBeVisible()
  await expect(modal.getByText('Dark', { exact: true })).toHaveCount(0)
})

test('Latin picker labels are direction-isolated in the RTL UI', async ({ page }) => {
  await page.evaluate(() =>
    localStorage.setItem('quran-player-prefs', JSON.stringify({ version: 3, uiLanguage: 'ar' }))
  )
  await page.reload()
  await waitForSurahLoad(page)
  await page.getByRole('button', { name: 'الإعدادات', exact: true }).click()
  const modal = page.getByRole('dialog', { name: 'الإعدادات' })
  const label = modal.locator('button.trigger span[dir="auto"]').filter({ hasText: 'Al-Faatiha' })
  await expect(label.first()).toBeVisible()
  // dir="auto" resolves Latin labels to LTR, so "1. Al-Faatiha" keeps its order.
  expect(await label.first().evaluate(el => getComputedStyle(el).direction)).toBe('ltr')
})
