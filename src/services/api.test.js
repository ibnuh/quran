import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { stripBismillahFromVerse } from './api.js'

// Re-import after each mock setup is not needed; exercise via public fetch helpers.
import {
  fetchSurahText,
  fetchMp3QuranAudio,
  ApiError,
  mapQuranComSearch,
  searchLanguageFor,
  searchQuran
} from './api.js'
import { MAX_RETRIES, RETRY_DELAY, FETCH_TIMEOUT } from '../config.js'

describe('stripBismillahFromVerse', () => {
  it('strips the leading 4-word Bismillah', () => {
    const bismillah = 'بِسْمِ اللَّهِ الرَّحْمَٰنِ الرَّحِيمِ'
    const rest = 'الْحَمْدُ لِلَّهِ رَبِّ الْعَالَمِينَ'
    expect(stripBismillahFromVerse(`${bismillah} ${rest}`)).toBe(rest)
  })

  it('leaves text without a leading baa untouched', () => {
    const text = 'الْحَمْدُ لِلَّهِ رَبِّ الْعَالَمِينَ'
    expect(stripBismillahFromVerse(text)).toBe(text)
  })

  it('leaves short verses untouched', () => {
    const text = 'بِسْمِ اللَّهِ'
    expect(stripBismillahFromVerse(text)).toBe(text)
  })
})

describe('fetchJsonDeduped abort isolation (via fetchSurahText)', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('does not abort a shared inflight request when one consumer aborts', async () => {
    let resolveFetch
    const fetchPromise = new Promise(resolve => {
      resolveFetch = resolve
    })
    const fetchMock = vi.fn(() => fetchPromise)
    vi.stubGlobal('fetch', fetchMock)

    const controllerA = new AbortController()
    const controllerB = new AbortController()

    const pA = fetchSurahText(1, 'en.itani', controllerA.signal)
    const pB = fetchSurahText(1, 'en.itani', controllerB.signal)

    // One network call for both consumers.
    expect(fetchMock).toHaveBeenCalledTimes(1)

    controllerA.abort()
    await expect(pA).rejects.toMatchObject({ name: 'AbortError' })

    resolveFetch({
      ok: true,
      json: async () => ({
        code: 200,
        data: [
          { ayahs: [{ numberInSurah: 1, text: 'بِسْمِ' }] },
          { ayahs: [{ numberInSurah: 1, text: 'In the name' }] }
        ]
      })
    })

    const result = await pB
    expect(result.verses).toHaveLength(1)
    expect(result.translationVerses[0].text).toBe('In the name')
  })
})

