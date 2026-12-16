import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import {
  ApiError,
  FOOTNOTE_CACHE_MAX,
  fetchFootnote,
  fetchMp3QuranAudio,
  fetchSurahAudio,
  fetchSurahText,
  fetchSurahTextQuranCom,
  fetchTranslations,
  isTransientApiError,
  mapVerseTimings
} from './api.js'
import { isTransientAudioError } from './audioSources.js'
import REAL_TIMINGS from './__fixtures__/qurancdn-timings.json'
import { MAX_RETRIES, RETRY_DELAY } from '../config.js'
import SURAHS from '../data/surahs.js'

const errorResponse = (status, headers = {}) => ({
  ok: false,
  status,
  headers: new Headers(headers),
  json: async () => ({})
})

const jsonResponse = body => ({
  ok: true,
  status: 200,
  headers: new Headers(),
  json: async () => body
})

const htmlResponse = () => ({
  ok: true,
  status: 200,
  headers: new Headers({ 'Content-Type': 'text/html' }),
  json: async () => JSON.parse('<!doctype html><title>Sign in to Wi-Fi</title>')
})

const surahBody = (arabic = 'بِسْمِ', translation = 'In the name') => ({
  code: 200,
  data: [
    { ayahs: [{ numberInSurah: 1, text: arabic }] },
    { ayahs: [{ numberInSurah: 1, text: translation }] }
  ]
})

// Each test uses its own surah number so in-flight de-duplication never joins
// a request from another test.
let surah = 100
const nextSurah = () => ++surah

