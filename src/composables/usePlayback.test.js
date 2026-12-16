import { describe, it, expect, afterEach, vi } from 'vitest'
import { defineComponent, nextTick, reactive, ref } from 'vue'
import { mount } from '@vue/test-utils'
import { usePlayback } from './usePlayback.js'

function createStoreMock(overrides = {}) {
  return reactive({
    currentSurahNum: 1,
    currentReciter: 'alafasy',
    currentVerseIndex: 0,
    currentWordIndex: -1,
    totalVerses: 3,
    playbackMode: 'full',
    audioUrl: 'https://audio.test/1.mp3',
    audioUrls: [],
    audioDurationMs: 30000,
    verseTimings: [
      { timestampFrom: 0, timestampTo: 10000 },
      { timestampFrom: 10000, timestampTo: 20000 },
      { timestampFrom: 20000, timestampTo: 30000 }
    ],
    playbackSpeed: 1,
    volume: 1,
    repeatMode: 'none',
    abRepeat: null,
    isLoading: false,
    error: null,
    audioUnavailable: false,
    get canNextVerse() {
      return this.currentVerseIndex < this.totalVerses - 1
    },
    get canPrevVerse() {
      return this.currentVerseIndex > 0
    },
    get canNextSurah() {
      return this.currentSurahNum < 114
    },
    get canPrevSurah() {
      return this.currentSurahNum > 1
    },
    get canPlayAudio() {
      return !this.audioUnavailable && !!this.playbackMode
    },
    nextVerse() {
      if (this.canNextVerse) {
        this.currentVerseIndex++
      }
    },
    prevVerse() {
      if (this.canPrevVerse) {
        this.currentVerseIndex--
      }
    },
    setVerse(i) {
      if (i >= 0 && i < this.totalVerses) {
        this.currentVerseIndex = i
      }
    },
    nextSurah: vi.fn(),
    prevSurah: vi.fn(),
    preloadNextSurah: vi.fn(),
    getVerseIndexAtTime: vi.fn(() => 0),
    savePreferences: vi.fn(),
    ...overrides
  })
}

function createAudioMock({ playing = false } = {}) {
  return {
    isPlaying: ref(playing),
    isSeeking: ref(false),
    currentTimeMs: ref(0),
    duration: ref(30000),
    loadAndPlay: vi.fn(() => Promise.resolve(true)),
    playAt: vi.fn(() => Promise.resolve(true)),
    load: vi.fn(),
    seekTo: vi.fn(),
    seek: vi.fn(() => null),
    stop: vi.fn(),
    pause: vi.fn(),
    setExpectedDuration: vi.fn(),
    setPlaybackRate: vi.fn(),
    setVolume: vi.fn(),
    isVerseSeekActive: vi.fn(() => false),
    isHealthy: vi.fn(() => true),
    hasMediaError: vi.fn(() => false),
    onEnded: vi.fn(),
    onTimeUpdate: vi.fn()
  }
}

function mountPlayback(store, audio, options) {
  let playback = null
  const Comp = defineComponent({
    setup() {
      playback = usePlayback(store, audio, options)
      return {}
    },
    template: '<div />'
  })
  const wrapper = mount(Comp)
  return { wrapper, playback }
}

