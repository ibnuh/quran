import {
  TEXT_API,
  AUDIO_API,
  QURANCOM_API,
  MAX_RETRIES,
  RETRY_DELAY,
  FETCH_TIMEOUT,
  SURAH_CACHE_MAX,
  isAllowedAudioUrl,
  filterAllowedAudioUrls
} from '../config.js'
import { parseTranslationText } from '../utils/translationText.js'
import { htmlToPlainText, sanitizeHighlight } from '../utils/html.js'
import {
  buildMp3QuranAudioUrl,
  buildMp3QuranTimingUrl,
  mapMp3QuranTimings
} from '../utils/mp3quran.js'
import SURAHS from '../data/surahs.js'
import TRANSLATIONS from '../data/translations.js'

// Error with a machine-readable kind so the UI can show specific, actionable messages.
export class ApiError extends Error {
  constructor(kind, message, status) {
    super(message)
    this.name = 'ApiError'
    this.kind = kind // 'network' | 'not-found' | 'invalid' | 'http'
    this.status = status
  }
}

// HTTP statuses that may succeed on a later attempt. Other 4xx (400, 401, 403,
// 410, ...) never will, so they fail at once and are not retried.
export const isTransientStatus = status => status === 408 || status === 429 || status >= 500

// Whether a failed request may succeed if asked again: network failures,
// timeouts and transient HTTP statuses, but not a 404 or a malformed body.
export function isTransientApiError(err) {
  return (
    err.kind === 'network' ||
    (err.kind === 'http' && (err.status == null || isTransientStatus(err.status)))
  )
}

// Longest wait a Retry-After header may impose, so a caller is never stalled.
const RETRY_AFTER_MAX = 5000
const RETRY_JITTER = 250

const abortError = () => new DOMException('The operation was aborted.', 'AbortError')

// Retry-After in ms (delta seconds or an HTTP date), or null when absent or
// unreadable. qurancdn and quran.com do not expose the header to scripts
// (no Access-Control-Expose-Headers), so there it reads as null.
function retryAfterMs(res) {
  const value = res?.headers?.get?.('Retry-After')
  if (!value) {
    return null
  }
  const ms = /^\s*\d+\s*$/.test(value) ? Number(value) * 1000 : Date.parse(value) - Date.now()
  return Number.isFinite(ms) ? Math.min(Math.max(ms, 0), RETRY_AFTER_MAX) : null
}

// Wait between attempts; rejects with AbortError as soon as the caller aborts.
function sleep(ms, signal) {
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer)
      reject(abortError())
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

// Retries only transient failures: network errors, the per-attempt timeout,
// 408, 429 and 5xx. Waits Retry-After (capped) when the server sends one,
// otherwise exponential backoff with a little jitter.
async function fetchWithRetry(url, retries = MAX_RETRIES, signal) {
  let lastErr = null
  for (let attempt = 0; attempt <= retries; attempt++) {
    if (signal?.aborted) {
      throw abortError()
    }
    // Each attempt gets its own deadline: abort the attempt after FETCH_TIMEOUT
    // so a stalled response (captive portal, dead Wi-Fi, hung CDN) fails and can
    // retry, instead of leaving the caller awaiting forever. The caller signal is
    // forwarded onto the same per-attempt controller.
    const attemptController = new AbortController()
    const onCallerAbort = () => attemptController.abort()
    let timedOut = false
    let wait = null
    const timer = setTimeout(() => {
      timedOut = true
      attemptController.abort()
    }, FETCH_TIMEOUT)
    signal?.addEventListener('abort', onCallerAbort, { once: true })
    try {
      const res = await fetch(url, { signal: attemptController.signal })
      if (!res.ok) {
        if (res.status === 404) {
          throw new ApiError('not-found', `Not found (HTTP 404)`, 404)
        }
        wait = retryAfterMs(res)
        throw new ApiError('http', `HTTP ${res.status}`, res.status)
      }
      return res
    } catch (err) {
      if (err.name === 'AbortError' || err.name === 'TimeoutError') {
        // Caller-initiated aborts propagate as-is; our own deadline is a
        // transient network failure that should retry like any other.
        if (signal?.aborted || !timedOut) {
          throw err
        }
        lastErr = new ApiError('network', `Request timed out after ${FETCH_TIMEOUT}ms`)
      } else if (err instanceof ApiError && !isTransientApiError(err)) {
        // 404 and other 4xx will not succeed on retry.
        throw err
      } else {
        lastErr = err
      }
    } finally {
      clearTimeout(timer)
      signal?.removeEventListener('abort', onCallerAbort)
    }
    if (attempt === retries) {
      break
    }
    await sleep(wait ?? RETRY_DELAY * Math.pow(2, attempt) + Math.random() * RETRY_JITTER, signal)
  }
  if (lastErr instanceof ApiError) {
    throw lastErr
  }
  throw new ApiError('network', lastErr?.message || 'Network request failed')
}