describe('fetchWithRetry retry rules', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.spyOn(Math, 'random').mockReturnValue(0)
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it.each([400, 401, 403, 410])('fails at once on HTTP %i without retrying', async status => {
    const fetchMock = vi.fn(async () => errorResponse(status))
    vi.stubGlobal('fetch', fetchMock)
    const err = await fetchSurahText(nextSurah(), 'en.itani').catch(e => e)
    expect(err).toBeInstanceOf(ApiError)
    expect(err).toMatchObject({ kind: 'http', status })
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('keeps 404 as a non-retried not-found error', async () => {
    const fetchMock = vi.fn(async () => errorResponse(404))
    vi.stubGlobal('fetch', fetchMock)
    await expect(fetchSurahText(nextSurah(), 'en.itani')).rejects.toMatchObject({
      kind: 'not-found'
    })
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it.each([408, 429, 500, 502, 503])('retries HTTP %i with backoff', async status => {
    const fetchMock = vi.fn(async () => errorResponse(status))
    vi.stubGlobal('fetch', fetchMock)
    const p = fetchSurahText(nextSurah(), 'en.itani')
    const assertion = expect(p).rejects.toMatchObject({ kind: 'http', status })
    expect(fetchMock).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(RETRY_DELAY - 1)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1)
    expect(fetchMock).toHaveBeenCalledTimes(2)
    await vi.runAllTimersAsync()
    await assertion
    expect(fetchMock).toHaveBeenCalledTimes(MAX_RETRIES + 1)
  })

  it('recovers when a 5xx is followed by a success', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(errorResponse(502))
      .mockResolvedValue(jsonResponse(surahBody()))
    vi.stubGlobal('fetch', fetchMock)
    const p = fetchSurahText(nextSurah(), 'en.itani')
    await vi.advanceTimersByTimeAsync(RETRY_DELAY)
    await expect(p).resolves.toMatchObject({ translationVerses: [{ text: 'In the name' }] })
  })

  it('adds jitter to the exponential backoff', async () => {
    Math.random.mockReturnValue(0.5)
    const fetchMock = vi.fn(async () => errorResponse(503))
    vi.stubGlobal('fetch', fetchMock)
    const p = fetchSurahText(nextSurah(), 'en.itani').catch(() => {})
    await vi.advanceTimersByTimeAsync(RETRY_DELAY)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(200)
    expect(fetchMock).toHaveBeenCalledTimes(2)
    await vi.runAllTimersAsync()
    await p
  })

  it('honours Retry-After in seconds', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(errorResponse(429, { 'Retry-After': '3' }))
      .mockResolvedValue(jsonResponse(surahBody()))
    vi.stubGlobal('fetch', fetchMock)
    const p = fetchSurahText(nextSurah(), 'en.itani')
    await vi.advanceTimersByTimeAsync(2999)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1)
    expect(fetchMock).toHaveBeenCalledTimes(2)
    await expect(p).resolves.toBeTruthy()
  })

  it('honours Retry-After as an HTTP date', async () => {
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'))
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(errorResponse(503, { 'Retry-After': 'Thu, 01 Jan 2026 00:00:02 GMT' }))
      .mockResolvedValue(jsonResponse(surahBody()))
    vi.stubGlobal('fetch', fetchMock)
    const p = fetchSurahText(nextSurah(), 'en.itani')
    await vi.advanceTimersByTimeAsync(1999)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1)
    expect(fetchMock).toHaveBeenCalledTimes(2)
    await expect(p).resolves.toBeTruthy()
  })

  it('caps a long Retry-After at a few seconds', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(errorResponse(429, { 'Retry-After': '3600' }))
      .mockResolvedValue(jsonResponse(surahBody()))
    vi.stubGlobal('fetch', fetchMock)
    const p = fetchSurahText(nextSurah(), 'en.itani')
    await vi.advanceTimersByTimeAsync(5000)
    expect(fetchMock).toHaveBeenCalledTimes(2)
    await expect(p).resolves.toBeTruthy()
  })

  it('falls back to backoff when Retry-After is unreadable', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(errorResponse(503, { 'Retry-After': 'soon' }))
      .mockResolvedValue(jsonResponse(surahBody()))
    vi.stubGlobal('fetch', fetchMock)
    const p = fetchSurahText(nextSurah(), 'en.itani')
    await vi.advanceTimersByTimeAsync(RETRY_DELAY)
    expect(fetchMock).toHaveBeenCalledTimes(2)
    await expect(p).resolves.toBeTruthy()
  })

  it('rejects with AbortError as soon as the caller aborts during the backoff wait', async () => {
    const fetchMock = vi.fn(async () => errorResponse(503))
    vi.stubGlobal('fetch', fetchMock)
    const controller = new AbortController()
    const p = fetchSurahText(nextSurah(), 'en.itani', controller.signal)
    let settled = null
    p.catch(e => {
      settled = e
    })
    await vi.advanceTimersByTimeAsync(10)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(vi.getTimerCount()).toBe(1)
    controller.abort()
    // Flush microtasks without moving the clock: the abort alone settles the
    // call and cancels the pending backoff timer of the shared request.
    await vi.advanceTimersByTimeAsync(0)
    expect(settled).toMatchObject({ name: 'AbortError' })
    expect(vi.getTimerCount()).toBe(0)
    await vi.runAllTimersAsync()
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })
})

describe('transient error classification', () => {
  it.each([
    [new ApiError('network', 'x'), true],
    [new ApiError('http', 'x', 503), true],
    [new ApiError('http', 'x', 429), true],
    [new ApiError('http', 'x', 408), true],
    [new ApiError('http', 'x'), true],
    [new ApiError('http', 'x', 403), false],
    [new ApiError('http', 'x', 400), false],
    [new ApiError('not-found', 'x', 404), false],
    [new ApiError('invalid', 'x'), false]
  ])('%o is transient: %s', (err, expected) => {
    expect(isTransientApiError(err)).toBe(expected)
    expect(isTransientAudioError(err)).toBe(expected)
  })
})

