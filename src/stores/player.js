import { defineStore } from 'pinia'
import {
  fetchSurahText,
  fetchSurahTextQuranCom,
  fetchMp3QuranAudio,
  fetchSurahTajweed,
  fetchSurahQcf,
  fetchTranslations,
  getCachedSurah,
  cacheSurah,
  forgetCachedSurah
} from '../services/api.js'
import {
  resolveAudioSource,
  isTransientAudioError,
  audioSourceForUrl,
  remainingFallbackSources
} from '../services/audioSources.js'
import { parseTajweed } from '../utils/arabicText.js'
import { buildEveryAyahUrls } from '../utils/everyAyah.js'
import {
  saveDownloadedAudio,
  saveDownloadManifest,
  readDownloadManifest,
  deleteDownload,
  deleteDownloadedAudio,
  isDownloadComplete,
  manifestAudioUrls,
  requestPersistentStorage
} from '../utils/offlineDownloads.js'
import { resolveTranslationSource } from '../utils/translationText.js'
import { ensureQcfPageFont } from '../utils/qcfFonts.js'
import { t } from '../i18n/index.js'
import { MAX_NOTE_LENGTH } from '../utils/backup.js'
import { isRepeatCount, prefDefaults } from './player/settingsSchema.js'
import { preferencesActions, preferencesState } from './player/preferences.js'
import { settingsActions, settingsGetters } from './player/settings.js'
import {
  REPEAT_GAP_OPTIONS,
  AUDIO_RUNTIME_CACHE_NAMES,
  isAllowedAudioUrl,
  filterAllowedAudioUrls
} from '../config.js'
import SURAHS from '../data/surahs.js'
import RECITERS from '../data/reciters.js'
import { getTranslationLanguage } from '../data/translations.js'
import JUZS, { getJuzForVerse } from '../data/juzs.js'

// Map a thrown ApiError to a user-facing, actionable message.
function errorMessageFor(err, { isAudio = false } = {}) {
  const kind = err?.kind
  if (kind === 'not-found') {
    return isAudio ? t('errors.notFoundAudio') : t('errors.notFoundText')
  }
  if (kind === 'network') {
    return t('errors.network')
  }
  if (kind === 'invalid' || kind === 'http') {
    return isAudio ? t('errors.invalidAudio') : t('errors.invalidText')
  }
  return t('errors.generic')
}

function sanitizeAudioUrl(url) {
  return isAllowedAudioUrl(url) ? url : null
}

function sanitizeAudioUrls(urls) {
  return filterAllowedAudioUrls(urls)
}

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

// Apply a resolveAudioSource result to the store; anything not playable and
// allowlisted marks audio unavailable.
function applyAudioResult(store, audioResult) {
  const safeUrl = sanitizeAudioUrl(audioResult?.audioUrl)
  const safeUrls = sanitizeAudioUrls(audioResult?.audioUrls)
  const playable =
    audioResult &&
    (audioResult.mode === 'full' ? !!safeUrl : audioResult.mode === 'verse' && !!safeUrls.length)
  if (!playable) {
    store.playbackMode = null
    store.audioUrl = null
    store.audioDurationMs = 0
    store.verseTimings = []
    store.audioUrls = []
    store.audioUnavailable = true
    return
  }
  store.playbackMode = audioResult.mode
  store.audioUrl = safeUrl
  store.audioDurationMs = Number(audioResult.audioDurationMs) || 0
  store.verseTimings = audioResult.verseTimings || []
  store.audioUrls = safeUrls
  store.audioUnavailable = false
}

let loadAbortController = null
// Bumped on every loadSurah, so an async source switch can tell that the
// surah, reciter, or translation changed while it was fetching.
let audioLoadGen = 0
let downloadAbortController = null

