import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import { usePlayerStore } from './player.js'
import { cacheSurah } from '../services/api.js'
import { downloadManifestUrl, readDownloadManifest } from '../utils/offlineDownloads.js'
import { createFakeCacheStorage } from '../test-utils/fakeCacheStorage.js'
import { clearAudioRuntimeCaches } from '../utils/swAudio.js'
import SURAHS from '../data/surahs.js'

beforeEach(() => {
  setActivePinia(createPinia())
  localStorage.clear()
})

describe('getVerseIndexAtTime', () => {
  it('returns 0 when there are no timings', () => {
    const store = usePlayerStore()
    store.verseTimings = []
    expect(store.getVerseIndexAtTime(5000)).toBe(0)
  })

  it('finds the verse containing the timestamp via binary search', () => {
    const store = usePlayerStore()
    store.verseTimings = [
      { timestampFrom: 0 },
      { timestampFrom: 10000 },
      { timestampFrom: 20000 },
      { timestampFrom: 30000 }
    ]
    expect(store.getVerseIndexAtTime(0)).toBe(0)
    expect(store.getVerseIndexAtTime(5000)).toBe(0)
    expect(store.getVerseIndexAtTime(10000)).toBe(1)
    expect(store.getVerseIndexAtTime(25000)).toBe(2)
    expect(store.getVerseIndexAtTime(99999)).toBe(3)
  })

  it('maps a time one ms below a boundary to the previous verse (MP3 seek undershoot)', () => {
    const store = usePlayerStore()
    store.verseTimings = [{ timestampFrom: 0 }, { timestampFrom: 10000 }, { timestampFrom: 20000 }]
    // Seeking to verse 2 (10000ms) can land at 9999ms; this is why a manual
    // verse seek must suppress the timing-based recompute for a short window.
    expect(store.getVerseIndexAtTime(9999)).toBe(0)
    expect(store.getVerseIndexAtTime(10000)).toBe(1)
  })
})

describe('computeWordCounts + getWordIndexAtTime', () => {
  it('clamps word index to the verse word count', () => {
    const store = usePlayerStore()
    store.verses = [{ number: 1, text: 'كلمة كلمة كلمة' }]
    store.computeWordCounts()
    store.verseTimings = [
      {
        segments: [
          { wordIndex: 0, from: 0 },
          { wordIndex: 1, from: 1000 },
          { wordIndex: 2, from: 2000 },
          { wordIndex: 5, from: 3000 }
        ]
      }
    ]
    expect(store.getWordIndexAtTime(0, 0)).toBe(0)
    expect(store.getWordIndexAtTime(1500, 0)).toBe(1)
    // index 5 segment clamps to max word index (2 words, 0-indexed -> 2)
    expect(store.getWordIndexAtTime(3500, 0)).toBe(2)
  })

  it('returns -1 before any segment starts', () => {
    const store = usePlayerStore()
    store.verses = [{ number: 1, text: 'كلمة كلمة' }]
    store.computeWordCounts()
    store.verseTimings = [{ segments: [{ wordIndex: 0, from: 1000 }] }]
    expect(store.getWordIndexAtTime(500, 0)).toBe(-1)
  })
})

describe('bookmarks', () => {
  it('toggles a bookmark for the current verse', () => {
    const store = usePlayerStore()
    store.verses = [{ number: 1, text: 'a' }]
    store.translationVerses = [{ number: 1, text: 'one' }]
    store.currentVerseIndex = 0
    expect(store.isCurrentBookmarked).toBe(false)
    store.toggleBookmark()
    expect(store.isCurrentBookmarked).toBe(true)
    store.toggleBookmark()
    expect(store.isCurrentBookmarked).toBe(false)
  })
})

describe('recent surahs', () => {
  it('keeps most recent first and caps at 10', () => {
    const store = usePlayerStore()
    for (let i = 1; i <= 12; i++) {
      store.addRecentSurah(i)
    }
    expect(store.recentSurahs[0]).toBe(12)
    expect(store.recentSurahs.length).toBe(10)
  })

  it('moves an existing surah to the front without duplicating', () => {
    const store = usePlayerStore()
    store.addRecentSurah(5)
    store.addRecentSurah(8)
    store.addRecentSurah(5)
    expect(store.recentSurahs[0]).toBe(5)
    expect(store.recentSurahs.filter(n => n === 5).length).toBe(1)
  })
})

describe('volume', () => {
  it('clamps volume to the 0..1 range', () => {
    const store = usePlayerStore()
    store.setVolume(1.5)
    expect(store.volume).toBe(1)
    store.setVolume(-0.2)
    expect(store.volume).toBe(0)
    store.setVolume(0.4)
    expect(store.volume).toBe(0.4)
  })
})

describe('A-B repeat', () => {
  it('orders start and end regardless of argument order', () => {
    const store = usePlayerStore()
    store.setAbRepeat(5, 2)
    expect(store.abRepeat).toEqual({ start: 2, end: 5 })
  })

  it('clears the repeat range', () => {
    const store = usePlayerStore()
    store.setAbRepeat(1, 3)
    store.clearAbRepeat()
    expect(store.abRepeat).toBe(null)
  })

  it('resets the repeat range when the surah changes', async () => {
    const store = usePlayerStore()
    store.loadSurah = async () => {} // avoid real network in unit test
    store.abRepeat = { start: 0, end: 0 }
    await store.nextSurah()
    expect(store.abRepeat).toBe(null)
  })
})