describe('non-JSON 200 responses', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('surfaces an HTML body as an invalid ApiError, not a SyntaxError', async () => {
    const fetchMock = vi.fn(async () => htmlResponse())
    vi.stubGlobal('fetch', fetchMock)
    const err = await fetchSurahText(nextSurah(), 'en.itani').catch(e => e)
    expect(err).toBeInstanceOf(ApiError)
    expect(err.kind).toBe('invalid')
    // Not retried: the same body would come back.
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('rejects every de-duplicated waiter and lets the next call fetch again', async () => {
    const fetchMock = vi.fn(async () => htmlResponse())
    vi.stubGlobal('fetch', fetchMock)
    const n = nextSurah()
    const results = await Promise.allSettled([
      fetchSurahText(n, 'en.itani', new AbortController().signal),
      fetchSurahText(n, 'en.itani')
    ])
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(results.map(r => r.reason?.kind)).toEqual(['invalid', 'invalid'])
    fetchMock.mockImplementation(async () => jsonResponse(surahBody()))
    await expect(fetchSurahText(n, 'en.itani')).resolves.toBeTruthy()
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('rejects a JSON body that is not an object', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => jsonResponse(null))
    )
    await expect(fetchSurahText(nextSurah(), 'en.itani')).rejects.toMatchObject({
      kind: 'invalid'
    })
  })

  it('treats an HTML mp3quran timing body as invalid, not transient', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => htmlResponse())
    )
    const reciter = { id: 'x', mp3quran: { slug: 'abdulrahman-sudais/r1', read: 54 } }
    const err = await fetchMp3QuranAudio(reciter, 2).catch(e => e)
    expect(err).toMatchObject({ kind: 'invalid' })
    expect(isTransientAudioError(err)).toBe(false)
  })
})

