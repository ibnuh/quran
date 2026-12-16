// The user's library: bookmarks, recently opened surahs, and offline
// downloads (their manifests, cached audio files and reconciliation). The
// lists themselves are persisted preferences (settingsSchema.js).

import { getCachedSurah, forgetCachedSurah } from '../../services/api.js'
import { downloadableVerseUrls } from '../../services/audioSources.js'
import {
  saveDownloadedAudio,
  saveDownloadManifest,
  readDownloadManifest,
  deleteDownload,
  deleteDownloadedAudio,
  isDownloadComplete,
  manifestAudioUrls,
  requestPersistentStorage
} from '../../utils/offlineDownloads.js'
import { MAX_NOTE_LENGTH } from '../../utils/bookmarks.js'
import { AUDIO_RUNTIME_CACHE_NAMES, filterAllowedAudioUrls } from '../../config.js'
import SURAHS from '../../data/surahs.js'

let downloadAbortController = null

// Evict the given MP3 URLs from every runtime audio cache so removing a
// download actually frees storage instead of only forgetting the prefs entry.
async function deleteUrlsFromAudioCaches(urls) {
  if (typeof caches === 'undefined' || !urls.length) {
    return
  }
  for (const cacheName of AUDIO_RUNTIME_CACHE_NAMES) {
    try {
      const cache = await caches.open(cacheName)
      for (const url of urls) {
        // ignoreVary: Workbox may store responses with Vary headers that
        // would otherwise prevent an exact-URL match from deleting.
        await cache.delete(url, { ignoreVary: true })
      }
    } catch {
      // Cache delete is best-effort (private mode, missing Cache API).
    }
  }
}

export const libraryState = () => ({
  downloadingSurah: null,
  // { current, total } file counts while a download is in flight, else null.
  downloadProgress: null,
  downloadError: false
})

export const libraryGetters = {
  isCurrentBookmarked: state =>
    state.bookmarks.some(
      b => b.surahNum === state.currentSurahNum && b.verseIndex === state.currentVerseIndex
    ),

  isCurrentDownloaded: state =>
    state.downloadedSurahs.some(
      d => d.reciter === state.currentReciter && d.surah === state.currentSurahNum
    ),

  // Name of the surah being downloaded, so the UI stays accurate even when
  // the user navigates to another surah while a download is in flight.
  downloadingSurahName: state => {
    const surah = SURAHS.find(s => s.number === state.downloadingSurah)
    return surah ? surah.englishName : ''
  }
}

