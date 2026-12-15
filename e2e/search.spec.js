import { test, expect, mockApi, startFresh, verseBadge, waitForSurahLoad } from './fixtures.js'

test.beforeEach(async ({ page }) => {
  mockApi(page)
  await startFresh(page)
})

test('search opens from the header', async ({ page }) => {
  await page.getByRole('button', { name: 'Search', exact: true }).click()
  await expect(page.getByLabel('Search query')).toBeVisible()
})

test('searching a surah name navigates to it', async ({ page }) => {
  await page.getByRole('button', { name: 'Search', exact: true }).click()
  await page.getByLabel('Search query').fill('Baqara')
  await page.getByRole('button', { name: /Al-Baqara/ }).click()
  await expect(page.locator('header p')).toContainText('Baqara')
})

test('searching verse text jumps within the current surah', async ({ page }) => {
  await page.getByRole('button', { name: 'Search', exact: true }).click()
  await page.getByLabel('Search query').fill('verse 3')
  // Mock translations read "This is verse N"; pick the verse-3 result.
  await page.getByRole('button', { name: /This is verse 3/ }).click()
  await expect(verseBadge(page)).toHaveText('3')
})

test('typing an ayah reference jumps to that verse in another surah', async ({ page }) => {
  await page.getByRole('button', { name: 'Search', exact: true }).click()
  await page.getByLabel('Search query').fill('2:5')
  await page.getByRole('button', { name: /Go to Al-Baqara 5/ }).click()
  await waitForSurahLoad(page)
  await expect(page.locator('header p')).toContainText('Baqara')
  await expect(verseBadge(page)).toHaveText('5')
})

test('an ayah reference within the current surah jumps directly', async ({ page }) => {
  await page.getByRole('button', { name: 'Search', exact: true }).click()
  await page.getByLabel('Search query').fill('1 3')
  await page.getByRole('button', { name: /Go to Al-Faatiha 3/ }).click()
  await expect(verseBadge(page)).toHaveText('3')
})

test('Arabic-Indic digit references are recognized', async ({ page }) => {
  await page.getByRole('button', { name: 'Search', exact: true }).click()
  await page.getByLabel('Search query').fill('٢:٢٥٥')
  await expect(page.getByRole('button', { name: /Go to Al-Baqara 255/ })).toBeVisible()
})

test('out-of-range references show no jump row', async ({ page }) => {
  await page.getByRole('button', { name: 'Search', exact: true }).click()
  await page.getByLabel('Search query').fill('1:8')
  await expect(page.getByText('No matches')).toBeVisible()
})

test('search closes on Escape', async ({ page }) => {
  await page.getByRole('button', { name: 'Search', exact: true }).click()
  await expect(page.getByLabel('Search query')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByLabel('Search query')).not.toBeVisible()
})

// quran.com search rows: translation hits carry <em> highlights; Arabic-only
// hits have no translations.
function searchRow(verseKey, translation, extra = {}) {
  return {
    verse_key: verseKey,
    text: 'آيَةُ',
    highlighted: null,
    translations: translation ? [{ text: translation, name: 'Mock', resource_id: 1 }] : [],
    ...extra
  }
}

function fulfillSearch(route, { results, page = 1, totalPages = 1 }) {
  return route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({
      search: {
        query: 'x',
        total_results: 99,
        current_page: page,
        total_pages: totalPages,
        results
      }
    })
  })
}

test('whole-Quran search lists matches from other surahs and jumps to one', async ({ page }) => {
  const requests = []
  await page.route(/api\.quran\.com\/api\/v4\/search/, route => {
    requests.push(new URL(route.request().url()))
    return fulfillSearch(route, {
      results: [
        searchRow('2:5', 'Those are upon <em>guidance</em> from their Lord'),
        searchRow('3:107', null, { highlighted: 'فَفِى <em>رَحْمَةِ</em> ٱللَّهِ' })
      ]
    })
  })
  await page.getByRole('button', { name: 'Search', exact: true }).click()
  await page.getByLabel('Search query').fill('guidance')

  const section = page.getByTestId('quran-search-results')
  await expect(section.getByText('Whole Quran', { exact: true })).toBeVisible()
  const hit = section.getByRole('button', { name: /Al-Baqara, verse 5/ })
  await expect(hit).toBeVisible()
  await expect(hit.locator('em')).toHaveText('guidance')
  await expect(section.getByRole('button', { name: /Aal-i-Imraan, verse 107/ })).toBeVisible()

  // Debounced: one request for the final query, with the translation language.
  expect(requests).toHaveLength(1)
  expect(requests[0].searchParams.get('q')).toBe('guidance')
  expect(requests[0].searchParams.get('language')).toBe('en')

  await hit.click()
  await waitForSurahLoad(page)
  await expect(page.locator('header p')).toContainText('Baqara')
  await expect(verseBadge(page)).toHaveText('5')
})

test('whole-Quran search renders remote markup safely', async ({ page }) => {
  await page.route(/api\.quran\.com\/api\/v4\/search/, route =>
    fulfillSearch(route, {
      results: [
        searchRow(
          '2:5',
          '<img src=x onerror="window.__xss=1">Safe <em>guidance</em><script>window.__xss=1</script>'
        )
      ]
    })
  )
  await page.getByRole('button', { name: 'Search', exact: true }).click()
  await page.getByLabel('Search query').fill('guidance')
  const hit = page.getByRole('button', { name: /Al-Baqara, verse 5/ })
  await expect(hit).toBeVisible()
  await expect(hit.locator('img, script')).toHaveCount(0)
  expect(await page.evaluate(() => window.__xss)).toBeUndefined()
})

