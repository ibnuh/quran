import { describe, it, expect, afterEach, vi } from 'vitest'
import { defineComponent, reactive, ref } from 'vue'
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

function mountPlayback(store, audio) {
  let playback = null
  const Comp = defineComponent({
    setup() {
      playback = usePlayback(store, audio)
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
  const fallbackUrls = [
    'https://fb.test/001001.mp3',
    'https://fb.test/001002.mp3',
    'https://fb.test/001003.mp3'
  ]

  function setup(storeOverrides = {}) {
    const store = createStoreMock({
      useEveryAyahAudio: vi.fn(function () {
        if (this.usingFallbackAudio) {
          return false
        }
        this.usingFallbackAudio = true
        this.playbackMode = 'verse'
        this.audioUrl = null
        this.audioUrls = fallbackUrls
        return true
      }),
      usingFallbackAudio: false,
      ...storeOverrides
    })
    const audio = createAudioMock()
    let handler = null
    audio.onSourceFailed = vi.fn(cb => {
      handler = cb
    })
    ;({ wrapper } = mountPlayback(store, audio))
    return { store, audio, fail: (url, opts) => handler(url, opts) }
  }

  afterEach(() => {
    if (wrapper) {
      wrapper.unmount()
      wrapper = null
    }
    vi.unstubAllGlobals()
    vi.clearAllMocks()
  })

  it('switches a failing full-surah source to per-verse audio at the current verse', () => {
    const { store, audio, fail } = setup({ currentVerseIndex: 1 })
    expect(fail('https://audio.test/1.mp3', { wantsPlayback: true })).toBe(true)
    expect(store.playbackMode).toBe('verse')
    expect(audio.loadAndPlay).toHaveBeenCalledWith(fallbackUrls[1])
  })

  it('switches without playing when the source was only preloading', () => {
    const { store, audio, fail } = setup()
    expect(fail('https://audio.test/1.mp3', { wantsPlayback: false })).toBe(true)
    expect(store.playbackMode).toBe('verse')
    expect(audio.loadAndPlay).not.toHaveBeenCalled()
  })

  it('falls back only once per load, so two dead sources cannot loop', () => {
    const { store, audio, fail } = setup()
    expect(fail('https://audio.test/1.mp3')).toBe(true)
    expect(fail(fallbackUrls[0])).toBe(false)
    expect(store.useEveryAyahAudio).toHaveBeenCalledTimes(2)
    expect(audio.loadAndPlay).toHaveBeenCalledTimes(1)
  })

  it('ignores failures of a stale source', () => {
    const { store, fail } = setup()
    expect(fail('https://audio.test/other.mp3')).toBe(false)
    expect(store.useEveryAyahAudio).not.toHaveBeenCalled()
  })

  it('does not fall back while offline', () => {
    vi.stubGlobal('navigator', { onLine: false })
    const { store, fail } = setup()
    expect(fail('https://audio.test/1.mp3')).toBe(false)
    expect(store.useEveryAyahAudio).not.toHaveBeenCalled()
  })
})
