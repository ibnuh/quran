import {
  fetchSurahAudio,
  fetchMp3QuranAudio,
  fetchVerseAudio,
  ApiError,
  isTransientApiError
} from './api.js'
import { buildEveryAyahUrls } from '../utils/everyAyah.js'
import RECITERS from '../data/reciters.js'

// Audio sources in preference order. loadSurah takes the first one whose API
// answers; at runtime a failing source falls back only to later sources (see
// AUDIO_FALLBACK_SOURCES), each at most once per surah load.
//   qurancdn      full surah, verse + word timings
//   mp3quran      full surah, verse timings only
//   alquran-cloud per verse
//   everyayah     per verse, URLs built locally (no API)
export const AUDIO_SOURCE_ORDER = ['qurancdn', 'mp3quran', 'alquran-cloud', 'everyayah']

// Sources a failing source can switch to while playing, in order. alquran.cloud
// is left out: if loadSurah skipped it, its API already failed this load.
export const AUDIO_FALLBACK_SOURCES = ['mp3quran', 'everyayah']

const SOURCE_HOSTS = [
  ['download.quranicaudio.com', 'qurancdn'],
  ['verses.quran.com', 'qurancdn'],
  ['cdn.mp3quran.net', 'mp3quran'],
  ['cdn.islamic.network', 'alquran-cloud'],
  ['everyayah.com', 'everyayah']
]

// Which source an audio URL belongs to, or null. Derived from the host so
// cached surahs and offline manifests need no extra field.
export function audioSourceForUrl(url) {
  if (!url || typeof url !== 'string') {
    return null
  }
  let host
  try {
    host = new URL(url).hostname
  } catch {
    return null
  }
  const match = SOURCE_HOSTS.find(([h]) => host === h || host.endsWith(`.${h}`))
  return match ? match[1] : null
}

// cdn.islamic.network (alquran.cloud's per-verse audio) sends no
// Access-Control-Allow-Origin header. <audio> without a crossorigin attribute
// still plays it, but fetch() cannot read it, so an offline download cannot
// store it. everyayah.com sends the header and serves the same verses.

// The everyayah folder an offline download uses for a reciter's
// alquran.cloud verses: its own folder, else (minshawi-kids) the one folder
// of the reciters that share its alquran.cloud edition, else null.
export function downloadEveryAyahFolder(reciter, reciters = RECITERS) {
  if (reciter?.everyAyah) {
    return reciter.everyAyah
  }
  if (!reciter?.cloudId) {
    return null
  }
  const folders = new Set(
    reciters.filter(r => r.cloudId === reciter.cloudId && r.everyAyah).map(r => r.everyAyah)
  )
  return folders.size === 1 ? [...folders][0] : null
}

// URLs an offline download fetches and stores for per-verse audio: the
// loaded URLs unchanged, or, when they come from cdn.islamic.network, the
// matching everyayah.com URLs (one per ayah, in the same order). Null when
// they cannot be mapped (no everyayah folder, or a URL count that does not
// match the surah), so the download fails instead of fetching what it
// cannot read.
export function downloadableVerseUrls(reciter, surahNumber, urls, ayahCount) {
  if (!Array.isArray(urls) || !urls.length) {
    return null
  }
  const fromCloud = urls.map(url => audioSourceForUrl(url) === 'alquran-cloud')
  if (!fromCloud.some(Boolean)) {
    return urls
  }
  if (!fromCloud.every(Boolean) || urls.length !== ayahCount) {
    return null
  }
  const mapped = buildEveryAyahUrls(downloadEveryAyahFolder(reciter), surahNumber, ayahCount)
  return mapped.length === urls.length ? mapped : null
}

// Fallback sources that rank after `current` and have not been tried yet.
// An unknown current source ranks first, so every fallback is a candidate.
export function remainingFallbackSources(current, tried = []) {
  const rank = AUDIO_SOURCE_ORDER.indexOf(current)
  return AUDIO_FALLBACK_SOURCES.filter(
    s => AUDIO_SOURCE_ORDER.indexOf(s) > rank && !tried.includes(s)
  )
}

// Network failures, timeouts, 408, 429 and 5xx may clear up; a 404 or other
// 4xx, a malformed response, or a reciter without a source will not.
export function isTransientAudioError(err) {
  if (err instanceof ApiError) {
    return isTransientApiError(err)
  }
  return err?.name === 'TypeError'
}

const fullResult = (source, data) => ({
  mode: 'full',
  source,
  audioUrl: data.audioUrl,
  audioDurationMs: data.duration,
  verseTimings: data.verseTimings,
  audioUrls: []
})

// Resolve playable audio for a surah from the first source that answers:
// qurancdn, mp3quran, then alquran.cloud. (everyayah needs the verse count,
// so the store applies it when this finds nothing.)
//
// Audio failure is soft (reading still works), so this resolves to
// { result, error } and only rejects on abort. When several sources fail,
// `error` is a transient one if any was, so a load that may succeed on retry
// is not cached as unavailable.
export async function resolveAudioSource(reciter, surahNum, signal) {
  if (!reciter) {
    return { result: null, error: new Error('Unknown reciter selected.') }
  }
  const attempts = []
  if (reciter.cdnId) {
    attempts.push(async () =>
      fullResult('qurancdn', await fetchSurahAudio(reciter.cdnId, surahNum, signal))
    )
  }
  if (reciter.mp3quran) {
    attempts.push(async () =>
      fullResult('mp3quran', await fetchMp3QuranAudio(reciter, surahNum, signal))
    )
  }
  if (reciter.cloudId) {
    attempts.push(async () => {
      const data = await fetchVerseAudio(reciter.cloudId, surahNum, signal)
      return {
        mode: 'verse',
        source: 'alquran-cloud',
        audioUrl: null,
        audioDurationMs: 0,
        verseTimings: [],
        audioUrls: data.audioUrls
      }
    })
  }
  if (!attempts.length) {
    return { result: null, error: new Error('No audio source available for this reciter.') }
  }
  const errors = []
  for (const attempt of attempts) {
    try {
      return { result: await attempt(), error: null }
    } catch (e) {
      if (e?.name === 'AbortError') {
        throw e
      }
      errors.push(e)
    }
  }
  return { result: null, error: errors.find(isTransientAudioError) || errors[errors.length - 1] }
}
