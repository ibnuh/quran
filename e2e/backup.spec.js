import { readFile } from 'node:fs/promises'
import { Buffer } from 'node:buffer'
import { test, expect, mockApi, startFresh, waitForSurahLoad } from './fixtures.js'

const STORAGE_KEY = 'quran-player-prefs'

test.beforeEach(async ({ page }) => {
  mockApi(page)
  await startFresh(page)
})

async function openAppSettings(page) {
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  const modal = page.getByRole('dialog', { name: 'Settings' })
  await modal.getByRole('tab', { name: 'App' }).click()
  return modal
}

async function storedPrefs(page) {
  return page.evaluate(key => JSON.parse(localStorage.getItem(key) || '{}'), STORAGE_KEY)
}

test('bookmark note can be added and is saved', async ({ page }) => {
  await page.getByLabel('Bookmark this verse').click()
  await page.getByLabel('Show bookmarks').click()
  const panel = page.getByRole('dialog', { name: 'Bookmarks' })
  await panel.getByTestId('bookmark-note-edit').click()
  await panel.getByTestId('bookmark-note-input').fill('Read every morning')
  await panel.getByTestId('bookmark-note-save').click()
  await expect(panel.getByTestId('bookmark-note')).toHaveText('Read every morning')
  const prefs = await storedPrefs(page)
  expect(prefs.bookmarks[0].note).toBe('Read every morning')
})

test('Escape in the note editor cancels the edit without closing the panel', async ({ page }) => {
  await page.getByLabel('Bookmark this verse').click()
  await page.getByLabel('Show bookmarks').click()
  const panel = page.getByRole('dialog', { name: 'Bookmarks' })
  await panel.getByTestId('bookmark-note-edit').click()
  await panel.getByTestId('bookmark-note-input').fill('draft')
  await page.keyboard.press('Escape')
  await expect(panel.getByTestId('bookmark-note-input')).toHaveCount(0)
  await expect(panel).toBeVisible()
  expect((await storedPrefs(page)).bookmarks[0]).not.toHaveProperty('note')
})

test('export then import round-trips bookmarks, notes and settings', async ({ page }) => {
  // Bookmark verse 1 with a note.
  await page.getByLabel('Bookmark this verse').click()
  await page.getByLabel('Show bookmarks').click()
  const panel = page.getByRole('dialog', { name: 'Bookmarks' })
  await panel.getByTestId('bookmark-note-edit').click()
  await panel.getByTestId('bookmark-note-input').fill('Opening')
  await panel.getByTestId('bookmark-note-save').click()
  await page.keyboard.press('Escape')
  await expect(panel).toHaveCount(0)

  // Export.
  const modal = await openAppSettings(page)
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    modal.getByTestId('backup-export').click()
  ])
  expect(download.suggestedFilename()).toMatch(/^quran-player-backup-\d{4}-\d{2}-\d{2}\.json$/)
  const file = JSON.parse(await readFile(await download.path(), 'utf8'))
  expect(file).toMatchObject({ app: 'quran-player', version: 1 })
  expect(file.bookmarks).toHaveLength(1)
  expect(file.bookmarks[0].note).toBe('Opening')

  // Wipe local data, then import the file back.
  await page.evaluate(key => localStorage.removeItem(key), STORAGE_KEY)
  await page.reload()
  await waitForSurahLoad(page)
  expect((await storedPrefs(page)).bookmarks || []).toHaveLength(0)

  const modal2 = await openAppSettings(page)
  await modal2.getByTestId('backup-file-input').setInputFiles({
    name: 'backup.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify({ ...file, prefs: { ...file.prefs, theme: 'dark' } }))
  })
  await expect(modal2.getByText('This file has 1 bookmark(s)')).toBeVisible()
  await Promise.all([page.waitForEvent('load'), modal2.getByTestId('backup-import-merge').click()])
  await waitForSurahLoad(page)

  const prefs = await storedPrefs(page)
  expect(prefs.theme).toBe('dark')
  expect(prefs.bookmarks).toHaveLength(1)
  expect(prefs.bookmarks[0].note).toBe('Opening')
  await page.getByLabel('Show bookmarks').click()
  await expect(
    page.getByRole('dialog', { name: 'Bookmarks' }).getByTestId('bookmark-note')
  ).toHaveText('Opening')
})

test('importing a file that is not a backup shows an error and changes nothing', async ({
  page
}) => {
  await page.getByLabel('Bookmark this verse').click()
  const before = await storedPrefs(page)
  const modal = await openAppSettings(page)
  await modal.getByTestId('backup-file-input').setInputFiles({
    name: 'other.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify({ hello: 'world' }))
  })
  await expect(modal.getByRole('alert')).toHaveText('This file is not a Quran Player backup.')
  await expect(modal.getByTestId('backup-import-merge')).toHaveCount(0)
  expect(await storedPrefs(page)).toEqual(before)
})
