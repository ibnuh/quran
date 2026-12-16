// Smoke tests against the production build served by `vite preview`
// (see playwright.smoke.config.js). Keep this suite small: it guards the
// minified bundle, lazy chunks and the generated service worker, not features.
import { test as base, expect } from '@playwright/test'
import { installMockAudio, mockApi, waitForSurahLoad, verseBadge } from '../e2e/fixtures.js'

const test = base.extend({
  // Uncaught exceptions on the page, checked after every test.
  pageErrors: async ({ page, context }, use) => {
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    // Route on the context, not the page, so requests the service worker makes
    // once it controls the page are mocked too.
    mockApi(context)
    await installMockAudio(page)
    await use(errors)
    expect(errors, 'uncaught page errors').toEqual([])
  }
})

async function expectVerseText(page) {
  await waitForSurahLoad(page)
  await expect(page.locator('.error-state')).toHaveCount(0)
  await expect(page.locator('.verse-arabic').first()).toBeVisible()
  await expect(page.getByText('This is verse 1', { exact: true }).first()).toBeVisible()
}

test('app boots and shows verse text for /1', async ({ page, pageErrors }) => {
  await page.goto('/1')
  await expectVerseText(page)
  await expect(page.locator('header p')).toContainText('Faatiha')
})

test('deep link /2/255 lands on that verse', async ({ page, context, pageErrors }) => {
  // Al-Baqara has 286 verses; the default mock only serves 7.
  await context.route(/api\.quran\.com\/api\/v4\/verses\/by_chapter\/2\?/, route =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        verses: Array.from({ length: 286 }, (_, i) => ({
          verse_number: i + 1,
          text_uthmani: `آيَةُ الْآيَةِ ${i + 1}`,
          translations: [{ text: `This is verse ${i + 1}` }]
        }))
      })
    })
  )
  await page.goto('/2/255')
  await waitForSurahLoad(page)
  await expect(page.locator('header p')).toContainText('Baqara')
  await expect(verseBadge(page)).toHaveText('255')
  await expect(page).toHaveTitle(/Al-Baqara 255/)
})

test('lazy Settings panel opens', async ({ page, pageErrors }) => {
  await page.goto('/1')
  await expectVerseText(page)
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await expect(page.getByRole('dialog', { name: 'Settings' })).toBeVisible()
})

test('service worker registers, activates and controls the page', async ({ page, pageErrors }) => {
  await page.goto('/1')
  await expectVerseText(page)
  const state = await page.evaluate(async () => {
    const registration = await navigator.serviceWorker.ready
    const worker = registration.active
    if (worker.state !== 'activated') {
      await new Promise(resolve => {
        worker.addEventListener('statechange', () => {
          if (worker.state === 'activated') {
            resolve()
          }
        })
      })
    }
    return { state: worker.state, scriptURL: worker.scriptURL }
  })
  expect(state.state).toBe('activated')
  expect(new URL(state.scriptURL).pathname).toBe('/sw.js')

  // After a reload the page is served under the worker and still boots.
  await page.reload()
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true)
  await expectVerseText(page)
})

// The <audio> elements make no-cors requests, so the service worker only ever
// sees opaque audio responses. Cached, those replayed as empty 206s ("bytes
// 0--1/0") and the element failed with a Format error. The audio routes must
// never store streamed audio nor serve their runtime caches, while still
// serving explicit offline downloads, sliced for Range requests.
test('service worker never caches streamed audio but serves offline downloads', async ({
  page,
  context,
  pageErrors
}) => {
  const fullSurahUrl = 'https://download.quranicaudio.com/smoke/stream.mp3'
  const verseUrl = 'https://cdn.islamic.network/quran/audio/128/ar.smoke/1.mp3'
  const downloadedUrl = 'https://download.quranicaudio.com/smoke/downloaded.mp3'
  // Registered after mockApi, so these take precedence over its .mp3 abort.
  await context.route(
    /^https:\/\/(download\.quranicaudio\.com\/smoke|cdn\.islamic\.network\/quran\/audio\/128\/ar\.smoke)\//,
    route =>
      route.fulfill({
        status: 200,
        contentType: 'audio/mpeg',
        headers: { 'Access-Control-Allow-Origin': '*' },
        body: 'from-network'
      })
  )
  await page.goto('/1')
  await expectVerseText(page)
  await page.evaluate(() => navigator.serviceWorker.ready)
  await page.reload()
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true)

  const result = await page.evaluate(
    async ({ fullSurahUrl, verseUrl, downloadedUrl }) => {
      // An entry an older worker left in the runtime cache must not be served.
      const runtime = await caches.open('quran-audio-files')
      await runtime.put(fullSurahUrl, new Response('stale-runtime-entry'))
      const streamed = await (await fetch(fullSurahUrl)).text()

      await runtime.delete(fullSurahUrl)

      // Streamed (opaque) responses must not be stored anywhere.
      await fetch(fullSurahUrl, { mode: 'no-cors' })
      await fetch(verseUrl, { mode: 'no-cors' })
      // The worker stores asynchronously after responding: give it a moment.
      await new Promise(resolve => setTimeout(resolve, 500))
      const stored = []
      for (const url of [fullSurahUrl, verseUrl]) {
        if (await caches.match(url, { ignoreVary: true })) {
          stored.push(url)
        }
      }

      // An offline download is served from its own cache and sliced for Range.
      const body = Array.from({ length: 100 }, (_, i) => String(i % 10)).join('')
      const downloads = await caches.open('quran-audio-downloads')
      await downloads.put(
        downloadedUrl,
        new Response(body, { headers: { 'Content-Type': 'audio/mpeg' } })
      )
      const whole = await fetch(downloadedUrl)
      const ranged = await fetch(downloadedUrl, { headers: { Range: 'bytes=10-19' } })
      return {
        streamed,
        stored,
        whole: { status: whole.status, text: await whole.text() },
        ranged: {
          status: ranged.status,
          contentRange: ranged.headers.get('Content-Range'),
          text: await ranged.text()
        },
        body
      }
    },
    { fullSurahUrl, verseUrl, downloadedUrl }
  )

  expect(result.streamed).toBe('from-network')
  expect(result.stored).toEqual([])
  expect(result.whole).toEqual({ status: 200, text: result.body })
  expect(result.ranged).toEqual({
    status: 206,
    contentRange: 'bytes 10-19/100',
    text: result.body.slice(10, 20)
  })
})