test('whole-Quran search loads more results', async ({ page }) => {
  await page.route(/api\.quran\.com\/api\/v4\/search/, route => {
    const p = Number(new URL(route.request().url()).searchParams.get('page'))
    return p === 1
      ? fulfillSearch(route, { results: [searchRow('2:5', 'first <em>page</em>')], totalPages: 2 })
      : fulfillSearch(route, {
          results: [searchRow('2:6', 'second <em>page</em>')],
          page: 2,
          totalPages: 2
        })
  })
  await page.getByRole('button', { name: 'Search', exact: true }).click()
  await page.getByLabel('Search query').fill('pages')
  await expect(page.getByRole('button', { name: /Al-Baqara, verse 5/ })).toBeVisible()
  await page.getByRole('button', { name: 'Load more results' }).click()
  await expect(page.getByRole('button', { name: /Al-Baqara, verse 6/ })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Load more results' })).toHaveCount(0)
})

test('whole-Quran search shows an error with retry', async ({ page }) => {
  let fail = true
  await page.route(/api\.quran\.com\/api\/v4\/search/, route =>
    fail
      ? route.fulfill({ status: 500, body: 'boom' })
      : fulfillSearch(route, { results: [searchRow('2:5', 'back <em>online</em>')] })
  )
  await page.getByRole('button', { name: 'Search', exact: true }).click()
  await page.getByLabel('Search query').fill('mercy')
  await expect(page.getByText('Could not search the whole Quran')).toBeVisible()
  fail = false
  await page.getByRole('button', { name: 'Retry' }).click()
  await expect(page.getByRole('button', { name: /Al-Baqara, verse 5/ })).toBeVisible()
})

test('whole-Quran search reports offline without a request', async ({ page, context }) => {
  let requested = false
  await page.route(/api\.quran\.com\/api\/v4\/search/, route => {
    requested = true
    return fulfillSearch(route, { results: [] })
  })
  await page.getByRole('button', { name: 'Search', exact: true }).click()
  // SearchPanel is a lazy chunk; let it load before cutting the network.
  await expect(page.getByLabel('Search query')).toBeVisible()
  await context.setOffline(true)
  await page.getByLabel('Search query').fill('mercy')
  await expect(page.getByText('You are offline')).toBeVisible()
  expect(requested).toBe(false)
  await context.setOffline(false)
})

test('a query with no whole-Quran matches shows the empty state', async ({ page }) => {
  await page.getByRole('button', { name: 'Search', exact: true }).click()
  await page.getByLabel('Search query').fill('zzqx')
  await expect(page.getByText('No matches')).toBeVisible()
  await expect(page.getByTestId('quran-search-results')).toHaveCount(0)
})

test('the search input relies on the app clear button, not the native one', async ({ page }) => {
  await page.getByRole('button', { name: 'Search', exact: true }).click()
  const input = page.getByLabel('Search query')
  await input.fill('kahf')
  await expect(page.getByRole('button', { name: 'Clear search' })).toBeVisible()
  // The native WebKit cancel button is hidden via CSS.
  const nativeHidden = await page.evaluate(() =>
    [...document.styleSheets].some(sheet => {
      try {
        return [...sheet.cssRules].some(
          r =>
            r.selectorText?.includes('::-webkit-search-cancel-button') && r.style.display === 'none'
        )
      } catch {
        return false
      }
    })
  )
  expect(nativeHidden).toBe(true)
})

test('a narrow screen uses the short search placeholder', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.getByRole('button', { name: 'Search', exact: true }).click()
  const input = page.getByLabel('Search query')
  await expect(input).toHaveAttribute('placeholder', 'Search surahs or verses')
  // scrollWidth ignores the placeholder, so measure its rendered text width.
  const [textWidth, boxWidth] = await input.evaluate(el => {
    const cs = getComputedStyle(el)
    const ctx = document.createElement('canvas').getContext('2d')
    ctx.font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`
    return [ctx.measureText(el.placeholder).width, el.clientWidth]
  })
  expect(textWidth).toBeLessThanOrEqual(boxWidth)
})

test('whole-Quran verse badges use body text for contrast', async ({ page }) => {
  await page.route(/api\.quran\.com\/api\/v4\/search/, route =>
    fulfillSearch(route, { results: [searchRow('18:9', 'the companions of the <em>cave</em>')] })
  )
  await page.getByRole('button', { name: 'Search', exact: true }).click()
  await page.getByLabel('Search query').fill('cave')
  const badge = page.getByTestId('quran-search-results').getByText('18:9', { exact: true })
  await expect(badge).toBeVisible()
  const [badgeColor, bodyColor] = await badge.evaluate(el => [
    getComputedStyle(el).color,
    getComputedStyle(document.documentElement).getPropertyValue('--color-body').trim()
  ])
  const probe = await page.evaluate(c => {
    const d = document.createElement('div')
    d.style.color = c
    document.body.appendChild(d)
    const v = getComputedStyle(d).color
    d.remove()
    return v
  }, bodyColor)
  expect(badgeColor).toBe(probe)
})
