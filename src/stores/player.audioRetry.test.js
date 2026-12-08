import { describe, it, expect, beforeEach, vi } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import { mount } from '@vue/test-utils'
import { i18n } from '../i18n/index.js'
import { usePlayerStore } from './player.js'
import PlayerControls from '../components/PlayerControls.vue'
import { ApiError, getCachedSurah, fetchSurahAudio, fetchVerseAudio } from '../services/api.js'

// Mock only the network calls, so failures surface at once instead of
// after fetchWithRetry's backoff.
vi.mock('../services/api.js', async importOriginal => ({
  ...(await importOriginal()),
  fetchSurahText: vi.fn(async () => ({
    verses: [
      { number: 1, text: 'a b' },
      { number: 2, text: 'c d' }
    ],
    translationVerses: [
      { number: 1, text: 'one' },
      { number: 2, text: 'two' }
    ]
  })),
  fetchSurahAudio: vi.fn(),
  fetchVerseAudio: vi.fn()
}))

const AUDIO_URL = 'https://download.quranicaudio.com/qdc/mock/kids/60.mp3'

function fullAudio() {
  return { audioUrl: AUDIO_URL, duration: 1000, verseTimings: [] }
}

// minshawi-kids has no everyayah folder, so a failed load stays audio-less.
function storeFor(surah) {
  setActivePinia(createPinia())
  const store = usePlayerStore()
  store.currentReciter = 'minshawi-kids'
  store.currentTranslation = 'en.audio-retry-test'
  store.currentSurahNum = surah
  return store
}

async function loadFully(store) {
  await store.loadSurah()
  await vi.waitFor(() => expect(store.audioLoading).toBe(false))
}

beforeEach(() => {
  localStorage.clear()
  vi.mocked(fetchSurahAudio).mockReset()
  vi.mocked(fetchVerseAudio).mockReset()
})

describe('audio load failures', () => {
  it('does not cache an audio-less result caused by a network error', async () => {
    vi.mocked(fetchSurahAudio).mockRejectedValue(new ApiError('network', 'offline'))
    vi.mocked(fetchVerseAudio).mockRejectedValue(new ApiError('network', 'offline'))
    const store = storeFor(60)

    await loadFully(store)

    expect(store.audioUnavailable).toBe(true)
    expect(store.audioErrorKind).toBe('network')
    expect(getCachedSurah(60, store.currentTranslation, store.currentReciter)).toBe(null)

    // The connection is back: loading again asks the API again.
    vi.mocked(fetchSurahAudio).mockResolvedValue(fullAudio())
    await loadFully(store)
    expect(store.audioUnavailable).toBe(false)
    expect(store.audioErrorKind).toBe(null)
    expect(store.audioUrl).toBe(AUDIO_URL)
  })

  it('caches a definitive failure and reloadSurah still retries it', async () => {
    vi.mocked(fetchSurahAudio).mockRejectedValue(new ApiError('not-found', 'gone', 404))
    vi.mocked(fetchVerseAudio).mockRejectedValue(new ApiError('not-found', 'gone', 404))
    const store = storeFor(61)

    await loadFully(store)

    expect(store.audioUnavailable).toBe(true)
    expect(store.audioErrorKind).toBe('unavailable')
    expect(getCachedSurah(61, store.currentTranslation, store.currentReciter)).not.toBe(null)

    vi.mocked(fetchSurahAudio).mockResolvedValue(fullAudio())
    store.currentVerseIndex = 1
    await store.reloadSurah()
    await vi.waitFor(() => expect(store.audioLoading).toBe(false))
    expect(store.canPlayAudio).toBe(true)
    expect(store.currentVerseIndex).toBe(1)
  })
})

describe('audio unavailable banner', () => {
  function mountControls() {
    return mount(PlayerControls, { global: { plugins: [i18n] }, props: {} })
  }

  it('offers Retry after a network failure and reloads the surah', async () => {
    vi.mocked(fetchSurahAudio).mockRejectedValue(new ApiError('network', 'offline'))
    vi.mocked(fetchVerseAudio).mockRejectedValue(new ApiError('network', 'offline'))
    const store = storeFor(62)
    await loadFully(store)
    const wrapper = mountControls()

    const banner = wrapper.find('.audio-unavailable')
    expect(banner.exists()).toBe(true)
    const retry = banner.find('button')
    expect(retry.attributes('aria-label')).toBe('Retry loading audio')

    vi.mocked(fetchSurahAudio).mockResolvedValue(fullAudio())
    await retry.trigger('click')
    await vi.waitFor(() => expect(store.canPlayAudio).toBe(true))
    await wrapper.vm.$nextTick()
    expect(wrapper.find('.audio-unavailable').exists()).toBe(false)
  })

  it('has no Retry when the reciter has no audio for the surah', async () => {
    vi.mocked(fetchSurahAudio).mockRejectedValue(new ApiError('not-found', 'gone', 404))
    vi.mocked(fetchVerseAudio).mockRejectedValue(new ApiError('not-found', 'gone', 404))
    const store = storeFor(64)
    await loadFully(store)
    const banner = mountControls().find('.audio-unavailable')
    expect(banner.exists()).toBe(true)
    expect(banner.find('button').exists()).toBe(false)
  })

  it('stays hidden while audio is still loading', async () => {
    const store = storeFor(63)
    store.verses = [{ number: 1, text: 'a' }]
    store.audioLoading = true
    const wrapper = mountControls()
    expect(wrapper.find('.audio-unavailable').exists()).toBe(false)
  })
})