// Deduplicate concurrent identical GETs so loadSurah and preloadNextSurah do not
// fetch the same resource twice. Each consumer gets its own AbortSignal; aborting
// one must not cancel the shared network request while other waiters remain.
const inflight = new Map()

// Options: `retries` overrides MAX_RETRIES (type-ahead search wants fast
// failure, not exponential backoff); `allowEmpty` resolves an empty 204 body to
// null instead of throwing a JSON SyntaxError.
async function fetchJsonDeduped(url, signal, { retries = MAX_RETRIES, allowEmpty = false } = {}) {
  let entry = inflight.get(url)
  // Do not join a request that is already being torn down.
  if (entry && entry.controller.signal.aborted) {
    inflight.delete(url)
    entry = null
  }
  if (!entry) {
    const controller = new AbortController()
    const promise = (async () => {
      const res = await fetchWithRetry(url, retries, controller.signal)
      if (allowEmpty && res.status === 204) {
        return null
      }
      let data
      try {
        data = await res.json()
      } catch (err) {
        // A 200 that is not JSON (captive portal page, broken proxy, PHP
        // warnings) is a bad response, not a crash or a network failure.
        if (err instanceof SyntaxError) {
          throw new ApiError('invalid', 'Response is not valid JSON')
        }
        throw err
      }
      if (data === null || typeof data !== 'object') {
        throw new ApiError('invalid', 'Response is not a JSON object')
      }
      return data
    })()
    entry = { promise, controller, waiters: 0 }
    inflight.set(url, entry)
    // Drop the shared entry once the request settles, regardless of consumers.
    // Attached via then(cleanup, cleanup) rather than finally() so a rejected
    // request does not spawn an unhandled derived promise.
    const cleanup = () => {
      if (inflight.get(url) === entry) {
        inflight.delete(url)
      }
    }
    promise.then(cleanup, cleanup)
  }

  entry.waiters += 1
  let released = false
  const release = ({ abortShared }) => {
    if (released) {
      return
    }
    released = true
    entry.waiters -= 1
    if (abortShared && entry.waiters <= 0) {
      entry.controller.abort()
    }
  }

  try {
    if (!signal) {
      return await entry.promise
    }
    if (signal.aborted) {
      release({ abortShared: true })
      throw abortError()
    }

    // Race the shared result against this consumer's abort so one abort does not
    // leave the waiter hanging, and does not cancel other waiters' network work.
    const result = await new Promise((resolve, reject) => {
      const onAbort = () => {
        release({ abortShared: true })
        reject(abortError())
      }
      signal.addEventListener('abort', onAbort, { once: true })
      entry.promise.then(
        value => {
          signal.removeEventListener('abort', onAbort)
          if (signal.aborted) {
            reject(abortError())
            return
          }
          resolve(value)
        },
        err => {
          signal.removeEventListener('abort', onAbort)
          if (signal.aborted) {
            reject(abortError())
            return
          }
          reject(err)
        }
      )
    })
    return result
  } finally {
    // Successful (or non-signal) waiters release without aborting the shared request.
    release({ abortShared: false })
  }
}

// LRU cache for loaded surahs.
const surahCache = new Map()

function getCacheKey(surahNum, translationId, reciterId) {
  return `${surahNum}:${translationId}:${reciterId}`
}