describe('preferences persistence', () => {
  it('round-trips saved preferences through localStorage', () => {
    const store = usePlayerStore()
    store.currentSurahNum = 36
    store.currentReciter = 'sudais'
    store.playbackSpeed = 1.5
    // Immediate write (savePreferences is debounced).
    store.writePreferencesNow()

    setActivePinia(createPinia())
    const fresh = usePlayerStore()
    fresh.loadPreferences()
    expect(fresh.currentSurahNum).toBe(36)
    expect(fresh.currentReciter).toBe('sudais')
    expect(fresh.playbackSpeed).toBe(1.5)
  })

  it('migrates a legacy numeric reciter (cdnId) to its id', () => {
    localStorage.setItem('quran-player-prefs', JSON.stringify({ reciter: 7 }))
    const store = usePlayerStore()
    store.loadPreferences()
    expect(store.currentReciter).toBe('alafasy')
  })

  it('drops an unknown reciter and keeps the default', () => {
    localStorage.setItem('quran-player-prefs', JSON.stringify({ reciter: 'does-not-exist' }))
    const store = usePlayerStore()
    const original = store.currentReciter
    store.loadPreferences()
    expect(store.currentReciter).toBe(original)
  })

  it('ignores an out-of-range surah', () => {
    localStorage.setItem('quran-player-prefs', JSON.stringify({ surah: 999 }))
    const store = usePlayerStore()
    store.loadPreferences()
    expect(store.currentSurahNum).toBe(1)
  })

  it('drops a negative stored verse index', () => {
    // loadSurah only clamps indexes past the end; a negative or non-integer
    // index would survive it and leave currentVerse null.
    localStorage.setItem('quran-player-prefs', JSON.stringify({ verse: -3 }))
    const store = usePlayerStore()
    store.loadPreferences()
    expect(store.currentVerseIndex).toBe(0)
  })

  it('drops a non-numeric stored verse index', () => {
    localStorage.setItem('quran-player-prefs', JSON.stringify({ verse: '5' }))
    const store = usePlayerStore()
    store.loadPreferences()
    expect(store.currentVerseIndex).toBe(0)
  })

  it('drops a fractional stored verse index', () => {
    localStorage.setItem('quran-player-prefs', JSON.stringify({ verse: 2.5 }))
    const store = usePlayerStore()
    store.loadPreferences()
    expect(store.currentVerseIndex).toBe(0)
  })

  it('keeps a valid stored verse index', () => {
    localStorage.setItem('quran-player-prefs', JSON.stringify({ verse: 5 }))
    const store = usePlayerStore()
    store.loadPreferences()
    expect(store.currentVerseIndex).toBe(5)
  })

  it('ignores an unknown theme', () => {
    localStorage.setItem('quran-player-prefs', JSON.stringify({ theme: 'neon' }))
    const store = usePlayerStore()
    store.loadPreferences()
    expect(store.theme).toBe('light')
  })

  it('clamps a stored playbackSpeed above the supported range', () => {
    // Out-of-range rates would throw NotSupportedError when applied to the
    // media element on boot, so persisted values must be clamped.
    localStorage.setItem('quran-player-prefs', JSON.stringify({ playbackSpeed: 100 }))
    const store = usePlayerStore()
    store.loadPreferences()
    expect(store.playbackSpeed).toBe(2)
  })

  it('clamps a stored playbackSpeed below the supported range', () => {
    localStorage.setItem('quran-player-prefs', JSON.stringify({ playbackSpeed: 0.01 }))
    const store = usePlayerStore()
    store.loadPreferences()
    expect(store.playbackSpeed).toBe(0.5)
  })

  it('drops a non-numeric playbackSpeed and keeps the default', () => {
    localStorage.setItem('quran-player-prefs', JSON.stringify({ playbackSpeed: 'fast' }))
    const store = usePlayerStore()
    store.loadPreferences()
    expect(store.playbackSpeed).toBe(1)
  })

  it('normalizes a persisted numeric translation id to a qdc string', () => {
    // Quran.com ids were historically persisted as bare numbers; components
    // call startsWith on the value, so it must load as a string.
    localStorage.setItem('quran-player-prefs', JSON.stringify({ translation: 20 }))
    const store = usePlayerStore()
    store.loadPreferences()
    expect(store.currentTranslation).toBe('qdc.20')
  })

  it('keeps a persisted qdc string translation id as-is', () => {
    localStorage.setItem('quran-player-prefs', JSON.stringify({ translation: 'qdc.84' }))
    const store = usePlayerStore()
    store.loadPreferences()
    expect(store.currentTranslation).toBe('qdc.84')
  })

  it('drops a non-integer numeric translation id and keeps the default', () => {
    localStorage.setItem('quran-player-prefs', JSON.stringify({ translation: 20.5 }))
    const store = usePlayerStore()
    const original = store.currentTranslation
    store.loadPreferences()
    expect(store.currentTranslation).toBe(original)
  })

  it('drops a non-string non-number translation value', () => {
    localStorage.setItem('quran-player-prefs', JSON.stringify({ translation: { id: 20 } }))
    const store = usePlayerStore()
    const original = store.currentTranslation
    store.loadPreferences()
    expect(store.currentTranslation).toBe(original)
  })

  it('drops invalid highlightStyle, repeatMode, and tafsirSource', () => {
    localStorage.setItem(
      'quran-player-prefs',
      JSON.stringify({
        highlightStyle: 'neon-glow',
        repeatMode: 'forever',
        tafsirSource: 999999,
        volume: 2,
        extraTranslations: ['en.sahih', 'not-a-real-edition'],
        bookmarks: [{ surahNum: 1, verseIndex: 0 }, { bad: true }, null]
      })
    )
    const store = usePlayerStore()
    store.loadPreferences()
    expect(store.highlightStyle).toBe('flow')
    expect(store.repeatMode).toBe('none')
    expect(store.tafsirSource).toBe(169)
    expect(store.volume).toBe(1)
    expect(store.extraTranslations).toEqual(['en.sahih'])
    expect(store.bookmarks).toEqual([expect.objectContaining({ surahNum: 1, verseIndex: 0 })])
  })
})