describe('usePlayback verse navigation', () => {
  let wrapper

  afterEach(() => {
    if (wrapper) {
      wrapper.unmount()
      wrapper = null
    }
    vi.clearAllMocks()
  })

  it('advances and seeks to the next verse in full mode', () => {
    const store = createStoreMock({ currentVerseIndex: 0 })
    const audio = createAudioMock({ playing: true })
    const mounted = mountPlayback(store, audio)
    wrapper = mounted.wrapper

    mounted.playback.handleNextVerse()

    expect(store.currentVerseIndex).toBe(1)
    expect(audio.seekTo).toHaveBeenCalledWith(10000)
  })

  it('does nothing on next-verse at the last verse (full mode)', () => {
    const store = createStoreMock({ currentVerseIndex: 2 })
    const audio = createAudioMock({ playing: true })
    const mounted = mountPlayback(store, audio)
    wrapper = mounted.wrapper

    mounted.playback.handleNextVerse()

    expect(store.currentVerseIndex).toBe(2)
    expect(audio.seekTo).not.toHaveBeenCalled()
    expect(audio.loadAndPlay).not.toHaveBeenCalled()
  })

  it('does not restart the last verse on next-verse in verse mode', () => {
    const store = createStoreMock({
      currentVerseIndex: 2,
      playbackMode: 'verse',
      audioUrl: null,
      audioUrls: [
        'https://audio.test/a.mp3',
        'https://audio.test/b.mp3',
        'https://audio.test/c.mp3'
      ]
    })
    const audio = createAudioMock({ playing: true })
    const mounted = mountPlayback(store, audio)
    wrapper = mounted.wrapper

    mounted.playback.handleNextVerse()

    expect(store.currentVerseIndex).toBe(2)
    expect(audio.loadAndPlay).not.toHaveBeenCalled()
  })

  it('prev-verse at the first verse restarts it from its start (full mode)', () => {
    const store = createStoreMock({ currentVerseIndex: 0 })
    const audio = createAudioMock({ playing: true })
    const mounted = mountPlayback(store, audio)
    wrapper = mounted.wrapper

    mounted.playback.handlePrevVerse()

    expect(store.currentVerseIndex).toBe(0)
    expect(audio.seekTo).toHaveBeenCalledWith(0)
  })
})

describe('usePlayback juz navigation', () => {
  let wrapper

  afterEach(() => {
    if (wrapper) {
      wrapper.unmount()
      wrapper = null
    }
    vi.clearAllMocks()
  })

  // Surah 2 (Al-Baqarah, 286 verses). Juz 2 starts at verse 142 (index 141).
  function createBaqarahStore(overrides = {}) {
    const verses = Array.from({ length: 286 }, (_, i) => ({ number: i + 1, text: 'x' }))
    const verseTimings = verses.map((_, i) => ({
      timestampFrom: i * 1000,
      timestampTo: (i + 1) * 1000
    }))
    return createStoreMock({
      currentSurahNum: 2,
      totalVerses: 286,
      verses,
      verseTimings,
      audioDurationMs: 286000,
      setJuz: vi.fn(() => Promise.resolve()),
      ...overrides
    })
  }

  it('seeks full-mode audio to the juz start when the surah does not change (playing)', async () => {
    const store = createBaqarahStore()
    const audio = createAudioMock({ playing: true })
    const mounted = mountPlayback(store, audio)
    wrapper = mounted.wrapper

    await mounted.playback.handleGoToJuz(2)

    expect(store.currentVerseIndex).toBe(141)
    expect(audio.playAt).toHaveBeenCalledWith(store.audioUrl, 141000)
    expect(store.setJuz).not.toHaveBeenCalled()
  })

  it('loads and seeks full-mode audio to the juz start when paused', async () => {
    const store = createBaqarahStore()
    const audio = createAudioMock({ playing: false })
    const mounted = mountPlayback(store, audio)
    wrapper = mounted.wrapper

    await mounted.playback.handleGoToJuz(3)

    // Juz 3 starts at Al-Baqarah verse 253 (index 252).
    expect(store.currentVerseIndex).toBe(252)
    expect(audio.load).toHaveBeenCalledWith(store.audioUrl)
    expect(audio.seekTo).toHaveBeenCalledWith(252000)
    expect(store.setJuz).not.toHaveBeenCalled()
  })

  it('reloads the verse-mode file at the juz start when playing', async () => {
    const audioUrls = Array.from({ length: 286 }, (_, i) => `https://audio.test/v${i + 1}.mp3`)
    const store = createBaqarahStore({
      playbackMode: 'verse',
      audioUrl: null,
      audioUrls,
      verseTimings: []
    })
    const audio = createAudioMock({ playing: true })
    const mounted = mountPlayback(store, audio)
    wrapper = mounted.wrapper

    await mounted.playback.handleGoToJuz(2)

    expect(store.currentVerseIndex).toBe(141)
    expect(audio.loadAndPlay).toHaveBeenCalledWith(audioUrls[141])
    expect(store.setJuz).not.toHaveBeenCalled()
  })

  it('stops audio and delegates to setJuz when the juz starts in another surah', async () => {
    const store = createBaqarahStore({ currentSurahNum: 1 })
    const audio = createAudioMock({ playing: true })
    const mounted = mountPlayback(store, audio)
    wrapper = mounted.wrapper

    await mounted.playback.handleGoToJuz(2)

    expect(audio.stop).toHaveBeenCalled()
    expect(store.setJuz).toHaveBeenCalledWith(2)
  })
})