export function getCachedSurah(surahNum, translationId, reciterId) {
  return surahCache.get(getCacheKey(surahNum, translationId, reciterId)) || null
}

export function forgetCachedSurah(surahNum, translationId, reciterId) {
  surahCache.delete(getCacheKey(surahNum, translationId, reciterId))
}

export function cacheSurah(surahNum, translationId, reciterId, data) {
  const key = getCacheKey(surahNum, translationId, reciterId)
  if (surahCache.has(key)) {
    surahCache.delete(key)
  }
  if (surahCache.size >= SURAH_CACHE_MAX) {
    const oldest = surahCache.keys().next().value
    surahCache.delete(oldest)
  }
  surahCache.set(key, data)
}

// Strip the leading Bismillah (first 4 words) from verse 1 of every surah except
// Al-Faatiha (1) and At-Tawbah (9). The regex approach broke due to diacritical
// mark ordering, so we strip by word count after verifying it starts with baa.
export function stripBismillahFromVerse(text) {
  if (typeof text !== 'string') {
    return ''
  }
  const words = text.split(/\s+/)
  if (words.length > 4 && /^ب/.test(words[0])) {
    return words.slice(4).join(' ')
  }
  return text
}

// Verse arrays are parallel (indexed by verse), so a malformed verse keeps its
// slot with empty text rather than being dropped or crashing the mapper.
const verseText = text => (typeof text === 'string' ? text : '')

export async function fetchSurahText(surahNumber, translationId, signal) {
  const url = `${TEXT_API}/surah/${surahNumber}/editions/quran-uthmani,${translationId}`
  const data = await fetchJsonDeduped(url, signal)

  if (data.code !== 200 || !Array.isArray(data.data) || data.data.length < 2) {
    throw new ApiError('invalid', 'Invalid text API response')
  }

  const [arabicData, translationData] = data.data
  if (!Array.isArray(arabicData?.ayahs) || !Array.isArray(translationData?.ayahs)) {
    throw new ApiError('invalid', 'Malformed verse data')
  }
  const stripBismillah = surahNumber !== 1 && surahNumber !== 9

  return {
    // Keep the canonical Uthmani code points intact (e.g. U+0649 alef maqsura);
    // any font-specific display substitution happens at render time, not here, so
    // copy, share, and search use the original text.
    verses: arabicData.ayahs.map(a => {
      let text = verseText(a?.text)
      if (stripBismillah && a?.numberInSurah === 1) {
        text = stripBismillahFromVerse(text)
      }
      return { number: a?.numberInSurah, text }
    }),
    translationVerses: translationData.ayahs.map(a => ({
      number: a?.numberInSurah,
      text: verseText(a?.text)
    }))
  }
}

export async function fetchSurahAudio(cdnReciterId, chapterNumber, signal) {
  const url = `${AUDIO_API}/${cdnReciterId}/audio_files?chapter=${chapterNumber}&segments=true`
  const data = await fetchJsonDeduped(url, signal)

  if (!data.audio_files || !data.audio_files.length) {
    throw new ApiError('invalid', 'No audio data available')
  }

  const file = data.audio_files[0]
  if (!file.audio_url) {
    throw new ApiError('invalid', 'Audio file URL missing')
  }
  if (!isAllowedAudioUrl(file.audio_url)) {
    throw new ApiError('invalid', 'Audio URL host is not allowlisted')
  }

  const ayahCount = SURAHS[chapterNumber - 1]?.numberOfAyahs
  const verseTimings = mapVerseTimings(file.verse_timings, chapterNumber, ayahCount, file.duration)
  if (!verseTimings) {
    throw new ApiError('invalid', 'Verse timings do not match the surah')
  }
  const duration = isTime(file.duration)
    ? file.duration
    : verseTimings[verseTimings.length - 1]?.timestampTo || 0
  return { audioUrl: file.audio_url, duration, verseTimings }
}

const isTime = v => typeof v === 'number' && Number.isFinite(v) && v >= 0

