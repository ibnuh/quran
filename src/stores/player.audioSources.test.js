import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import { usePlayerStore } from './player.js'
import {
  ApiError,
  getCachedSurah,
  fetchSurahText,
  fetchSurahAudio,
  fetchMp3QuranAudio,
  fetchVerseAudio
} from '../services/api.js'
import { readDownloadManifest } from '../utils/offlineDownloads.js'
import { createFakeCacheStorage } from '../test-utils/fakeCacheStorage.js'

// Mock only the network calls; the source order and fallback chain under
// test are the real ones (services/audioSources.js and the player store).
vi.mock('../services/api.js', async importOriginal => ({
  ...(await importOriginal()),
  fetchSurahText: vi.fn(),
  fetchSurahAudio: vi.fn(),
  fetchMp3QuranAudio: vi.fn(),
  fetchVerseAudio: vi.fn()
}))

const QURANCDN_URL = 'https://download.quranicaudio.com/qdc/abdurrahmaan_as_sudais/murattal/3.mp3'
const MP3QURAN_URL = 'https://cdn.mp3quran.net/audio/abdulrahman-sudais/r1/003.mp3'
const CLOUD_URLS = [
  'https://cdn.islamic.network/quran/audio/192/ar.abdurrahmaansudais/1.mp3',
  'https://cdn.islamic.network/quran/audio/192/ar.abdurrahmaansudais/2.mp3',
  'https://cdn.islamic.network/quran/audio/192/ar.abdurrahmaansudais/3.mp3'
]

const timings = from => [
  { timestampFrom: 0, timestampTo: from + 1000, segments: [] },
  { timestampFrom: from + 1000, timestampTo: from + 2000, segments: [] },
  { timestampFrom: from + 2000, timestampTo: from + 3000, segments: [] }
]
const qurancdn = () => ({ audioUrl: QURANCDN_URL, duration: 3000, verseTimings: timings(0) })
const mp3quran = () => ({ audioUrl: MP3QURAN_URL, duration: 9000, verseTimings: timings(6000) })
const offline = () => new ApiError('invalid', 'nope')

let surahCounter = 0

// Each store gets its own surah number (with a gap, since preloadNextSurah
// caches the next one) so the module-level surah cache never carries a
// result between tests.
function storeFor(reciter = 'sudais') {
  setActivePinia(createPinia())
  const store = usePlayerStore()
  store.currentReciter = reciter
  store.currentTranslation = 'en.audio-sources-test'
  surahCounter += 2
  store.currentSurahNum = 2 + surahCounter
  return store
}

async function loadFully(store) {
  await store.loadSurah()
  await vi.waitFor(() => expect(store.audioLoading).toBe(false))
}

beforeEach(() => {
  localStorage.clear()
  vi.mocked(fetchSurahText).mockReset()
  vi.mocked(fetchSurahText).mockResolvedValue({
    verses: [
      { number: 1, text: 'a b' },
      { number: 2, text: 'c d' },
      { number: 3, text: 'e f' }
    ],
    translationVerses: [
      { number: 1, text: 'one' },
      { number: 2, text: 'two' },
      { number: 3, text: 'three' }
    ]
  })
  vi.mocked(fetchSurahAudio).mockReset().mockResolvedValue(qurancdn())
  vi.mocked(fetchMp3QuranAudio).mockReset().mockResolvedValue(mp3quran())
  vi.mocked(fetchVerseAudio).mockReset().mockResolvedValue({ audioUrls: CLOUD_URLS })
})

describe('loadSurah audio source order', () => {
  it('prefers qurancdn', async () => {
    const store = storeFor()
    await loadFully(store)
    expect(store.audioSource).toBe('qurancdn')
    expect(store.audioUrl).toBe(QURANCDN_URL)
    expect(fetchMp3QuranAudio).not.toHaveBeenCalled()
    expect(fetchVerseAudio).not.toHaveBeenCalled()
  })

  it('uses mp3quran full-surah audio when qurancdn fails', async () => {
    vi.mocked(fetchSurahAudio).mockRejectedValue(offline())
    const store = storeFor()
    await loadFully(store)
    expect(store.audioSource).toBe('mp3quran')
    expect(store.playbackMode).toBe('full')
    expect(store.audioUrl).toBe(MP3QURAN_URL)
    expect(store.verseTimings).toEqual(timings(6000))
    expect(store.audioDurationMs).toBe(9000)
    expect(fetchMp3QuranAudio).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'sudais' }),
      store.currentSurahNum,
      expect.anything()
    )
    expect(fetchVerseAudio).not.toHaveBeenCalled()
  })

  it('then alquran.cloud per verse, then everyayah', async () => {
    vi.mocked(fetchSurahAudio).mockRejectedValue(offline())
    vi.mocked(fetchMp3QuranAudio).mockRejectedValue(offline())
    const store = storeFor()
    await loadFully(store)
    expect(store.audioSource).toBe('alquran-cloud')
    expect(store.audioUrls).toEqual(CLOUD_URLS)

    vi.mocked(fetchVerseAudio).mockRejectedValue(offline())
    const next = storeFor()
    await loadFully(next)
    expect(next.audioSource).toBe('everyayah')
    expect(next.playbackMode).toBe('verse')
  })

  it('starts at mp3quran for a reciter without qurancdn audio', async () => {
    const store = storeFor('basfar')
    await loadFully(store)
    expect(fetchSurahAudio).not.toHaveBeenCalled()
    expect(store.audioSource).toBe('mp3quran')
  })

  it('does not cache an audio-less load when any source failed transiently', async () => {
    vi.mocked(fetchSurahAudio).mockRejectedValue(new ApiError('network', 'down'))
    vi.mocked(fetchMp3QuranAudio).mockRejectedValue(offline())
    vi.mocked(fetchVerseAudio).mockRejectedValue(offline())
    const store = storeFor('minshawi-kids')
    await loadFully(store)
    expect(store.audioErrorKind).toBe('network')
    expect(getCachedSurah(store.currentSurahNum, store.currentTranslation, 'minshawi-kids')).toBe(
      null
    )
  })

  it('preloads the next surah with the same order', async () => {
    vi.mocked(fetchSurahAudio).mockRejectedValue(offline())
    const store = storeFor()
    await loadFully(store)
    await store.preloadNextSurah()
    const cached = getCachedSurah(
      store.currentSurahNum + 1,
      store.currentTranslation,
      store.currentReciter
    )
    expect(cached).toMatchObject({ playbackMode: 'full', audioUrl: MP3QURAN_URL })
  })
})

