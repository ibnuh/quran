import { describe, it, expect, afterEach, vi } from 'vitest'
import {
  downloadManifestUrl,
  manifestAudioUrls,
  saveDownloadedAudio,
  saveDownloadManifest,
  readDownloadManifest,
  deleteDownload,
  requestPersistentStorage
} from './offlineDownloads.js'
import { AUDIO_DOWNLOAD_CACHE_NAME } from '../config.js'
import { createFakeCacheStorage } from '../test-utils/fakeCacheStorage.js'

const VERSE_URLS = [
  'https://cdn.islamic.network/quran/audio/128/ar.alafasy/1.mp3',
  'https://cdn.islamic.network/quran/audio/128/ar.alafasy/2.mp3'
]

describe('offline downloads cache', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('lists only allowlisted audio URLs from a manifest', () => {
    expect(manifestAudioUrls(null)).toEqual([])
    expect(
      manifestAudioUrls({
        playbackMode: 'full',
        audioUrl: 'https://download.quranicaudio.com/quran/mock/036.mp3'
      })
    ).toEqual(['https://download.quranicaudio.com/quran/mock/036.mp3'])
    expect(
      manifestAudioUrls({
        playbackMode: 'verse',
        audioUrls: [...VERSE_URLS, 'https://evil.example.com/x.mp3']
      })
    ).toEqual(VERSE_URLS)
  })

  it('round-trips a manifest and deletes it with its audio files', async () => {
    const fake = createFakeCacheStorage()
    vi.stubGlobal('caches', fake)
    const manifest = { translation: 'en.sahih', playbackMode: 'verse', audioUrls: VERSE_URLS }
    for (const url of VERSE_URLS) {
      expect(await saveDownloadedAudio(url, new Response('mp3'))).toBe(true)
    }
    await saveDownloadManifest('alafasy', 1, manifest)
    // An unrelated download must survive the delete.
    await saveDownloadManifest('alafasy', 2, { playbackMode: 'verse', audioUrls: [] })

    expect(await readDownloadManifest('alafasy', 1)).toEqual(manifest)
    expect(fake.urls(AUDIO_DOWNLOAD_CACHE_NAME)).toHaveLength(4)

    await deleteDownload('alafasy', 1)
    expect(await readDownloadManifest('alafasy', 1)).toBe(null)
    expect(fake.urls(AUDIO_DOWNLOAD_CACHE_NAME)).toEqual([downloadManifestUrl('alafasy', 2)])
  })

  it('degrades quietly without the Cache API', async () => {
    vi.stubGlobal('caches', undefined)
    expect(await saveDownloadedAudio(VERSE_URLS[0], new Response('x'))).toBe(false)
    expect(await saveDownloadManifest('alafasy', 1, {})).toBe(false)
    expect(await readDownloadManifest('alafasy', 1)).toBe(null)
    await expect(deleteDownload('alafasy', 1)).resolves.toBeUndefined()
  })

  it('requests persistent storage when supported and ignores failures', async () => {
    const persist = vi.fn(async () => true)
    vi.stubGlobal('navigator', { storage: { persist } })
    expect(await requestPersistentStorage()).toBe(true)
    expect(persist).toHaveBeenCalledOnce()

    vi.stubGlobal('navigator', {
      storage: {
        persist: async () => {
          throw new Error('denied')
        }
      }
    })
    expect(await requestPersistentStorage()).toBe(false)
    vi.stubGlobal('navigator', {})
    expect(await requestPersistentStorage()).toBe(false)
  })
})