describe('response shape validation', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  const audioBody = (timings, extra = {}) => ({
    audio_files: [
      {
        audio_url: 'https://download.quranicaudio.com/qdc/x/001.mp3',
        duration: 9000,
        verse_timings: timings,
        ...extra
      }
    ]
  })
  const timing = (n, from, to, segments = [[1, from, to]]) => ({
    verse_key: `1:${n}`,
    timestamp_from: from,
    timestamp_to: to,
    segments
  })

  // Al-Faatiha's seven ayahs at 1s each.
  const fatiha = () => Array.from({ length: 7 }, (_, i) => timing(i + 1, i * 1000, (i + 1) * 1000))

  it('drops malformed word segments but keeps the verse', async () => {
    const timings = fatiha()
    timings[0].segments = [
      [1, 0, 500],
      [2, 500],
      [3, 'x', 900],
      [4, -5, 900],
      [null, 1, 2],
      [5, 600, NaN],
      [6, 700, 1000]
    ]
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => jsonResponse(audioBody(timings)))
    )
    const out = await fetchSurahAudio(7, 1)
    expect(out.verseTimings).toHaveLength(7)
    expect(out.verseTimings[0].segments).toEqual([
      { wordIndex: 0, from: 0, to: 500 },
      { wordIndex: 5, from: 700, to: 1000 }
    ])
  })

  it('rejects timings that do not cover every ayah, even when only the tail is malformed', async () => {
    const timings = fatiha()
    timings[5] = { verse_key: 6, timestamp_from: 5000, timestamp_to: 6000 }
    timings[6] = { verse_key: '1:7', timestamp_from: 6000 }
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => jsonResponse(audioBody(timings)))
    )
    const err = await fetchSurahAudio(7, 1).catch(e => e)
    expect(err).toMatchObject({ kind: 'invalid' })
    expect(isTransientAudioError(err)).toBe(false)
  })

  it('rejects timings with a malformed verse in the middle, which would misalign the rest', async () => {
    const timings = fatiha()
    timings[1] = { verse_key: '1:2', timestamp_from: -1, timestamp_to: 2000 }
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => jsonResponse(audioBody(timings)))
    )
    const err = await fetchSurahAudio(7, 1).catch(e => e)
    expect(err).toMatchObject({ kind: 'invalid' })
    expect(isTransientAudioError(err)).toBe(false)
  })

  it('falls back to the last timing when duration is missing or not a number', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => jsonResponse(audioBody(fatiha(), { duration: 'long' })))
    )
    expect((await fetchSurahAudio(7, 1)).duration).toBe(7000)
  })

  it('rejects a response without verse timings: the player cannot follow the file', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => jsonResponse(audioBody(undefined, { verse_timings: undefined })))
    )
    const err = await fetchSurahAudio(7, 1).catch(e => e)
    expect(err).toMatchObject({ kind: 'invalid' })
  })

  it('maps missing word segments to an empty list', async () => {
    const timings = fatiha().map(({ segments, ...rest }) => rest)
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => jsonResponse(audioBody(timings)))
    )
    const out = await fetchSurahAudio(7, 1)
    expect(out.verseTimings.every(t => Array.isArray(t.segments) && !t.segments.length)).toBe(true)
  })

  it('keeps a verse slot with empty text when alquran.cloud sends non-string text', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        jsonResponse({
          code: 200,
          data: [
            {
              ayahs: [{ numberInSurah: 1, text: null }, { numberInSurah: 2, text: 'ذَٰلِكَ' }, null]
            },
            { ayahs: [{ numberInSurah: 1, text: 42 }, null] }
          ]
        })
      )
    )
    const out = await fetchSurahText(nextSurah(), 'en.itani')
    expect(out.verses).toEqual([
      { number: 1, text: '' },
      { number: 2, text: 'ذَٰلِكَ' },
      { number: undefined, text: '' }
    ])
    expect(out.translationVerses).toEqual([
      { number: 1, text: '' },
      { number: undefined, text: '' }
    ])
  })

  it('keeps a verse slot with empty text when quran.com sends non-string text', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        jsonResponse({
          verses: [
            { verse_number: 1, text_uthmani: undefined, translations: [{ text: 'A' }] },
            { verse_number: 2, text_uthmani: 'نص', translations: [] },
            null
          ]
        })
      )
    )
    const out = await fetchSurahTextQuranCom(nextSurah(), 20)
    expect(out.verses).toEqual([
      { number: 1, text: '' },
      { number: 2, text: 'نص' },
      { number: undefined, text: '' }
    ])
    expect(out.translationVerses.map(v => v.text)).toEqual(['A', '', ''])
  })

  it('drops translation editions without an identifier', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        jsonResponse({
          code: 200,
          data: [
            { edition: { identifier: 'en.yusufali', englishName: 'Yusuf Ali' }, ayahs: [] },
            { edition: {}, ayahs: [] },
            { ayahs: [] },
            { edition: { identifier: 7 }, ayahs: [] },
            { edition: { identifier: 'en.pickthall' }, ayahs: [{ numberInSurah: 1, text: 5 }] }
          ]
        })
      )
    )
    const out = await fetchTranslations(nextSurah(), ['en.yusufali', 'en.pickthall'])
    expect(out.translations.map(t => t.id)).toEqual(['en.yusufali', 'en.pickthall'])
    expect(out.translations[1]).toMatchObject({
      name: 'en.pickthall',
      verses: [{ number: 1, text: '' }]
    })
  })
})

describe('footnote cache', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('evicts the oldest footnote once the cap is reached', async () => {
    const fetchMock = vi.fn(async url => {
      const id = Number(url.split('/').pop())
      return jsonResponse({ foot_note: { id, text: `note ${id}` } })
    })
    vi.stubGlobal('fetch', fetchMock)
    const base = 900000
    for (let i = 0; i <= FOOTNOTE_CACHE_MAX; i++) {
      await fetchFootnote(base + i)
    }
    expect(fetchMock).toHaveBeenCalledTimes(FOOTNOTE_CACHE_MAX + 1)
    // The second one is still cached; the first was evicted.
    await expect(fetchFootnote(base + 1)).resolves.toEqual({ id: base + 1, text: 'note 900001' })
    expect(fetchMock).toHaveBeenCalledTimes(FOOTNOTE_CACHE_MAX + 1)
    await fetchFootnote(base)
    expect(fetchMock).toHaveBeenCalledTimes(FOOTNOTE_CACHE_MAX + 2)
  })
})