describe('fetchWithRetry per-attempt timeout (via fetchSurahText)', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    // No backoff jitter, so the retry fires after exactly RETRY_DELAY.
    vi.spyOn(Math, 'random').mockReturnValue(0)
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  // Simulates a stalled response: never settles unless the fetch signal aborts.
  const stalledFetch = (url, options) =>
    new Promise((resolve, reject) => {
      options?.signal?.addEventListener('abort', () =>
        reject(new DOMException('The operation was aborted.', 'AbortError'))
      )
    })

  const okSurahResponse = () => ({
    ok: true,
    json: async () => ({
      code: 200,
      data: [
        { ayahs: [{ numberInSurah: 1, text: 'بِسْمِ' }] },
        { ayahs: [{ numberInSurah: 1, text: 'In the name' }] }
      ]
    })
  })

  it('times out a stalled attempt, retries, and surfaces a network ApiError', async () => {
    const fetchMock = vi.fn(stalledFetch)
    vi.stubGlobal('fetch', fetchMock)

    const p = fetchSurahText(2, 'en.itani')
    const assertion = expect(p).rejects.toMatchObject({ name: 'ApiError', kind: 'network' })

    await vi.runAllTimersAsync()
    await assertion
    expect(fetchMock).toHaveBeenCalledTimes(MAX_RETRIES + 1)
  })

  it('recovers when a retry succeeds after the first attempt stalls', async () => {
    const fetchMock = vi
      .fn()
      .mockImplementationOnce(stalledFetch)
      .mockImplementation(async () => okSurahResponse())
    vi.stubGlobal('fetch', fetchMock)

    const p = fetchSurahText(3, 'en.itani')
    // First attempt hits its deadline, then the retry backoff elapses.
    await vi.advanceTimersByTimeAsync(FETCH_TIMEOUT)
    await vi.advanceTimersByTimeAsync(RETRY_DELAY)

    const result = await p
    expect(result.translationVerses[0].text).toBe('In the name')
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('propagates a caller abort as AbortError and does not retry', async () => {
    const fetchMock = vi.fn(stalledFetch)
    vi.stubGlobal('fetch', fetchMock)

    const controller = new AbortController()
    const p = fetchSurahText(4, 'en.itani', controller.signal)

    controller.abort()
    await expect(p).rejects.toMatchObject({ name: 'AbortError' })

    await vi.runAllTimersAsync()
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })
})

describe('whole-Quran search', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  const row = (verseKey, extra = {}) => ({
    verse_key: verseKey,
    text: 'قَالَ رَبِّ',
    highlighted: null,
    translations: [{ text: 'Have <em>mercy</em> on me', name: 'Pickthall' }],
    ...extra
  })

  describe('searchLanguageFor', () => {
    it('uses the translation language', () => {
      expect(searchLanguageFor('en.sahih')).toBe('en')
      expect(searchLanguageFor('ur.jalandhry')).toBe('ur')
    })

    it('falls back to en for unknown ids and Arabic editions', () => {
      expect(searchLanguageFor('nope.nope')).toBe('en')
      expect(searchLanguageFor(undefined)).toBe('en')
      expect(searchLanguageFor('ar.muyassar')).toBe('en')
    })
  })

  describe('mapQuranComSearch', () => {
    it('maps verse keys, translation and paging', () => {
      const out = mapQuranComSearch({
        search: { current_page: 2, total_pages: 5, results: [row('2:255')] }
      })
      expect(out.page).toBe(2)
      expect(out.totalPages).toBe(5)
      expect(out.results).toEqual([
        {
          verseKey: '2:255',
          surah: 2,
          ayah: 255,
          arabicHtml: 'قَالَ رَبِّ',
          translationHtml: 'Have <em>mercy</em> on me',
          translationName: 'Pickthall'
        }
      ])
    })

    it('uses the highlighted Arabic text when there is no translation hit', () => {
      const out = mapQuranComSearch({
        search: {
          current_page: 1,
          total_pages: 1,
          results: [row('3:107', { highlighted: 'فَفِى <em>رَحْمَةِ</em>', translations: [] })]
        }
      })
      expect(out.results[0].translationHtml).toBe('')
      expect(out.results[0].arabicHtml).toBe('فَفِى <em>رَحْمَةِ</em>')
    })

    it('sanitizes highlight markup from the remote API', () => {
      const out = mapQuranComSearch({
        search: {
          results: [
            row('1:1', {
              highlighted: '<img src=x onerror="alert(1)"><em>بِسْمِ</em>',
              translations: [
                { text: '<script>alert(1)</script>In the <em onclick="x()">name</em>' }
              ]
            })
          ]
        }
      })
      expect(out.results[0].arabicHtml).toBe('<em>بِسْمِ</em>')
      expect(out.results[0].translationHtml).toBe('In the <em>name</em>')
    })

    it('drops malformed and out-of-range verse keys', () => {
      const out = mapQuranComSearch({
        search: {
          results: [row('1:8'), row('115:1'), row('0:1'), row('abc'), row(null), row('112:4')]
        }
      })
      expect(out.results.map(r => r.verseKey)).toEqual(['112:4'])
    })

    it('throws an invalid ApiError on an unexpected shape', () => {
      expect(() => mapQuranComSearch({})).toThrow(ApiError)
      expect(() => mapQuranComSearch(null)).toThrow(/Invalid search response/)
    })
  })

  describe('searchQuran', () => {
    const okJson = body => ({ ok: true, status: 200, json: async () => body })

    it('builds an encoded quran.com search URL', async () => {
      const fetchMock = vi.fn(async () =>
        okJson({ search: { current_page: 3, total_pages: 4, results: [row('2:255')] } })
      )
      vi.stubGlobal('fetch', fetchMock)
      const out = await searchQuran('  رحمة & mercy ', { page: 3, language: 'fr' })
      const url = fetchMock.mock.calls[0][0]
      expect(url).toBe(
        `https://api.quran.com/api/v4/search?q=${encodeURIComponent('رحمة & mercy')}&size=20&page=3&language=fr`
      )
      expect(out.results).toHaveLength(1)
    })

    it('does not hit the network for a blank query', async () => {
      const fetchMock = vi.fn()
      vi.stubGlobal('fetch', fetchMock)
      expect(await searchQuran('   ')).toEqual({ results: [], page: 1, totalPages: 0 })
      expect(fetchMock).not.toHaveBeenCalled()
    })

    it('retries in English when a language answers 204, then treats 204 as empty', async () => {
      const fetchMock = vi.fn(async () => ({ ok: true, status: 204, json: async () => null }))
      vi.stubGlobal('fetch', fetchMock)
      const out = await searchQuran('mercy', { language: 'xx' })
      expect(fetchMock).toHaveBeenCalledTimes(2)
      expect(fetchMock.mock.calls[1][0]).toMatch(/language=en$/)
      expect(out).toEqual({ results: [], page: 1, totalPages: 0 })
    })
  })
})