describe('usePlayback source fallback', () => {
  let wrapper
  const MP3QURAN_URL = 'https://cdn.mp3quran.net/audio/x/r1/001.mp3'
  const fallbackUrls = [
    'https://fb.test/001001.mp3',
    'https://fb.test/001002.mp3',
    'https://fb.test/001003.mp3'
  ]

  // Mirrors store.switchToFallbackAudio: mp3quran (async, full surah), then
  // everyayah (sync, per verse), each once per load.
  function setup(storeOverrides = {}, { mp3quranOk = true, afterMp3quran = null } = {}) {
    let releaseMp3quran
    const mp3quranGate = new Promise(resolve => {
      releaseMp3quran = resolve
    })
    const store = createStoreMock({
      audioFallbacksTried: [],
      audioFallbackPending: false,
      nextAudioFallback: vi.fn(function () {
        const order = this.audioUrl === MP3QURAN_URL ? ['everyayah'] : ['mp3quran', 'everyayah']
        return order.find(s => !this.audioFallbacksTried.includes(s)) || null
      }),
      switchToFallbackAudio: vi.fn(async function () {
        for (;;) {
          const next = this.nextAudioFallback()
          if (!next) {
            return false
          }
          this.audioFallbacksTried.push(next)
          if (next === 'everyayah') {
            this.playbackMode = 'verse'
            this.audioUrl = null
            this.verseTimings = []
            this.audioUrls = fallbackUrls
            return true
          }
          this.audioFallbackPending = true
          await mp3quranGate
          this.audioFallbackPending = false
          if (mp3quranOk) {
            this.audioUrl = MP3QURAN_URL
            afterMp3quran?.()
            return true
          }
        }
      }),
      ...storeOverrides
    })
    const audio = createAudioMock()
    let handler = null
    audio.onSourceFailed = vi.fn(cb => {
      handler = cb
    })
    ;({ wrapper } = mountPlayback(store, audio))
    return {
      store,
      audio,
      fail: (url, opts) => handler(url, opts),
      settle: async () => {
        releaseMp3quran()
        await flushPromises()
      }
    }
  }

  async function flushPromises() {
    for (let i = 0; i < 5; i++) {
      await Promise.resolve()
    }
  }

  afterEach(() => {
    if (wrapper) {
      wrapper.unmount()
      wrapper = null
    }
    vi.unstubAllGlobals()
    vi.clearAllMocks()
  })

  it('switches a failing qurancdn surah to mp3quran at the current verse', async () => {
    const { store, audio, fail, settle } = setup({ currentVerseIndex: 1 })
    expect(fail('https://audio.test/1.mp3', { wantsPlayback: true })).toBe(true)
    await settle()
    expect(store.playbackMode).toBe('full')
    expect(store.audioUrl).toBe(MP3QURAN_URL)
    expect(audio.playAt).toHaveBeenCalledWith(MP3QURAN_URL, 10000)
  })

  it('then falls back to everyayah per verse, once per tier', async () => {
    const { store, audio, fail, settle } = setup({ currentVerseIndex: 1 })
    fail('https://audio.test/1.mp3')
    await settle()
    expect(fail(MP3QURAN_URL)).toBe(true)
    await flushPromises()
    expect(store.playbackMode).toBe('verse')
    expect(audio.loadAndPlay).toHaveBeenCalledWith(fallbackUrls[1])
    // Every tier used: a dead everyayah source does not loop back.
    expect(fail(fallbackUrls[1])).toBe(false)
    expect(store.switchToFallbackAudio).toHaveBeenCalledTimes(2)
    expect(audio.playAt).toHaveBeenCalledTimes(1)
    expect(audio.loadAndPlay).toHaveBeenCalledTimes(1)
  })

  it('goes straight on to everyayah when mp3quran cannot load', async () => {
    const { store, audio, fail, settle } = setup({}, { mp3quranOk: false })
    expect(fail('https://audio.test/1.mp3')).toBe(true)
    await settle()
    expect(store.playbackMode).toBe('verse')
    expect(audio.playAt).not.toHaveBeenCalled()
    expect(audio.loadAndPlay).toHaveBeenCalledWith(fallbackUrls[0])
  })

  it('switches without playing when the source was only preloading', async () => {
    const { store, audio, fail, settle } = setup()
    expect(fail('https://audio.test/1.mp3', { wantsPlayback: false })).toBe(true)
    await settle()
    expect(store.audioUrl).toBe(MP3QURAN_URL)
    expect(audio.playAt).not.toHaveBeenCalled()
    expect(audio.loadAndPlay).not.toHaveBeenCalled()
  })

  it('claims failures while a switch is pending and plays if any wanted playback', async () => {
    const { store, audio, fail, settle } = setup()
    expect(fail('https://audio.test/1.mp3', { wantsPlayback: false })).toBe(true)
    expect(fail('https://audio.test/1.mp3', { wantsPlayback: true })).toBe(true)
    await settle()
    expect(store.switchToFallbackAudio).toHaveBeenCalledTimes(1)
    expect(audio.playAt).toHaveBeenCalledWith(MP3QURAN_URL, 0)
  })

  it('keeps the play request when the new source fails while preloading', async () => {
    // The new mp3quran file can fail (wantsPlayback false, from a preload)
    // before the switch the user's play request started gets to resume.
    let failNow
    const { store, audio, fail, settle } = setup(
      {},
      { afterMp3quran: () => failNow(MP3QURAN_URL, { wantsPlayback: false }) }
    )
    failNow = fail
    expect(fail('https://audio.test/1.mp3', { wantsPlayback: true })).toBe(true)
    await settle()
    expect(store.playbackMode).toBe('verse')
    expect(audio.loadAndPlay).toHaveBeenCalledWith(fallbackUrls[0])
    expect(audio.loadAndPlay).toHaveBeenCalledTimes(1)
  })

  it('ignores failures of a stale source', () => {
    const { store, fail } = setup()
    expect(fail('https://audio.test/other.mp3')).toBe(false)
    expect(store.switchToFallbackAudio).not.toHaveBeenCalled()
  })

  it('does not fall back while offline', () => {
    vi.stubGlobal('navigator', { onLine: false })
    const { store, fail } = setup()
    expect(fail('https://audio.test/1.mp3')).toBe(false)
    expect(store.switchToFallbackAudio).not.toHaveBeenCalled()
  })

  it('does not claim a failure when no fallback is left', () => {
    const { store, fail } = setup({ audioFallbacksTried: ['mp3quran', 'everyayah'] })
    expect(fail('https://audio.test/1.mp3')).toBe(false)
    expect(store.switchToFallbackAudio).not.toHaveBeenCalled()
  })
})

