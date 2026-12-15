import { test, expect, mockApi, installMockAudio, waitForSurahLoad } from './fixtures.js'

// Long surahs: rows use content-visibility with a placeholder height, so a single
// scrollIntoView used to land several verses early once the rows above rendered.
const STORAGE_KEY = 'quran-player-prefs'
const COUNT = 286

function arabic(i) {
  return Array.from({ length: 3 + ((i * 7) % 40) }, () => 'وَٱلَّذِينَ يُؤْمِنُونَ').join(' ')
}
function english(i) {
  return (
    `Verse ${i + 1}. ` +
    'And those who believe in what has been revealed. '.repeat(1 + ((i * 5) % 14))
  )
}

function mockLongSurah(page) {
  page.route(/api\.quran\.com\/api\/v4\/verses\/by_chapter\/2\b/, route =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        verses: Array.from({ length: COUNT }, (_, i) => ({
          verse_number: i + 1,
          text_uthmani: arabic(i),
          translations: [{ text: english(i) }]
        }))
      })
    })
  )
  page.route(/api\.alquran\.cloud\/v1\/surah\/2\//, route =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        code: 200,
        data: [
          {
            edition: { identifier: 'quran-uthmani' },
            ayahs: Array.from({ length: COUNT }, (_, i) => ({
              numberInSurah: i + 1,
              text: arabic(i)
            }))
          },
          {
            edition: { identifier: 'en.itani' },
            ayahs: Array.from({ length: COUNT }, (_, i) => ({
              numberInSurah: i + 1,
              text: english(i)
            }))
          }
        ]
      })
    })
  )
}

/** The active row's start sits below the header and above the player controls. */
async function expectActiveInView(page, n) {
  await expect(
    page.locator('.reading-row-active').getByRole('button', { name: `Select verse ${n}` })
  ).toHaveCount(1)
  await expect
    .poll(
      () =>
        page.evaluate(() => {
          const row = document.querySelector('.reading-row-active').getBoundingClientRect()
          const header = document.querySelector('header').getBoundingClientRect().bottom
          const controls = document.querySelector('[aria-label="Jump to verse"]').closest('.fixed')
          const bottom = controls.getBoundingClientRect().top
          return row.top >= header - 1 && row.top + 40 <= bottom
        }),
      { timeout: 5000 }
    )
    .toBe(true)
  // Stays put once the layout has settled (no late drift).
  await page.waitForTimeout(1200)
  const top = await page
    .locator('.reading-row-active')
    .evaluate(el => el.getBoundingClientRect().top)
  const header = await page.locator('header').evaluate(el => el.getBoundingClientRect().bottom)
  expect(top).toBeGreaterThanOrEqual(header - 1)
}

test.beforeEach(async ({ page }) => {
  mockApi(page)
  mockLongSurah(page)
  await installMockAudio(page)
})

async function openContinuous(page, path) {
  await page.goto('/')
  await page.evaluate(key => {
    localStorage.setItem(key, JSON.stringify({ version: 3, readingMode: true }))
  }, STORAGE_KEY)
  await page.goto(path)
  await waitForSurahLoad(page)
}

test('deep link to 2:200 in Continuous shows verse 200', async ({ page }) => {
  await openContinuous(page, '/2/200')
  await expectActiveInView(page, 200)
})

test('jump to verse in Continuous shows the target verse', async ({ page }) => {
  await openContinuous(page, '/2/1')
  await page.getByLabel('Jump to verse').click()
  await page.keyboard.type('150')
  await page.keyboard.press('Enter')
  await expectActiveInView(page, 150)
  await page.getByLabel('Next verse').click()
  await expectActiveInView(page, 151)
})

test('switching from Single to Continuous keeps the current verse in view', async ({ page }) => {
  await page.goto('/2/255')
  await waitForSurahLoad(page)
  await page.getByLabel(/^Mode/).click()
  await page.getByRole('menuitemradio', { name: /Continuous/ }).click()
  await expectActiveInView(page, 255)
})

test('verse list opens with the current verse in view', async ({ page }) => {
  await openContinuous(page, '/2/255')
  await page.getByLabel('Show verse list').click()
  const dialog = page.getByRole('dialog', { name: 'Verse list' })
  await expect(dialog).toBeVisible()
  await expect
    .poll(
      () =>
        dialog.evaluate(d => {
          const active = d.querySelector('.verse-active').getBoundingClientRect()
          const header = d.querySelector('.sticky').getBoundingClientRect().bottom
          return active.top >= header - 1 && active.bottom <= window.innerHeight
        }),
      { timeout: 5000 }
    )
    .toBe(true)
})
