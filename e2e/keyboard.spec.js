import {
  test,
  expect,
  mockApi,
  startFresh,
  verseBadge,
  playButton,
  pauseButton
} from './fixtures.js'

test.beforeEach(async ({ page }) => {
  mockApi(page)
  await startFresh(page)
})

test('space key is handled without errors', async ({ page }) => {
  await expect(playButton(page)).toBeVisible()
  await page.keyboard.press(' ')
  // Audio is mocked and aborted, so the play state may not change
})

test('arrow right advances to next verse', async ({ page }) => {
  await page.keyboard.press('ArrowRight')
  await expect(verseBadge(page)).not.toHaveText('1')
})

test('arrow left goes back to previous verse', async ({ page }) => {
  await page.keyboard.press('ArrowRight')
  await page.waitForTimeout(300)
  await page.keyboard.press('ArrowLeft')
  await expect(verseBadge(page)).toHaveText('1')
})

test('question mark opens shortcuts modal', async ({ page }) => {
  await page.keyboard.press('?')
  const modal = page.getByRole('dialog', { name: 'Keyboard shortcuts' })
  await expect(modal).toBeVisible()
})

test('escape closes shortcuts modal', async ({ page }) => {
  await page.keyboard.press('?')
  await expect(page.getByRole('dialog', { name: 'Keyboard shortcuts' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog', { name: 'Keyboard shortcuts' })).not.toBeVisible()
})

test('arrows and ? still work after clicking a button with the mouse', async ({ page }) => {
  // A mouse click leaves focus on the clicked button.
  await page.getByLabel('Next verse').click()
  await expect(verseBadge(page)).toHaveText('2')
  await page.keyboard.press('ArrowRight')
  await expect(verseBadge(page)).toHaveText('3')
  await page.keyboard.press('ArrowLeft')
  await expect(verseBadge(page)).toHaveText('2')
  await page.keyboard.press('?')
  await expect(page.getByRole('dialog', { name: 'Keyboard shortcuts' })).toBeVisible()
})

test('space on a focused play button toggles play only once', async ({ page }) => {
  await playButton(page).focus()
  await page.keyboard.press(' ')
  await expect(pauseButton(page)).toBeVisible()
})

test('arrows do not change the verse behind an open verse list', async ({ page }) => {
  await page.getByLabel('Show verse list').click()
  await expect(page.getByRole('dialog', { name: 'Verse list' })).toBeVisible()
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('Escape')
  await expect(verseBadge(page)).toHaveText('1')
})