describe('setJuz', () => {
  it('persists the juz start verse so a reload restores it', async () => {
    const store = usePlayerStore()
    store.loadSurah = async () => {
      // Juz 2 starts at Al-Baqara (2) verse 142.
      store.verses = Array.from({ length: 286 }, (_, i) => ({ number: i + 1, text: 'كلمة' }))
      store.translationVerses = store.verses.map(v => ({ number: v.number, text: 'x' }))
    }
    await store.setJuz(2)
    expect(store.currentSurahNum).toBe(2)
    expect(store.currentVerseIndex).toBe(141)
    const saved = JSON.parse(localStorage.getItem('quran-player-prefs'))
    expect(saved.verse).toBe(141)
  })
})

describe('setReciter', () => {
  it('keeps the current verse index across a reciter switch', async () => {
    const store = usePlayerStore()
    store.loadSurah = async () => {} // avoid real network in unit test
    store.currentSurahNum = 2
    store.verses = Array.from({ length: 286 }, (_, i) => ({ number: i + 1, text: 'كلمة' }))
    store.currentVerseIndex = 149
    await store.setReciter('sudais')
    expect(store.currentReciter).toBe('sudais')
    expect(store.currentVerseIndex).toBe(149)
  })

  it('persists the kept verse index so a reload restores it', async () => {
    const store = usePlayerStore()
    store.loadSurah = async () => {}
    store.verses = Array.from({ length: 286 }, (_, i) => ({ number: i + 1, text: 'كلمة' }))
    store.currentVerseIndex = 149
    await store.setReciter('sudais')
    const saved = JSON.parse(localStorage.getItem('quran-player-prefs'))
    expect(saved.reciter).toBe('sudais')
    expect(saved.verse).toBe(149)
  })

  it('resets the word highlight index because timings are reciter-specific', async () => {
    const store = usePlayerStore()
    store.loadSurah = async () => {}
    store.verses = [{ number: 1, text: 'كلمة كلمة' }]
    store.currentWordIndex = 1
    await store.setReciter('sudais')
    expect(store.currentWordIndex).toBe(-1)
  })

  it('clamps an out-of-range verse index through loadSurah', async () => {
    const store = usePlayerStore()
    // Prime the surah cache so the real loadSurah resolves synchronously and
    // exercises its clamp for indexes past the end of the surah.
    const verses = Array.from({ length: 3 }, (_, i) => ({ number: i + 1, text: 'كلمة' }))
    cacheSurah(store.currentSurahNum, store.currentTranslation, 'sudais', {
      verses,
      translationVerses: verses.map(v => ({ number: v.number, text: 'x' })),
      playbackMode: 'full',
      audioUrl: 'https://download.quranicaudio.com/quran/mock/001.mp3',
      audioDurationMs: 30000,
      verseTimings: [],
      audioUrls: []
    })
    store.currentVerseIndex = 10
    await store.setReciter('sudais')
    expect(store.currentVerseIndex).toBe(0)
  })
})