// qurancdn verse_timings -> verseTimings, or null when they cannot be
// trusted, so the next audio source is tried instead. The player indexes
// timings by verse position and follows the playhead with a binary search
// over the starts, so the list must be exactly ayahs 1..ayahCount in order,
// with starts that never go back (two ayahs recited together may share one).
// An end that is empty or absurd is repaired: a verse ending after the next
// one ends is cut where the next one starts, and an empty last verse ends at
// the file's end. The reported duration is rounded and often short by
// several seconds, so it is used for nothing else. Word segments are matched
// by word index, so a malformed one is simply dropped.
export function mapVerseTimings(list, chapterNumber, ayahCount, durationMs) {
  if (!Array.isArray(list) || !Number.isInteger(ayahCount) || list.length !== ayahCount) {
    return null
  }
  const out = []
  for (let i = 0; i < list.length; i++) {
    const vt = list[i]
    if (
      !vt ||
      vt.verse_key !== `${chapterNumber}:${i + 1}` ||
      !isTime(vt.timestamp_from) ||
      !isTime(vt.timestamp_to) ||
      (i > 0 && vt.timestamp_from < out[i - 1].timestampFrom)
    ) {
      return null
    }
    out.push({
      verseKey: vt.verse_key,
      timestampFrom: vt.timestamp_from,
      timestampTo: vt.timestamp_to,
      segments: (Array.isArray(vt.segments) ? vt.segments : [])
        .filter(
          s =>
            Array.isArray(s) && Number.isInteger(s[0]) && s[0] >= 1 && isTime(s[1]) && isTime(s[2])
        )
        .map(s => ({ wordIndex: s[0] - 1, from: s[1], to: s[2] }))
    })
  }
  const fileEnd = isTime(durationMs) && durationMs > 0 ? durationMs : null
  for (let i = 0; i < out.length; i++) {
    const t = out[i]
    const next = out[i + 1]
    if (t.timestampTo > t.timestampFrom && !(next && t.timestampTo > next.timestampTo)) {
      continue
    }
    const end = next ? next.timestampFrom : fileEnd
    if (end === null || end <= t.timestampFrom) {
      return null
    }
    t.timestampTo = end
  }
  return out
}

// Full-surah audio from mp3quran.net for a reciter with an `mp3quran`
// { slug, read } entry. The MP3 URL is built locally; only the ayah timings
// need the API. Retries once: this is a fallback, and the next source should
// not wait out a full backoff when mp3quran is down.
export async function fetchMp3QuranAudio(reciter, surahNumber, signal) {
  const source = reciter?.mp3quran
  const audioUrl = buildMp3QuranAudioUrl(source, surahNumber)
  const timingUrl = buildMp3QuranTimingUrl(source, surahNumber)
  if (!audioUrl || !timingUrl) {
    throw new ApiError('invalid', 'No mp3quran source for this reciter')
  }
  if (!isAllowedAudioUrl(audioUrl)) {
    throw new ApiError('invalid', 'Audio URL host is not allowlisted')
  }
  // A body that is not JSON (the API sometimes prepends PHP warnings) is
  // rejected as kind 'invalid' by fetchJsonDeduped.
  const data = await fetchJsonDeduped(timingUrl, signal, { retries: 1 })
  const ayahCount = SURAHS[surahNumber - 1]?.numberOfAyahs
  const verseTimings = mapMp3QuranTimings(data, surahNumber, ayahCount)
  if (!verseTimings) {
    throw new ApiError('invalid', 'mp3quran timings do not match the surah')
  }
  return {
    audioUrl,
    duration: verseTimings[verseTimings.length - 1].timestampTo,
    verseTimings
  }
}

export async function fetchVerseAudio(cloudReciterId, surahNumber, signal) {
  const url = `${TEXT_API}/surah/${surahNumber}/${cloudReciterId}`
  const data = await fetchJsonDeduped(url, signal)

  if (data.code !== 200 || !data.data || !Array.isArray(data.data.ayahs)) {
    throw new ApiError('invalid', 'Invalid verse audio response')
  }

  const audioUrls = filterAllowedAudioUrls(data.data.ayahs.map(a => a.audio))
  if (!audioUrls.length) {
    throw new ApiError('invalid', 'No allowlisted verse audio URLs')
  }

  return {
    audioUrls
  }
}