describe('runtime audio fallback chain', () => {
  it('goes qurancdn → mp3quran → everyayah, once per tier', async () => {
    const store = storeFor()
    await loadFully(store)
    expect(store.nextAudioFallback()).toBe('mp3quran')

    expect(await store.switchToFallbackAudio()).toBe(true)
    expect(store.audioSource).toBe('mp3quran')
    expect(store.playbackMode).toBe('full')
    expect(store.verseTimings).toEqual(timings(6000))

    expect(store.nextAudioFallback()).toBe('everyayah')
    expect(await store.switchToFallbackAudio()).toBe(true)
    expect(store.audioSource).toBe('everyayah')
    expect(store.playbackMode).toBe('verse')
    expect(store.audioUrls).toHaveLength(3)

    expect(store.nextAudioFallback()).toBeNull()
    expect(await store.switchToFallbackAudio()).toBe(false)
    expect(fetchMp3QuranAudio).toHaveBeenCalledTimes(1)
  })

  it('skips to everyayah in one switch when mp3quran cannot load', async () => {
    const store = storeFor()
    await loadFully(store)
    vi.mocked(fetchMp3QuranAudio).mockRejectedValue(offline())
    expect(await store.switchToFallbackAudio()).toBe(true)
    expect(store.audioSource).toBe('everyayah')
    expect(store.audioFallbacksTried).toEqual(['mp3quran', 'everyayah'])
  })

  it('does not offer mp3quran again when it was the loaded source', async () => {
    vi.mocked(fetchSurahAudio).mockRejectedValue(offline())
    const store = storeFor()
    await loadFully(store)
    expect(store.nextAudioFallback()).toBe('everyayah')
  })

  it('skips mp3quran for a reciter without it', async () => {
    const store = storeFor('husary-muallim')
    await loadFully(store)
    expect(store.nextAudioFallback()).toBe('everyayah')
  })

  it('claims the tier before fetching, and drops the switch if a new load starts', async () => {
    const store = storeFor()
    await loadFully(store)
    let resolveFetch
    vi.mocked(fetchMp3QuranAudio).mockReturnValue(
      new Promise(resolve => {
        resolveFetch = resolve
      })
    )
    const switching = store.switchToFallbackAudio()
    expect(store.audioFallbackPending).toBe(true)
    expect(store.audioFallbacksTried).toEqual(['mp3quran'])
    expect(await store.switchToFallbackAudio()).toBe(false)

    const reload = store.reloadSurah()
    resolveFetch(mp3quran())
    expect(await switching).toBe(false)
    await reload
    await vi.waitFor(() => expect(store.audioLoading).toBe(false))
    expect(store.audioSource).toBe('qurancdn')
    // A new load starts the chain over.
    expect(store.audioFallbacksTried).toEqual([])
    expect(store.audioFallbackPending).toBe(false)
  })
})

describe('offline download of an mp3quran surah', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('saves the mp3quran file and timings, and reopens from the manifest', async () => {
    const fake = createFakeCacheStorage()
    vi.stubGlobal('caches', fake)
    const fetchMock = vi.fn(async () => new Response('mp3'))
    vi.stubGlobal('fetch', fetchMock)
    vi.mocked(fetchSurahAudio).mockRejectedValue(offline())
    const store = storeFor()
    await loadFully(store)

    await store.downloadCurrentSurah()
    expect(store.downloadError).toBe(false)
    expect(fetchMock).toHaveBeenCalledWith(MP3QURAN_URL, expect.anything())
    const manifest = await readDownloadManifest('sudais', store.currentSurahNum)
    expect(manifest).toMatchObject({
      playbackMode: 'full',
      audioUrl: MP3QURAN_URL,
      verseTimings: timings(6000)
    })

    // Reopening reads the manifest and does not ask any audio API.
    vi.mocked(fetchSurahAudio).mockClear()
    vi.mocked(fetchMp3QuranAudio).mockClear()
    await store.reloadSurah()
    await vi.waitFor(() => expect(store.audioLoading).toBe(false))
    expect(store.audioUrl).toBe(MP3QURAN_URL)
    expect(store.audioSource).toBe('mp3quran')
    expect(fetchSurahAudio).not.toHaveBeenCalled()
    expect(fetchMp3QuranAudio).not.toHaveBeenCalled()
  })
})