describe('offline downloads per reciter', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  function stubFetchOk() {
    vi.stubGlobal('fetch', async () => ({
      ok: true,
      clone() {
        return this
      },
      arrayBuffer: async () => new ArrayBuffer(0)
    }))
  }

  it('records the reciter with a download so another reciter is not marked downloaded', async () => {
    stubFetchOk()
    const store = usePlayerStore()
    store.currentSurahNum = 36
    store.currentReciter = 'alafasy'
    store.playbackMode = 'full'
    store.audioUrl = 'https://download.quranicaudio.com/quran/mock/036.mp3'
    await store.downloadCurrentSurah()
    expect(store.downloadedSurahs).toEqual([{ reciter: 'alafasy', surah: 36 }])
    expect(store.isCurrentDownloaded).toBe(true)

    store.currentReciter = 'sudais'
    expect(store.isCurrentDownloaded).toBe(false)

    store.currentReciter = 'alafasy'
    expect(store.isCurrentDownloaded).toBe(true)
  })

  it('does not duplicate an entry when the same reciter downloads a surah twice', async () => {
    stubFetchOk()
    const store = usePlayerStore()
    store.currentSurahNum = 36
    store.playbackMode = 'full'
    store.audioUrl = 'https://download.quranicaudio.com/quran/mock/036.mp3'
    await store.downloadCurrentSurah()
    await store.downloadCurrentSurah()
    expect(store.downloadedSurahs.length).toBe(1)
  })

  it('removes a download only for the current reciter', () => {
    const store = usePlayerStore()
    store.downloadedSurahs = [
      { reciter: 'alafasy', surah: 36 },
      { reciter: 'sudais', surah: 36 }
    ]
    store.currentReciter = 'alafasy'
    store.removeDownload(36)
    expect(store.downloadedSurahs).toEqual([{ reciter: 'sudais', surah: 36 }])
  })

  // Stub the Cache API and record which URLs get deleted per cache name.
  function stubCaches() {
    const deleted = {}
    vi.stubGlobal('caches', {
      async open(name) {
        deleted[name] = deleted[name] || []
        return {
          async put() {},
          async delete(url) {
            deleted[name].push(url)
            return true
          }
        }
      }
    })
    return deleted
  }

  it('deletes the full-surah MP3 from both audio runtime caches on remove', async () => {
    const deleted = stubCaches()
    const store = usePlayerStore()
    const url = 'https://download.quranicaudio.com/quran/mock/036.mp3'
    store.currentSurahNum = 36
    store.currentReciter = 'alafasy'
    store.playbackMode = 'full'
    store.audioUrl = url
    store.downloadedSurahs = [{ reciter: 'alafasy', surah: 36 }]

    await store.removeDownload(36)

    expect(store.downloadedSurahs).toEqual([])
    expect(deleted['quran-audio-files']).toEqual([url])
    expect(deleted['quran-verse-audio-files']).toEqual([url])
  })

  it('deletes every per-verse MP3 from the audio runtime caches on remove', async () => {
    const deleted = stubCaches()
    const store = usePlayerStore()
    const urls = [
      'https://cdn.islamic.network/quran/audio/128/ar.alafasy/1.mp3',
      'https://cdn.islamic.network/quran/audio/128/ar.alafasy/2.mp3'
    ]
    store.currentSurahNum = 1
    store.currentReciter = 'alafasy'
    store.playbackMode = 'verse'
    store.audioUrls = urls
    store.downloadedSurahs = [{ reciter: 'alafasy', surah: 1 }]

    await store.removeDownload(1)

    expect(deleted['quran-audio-files']).toEqual(urls)
    expect(deleted['quran-verse-audio-files']).toEqual(urls)
  })

  it('falls back to the surah cache for URLs when another surah is loaded', async () => {
    const deleted = stubCaches()
    const store = usePlayerStore()
    const url = 'https://download.quranicaudio.com/quran/mock/036.mp3'
    cacheSurah(36, store.currentTranslation, 'alafasy', {
      verses: [],
      translationVerses: [],
      playbackMode: 'full',
      audioUrl: url,
      audioDurationMs: 1000,
      verseTimings: [],
      audioUrls: []
    })
    store.currentSurahNum = 2
    store.currentReciter = 'alafasy'
    store.downloadedSurahs = [{ reciter: 'alafasy', surah: 36 }]

    await store.removeDownload(36)

    expect(store.downloadedSurahs).toEqual([])
    expect(deleted['quran-audio-files']).toEqual([url])
    expect(deleted['quran-verse-audio-files']).toEqual([url])
  })

  it('does not delete cached audio that belongs to another reciter', async () => {
    const deleted = stubCaches()
    const store = usePlayerStore()
    // The loaded audio belongs to sudais; removing the alafasy download for the
    // same surah must not purge it.
    store.currentSurahNum = 37
    store.currentReciter = 'alafasy'
    store.playbackMode = 'full'
    store.audioUrl = null
    cacheSurah(37, store.currentTranslation, 'sudais', {
      verses: [],
      translationVerses: [],
      playbackMode: 'full',
      audioUrl: 'https://download.quranicaudio.com/quran/sudais/037.mp3',
      audioDurationMs: 1000,
      verseTimings: [],
      audioUrls: []
    })
    store.downloadedSurahs = [{ reciter: 'alafasy', surah: 37 }]

    await store.removeDownload(37)

    expect(store.downloadedSurahs).toEqual([])
    expect(deleted['quran-audio-files'] || []).toEqual([])
    expect(deleted['quran-verse-audio-files'] || []).toEqual([])
  })

  it('skips cache deletion for non-allowlisted URLs', async () => {
    const deleted = stubCaches()
    const store = usePlayerStore()
    store.currentSurahNum = 38
    store.currentReciter = 'alafasy'
    store.playbackMode = 'full'
    store.audioUrl = 'https://evil.example.com/038.mp3'
    store.downloadedSurahs = [{ reciter: 'alafasy', surah: 38 }]

    await store.removeDownload(38)

    expect(store.downloadedSurahs).toEqual([])
    expect(deleted['quran-audio-files'] || []).toEqual([])
  })

  it('still removes the prefs entry when the Cache API is unavailable', async () => {
    const store = usePlayerStore()
    store.currentSurahNum = 39
    store.currentReciter = 'alafasy'
    store.playbackMode = 'full'
    store.audioUrl = 'https://download.quranicaudio.com/quran/mock/039.mp3'
    store.downloadedSurahs = [{ reciter: 'alafasy', surah: 39 }]

    await expect(store.removeDownload(39)).resolves.toBeUndefined()
    expect(store.downloadedSurahs).toEqual([])
  })

  it('keeps the prefs entry removal even when a cache delete throws', async () => {
    vi.stubGlobal('caches', {
      async open() {
        throw new Error('cache unavailable')
      }
    })
    const store = usePlayerStore()
    store.currentSurahNum = 40
    store.currentReciter = 'alafasy'
    store.playbackMode = 'full'
    store.audioUrl = 'https://download.quranicaudio.com/quran/mock/040.mp3'
    store.downloadedSurahs = [{ reciter: 'alafasy', surah: 40 }]

    await expect(store.removeDownload(40)).resolves.toBeUndefined()
    expect(store.downloadedSurahs).toEqual([])
  })

  it('migrates v2 bare surah numbers to entries keyed by the stored reciter', () => {
    localStorage.setItem(
      'quran-player-prefs',
      JSON.stringify({ version: 2, reciter: 'sudais', downloadedSurahs: [36, 1] })
    )
    const store = usePlayerStore()
    store.loadPreferences()
    expect(store.downloadedSurahs).toEqual([
      { reciter: 'sudais', surah: 36 },
      { reciter: 'sudais', surah: 1 }
    ])
  })

  it('migrates v2 downloads to the default reciter when the stored reciter is invalid', () => {
    localStorage.setItem(
      'quran-player-prefs',
      JSON.stringify({ version: 2, reciter: 'does-not-exist', downloadedSurahs: [36] })
    )
    const store = usePlayerStore()
    store.loadPreferences()
    expect(store.downloadedSurahs).toEqual([{ reciter: 'alafasy', surah: 36 }])
  })

  it('drops malformed download entries on load', () => {
    localStorage.setItem(
      'quran-player-prefs',
      JSON.stringify({
        version: 3,
        downloadedSurahs: [
          { reciter: 'alafasy', surah: 36 },
          { reciter: 'does-not-exist', surah: 2 },
          { reciter: 'alafasy', surah: 999 },
          36,
          null
        ]
      })
    )
    const store = usePlayerStore()
    store.loadPreferences()
    expect(store.downloadedSurahs).toEqual([{ reciter: 'alafasy', surah: 36 }])
  })

  it('round-trips download entries through localStorage', () => {
    const store = usePlayerStore()
    store.downloadedSurahs = [{ reciter: 'sudais', surah: 36 }]
    store.writePreferencesNow()

    setActivePinia(createPinia())
    const fresh = usePlayerStore()
    fresh.loadPreferences()
    expect(fresh.downloadedSurahs).toEqual([{ reciter: 'sudais', surah: 36 }])
  })
})