describe('fetchMp3QuranAudio', () => {
  const SUDAIS = { id: 'sudais', mp3quran: { slug: 'abdulrahman-sudais/r1', read: 54 } }
  const fatihah = [
    { ayah: 0, start_time: 0, end_time: 3000 },
    ...Array.from({ length: 7 }, (_, i) => ({
      ayah: i + 1,
      start_time: 3000 + i * 1000,
      end_time: 4000 + i * 1000
    }))
  ]

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('builds the audio URL and maps the timings', async () => {
    const fetchMock = vi.fn(async () => ({ ok: true, status: 200, json: async () => fatihah }))
    vi.stubGlobal('fetch', fetchMock)
    const out = await fetchMp3QuranAudio(SUDAIS, 1)
    expect(fetchMock.mock.calls[0][0]).toBe(
      'https://www.mp3quran.net/api/v3/ayat_timing?surah=1&read=54'
    )
    expect(out.audioUrl).toBe('https://cdn.mp3quran.net/audio/abdulrahman-sudais/r1/001.mp3')
    expect(out.duration).toBe(10000)
    expect(out.verseTimings).toHaveLength(7)
    expect(out.verseTimings[0]).toMatchObject({ timestampFrom: 0, timestampTo: 4000 })
  })

  it('rejects timings that do not match the ayah count', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ ok: true, status: 200, json: async () => fatihah.slice(0, 7) }))
    )
    await expect(fetchMp3QuranAudio(SUDAIS, 1)).rejects.toMatchObject({ kind: 'invalid' })
  })

  it('treats a non-JSON body as an invalid response', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        status: 200,
        json: async () => JSON.parse('<br /><b>Deprecated</b>: ...[]')
      }))
    )
    const err = await fetchMp3QuranAudio(SUDAIS, 46).catch(e => e)
    expect(err).toBeInstanceOf(ApiError)
    expect(err.kind).toBe('invalid')
  })

  it('fails without a network request for a reciter without a source', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    await expect(fetchMp3QuranAudio({ id: 'x' }, 1)).rejects.toMatchObject({ kind: 'invalid' })
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