// Tajweed-annotated Uthmani text from quran.com (HTML with <tajweed class=...> spans).
// Bismillah is already excluded for verse 1, matching the rest of the pipeline.
export async function fetchSurahTajweed(surahNumber, signal) {
  const url = `${QURANCOM_API}/verses/by_chapter/${surahNumber}?fields=text_uthmani_tajweed&per_page=300`
  const data = await fetchJsonDeduped(url, signal)

  if (!data.verses || !data.verses.length) {
    throw new ApiError('invalid', 'Invalid tajweed response')
  }

  return {
    tajweedVerses: data.verses.map(v => v.text_uthmani_tajweed || '')
  }
}

// Fetch one or more additional translation editions (alquran.cloud) for a surah.
// Returns parallel verse arrays so they can be stacked under the primary translation.
export async function fetchTranslations(surahNumber, editionIds, signal) {
  if (!editionIds.length) {
    return { translations: [] }
  }
  const url = `${TEXT_API}/surah/${surahNumber}/editions/${editionIds.join(',')}`
  const data = await fetchJsonDeduped(url, signal)
  if (data.code !== 200 || !Array.isArray(data.data)) {
    throw new ApiError('invalid', 'Invalid translations response')
  }
  return {
    translations: data.data
      .filter(ed => Array.isArray(ed?.ayahs) && typeof ed.edition?.identifier === 'string')
      .map(ed => ({
        id: ed.edition.identifier,
        name: ed.edition.englishName || ed.edition.name || ed.edition.identifier,
        verses: ed.ayahs.map(a => ({ number: a?.numberInSurah, text: verseText(a?.text) }))
      }))
  }
}

// QCF v2 mushaf glyph data from quran.com: per verse, the words with their glyph code
// point (code_v2) and page (v2_page) so they can be rendered in the page's glyph font.
export async function fetchSurahQcf(surahNumber, signal) {
  const url = `${QURANCOM_API}/verses/by_chapter/${surahNumber}?words=true&word_fields=code_v2,v2_page&per_page=300`
  const data = await fetchJsonDeduped(url, signal)
  if (!data.verses || !data.verses.length) {
    throw new ApiError('invalid', 'Invalid QCF response')
  }
  return {
    qcfVerses: data.verses.map(v =>
      (v.words || [])
        .filter(w => w.code_v2 && w.v2_page)
        .map(w => ({ code: w.code_v2, page: w.v2_page, isEnd: w.char_type_name === 'end' }))
    )
  }
}

// Per-verse tafsir (commentary) HTML from quran.com for a given tafsir source.
export async function fetchTafsir(tafsirId, surahNumber, ayahNumber, signal) {
  const url = `${QURANCOM_API}/tafsirs/${tafsirId}/by_ayah/${surahNumber}:${ayahNumber}`
  const data = await fetchJsonDeduped(url, signal)
  if (!data.tafsir || typeof data.tafsir.text !== 'string') {
    throw new ApiError('invalid', 'Invalid tafsir response')
  }
  return { text: data.tafsir.text }
}

// In-memory cache for footnote bodies (stable content, revisited often while
// reading), capped with the oldest entry evicted first.
const footnoteCache = new Map()
export const FOOTNOTE_CACHE_MAX = 300

// Lazy-load a single translation footnote by Quran.com foot_note id.
export async function fetchFootnote(footnoteId, signal) {
  const key = Number(footnoteId)
  if (footnoteCache.has(key)) {
    return { id: key, text: footnoteCache.get(key) }
  }
  const url = `${QURANCOM_API}/foot_notes/${footnoteId}`
  const data = await fetchJsonDeduped(url, signal)
  if (!data.foot_note || typeof data.foot_note.text !== 'string') {
    throw new ApiError('invalid', 'Invalid footnote response')
  }
  const id = data.foot_note.id ?? key
  // Normalize occasional HTML/entities into plain text for the sheet.
  const text = htmlToPlainText(data.foot_note.text)
  if (footnoteCache.size >= FOOTNOTE_CACHE_MAX) {
    footnoteCache.delete(footnoteCache.keys().next().value)
  }
  footnoteCache.set(key, text)
  return { id, text }
}