describe('download progress and cancel', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  const VERSE_URLS = [
    'https://everyayah.com/data/Alafasy_128kbps/001001.mp3',
    'https://everyayah.com/data/Alafasy_128kbps/001002.mp3',
    'https://everyayah.com/data/Alafasy_128kbps/001003.mp3'
  ]

  function okResponse() {
    return {
      ok: true,
      clone() {
        return this
      },
      arrayBuffer: async () => new ArrayBuffer(0)
    }
  }

  function usePerVerseStore() {
    const store = usePlayerStore()
    store.currentSurahNum = 1
    store.currentReciter = 'alafasy'
    store.playbackMode = 'verse'
    store.audioUrls = VERSE_URLS
    return store
  }

  it('tracks { current, total } across per-verse downloads and clears it when done', async () => {
    const store = usePerVerseStore()
    const seen = []
    vi.stubGlobal('fetch', async () => {
      seen.push({ ...store.downloadProgress })
      return okResponse()
    })
    await store.downloadCurrentSurah()
    expect(seen).toEqual([
      { current: 0, total: 3 },
      { current: 1, total: 3 },
      { current: 2, total: 3 }
    ])
    expect(store.downloadProgress).toBe(null)
    expect(store.downloadingSurah).toBe(null)
    expect(store.downloadedSurahs).toEqual([{ reciter: 'alafasy', surah: 1 }])
  })

  it('exposes the name of the surah being downloaded', () => {
    const store = usePlayerStore()
    expect(store.downloadingSurahName).toBe('')
    store.downloadingSurah = 36
    expect(store.downloadingSurahName).toBe('Yaseen')
  })

  it('cancels an in-flight download via abort without flagging an error', async () => {
    const store = usePerVerseStore()
    vi.stubGlobal(
      'fetch',
      (url, { signal }) =>
        new Promise((resolve, reject) => {
          signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')))
        })
    )
    const download = store.downloadCurrentSurah()
    expect(store.downloadingSurah).toBe(1)
    expect(store.downloadProgress).toEqual({ current: 0, total: 3 })
    store.cancelDownload()
    await download
    expect(store.downloadError).toBe(false)
    expect(store.downloadingSurah).toBe(null)
    expect(store.downloadProgress).toBe(null)
    expect(store.downloadedSurahs).toEqual([])
  })

  it('leaves the surah unmarked when cancelled after some files completed', async () => {
    const store = usePerVerseStore()
    let calls = 0
    vi.stubGlobal('fetch', (url, { signal }) => {
      calls += 1
      if (calls < 2) {
        return Promise.resolve(okResponse())
      }
      return new Promise((resolve, reject) => {
        signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')))
      })
    })
    const download = store.downloadCurrentSurah()
    await vi.waitFor(() => expect(store.downloadProgress?.current).toBe(1))
    store.cancelDownload()
    await download
    expect(store.downloadError).toBe(false)
    expect(store.downloadedSurahs).toEqual([])
    expect(store.downloadProgress).toBe(null)
  })

  it('clears progress state when a download fails', async () => {
    const store = usePerVerseStore()
    vi.stubGlobal('fetch', async () => ({ ok: false, status: 500 }))
    await store.downloadCurrentSurah()
    expect(store.downloadError).toBe(true)
    expect(store.downloadProgress).toBe(null)
    expect(store.downloadingSurah).toBe(null)
  })

  it('cancelDownload is a no-op when nothing is downloading', () => {
    const store = usePlayerStore()
    expect(() => store.cancelDownload()).not.toThrow()
    expect(store.downloadError).toBe(false)
  })
})

describe('canPlayAudio', () => {
  it('is false when audio is unavailable', () => {
    const store = usePlayerStore()
    store.audioUnavailable = true
    store.playbackMode = 'full'
    store.audioUrl = 'https://download.quranicaudio.com/quran/test.mp3'
    expect(store.canPlayAudio).toBe(false)
  })

  it('is true for full mode with a URL', () => {
    const store = usePlayerStore()
    store.audioUnavailable = false
    store.playbackMode = 'full'
    store.audioUrl = 'https://download.quranicaudio.com/quran/test.mp3'
    expect(store.canPlayAudio).toBe(true)
  })

  it('is true for verse mode with URLs', () => {
    const store = usePlayerStore()
    store.audioUnavailable = false
    store.playbackMode = 'verse'
    store.audioUrls = ['https://cdn.islamic.network/quran/audio/128/ar.alafasy/1.mp3']
    expect(store.canPlayAudio).toBe(true)
  })
})