export const libraryActions = {
  toggleBookmark() {
    const verse = this.currentVerse
    const translation = this.currentTranslationVerse
    if (!verse) {
      return
    }
    const existing = this.bookmarks.findIndex(
      b => b.surahNum === this.currentSurahNum && b.verseIndex === this.currentVerseIndex
    )
    if (existing >= 0) {
      this.bookmarks.splice(existing, 1)
    } else {
      this.bookmarks.push({
        surahNum: this.currentSurahNum,
        verseIndex: this.currentVerseIndex,
        surahName: this.currentSurah?.englishName || '',
        surahArabicName: this.currentSurah?.name || '',
        verseNumber: verse.number,
        verseText: verse.text,
        translationText: translation?.text || '',
        // Lets the bookmarks panel declare the snippet's language for screen readers.
        translationLang: translation?.text ? this.currentTranslationLang : undefined,
        timestamp: Date.now()
      })
    }
    this.savePreferences()
  },

  removeBookmark(index) {
    if (index >= 0 && index < this.bookmarks.length) {
      this.bookmarks.splice(index, 1)
      this.savePreferences()
    }
  },

  setBookmarkNote(index, note) {
    const bookmark = this.bookmarks[index]
    if (!bookmark) {
      return
    }
    const text = typeof note === 'string' ? note.slice(0, MAX_NOTE_LENGTH).trim() : ''
    if (text) {
      bookmark.note = text
    } else {
      delete bookmark.note
    }
    this.savePreferences()
  },

  addRecentSurah(num) {
    this.recentSurahs = this.recentSurahs.filter(n => n !== num)
    this.recentSurahs.unshift(num)
    if (this.recentSurahs.length > 10) {
      this.recentSurahs.pop()
    }
    this.savePreferences()
  },

  // Save the current surah for offline use: each audio file once in the
  // download cache (no expiry; the service worker serves it first), plus a
  // manifest with the text and timing data. Uses CORS so failures are real.
  async downloadCurrentSurah() {
    const num = this.currentSurahNum
    // Capture the reciter now: the loaded audio URLs belong to it, and the
    // user could switch reciters while the downloads are in flight.
    const reciter = this.currentReciter
    if (this.downloadingSurah !== null || this.audioLoading) {
      return
    }
    this.downloadingSurah = num
    this.downloadError = false
    downloadAbortController = new AbortController()
    const signal = downloadAbortController.signal
    // Files written so far; a partial download has no manifest, so nothing
    // could find them later in the no-expiry cache.
    const saved = []
    try {
      const full = this.playbackMode === 'full'
      const loadedUrls = filterAllowedAudioUrls(
        full ? (this.audioUrl ? [this.audioUrl] : []) : this.audioUrls
      )
      // Per-verse audio from cdn.islamic.network cannot be read by fetch()
      // (no CORS header), so its everyayah.com copies are downloaded instead.
      const urls = full
        ? loadedUrls
        : filterAllowedAudioUrls(
            downloadableVerseUrls(this.currentReciterData, num, loadedUrls, this.verses.length)
          )
      if (!urls.length) {
        throw new Error('No downloadable audio URLs')
      }
      void requestPersistentStorage()
      // Snapshot now: the user may navigate away while files download.
      const manifest = JSON.parse(
        JSON.stringify({
          translation: this.currentTranslation,
          verses: this.verses,
          translationVerses: this.translationVerses,
          playbackMode: this.playbackMode,
          audioUrl: full ? urls[0] : null,
          audioDurationMs: this.audioDurationMs,
          verseTimings: this.verseTimings,
          audioUrls: full ? [] : urls
        })
      )
      this.downloadProgress = { current: 0, total: urls.length }
      for (const url of urls) {
        // no-store tells the service worker to keep this out of the runtime cache.
        const res = await fetch(url, { signal, cache: 'no-store' })
        if (!res.ok) {
          throw new Error(`Download failed (HTTP ${res.status})`)
        }
        if (await saveDownloadedAudio(url, res)) {
          saved.push(url)
        } else {
          // No Cache API: still consume the body so the fetch completes.
          await res.arrayBuffer()
        }
        this.downloadProgress = { current: this.downloadProgress.current + 1, total: urls.length }
      }
      await saveDownloadManifest(reciter, num, manifest)
      // Streaming may have cached these too; the download cache now owns them.
      await deleteUrlsFromAudioCaches([...new Set([...loadedUrls, ...urls])])
      // The download stored other URLs than the ones streaming: play the
      // stored ones from now on, so the surah also plays offline without a
      // reload, and drop the in-memory surah cache so a later load reads the
      // manifest instead of the streamed URLs.
      if (urls.some((url, i) => url !== loadedUrls[i])) {
        forgetCachedSurah(num, manifest.translation, reciter)
        if (
          this.currentSurahNum === num &&
          this.currentReciter === reciter &&
          this.playbackMode === 'verse' &&
          this.audioUrls.length === loadedUrls.length &&
          this.audioUrls.every((url, i) => url === loadedUrls[i])
        ) {
          this.audioUrls = urls
        }
      }
      if (!this.downloadedSurahs.some(d => d.reciter === reciter && d.surah === num)) {
        this.downloadedSurahs.push({ reciter, surah: num })
      }
      this.savePreferences()
    } catch (err) {
      // A cancel surfaces as AbortError; only real failures show the error state.
      if (err?.name !== 'AbortError') {
        this.downloadError = true
      }
      await deleteDownloadedAudio(saved)
    } finally {
      this.downloadingSurah = null
      this.downloadProgress = null
      downloadAbortController = null
    }
  },

  // Drop downloads whose files are no longer cached (cleared site data, or
  // downloads made before the download cache existed, whose files lived in
  // the runtime caches that an app update purges). Unverifiable entries stay.
  async reconcileDownloads() {
    const entries = [...this.downloadedSurahs]
    const missing = []
    for (const entry of entries) {
      if (this.downloadingSurah === entry.surah) {
        continue
      }
      if ((await isDownloadComplete(entry.reciter, entry.surah)) === false) {
        missing.push(entry)
      }
    }
    if (!missing.length) {
      return
    }
    this.downloadedSurahs = this.downloadedSurahs.filter(d => !missing.includes(d))
    this.savePreferences()
  },

  // Cancel an in-flight offline download. Files fetched so far are deleted
  // and the surah is not marked downloaded, so the user can retry later.
  cancelDownload() {
    if (downloadAbortController) {
      downloadAbortController.abort()
    }
  },

  async removeDownload(num) {
    const reciter = this.currentReciter
    this.downloadedSurahs = this.downloadedSurahs.filter(
      d => !(d.reciter === reciter && d.surah === num)
    )
    this.savePreferences()
    // Collect the MP3 URLs this download owns: from its manifest, plus live
    // state when the removed surah is the loaded one and the in-memory surah
    // cache (downloads made before the download cache existed). URLs are
    // reciter-specific, so entries for other reciters are untouched.
    const manifest = await readDownloadManifest(reciter, num)
    await deleteDownload(reciter, num)
    const urls = new Set(manifestAudioUrls(manifest))
    if (this.currentSurahNum === num) {
      if (this.audioUrl) {
        urls.add(this.audioUrl)
      }
      for (const url of this.audioUrls) {
        urls.add(url)
      }
    }
    const cached = getCachedSurah(num, this.currentTranslation, reciter)
    if (cached) {
      if (cached.audioUrl) {
        urls.add(cached.audioUrl)
      }
      for (const url of cached.audioUrls || []) {
        urls.add(url)
      }
    }
    await deleteUrlsFromAudioCaches(filterAllowedAudioUrls([...urls]))
  }
}