export async function fetchSurahTextQuranCom(surahNumber, translationId, signal) {
  const url = `${QURANCOM_API}/verses/by_chapter/${surahNumber}?translations=${translationId}&fields=text_uthmani&per_page=300`
  const data = await fetchJsonDeduped(url, signal)

  if (!data.verses || !data.verses.length) {
    throw new ApiError('invalid', 'Invalid Quran.com API response')
  }

  const stripBismillah = surahNumber !== 1 && surahNumber !== 9

  return {
    // Canonical code points preserved; display substitution happens at render time.
    verses: data.verses.map(v => {
      let text = verseText(v?.text_uthmani)
      if (stripBismillah && v?.verse_number === 1) {
        text = stripBismillahFromVerse(text)
      }
      return { number: v?.verse_number, text }
    }),
    translationVerses: data.verses.map(v => {
      const parsed = parseTranslationText(v?.translations?.[0]?.text || '')
      return {
        number: v?.verse_number,
        text: parsed.text,
        segments: parsed.segments,
        footnotes: parsed.footnotes
      }
    })
  }
}

// -- Whole-Quran search (quran.com v4) --

export const SEARCH_PAGE_SIZE = 20

// quran.com search filters the translations it searches by `language`. It
// answers `language=ar` with an empty 204 (Arabic queries match the Quran text
// whatever the language), so Arabic and unknown translations fall back to en.
export function searchLanguageFor(translationId) {
  const lang = TRANSLATIONS.find(t => t.identifier === translationId)?.language
  return lang && lang !== 'ar' ? lang : 'en'
}

// Map one quran.com search response page to verse results. Rows with a
// malformed or out-of-range verse_key are dropped so a tap can never navigate
// to a surah/ayah that does not exist. Highlight HTML is sanitized here, so
// consumers may render `translationHtml`/`arabicHtml` with v-html.
export function mapQuranComSearch(data) {
  const search = data?.search
  if (!search || !Array.isArray(search.results)) {
    throw new ApiError('invalid', 'Invalid search response')
  }
  const results = []
  for (const r of search.results) {
    const m = /^(\d{1,3}):(\d{1,3})$/.exec(String(r?.verse_key ?? ''))
    if (!m) {
      continue
    }
    const surah = Number(m[1])
    const ayah = Number(m[2])
    const info = SURAHS[surah - 1]
    if (!info || ayah < 1 || ayah > info.numberOfAyahs) {
      continue
    }
    const translation = Array.isArray(r.translations)
      ? r.translations.find(t => typeof t?.text === 'string' && t.text)
      : null
    results.push({
      verseKey: `${surah}:${ayah}`,
      surah,
      ayah,
      arabicHtml: sanitizeHighlight(r.highlighted || r.text || ''),
      translationHtml: translation ? sanitizeHighlight(translation.text) : '',
      translationName: translation?.name || ''
    })
  }
  const page = Number(search.current_page) || 1
  const totalPages = Number(search.total_pages) || 0
  return { results, page, totalPages }
}

function emptySearchPage(page) {
  return { results: [], page, totalPages: 0 }
}

// Search every verse of the Quran (Arabic text and translations). Retries at
// most once: stale type-ahead requests are aborted by the caller instead.
export async function searchQuran(query, { page = 1, language = 'en' } = {}, signal) {
  const q = String(query || '').trim()
  if (!q) {
    return emptySearchPage(page)
  }
  const url = lang =>
    `${QURANCOM_API}/search?q=${encodeURIComponent(q)}&size=${SEARCH_PAGE_SIZE}&page=${page}&language=${encodeURIComponent(lang)}`
  const opts = { retries: 1, allowEmpty: true }
  let data = await fetchJsonDeduped(url(language), signal, opts)
  // Some languages answer 204 instead of an empty result set; English always
  // has translations to search, so retry there before giving up.
  if (data === null && language !== 'en') {
    data = await fetchJsonDeduped(url('en'), signal, opts)
  }
  if (data === null) {
    return emptySearchPage(page)
  }
  return mapQuranComSearch(data)
}