describe('everyayah fallback audio', () => {
  function loaded(store, overrides = {}) {
    store.currentReciter = 'sudais'
    store.currentSurahNum = 2
    store.verses = Array.from({ length: 286 }, (_, i) => ({ number: i + 1 }))
    store.playbackMode = 'full'
    store.audioUrl = 'https://download.quranicaudio.com/qdc/abdurrahmaan_as_sudais/murattal/2.mp3'
    store.verseTimings = [{ timestampFrom: 0, timestampTo: 1000 }]
    store.audioDurationMs = 1000
    Object.assign(store, overrides)
    return store
  }

  it('switches full-surah audio to everyayah per-verse URLs once', () => {
    const store = loaded(usePlayerStore())
    expect(store.useEveryAyahAudio()).toBe(true)
    expect(store.playbackMode).toBe('verse')
    expect(store.audioUrl).toBeNull()
    expect(store.verseTimings).toEqual([])
    expect(store.audioUrls).toHaveLength(286)
    expect(store.audioUrls[0]).toBe(
      'https://everyayah.com/data/Abdurrahmaan_As-Sudais_192kbps/002001.mp3'
    )
    expect(store.canPlayAudio).toBe(true)
    expect(store.useEveryAyahAudio()).toBe(false)
  })

  it('returns false for a reciter without an everyayah folder', () => {
    const store = loaded(usePlayerStore(), { currentReciter: 'minshawi-kids' })
    expect(store.useEveryAyahAudio()).toBe(false)
    expect(store.playbackMode).toBe('full')
  })

  it('does not count as a switch when everyayah is already the source', () => {
    const store = loaded(usePlayerStore())
    store.playbackMode = 'verse'
    store.audioUrls = store.everyAyahUrls()
    expect(store.useEveryAyahAudio()).toBe(false)
  })
})

describe('offline download cache', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  const VERSE_URLS = [
    'https://cdn.islamic.network/quran/audio/128/ar.alafasy/1.mp3',
    'https://cdn.islamic.network/quran/audio/128/ar.alafasy/2.mp3'
  ]
  // cdn.islamic.network sends no CORS header, so fetch() cannot download it;
  // the same verses are downloaded from everyayah.com instead.
  const DOWNLOAD_URLS = [
    'https://everyayah.com/data/Alafasy_128kbps/001001.mp3',
    'https://everyayah.com/data/Alafasy_128kbps/001002.mp3'
  ]

  function loadedVerseStore() {
    const store = usePlayerStore()
    store.currentSurahNum = 1
    store.currentReciter = 'alafasy'
    store.verses = [
      { number: 1, text: 'a b' },
      { number: 2, text: 'c d' }
    ]
    store.translationVerses = [{ text: 'one' }, { text: 'two' }]
    store.playbackMode = 'verse'
    store.audioUrls = VERSE_URLS
    return store
  }

  it('stores each file once in the download cache, with a text and timing manifest', async () => {
    const fake = createFakeCacheStorage()
    vi.stubGlobal('caches', fake)
    // Streaming already cached the first verse; the download must take it over.
    const runtime = await fake.open('quran-verse-audio-files')
    await runtime.put(VERSE_URLS[0], new Response('old'))
    await runtime.put(DOWNLOAD_URLS[1], new Response('old'))
    const persist = vi.fn(async () => true)
    vi.stubGlobal('navigator', { ...navigator, storage: { persist } })
    const fetchMock = vi.fn(async () => new Response('mp3'))
    vi.stubGlobal('fetch', fetchMock)
    const store = loadedVerseStore()

    await store.downloadCurrentSurah()

    expect(store.downloadError).toBe(false)
    expect(persist).toHaveBeenCalled()
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual(DOWNLOAD_URLS)
    for (const [, init] of fetchMock.mock.calls) {
      expect(init.cache).toBe('no-store')
    }
    expect(fake.urls('quran-audio-downloads')).toEqual([
      ...DOWNLOAD_URLS,
      downloadManifestUrl('alafasy', 1)
    ])
    expect(fake.urls('quran-verse-audio-files')).toEqual([])
    expect(fake.urls('quran-audio-files')).toEqual([])
    const manifest = await readDownloadManifest('alafasy', 1)
    expect(manifest).toMatchObject({
      translation: store.currentTranslation,
      playbackMode: 'verse',
      audioUrls: DOWNLOAD_URLS,
      verses: store.verses,
      translationVerses: store.translationVerses
    })
  })

  it('deletes the files already saved when a download is cancelled or fails', async () => {
    const fake = createFakeCacheStorage()
    vi.stubGlobal('caches', fake)
    let calls = 0
    vi.stubGlobal('fetch', (url, { signal }) => {
      calls += 1
      if (calls < 2) {
        return Promise.resolve(new Response('mp3'))
      }
      return new Promise((resolve, reject) => {
        signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')))
      })
    })
    const store = loadedVerseStore()
    const download = store.downloadCurrentSurah()
    await vi.waitFor(() => expect(store.downloadProgress?.current).toBe(1))
    expect(fake.urls('quran-audio-downloads')).toEqual([DOWNLOAD_URLS[0]])
    store.cancelDownload()
    await download
    expect(fake.urls('quran-audio-downloads')).toEqual([])

    calls = 0
    vi.stubGlobal('fetch', async () =>
      ++calls < 2 ? new Response('mp3') : new Response('', { status: 503 })
    )
    await store.downloadCurrentSurah()
    expect(store.downloadError).toBe(true)
    expect(fake.urls('quran-audio-downloads')).toEqual([])
  })

  it('removes the manifest and every file even when the surah is not loaded', async () => {
    const fake = createFakeCacheStorage()
    vi.stubGlobal('caches', fake)
    vi.stubGlobal('fetch', async () => new Response('mp3'))
    const store = loadedVerseStore()
    await store.downloadCurrentSurah()

    store.currentSurahNum = 2
    store.playbackMode = null
    store.audioUrls = []
    await store.removeDownload(1)

    expect(store.downloadedSurahs).toEqual([])
    expect(fake.urls('quran-audio-downloads')).toEqual([])
  })

  it('opens a downloaded surah from the manifest without the network', async () => {
    const fake = createFakeCacheStorage()
    vi.stubGlobal('caches', fake)
    vi.stubGlobal('fetch', async () => new Response('mp3'))
    const store = loadedVerseStore()
    await store.downloadCurrentSurah()

    setActivePinia(createPinia())
    const fresh = usePlayerStore()
    fresh.currentSurahNum = 1
    fresh.currentReciter = 'alafasy'
    fresh.downloadedSurahs = [{ reciter: 'alafasy', surah: 1 }]
    const offlineFetch = vi.fn(async () => {
      throw new TypeError('Failed to fetch')
    })
    vi.stubGlobal('fetch', offlineFetch)

    await fresh.loadSurah()
    await vi.waitFor(() => expect(fresh.canPlayAudio).toBe(true))

    expect(offlineFetch).not.toHaveBeenCalled()
    expect(fresh.error).toBe(null)
    expect(fresh.verses.map(v => v.number)).toEqual([1, 2])
    expect(fresh.playbackMode).toBe('verse')
    expect(fresh.audioUrls).toEqual(DOWNLOAD_URLS)
  })

  it('reads the manifest, not the streamed URLs, on the next load in the same session', async () => {
    const fake = createFakeCacheStorage()
    vi.stubGlobal('caches', fake)
    vi.stubGlobal('fetch', async () => new Response('mp3'))
    const store = loadedVerseStore()
    cacheSurah(1, store.currentTranslation, 'alafasy', {
      verses: store.verses,
      translationVerses: store.translationVerses,
      playbackMode: 'verse',
      audioUrl: null,
      audioDurationMs: 0,
      verseTimings: [],
      audioUrls: VERSE_URLS
    })
    await store.downloadCurrentSurah()

    vi.stubGlobal('fetch', async () => {
      throw new TypeError('Failed to fetch')
    })
    await store.loadSurah()
    await vi.waitFor(() => expect(store.audioUrls).toEqual(DOWNLOAD_URLS))
  })

  it('fails fast when per-verse audio from cdn.islamic.network has no everyayah copy', async () => {
    const fake = createFakeCacheStorage()
    vi.stubGlobal('caches', fake)
    const fetchMock = vi.fn(async () => new Response('mp3'))
    vi.stubGlobal('fetch', fetchMock)
    const store = loadedVerseStore()
    // One URL for a two-verse surah cannot be mapped by position.
    store.audioUrls = [VERSE_URLS[0]]

    await store.downloadCurrentSurah()

    expect(store.downloadError).toBe(true)
    expect(fetchMock).not.toHaveBeenCalled()
    expect(store.downloadingSurah).toBe(null)
    expect(store.downloadedSurahs).toEqual([])
    expect(fake.urls('quran-audio-downloads')).toEqual([])
  })
})