// Real qurancdn responses that passed the old check and then misbehaved,
// plus healthy ones with quirks that must keep their timings.
describe('qurancdn verse timing repair (trimmed real responses)', () => {
  const real = name => {
    const c = REAL_TIMINGS[name]
    const list = c.timings.map(([key, from, to]) => ({
      verse_key: key,
      timestamp_from: from,
      timestamp_to: to,
      segments: []
    }))
    const ayahCount = SURAHS[c.chapter - 1].numberOfAyahs
    return { ...c, list, map: () => mapVerseTimings(list, c.chapter, ayahCount, c.duration) }
  }
  const ends = timings => timings.map(t => t.timestampTo)

  it('rejects minshawi-kids 33: 22 timings for 73 ayahs, two of them [0, 0]', () => {
    expect(real('minshawi-kids-33').map()).toBe(null)
  })

  it('rejects minshawi-kids 101: null timestamps in the middle', () => {
    expect(real('minshawi-kids-101').map()).toBe(null)
  })

  it('cuts an absurd end (minshawi-kids 43:26) where the next ayah starts', () => {
    const c = real('minshawi-kids-43')
    const out = c.map()
    expect(out).toHaveLength(89)
    expect(out[25]).toMatchObject({ verseKey: '43:26', timestampFrom: 553426, timestampTo: 577668 })
    expect(out[26].timestampFrom).toBe(577668)
    // Every other ayah is untouched.
    const expected = c.timings.map(([, , to]) => to)
    expected[25] = 577668
    expect(ends(out)).toEqual(expected)
  })

  it('repairs an empty range (minshawi-kids 36:40) to end where the next ayah starts', () => {
    const out = real('minshawi-kids-36').map()
    expect(out).toHaveLength(83)
    expect(out[39]).toMatchObject({ verseKey: '36:40', timestampFrom: 798839, timestampTo: 831823 })
    expect(out[40].timestampFrom).toBe(831823)
  })

  it('repairs alafasy-alt 1:1 [80, 80] to end where 1:2 starts', () => {
    const out = real('alafasy-alt-1').map()
    expect(out[0]).toMatchObject({ timestampFrom: 80, timestampTo: 100 })
    expect(out[1].timestampFrom).toBe(100)
  })

  it('keeps healthy quirks unchanged: a shared range and ends past the rounded duration', () => {
    for (const name of ['tunaiji-13', 'tunaiji-72']) {
      const c = real(name)
      const out = c.map()
      expect(out.map(t => [t.verseKey, t.timestampFrom, t.timestampTo])).toEqual(c.timings)
    }
  })

  it('rejects an empty last ayah when the file duration is unknown', () => {
    const list = Array.from({ length: 3 }, (_, i) => ({
      verse_key: `108:${i + 1}`,
      timestamp_from: i * 1000,
      timestamp_to: i === 2 ? 2000 : (i + 1) * 1000
    }))
    expect(mapVerseTimings(list, 108, 3, undefined)).toBe(null)
    expect(mapVerseTimings(list, 108, 3, 0)).toBe(null)
    expect(mapVerseTimings(list, 108, 3, 5000)[2].timestampTo).toBe(5000)
  })

  it('ignores a zero or short reported duration when the last ayah has an end', () => {
    const list = Array.from({ length: 3 }, (_, i) => ({
      verse_key: `108:${i + 1}`,
      timestamp_from: i * 1000,
      timestamp_to: (i + 1) * 1000
    }))
    expect(ends(mapVerseTimings(list, 108, 3, 0))).toEqual([1000, 2000, 3000])
    expect(ends(mapVerseTimings(list, 108, 3, 1000))).toEqual([1000, 2000, 3000])
  })

  it('rejects verse keys that do not match their position', () => {
    const list = Array.from({ length: 3 }, (_, i) => ({
      verse_key: `108:${i + 2}`,
      timestamp_from: i * 1000,
      timestamp_to: (i + 1) * 1000
    }))
    expect(mapVerseTimings(list, 108, 3, 3000)).toBe(null)
  })
})