describe('usePlayback memorization repeat', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  const VERSE_URLS = [
    'https://audio.test/v1.mp3',
    'https://audio.test/v2.mp3',
    'https://audio.test/v3.mp3'
  ]

  function setup(storeOverrides = {}, { playing = true, sleepTimer } = {}) {
    const store = createStoreMock(storeOverrides)
    const audio = createAudioMock({ playing })
    const { wrapper, playback } = mountPlayback(store, audio, { sleepTimer })
    const ended = audio.onEnded.mock.calls[0][0]
    return { store, audio, wrapper, playback, ended }
  }

  function verseMode(extra = {}) {
    return { playbackMode: 'verse', audioUrl: null, audioUrls: VERSE_URLS, ...extra }
  }

  async function playheadAt(audio, ms) {
    audio.currentTimeMs.value = ms
    await nextTick()
  }

  it('plays each verse the set number of times, then moves on (verse mode)', () => {
    const { store, audio, ended, wrapper } = setup(
      verseMode({ repeatMode: 'verse', verseRepeatCount: 3 })
    )
    ended()
    ended()
    expect(audio.loadAndPlay).toHaveBeenCalledTimes(2)
    expect(audio.loadAndPlay).toHaveBeenLastCalledWith(VERSE_URLS[0])
    ended()
    expect(store.currentVerseIndex).toBe(1)
    expect(audio.loadAndPlay).toHaveBeenLastCalledWith(VERSE_URLS[1])
    wrapper.unmount()
  })

  it('keeps looping a verse forever with the default count', () => {
    const { store, audio, ended, wrapper } = setup(verseMode({ repeatMode: 'verse' }))
    for (let i = 0; i < 12; i++) {
      ended()
    }
    expect(store.currentVerseIndex).toBe(0)
    expect(audio.loadAndPlay).toHaveBeenCalledTimes(12)
    wrapper.unmount()
  })

  it('plays an A-B range the set number of times, then continues (verse mode)', () => {
    const { store, ended, playback, wrapper } = setup(
      verseMode({ abRepeat: { start: 0, end: 1 }, rangeRepeatCount: 2 })
    )
    ended() // 0 -> 1
    expect(store.currentVerseIndex).toBe(1)
    ended() // end of pass 1 -> back to A
    expect(store.currentVerseIndex).toBe(0)
    ended() // 0 -> 1
    ended() // end of pass 2 -> carry on past B
    expect(store.currentVerseIndex).toBe(2)
    expect(playback.isRangeActive()).toBe(false)
    expect(store.abRepeat).toEqual({ start: 0, end: 1 })
    wrapper.unmount()
  })

  it('waits for the gap between repeats, and a pause cancels it', () => {
    vi.useFakeTimers()
    const { audio, ended, playback, wrapper } = setup(
      verseMode({ repeatMode: 'verse', verseRepeatCount: 0, repeatGap: 2 })
    )
    ended()
    expect(audio.pause).toHaveBeenCalledTimes(1)
    expect(audio.loadAndPlay).not.toHaveBeenCalled()
    expect(playback.isRepeatGapPending()).toBe(true)
    vi.advanceTimersByTime(2000)
    expect(audio.loadAndPlay).toHaveBeenCalledWith(VERSE_URLS[0])

    ended()
    playback.pause()
    vi.advanceTimersByTime(5000)
    expect(audio.loadAndPlay).toHaveBeenCalledTimes(1)
    wrapper.unmount()
  })

  it('repeat surah in verse mode advances through the verses before looping', () => {
    const { store, ended, wrapper } = setup(verseMode({ repeatMode: 'surah' }))
    ended()
    expect(store.currentVerseIndex).toBe(1)
    ended()
    ended()
    expect(store.currentVerseIndex).toBe(0)
    wrapper.unmount()
  })

  it('counts full-mode verse plays at the verse end and then lets the playhead run on', async () => {
    const { store, audio, wrapper } = setup({ repeatMode: 'verse', verseRepeatCount: 2 })
    await playheadAt(audio, 9970)
    expect(audio.seekTo).toHaveBeenCalledWith(0)
    // Seek undershoot is pulled back without counting a play.
    await playheadAt(audio, 5000)
    await playheadAt(audio, 9980)
    expect(audio.seekTo).toHaveBeenCalledTimes(1)
    expect(store.currentVerseIndex).toBe(1)
    wrapper.unmount()
  })

  it('stops looping a full-mode A-B range after its passes', async () => {
    const { store, audio, playback, wrapper } = setup({
      abRepeat: { start: 0, end: 1 },
      rangeRepeatCount: 2
    })
    await playheadAt(audio, 20000)
    expect(audio.seekTo).toHaveBeenCalledWith(0)
    expect(store.currentVerseIndex).toBe(0)
    await playheadAt(audio, 15000)
    await playheadAt(audio, 20010)
    expect(audio.seekTo).toHaveBeenCalledTimes(1)
    expect(playback.isRangeActive()).toBe(false)
    wrapper.unmount()
  })

  it('pauses the full-mode element for the gap and restarts with playAt', async () => {
    vi.useFakeTimers()
    const { audio, wrapper } = setup({ repeatMode: 'verse', repeatGap: 1 })
    await playheadAt(audio, 9970)
    expect(audio.pause).toHaveBeenCalled()
    expect(audio.seekTo).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1000)
    expect(audio.playAt).toHaveBeenCalledWith('https://audio.test/1.mp3', 0)
    wrapper.unmount()
  })

  it('navigation starts the counts over', () => {
    const { store, audio, ended, playback, wrapper } = setup(
      verseMode({ repeatMode: 'verse', verseRepeatCount: 2 })
    )
    ended()
    playback.handleVerseSelect(0)
    audio.loadAndPlay.mockClear()
    ended()
    expect(store.currentVerseIndex).toBe(0)
    expect(audio.loadAndPlay).toHaveBeenCalledWith(VERSE_URLS[0])
    wrapper.unmount()
  })
})