describe('reconcileDownloads', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  const URL_36 = 'https://download.quranicaudio.com/quran/mock/036.mp3'

  async function seedDownload(fake, reciter, surah, url) {
    const cache = await fake.open('quran-audio-downloads')
    await cache.put(url, new Response('mp3'))
    await cache.put(
      downloadManifestUrl(reciter, surah),
      new Response(JSON.stringify({ playbackMode: 'full', audioUrl: url }))
    )
  }

  it('drops entries whose files are gone, e.g. after an app update purge', async () => {
    const fake = createFakeCacheStorage()
    vi.stubGlobal('caches', fake)
    await seedDownload(fake, 'alafasy', 36, URL_36)
    // A legacy download in the runtime cache, then purged by a SW update.
    await (await fake.open('quran-audio-files')).put('https://x/067.mp3', new Response('x'))
    await clearAudioRuntimeCaches()

    const store = usePlayerStore()
    store.downloadedSurahs = [
      { reciter: 'alafasy', surah: 36 },
      { reciter: 'alafasy', surah: 67 }
    ]
    await store.reconcileDownloads()

    expect(store.downloadedSurahs).toEqual([{ reciter: 'alafasy', surah: 36 }])
  })

  it('drops an entry when one of its audio files was evicted', async () => {
    const fake = createFakeCacheStorage()
    vi.stubGlobal('caches', fake)
    await seedDownload(fake, 'alafasy', 36, URL_36)
    await (await fake.open('quran-audio-downloads')).delete(URL_36)

    const store = usePlayerStore()
    store.downloadedSurahs = [{ reciter: 'alafasy', surah: 36 }]
    await store.reconcileDownloads()

    expect(store.downloadedSurahs).toEqual([])
  })

  it('keeps entries when the Cache API is unavailable or fails', async () => {
    const store = usePlayerStore()
    store.downloadedSurahs = [{ reciter: 'alafasy', surah: 36 }]
    vi.stubGlobal('caches', undefined)
    await store.reconcileDownloads()
    expect(store.downloadedSurahs).toEqual([{ reciter: 'alafasy', surah: 36 }])

    vi.stubGlobal('caches', {
      async open() {
        throw new Error('blocked')
      }
    })
    await store.reconcileDownloads()
    expect(store.downloadedSurahs).toEqual([{ reciter: 'alafasy', surah: 36 }])
  })
})