export const usePlayerStore = defineStore('player', {
  state: () => ({
    // Every persisted preference, with its default (see settingsSchema.js).
    ...prefDefaults(),
    ...preferencesState(),
    verses: [],
    translationVerses: [],
    extraTranslationVerses: [], // [{ id, name, verses }]
    // Full surah audio (qurancdn.com)
    playbackMode: null, // 'full' | 'verse'
    audioUrl: null,
    audioDurationMs: 0,
    verseTimings: [],
    // Per-verse audio (alquran.cloud, or the everyayah.com fallback)
    audioUrls: [],
    // Fallback sources (services/audioSources.js) this surah load has already
    // switched to. Each is tried at most once per load so dead sources cannot
    // loop; a new load starts over from the preferred source.
    audioFallbacksTried: [],
    // True while a runtime switch is fetching the next source's data.
    audioFallbackPending: false,
    currentWordIndex: -1,
    // Soft audio failure: text loaded but playback is unavailable for this surah/reciter.
    audioUnavailable: false,
    // Why the last audio load failed: 'network' (worth retrying), 'unavailable'
    // (no source for this surah/reciter), or null.
    audioErrorKind: null,
    tajweedVerses: [],
    qcfVerses: [],
    isLoading: false,
    // True while loadSurah has shown the text but is still resolving audio.
    audioLoading: false,
    error: null,
    errorKind: null, // 'text' | 'audio' | null
    downloadingSurah: null,
    // { current, total } file counts while a download is in flight, else null.
    downloadProgress: null,
    downloadError: false
  }),

  getters: {
    ...settingsGetters,
    currentSurah: state => SURAHS.find(s => s.number === state.currentSurahNum),
    currentReciterData: state => RECITERS.find(r => r.id === state.currentReciter),
    currentVerse: state => state.verses[state.currentVerseIndex] || null,
    currentTranslationVerse: state => state.translationVerses[state.currentVerseIndex] || null,
    // Language of the primary translation, for the `lang` attribute on its text.
    currentTranslationLang: state => getTranslationLanguage(state.currentTranslation),
    currentExtraTranslations: state =>
      state.extraTranslationVerses
        .map(t => ({
          name: t.name,
          lang: getTranslationLanguage(t.id),
          text: t.verses[state.currentVerseIndex]?.text || ''
        }))
        .filter(t => t.text),
    totalVerses: state => state.verses.length,
    showBismillah: state =>
      state.currentSurahNum !== 1 && state.currentSurahNum !== 9 && state.currentVerseIndex === 0,
    canPrevVerse: state => state.currentVerseIndex > 0,
    canNextVerse: state => state.currentVerseIndex < state.verses.length - 1,
    canPrevSurah: state => state.currentSurahNum > 1,
    canNextSurah: state => state.currentSurahNum < 114,
    currentTajweedSegments: state => {
      const raw = state.tajweedVerses[state.currentVerseIndex]
      return raw ? parseTajweed(raw) : []
    },
    currentQcfWords: state => state.qcfVerses[state.currentVerseIndex] || [],
    currentJuz: state => {
      const verse = state.verses[state.currentVerseIndex]
      if (!verse) {
        return 1
      }
      return getJuzForVerse(state.currentSurahNum, verse.number)
    },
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
    },
    // Which source the loaded audio comes from ('qurancdn', 'mp3quran',
    // 'alquran-cloud', 'everyayah'), or null when nothing is loaded.
    audioSource: state =>
      audioSourceForUrl(state.playbackMode === 'full' ? state.audioUrl : state.audioUrls[0]),
    // True when the current surah has a playable, allowlisted audio source.
    canPlayAudio: state =>
      !state.audioUnavailable &&
      !!state.playbackMode &&
      (state.playbackMode === 'full' ? !!state.audioUrl : state.audioUrls.length > 0)
  },

  actions: {
    ...preferencesActions,
    ...settingsActions,
    // everyayah.com per-verse URLs for the loaded surah, or [] when the reciter
    // has no everyayah folder or the text is not loaded yet.
    everyAyahUrls() {
      return sanitizeAudioUrls(
        buildEveryAyahUrls(
          this.currentReciterData?.everyAyah,
          this.currentSurahNum,
          this.verses.length
        )
      )
    },

    // Switch the loaded surah to everyayah per-verse audio. Returns false when
    // there is no fallback or this load already uses it. Not persisted: the next
    // load of the surah tries the primary source again.
    useEveryAyahAudio() {
      if (this.audioFallbacksTried.includes('everyayah')) {
        return false
      }
      const urls = this.everyAyahUrls()
      if (!urls.length) {
        return false
      }
      if (this.playbackMode === 'verse' && this.audioUrls[0] === urls[0]) {
        return false
      }
      this.audioFallbacksTried.push('everyayah')
      this.playbackMode = 'verse'
      this.audioUrl = null
      this.audioDurationMs = 0
      this.verseTimings = []
      this.audioUrls = urls
      this.currentWordIndex = -1
      this.audioUnavailable = false
      return true
    },

    // The source a runtime failure of the current one would switch to, or
    // null when none is left for this load.
    nextAudioFallback() {
      return (
        remainingFallbackSources(this.audioSource, this.audioFallbacksTried).find(source =>
          source === 'mp3quran'
            ? !!this.currentReciterData?.mp3quran
            : this.everyAyahUrls().length > 0
        ) || null
      )
    },

    // Switch the loaded surah to the next fallback source after the current
    // one (mp3quran full surah, then everyayah per verse), skipping any that
    // fail to load. Resolves true once switched. everyayah applies
    // synchronously; mp3quran fetches its timings first, and the switch is
    // dropped if a new load started or the audio changed meanwhile. Not
    // persisted: the next load of the surah tries the preferred source again.
    async switchToFallbackAudio() {
      if (this.audioFallbackPending) {
        return false
      }
      const gen = audioLoadGen
      const signal = loadAbortController?.signal
      const surah = this.currentSurahNum
      const reciter = this.currentReciterData
      for (;;) {
        const source = this.nextAudioFallback()
        if (!source) {
          return false
        }
        if (source === 'everyayah') {
          return this.useEveryAyahAudio()
        }
        // Claim the tier before awaiting so a repeat failure cannot start it twice.
        this.audioFallbacksTried.push(source)
        const before = this.audioSource
        let data = null
        this.audioFallbackPending = true
        try {
          data = await fetchMp3QuranAudio(reciter, surah, signal)
        } catch {
          // Unavailable for this surah; try the next source.
        } finally {
          if (gen === audioLoadGen) {
            this.audioFallbackPending = false
          }
        }
        if (gen !== audioLoadGen || signal?.aborted || this.audioSource !== before) {
          return false
        }
        const audioUrl = sanitizeAudioUrl(data?.audioUrl)
        if (!audioUrl) {
          continue
        }
        this.playbackMode = 'full'
        this.audioUrl = audioUrl
        this.audioDurationMs = Number(data.duration) || 0
        this.verseTimings = data.verseTimings
        this.audioUrls = []
        this.currentWordIndex = -1
        this.audioUnavailable = false
        return true
      }
    },

    async loadSurah() {
      // Abort any in-flight load
      if (loadAbortController) {
        loadAbortController.abort()
      }
      loadAbortController = new AbortController()
      const signal = loadAbortController.signal
      audioLoadGen += 1

      this.isLoading = true
      this.audioLoading = false
      this.error = null
      this.errorKind = null
      this.audioUnavailable = false
      this.audioErrorKind = null
      this.audioFallbacksTried = []
      this.audioFallbackPending = false
      this.audioDurationMs = 0
      // Tajweed text, QCF glyphs, and extra translations are surah-specific; reload.
      this.tajweedVerses = []
      this.qcfVerses = []
      this.extraTranslationVerses = []

      const reciter = this.currentReciterData

      // Check cache first
      const cached = getCachedSurah(
        this.currentSurahNum,
        this.currentTranslation,
        this.currentReciter
      )
      if (cached) {
        this.verses = cached.verses
        this.translationVerses = cached.translationVerses
        this.playbackMode = cached.playbackMode
        this.audioUrl = sanitizeAudioUrl(cached.audioUrl)
        this.audioDurationMs =
          Number(cached.audioDurationMs) ||
          Number(cached.verseTimings?.[cached.verseTimings.length - 1]?.timestampTo) ||
          0
        this.verseTimings = cached.verseTimings
        this.audioUrls = sanitizeAudioUrls(cached.audioUrls)
        if (cached.playbackMode === 'full' && !this.audioUrl) {
          this.playbackMode = null
        } else if (cached.playbackMode === 'verse' && !this.audioUrls.length) {
          this.playbackMode = null
        }
        this.audioUnavailable = !this.playbackMode
        if (this.audioUnavailable) {
          this.useEveryAyahAudio()
        }
        if (this.currentVerseIndex >= this.verses.length) {
          this.currentVerseIndex = 0
        }
        this.computeWordCounts()
        this.isLoading = false
        if (this.tajweed) {
          void this.loadTajweed()
        }
        if (this.mushafMode) {
          void this.loadQcf()
        }
        if (this.extraTranslations.length) {
          void this.loadExtraTranslations()
        }
        return
      }

      try {
        // An explicit download carries its own audio, timings, and (for the
        // translation it was saved with) text, so it opens without the network.
        const offline = this.isCurrentDownloaded
          ? await readDownloadManifest(this.currentReciter, this.currentSurahNum)
          : null
        if (signal.aborted) {
          return
        }
        const offlineText =
          offline?.translation === this.currentTranslation && offline.verses?.length
            ? { verses: offline.verses, translationVerses: offline.translationVerses }
            : null

        const source = resolveTranslationSource(this.currentTranslation)
        // Text and audio load in parallel. Both settle to result objects so a
        // rejection never goes unhandled when the other side returns first.
        const textSettled = (
          offlineText
            ? Promise.resolve(offlineText)
            : source.kind === 'qurancom'
              ? fetchSurahTextQuranCom(this.currentSurahNum, source.editionId, signal)
              : fetchSurahText(this.currentSurahNum, source.editionId, signal)
        ).then(
          data => ({ data }),
          error => ({ error })
        )
        const audioSettled = (
          manifestAudioUrls(offline).length
            ? Promise.resolve({
                result: {
                  mode: offline.playbackMode,
                  audioUrl: offline.audioUrl,
                  audioDurationMs: offline.audioDurationMs,
                  verseTimings: offline.verseTimings || [],
                  audioUrls: offline.audioUrls || []
                },
                error: null
              })
            : resolveAudioSource(reciter, this.currentSurahNum, signal)
        ).catch(error => ({ result: null, error }))

        const { data: textData, error: textError } = await textSettled

        if (signal.aborted) {
          return
        }

        // Text is required; audio is optional so pure reading still works offline-ish.
        if (textError) {
          this.error = errorMessageFor(textError, { isAudio: false })
          this.errorKind = 'text'
          return
        }

        // Show the verses now; audio (which can take much longer when a CDN
        // hangs) fills in when it resolves. Clear the previous surah's audio
        // so it is never playable against the new text meanwhile.
        this.verses = textData.verses
        this.translationVerses = textData.translationVerses
        this.playbackMode = null
        this.audioUrl = null
        this.audioDurationMs = 0
        this.verseTimings = []
        this.audioUrls = []
        this.audioLoading = true
        if (this.currentVerseIndex >= this.verses.length) {
          this.currentVerseIndex = 0
        }
        this.computeWordCounts()
        this.isLoading = false

        if (this.tajweed) {
          void this.loadTajweed()
        }
        if (this.mushafMode) {
          void this.loadQcf()
        }
        if (this.extraTranslations.length) {
          void this.loadExtraTranslations()
        }

        void this.finishAudioLoad(audioSettled, textData, signal)
      } catch (err) {
        if (err.name === 'AbortError') {
          return
        }
        this.error = errorMessageFor(err)
        this.errorKind = 'text'
      } finally {
        if (!signal.aborted) {
          this.isLoading = false
        }
      }
    },

    // Second half of loadSurah: apply the audio once it resolves.
    async finishAudioLoad(audioSettled, textData, signal) {
      const { result: audioResult, error: audioError } = await audioSettled
      if (signal.aborted) {
        return
      }
      this.audioLoading = false
      applyAudioResult(this, audioResult)
      const transientFailure = !audioResult && isTransientAudioError(audioError)
      if (this.audioUnavailable) {
        this.audioErrorKind = transientFailure ? 'network' : 'unavailable'
      }

      // Every API failed (or the reciter has none): use everyayah directly.
      if (this.audioUnavailable) {
        this.useEveryAyahAudio()
      }

      // A network failure must not stick for the session: leave it uncached so
      // the next load (Retry, coming back online, re-entry) asks again.
      if (transientFailure) {
        return
      }
      // Cache the result (including text-only loads so re-entry stays instant).
      cacheSurah(this.currentSurahNum, this.currentTranslation, this.currentReciter, {
        verses: textData.verses,
        translationVerses: textData.translationVerses,
        playbackMode: this.playbackMode,
        audioUrl: this.audioUrl,
        audioDurationMs: this.audioDurationMs,
        verseTimings: this.verseTimings,
        audioUrls: this.audioUrls
      })
    },

    // Reload the current surah, bypassing the in-memory cache, e.g. to retry
    // audio that failed to load. Keeps the reading position.
    reloadSurah() {
      forgetCachedSurah(this.currentSurahNum, this.currentTranslation, this.currentReciter)
      return this.loadSurah()
    },

    // Preload next surah data into cache (no UI state change)
    async preloadNextSurah() {
      if (!this.canNextSurah) {
        return
      }
      const nextNum = this.currentSurahNum + 1
      const reciter = this.currentReciterData
      if (!reciter) {
        return
      }

      const cached = getCachedSurah(nextNum, this.currentTranslation, this.currentReciter)
      if (cached) {
        return
      }

      try {
        const source = resolveTranslationSource(this.currentTranslation)
        // Same source order as loadSurah, so the cached entry matches what a
        // fresh load would pick.
        const [textData, { result }] = await Promise.all([
          source.kind === 'qurancom'
            ? fetchSurahTextQuranCom(nextNum, source.editionId)
            : fetchSurahText(nextNum, source.editionId),
          resolveAudioSource(reciter, nextNum)
        ])
        const safeUrl = sanitizeAudioUrl(result?.audioUrl)
        const safeUrls = sanitizeAudioUrls(result?.audioUrls)
        if (!result || (result.mode === 'full' ? !safeUrl : !safeUrls.length)) {
          return
        }
        const audioResult = {
          playbackMode: result.mode,
          audioUrl: result.mode === 'full' ? safeUrl : null,
          audioDurationMs: result.audioDurationMs,
          verseTimings: result.verseTimings,
          audioUrls: result.mode === 'full' ? [] : safeUrls
        }

        cacheSurah(nextNum, this.currentTranslation, this.currentReciter, {
          verses: textData.verses,
          translationVerses: textData.translationVerses,
          ...audioResult
        })
      } catch {
        // Preload failure is silent
      }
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
        const rawUrls =
          this.playbackMode === 'full' ? (this.audioUrl ? [this.audioUrl] : []) : this.audioUrls
        const urls = sanitizeAudioUrls(rawUrls)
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
            audioUrl: this.playbackMode === 'full' ? urls[0] : null,
            audioDurationMs: this.audioDurationMs,
            verseTimings: this.verseTimings,
            audioUrls: this.playbackMode === 'full' ? [] : urls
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
        await deleteUrlsFromAudioCaches(urls)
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
    },

    getVerseIndexAtTime(timeMs) {
      const timings = this.verseTimings
      if (timings.length === 0) {
        return 0
      }
      let lo = 0,
        hi = timings.length - 1
      while (lo <= hi) {
        const mid = (lo + hi) >> 1
        if (timings[mid].timestampFrom <= timeMs) {
          lo = mid + 1
        } else {
          hi = mid - 1
        }
      }
      return Math.max(0, hi)
    },

    // Pre-compute word counts per verse (call after loading verses)
    computeWordCounts() {
      // Count real words only (standalone waqf marks U+06D6..U+06ED are not words),
      // matching the token splitter in utils/arabicText.js so highlight indices align.
      this._wordCounts = this.verses.map(
        v => v.text.split(/\s+/).filter(w => w && !/^[\u06D6-\u06ED]+$/.test(w)).length - 1
      )
    },

    getWordIndexAtTime(timeMs, verseIndex) {
      const timing = this.verseTimings[verseIndex]
      if (!timing || !timing.segments || timing.segments.length === 0) {
        return -1
      }
      const maxWordIndex = this._wordCounts?.[verseIndex] ?? -1
      if (maxWordIndex < 0) {
        return -1
      }
      const segs = timing.segments
      let lo = 0
      let hi = segs.length - 1
      let best = -1
      while (lo <= hi) {
        const mid = (lo + hi) >> 1
        if (segs[mid].from <= timeMs) {
          best = mid
          lo = mid + 1
        } else {
          hi = mid - 1
        }
      }
      if (best < 0) {
        return -1
      }
      return Math.min(segs[best].wordIndex, maxWordIndex)
    },

    setVerse(index) {
      if (index >= 0 && index < this.verses.length) {
        this.currentVerseIndex = index
        this.currentWordIndex = -1
        this.savePreferences()
      }
    },

    nextVerse() {
      if (this.canNextVerse) {
        this.currentVerseIndex++
        this.currentWordIndex = -1
        this.savePreferences()
      }
    },

    prevVerse() {
      if (this.canPrevVerse) {
        this.currentVerseIndex--
        this.currentWordIndex = -1
        this.savePreferences()
      }
    },

    async loadTajweed() {
      if (!this.tajweed) {
        return
      }
      const surah = this.currentSurahNum
      try {
        const data = await fetchSurahTajweed(surah)
        // Ignore if the surah changed while fetching.
        if (this.currentSurahNum === surah) {
          this.tajweedVerses = data.tajweedVerses
        }
      } catch {
        this.tajweedVerses = []
      }
    },

    setTajweed(value) {
      this.tajweed = !!value
      this.savePreferences()
      if (this.tajweed && this.tajweedVerses.length === 0) {
        void this.loadTajweed()
      }
    },

    async loadQcf() {
      if (!this.mushafMode) {
        return
      }
      const surah = this.currentSurahNum
      try {
        const data = await fetchSurahQcf(surah)
        if (this.currentSurahNum !== surah) {
          return
        }
        this.qcfVerses = data.qcfVerses
        // Inject the @font-face for every page used by this surah.
        const pages = new Set()
        for (const words of data.qcfVerses) {
          for (const w of words) {
            pages.add(w.page)
          }
        }
        pages.forEach(p => ensureQcfPageFont(p))
      } catch {
        this.qcfVerses = []
      }
    },

    setMushafMode(value) {
      this.mushafMode = !!value
      this.savePreferences()
      if (this.mushafMode && this.qcfVerses.length === 0) {
        void this.loadQcf()
      }
    },

    setRepeatMode(mode) {
      this.repeatMode = mode
      this.savePreferences()
    },

    setPlaybackSpeed(speed) {
      this.playbackSpeed = speed
      this.savePreferences()
    },

    setVolume(value) {
      this.volume = Math.max(0, Math.min(1, value))
      this.savePreferences()
    },

    setVerseRepeatCount(count) {
      this.verseRepeatCount = isRepeatCount(count) ? count : 0
      this.savePreferences()
    },

    setRangeRepeatCount(count) {
      this.rangeRepeatCount = isRepeatCount(count) ? count : 0
      this.savePreferences()
    },

    setRepeatGap(seconds) {
      this.repeatGap = REPEAT_GAP_OPTIONS.includes(seconds) ? seconds : 0
      this.savePreferences()
    },

    // A-B repeat (memorization): loop a verse range. start/end are verse indices.
    setAbRepeat(start, end) {
      const lo = Math.min(start, end)
      const hi = Math.max(start, end)
      this.abRepeat = { start: lo, end: hi }
      this.savePreferences()
    },

    clearAbRepeat() {
      this.abRepeat = null
      this.savePreferences()
    },

    async setSurah(num) {
      this.currentSurahNum = num
      this.currentVerseIndex = 0
      this.abRepeat = null
      this.savePreferences()
      await this.loadSurah()
      if (!this.error) {
        this.addRecentSurah(num)
      }
    },

    setReciter(id) {
      this.currentReciter = id
      // Verse text and numbering are identical across reciters, so keep the
      // current reading position; loadSurah clamps indexes past the surah end.
      // Word timing segments are reciter-specific, so drop the highlight.
      this.currentWordIndex = -1
      this.savePreferences()
      return this.loadSurah()
    },

    setTranslation(id) {
      this.currentTranslation = id
      this.savePreferences()
      return this.loadSurah()
    },

    async loadExtraTranslations() {
      const ids = this.extraTranslations
      const surah = this.currentSurahNum
      if (!ids.length) {
        this.extraTranslationVerses = []
        return
      }
      try {
        const data = await fetchTranslations(surah, ids)
        if (this.currentSurahNum === surah) {
          this.extraTranslationVerses = data.translations
        }
      } catch {
        this.extraTranslationVerses = []
      }
    },

    addExtraTranslation(id) {
      if (id && !this.extraTranslations.includes(id) && id !== this.currentTranslation) {
        this.extraTranslations.push(id)
        this.savePreferences()
        void this.loadExtraTranslations()
      }
    },

    removeExtraTranslation(id) {
      this.extraTranslations = this.extraTranslations.filter(t => t !== id)
      this.extraTranslationVerses = this.extraTranslationVerses.filter(t => t.id !== id)
      this.savePreferences()
    },

    async nextSurah() {
      if (this.canNextSurah) {
        this.currentSurahNum++
        this.currentVerseIndex = 0
        this.abRepeat = null
        this.savePreferences()
        await this.loadSurah()
        if (!this.error) {
          this.addRecentSurah(this.currentSurahNum)
        }
      }
    },

    async prevSurah() {
      if (this.canPrevSurah) {
        this.currentSurahNum--
        this.currentVerseIndex = 0
        this.abRepeat = null
        this.savePreferences()
        await this.loadSurah()
        if (!this.error) {
          this.addRecentSurah(this.currentSurahNum)
        }
      }
    },

    async setJuz(num) {
      const juz = JUZS.find(j => j.number === num)
      if (!juz) {
        return
      }
      await this.setSurah(juz.startSurah)
      const idx = this.verses.findIndex(v => v.number === juz.startVerse)
      if (idx >= 0) {
        this.currentVerseIndex = idx
        this.currentWordIndex = -1
        // Persist the jumped-to verse; setSurah only saved verse 0.
        this.savePreferences()
      }
    },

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
    }
  }
})