describe('usePlayback sleep timer boundaries', () => {
  function sleepTimerMock(endOf) {
    const timer = { endOf: ref(endOf), complete: vi.fn(() => (timer.endOf.value = null)) }
    return timer
  }

  function setup(storeOverrides, endOf) {
    const store = createStoreMock(storeOverrides)
    const audio = createAudioMock({ playing: true })
    const sleepTimer = sleepTimerMock(endOf)
    const { wrapper, playback } = mountPlayback(store, audio, { sleepTimer })
    return { store, audio, sleepTimer, playback, wrapper, ended: audio.onEnded.mock.calls[0][0] }
  }

  const verseMode = {
    playbackMode: 'verse',
    audioUrl: null,
    audioUrls: [
      'https://audio.test/v1.mp3',
      'https://audio.test/v2.mp3',
      'https://audio.test/v3.mp3'
    ]
  }

  it('pauses at the end of the verse and resumes from the next one (verse mode)', () => {
    const { store, audio, sleepTimer, ended, wrapper } = setup(verseMode, 'verse')
    ended()
    expect(audio.pause).toHaveBeenCalled()
    expect(audio.loadAndPlay).not.toHaveBeenCalled()
    expect(sleepTimer.complete).toHaveBeenCalled()
    expect(store.currentVerseIndex).toBe(1)
    wrapper.unmount()
  })

  it('pauses at the end of the verse even while it repeats', () => {
    const { audio, ended, wrapper } = setup({ ...verseMode, repeatMode: 'verse' }, 'verse')
    ended()
    expect(audio.loadAndPlay).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it('pauses at the end of the surah instead of continuing to the next', () => {
    const { store, audio, sleepTimer, ended, wrapper } = setup(verseMode, 'surah')
    ended()
    ended()
    expect(sleepTimer.complete).not.toHaveBeenCalled()
    expect(store.currentVerseIndex).toBe(2)
    ended()
    expect(sleepTimer.complete).toHaveBeenCalled()
    expect(audio.pause).toHaveBeenCalled()
    expect(store.nextSurah).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it('pauses a full-surah file at the verse boundary', async () => {
    const { store, audio, sleepTimer, wrapper } = setup({}, 'verse')
    audio.currentTimeMs.value = 9980
    await nextTick()
    expect(audio.pause).toHaveBeenCalled()
    expect(sleepTimer.complete).toHaveBeenCalled()
    expect(store.currentVerseIndex).toBe(1)
    wrapper.unmount()
  })

  it('pauses at the end of the surah file in full mode', () => {
    const { store, audio, ended, wrapper } = setup({}, 'surah')
    ended()
    expect(audio.pause).toHaveBeenCalled()
    expect(store.nextSurah).not.toHaveBeenCalled()
    wrapper.unmount()
  })
})

describe('usePlayback continuous playback into the next surah', () => {
  let wrapper

  afterEach(() => {
    if (wrapper) {
      wrapper.unmount()
      wrapper = null
    }
    vi.clearAllMocks()
  })

  // The next surah was preloaded into the in-memory cache, so nextSurah()
  // switches surah and audio source synchronously, in the same watcher flush as
  // the resume. The surah and audioUrl watchers used to stop() and load() the
  // element right after loadAndPlay, cancelling it (AbortError).
  function cachedNextSurah(store) {
    return () => {
      store.currentSurahNum += 1
      store.currentVerseIndex = 0
      if (store.playbackMode === 'full') {
        store.audioUrl = `https://audio.test/${store.currentSurahNum}.mp3`
      } else {
        store.audioUrls = [`https://audio.test/${store.currentSurahNum}-1.mp3`]
      }
    }
  }

  it('starts the next full surah and leaves it alone when it loads synchronously', async () => {
    const store = createStoreMock({ currentSurahNum: 112, currentVerseIndex: 2 })
    store.nextSurah = vi.fn(cachedNextSurah(store))
    const audio = createAudioMock({ playing: true })
    const mounted = mountPlayback(store, audio)
    wrapper = mounted.wrapper
    const ended = audio.onEnded.mock.calls[0][0]

    audio.isPlaying.value = false
    ended()
    await nextTick()
    await nextTick()

    expect(store.currentSurahNum).toBe(113)
    expect(audio.loadAndPlay).toHaveBeenCalledTimes(1)
    expect(audio.loadAndPlay).toHaveBeenCalledWith('https://audio.test/113.mp3')
    expect(audio.stop).not.toHaveBeenCalled()
    expect(audio.load).not.toHaveBeenCalled()
  })

  it('starts the next verse-mode surah without stopping it', async () => {
    const store = createStoreMock({
      currentSurahNum: 112,
      currentVerseIndex: 2,
      playbackMode: 'verse',
      audioUrl: null,
      audioUrls: ['https://audio.test/112-1.mp3', 'a', 'b']
    })
    store.nextSurah = vi.fn(cachedNextSurah(store))
    const audio = createAudioMock({ playing: true })
    const mounted = mountPlayback(store, audio)
    wrapper = mounted.wrapper
    const ended = audio.onEnded.mock.calls[0][0]

    audio.isPlaying.value = false
    ended()
    await nextTick()
    await nextTick()

    expect(audio.loadAndPlay).toHaveBeenCalledTimes(1)
    expect(audio.loadAndPlay).toHaveBeenCalledWith('https://audio.test/113-1.mp3')
    expect(audio.stop).not.toHaveBeenCalled()
  })

  it('still stops and reloads on a manual surah change after an auto-advance', async () => {
    const store = createStoreMock({ currentSurahNum: 112, currentVerseIndex: 2 })
    store.nextSurah = vi.fn(cachedNextSurah(store))
    const audio = createAudioMock({ playing: true })
    const mounted = mountPlayback(store, audio)
    wrapper = mounted.wrapper
    const ended = audio.onEnded.mock.calls[0][0]

    audio.isPlaying.value = false
    ended()
    await nextTick()
    await nextTick()

    store.currentSurahNum = 50
    store.audioUrl = 'https://audio.test/50.mp3'
    await nextTick()

    expect(audio.stop).toHaveBeenCalled()
    expect(audio.load).toHaveBeenCalledWith('https://audio.test/50.mp3')
  })
})