// Route fetch by URL: verse text resolves at once, audio waits on a gate per
// surah so tests can hold it open (like a hung CDN).
function stubSurahApis() {
  const gates = new Map()
  const gate = n => {
    if (!gates.has(n)) {
      let open
      const promise = new Promise(resolve => (open = resolve))
      gates.set(n, { promise, open })
    }
    return gates.get(n)
  }
  const json = body => new Response(JSON.stringify(body), { status: 200 })
  const fetchMock = vi.fn(async (url, { signal } = {}) => {
    const audio = /audio_files\?chapter=(\d+)/.exec(url)
    if (audio) {
      const n = Number(audio[1])
      const outcome = await Promise.race([
        gate(n).promise,
        new Promise((_, reject) =>
          signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')))
        )
      ])
      if (outcome === 'network') {
        throw new TypeError('Failed to fetch')
      }
      return json({
        audio_files: [
          {
            audio_url: `https://download.quranicaudio.com/qdc/mock/${n}.mp3`,
            duration: 5000,
            // One timing per ayah: anything else is rejected as untrustworthy.
            verse_timings: Array.from({ length: SURAHS[n - 1].numberOfAyahs }, (_, i) => ({
              verse_key: `${n}:${i + 1}`,
              timestamp_from: i * 10,
              timestamp_to: (i + 1) * 10
            }))
          }
        ]
      })
    }
    if (/\/editions\//.test(url)) {
      return json({
        code: 200,
        data: [
          {
            ayahs: [
              { numberInSurah: 1, text: 'a b' },
              { numberInSurah: 2, text: 'c d' }
            ]
          },
          {
            ayahs: [
              { numberInSurah: 1, text: 'one' },
              { numberInSurah: 2, text: 'two' }
            ]
          }
        ]
      })
    }
    throw new TypeError('Failed to fetch')
  })
  vi.stubGlobal('fetch', fetchMock)
  return { fetchMock, openAudio: (n, outcome = 'ok') => gate(n).open(outcome) }
}

describe('loadSurah shows text before audio', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  function freshStore(surah) {
    const store = usePlayerStore()
    // A reciter with only full-surah audio and a translation no other test
    // uses, so the module-level surah cache never short-circuits the load.
    store.currentReciter = 'alafasy'
    store.currentTranslation = 'en.text-first-test'
    store.currentSurahNum = surah
    return store
  }

  it('fills in verses while audio is still loading, then the audio', async () => {
    const api = stubSurahApis()
    const store = freshStore(50)
    // Leftover audio from the previous surah must not stay playable.
    store.playbackMode = 'full'
    store.audioUrl = 'https://download.quranicaudio.com/qdc/mock/49.mp3'

    await store.loadSurah()

    expect(store.isLoading).toBe(false)
    expect(store.audioLoading).toBe(true)
    expect(store.verses.map(v => v.number)).toEqual([1, 2])
    expect(store.audioUrl).toBe(null)
    expect(store.canPlayAudio).toBe(false)
    expect(store.audioUnavailable).toBe(false)

    api.openAudio(50)
    await vi.waitFor(() => expect(store.audioLoading).toBe(false))
    expect(store.playbackMode).toBe('full')
    expect(store.audioUrl).toBe('https://download.quranicaudio.com/qdc/mock/50.mp3')
    expect(store.canPlayAudio).toBe(true)
  })

  it('ignores audio from a load that was superseded', async () => {
    const api = stubSurahApis()
    const store = freshStore(51)
    await store.loadSurah()
    expect(store.audioLoading).toBe(true)

    await store.setSurah(52)
    api.openAudio(52)
    await vi.waitFor(() => expect(store.audioLoading).toBe(false))
    api.openAudio(51)
    await new Promise(r => setTimeout(r, 0))

    expect(store.currentSurahNum).toBe(52)
    expect(store.audioUrl).toBe('https://download.quranicaudio.com/qdc/mock/52.mp3')
  })

  it('does not download while the audio is still loading', async () => {
    stubSurahApis()
    const store = freshStore(53)
    await store.loadSurah()
    await store.downloadCurrentSurah()
    expect(store.downloadError).toBe(false)
    expect(store.downloadedSurahs).toEqual([])
  })
})

describe('memorization repeat preferences', () => {
  it('defaults to looping forever with no gap', () => {
    const store = usePlayerStore()
    expect(store.verseRepeatCount).toBe(0)
    expect(store.rangeRepeatCount).toBe(0)
    expect(store.repeatGap).toBe(0)
  })

  it('round-trips counts, gap and the A-B range for its surah', () => {
    const store = usePlayerStore()
    store.currentSurahNum = 36
    store.setVerseRepeatCount(3)
    store.setRangeRepeatCount(5)
    store.setRepeatGap(2)
    store.setAbRepeat(4, 9)
    store.writePreferencesNow()

    setActivePinia(createPinia())
    const fresh = usePlayerStore()
    fresh.loadPreferences()
    expect(fresh.verseRepeatCount).toBe(3)
    expect(fresh.rangeRepeatCount).toBe(5)
    expect(fresh.repeatGap).toBe(2)
    expect(fresh.abRepeat).toEqual({ start: 4, end: 9 })
  })

  it('drops invalid counts, gaps and ranges', () => {
    localStorage.setItem(
      'quran-player-prefs',
      JSON.stringify({
        surah: 1,
        verseRepeatCount: 11,
        rangeRepeatCount: -1,
        repeatGap: 4,
        // Al-Faatiha has 7 ayahs, so index 7 is out of range.
        abRepeat: { surah: 1, start: 2, end: 7 }
      })
    )
    const store = usePlayerStore()
    store.loadPreferences()
    expect(store.verseRepeatCount).toBe(0)
    expect(store.rangeRepeatCount).toBe(0)
    expect(store.repeatGap).toBe(0)
    expect(store.abRepeat).toBe(null)
  })

  it('ignores a saved range that belongs to another surah', () => {
    localStorage.setItem(
      'quran-player-prefs',
      JSON.stringify({ surah: 2, abRepeat: { surah: 1, start: 0, end: 1 } })
    )
    const store = usePlayerStore()
    store.loadPreferences()
    expect(store.abRepeat).toBe(null)
  })

  it('clamps setter input to the supported options', () => {
    const store = usePlayerStore()
    store.setVerseRepeatCount(99)
    store.setRepeatGap(7)
    expect(store.verseRepeatCount).toBe(0)
    expect(store.repeatGap).toBe(0)
  })
})
