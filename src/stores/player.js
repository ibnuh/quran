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
import { setUiLocale, t, UI_LOCALES } from '../i18n/index.js'
import {
  BackupError,
  MAX_NOTE_LENGTH,
  buildBackup,
  mergeBookmarks,
  sanitizeBookmarks
} from '../utils/backup.js'
import {
  STORAGE_KEY,
  PREFS_VERSION,
  TOTAL_SURAHS,
  SAVE_PREFS_DEBOUNCE,
  SPEEDS,
  MAX_REPEAT_COUNT,
  REPEAT_GAP_OPTIONS,
  AUDIO_RUNTIME_CACHE_NAMES,
  getResponsiveDefaults,
  isAllowedAudioUrl,
  filterAllowedAudioUrls
} from '../config.js'
import SURAHS from '../data/surahs.js'
import RECITERS from '../data/reciters.js'
import ARABIC_FONTS, { getFontMetrics } from '../data/fonts.js'
import TRANSLATIONS, { getTranslationLanguage } from '../data/translations.js'
import THEMES, { applyThemeToDocument } from '../data/themes.js'
import JUZS, { getJuzForVerse } from '../data/juzs.js'
import TAFSIRS from '../data/tafsirs.js'

let autoThemeListenerBound = false
let savePrefsTimer = null
let prefsFlushStore = null
let prefsFlushListenersBound = false

const HIGHLIGHT_STYLES = new Set(['glow', 'background', 'underline', 'minimal', 'sweep', 'flow'])
const MIN_PLAYBACK_SPEED = Math.min(...SPEEDS)
const MAX_PLAYBACK_SPEED = Math.max(...SPEEDS)
const REPEAT_MODES = new Set(['none', 'verse', 'surah'])

function isRepeatCount(n) {
  return Number.isInteger(n) && n >= 0 && n <= MAX_REPEAT_COUNT
}

// A saved A-B range is only meaningful for the surah it was set in.
function isValidAbRepeat(ab, surahNum) {
  const surah = SURAHS.find(s => s.number === surahNum)
  return (
    !!surah &&
    !!ab &&
    ab.surah === surahNum &&
    Number.isInteger(ab.start) &&
    Number.isInteger(ab.end) &&
    ab.start >= 0 &&
    ab.start <= ab.end &&
    ab.end < surah.numberOfAyahs
  )
}
const TRANSLATION_IDS = new Set(TRANSLATIONS.map(t => t.identifier))
const TAFSIR_IDS = new Set(TAFSIRS.map(t => t.id))

function flushPendingPreferences() {
  // Only flush when a debounced write is actually pending. Always writing on
  // pagehide would overwrite localStorage that tests (or other tabs) just set
  // before a reload, clobbering the intended prefs.
  if (!savePrefsTimer) {
    return
  }
  clearTimeout(savePrefsTimer)
  savePrefsTimer = null
  if (prefsFlushStore) {
    prefsFlushStore.writePreferencesNow()
  }
}

function ensurePrefsFlushListeners(store) {
  prefsFlushStore = store
  if (prefsFlushListenersBound || typeof window === 'undefined') {
    return
  }
  prefsFlushListenersBound = true
  window.addEventListener('pagehide', flushPendingPreferences)
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      flushPendingPreferences()
    }
  })
}

function detectTranslationFromLocale() {
  const locales = navigator.languages || [navigator.language || 'en']
  for (const locale of locales) {
    const lang = locale.split('-')[0].toLowerCase()
    const match = TRANSLATIONS.find(t => t.language === lang)
    if (match) {
      return match.identifier
    }
  }
  return 'en.itani'
}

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

const DEFAULT_RECITER_ID = 'alafasy'

function isValidReciterId(id) {
  return typeof id === 'string' && RECITERS.some(r => r.id === id)
}

// Versioned migrators run in order from the stored version up to PREFS_VERSION.
// Key is the version being migrated *from*.
const PREFS_MIGRATORS = {
  // v1 -> v2: reciter was stored as a numeric cdnId (also handled in normalize).
  1: prefs => {
    const out = { ...prefs }
    if (typeof out.reciter === 'number') {
      const found = RECITERS.find(r => r.cdnId === out.reciter)
      out.reciter = found ? found.id : undefined
    }
    return out
  },
  // v2 -> v3: downloadedSurahs held bare surah numbers, but cached MP3s are
  // reciter-specific. Attribute legacy downloads to the stored reciter (the
  // one most likely used to download them), falling back to the default.
  2: prefs => {
    const out = { ...prefs }
    if (Array.isArray(out.downloadedSurahs)) {
      const reciter = isValidReciterId(out.reciter) ? out.reciter : DEFAULT_RECITER_ID
      out.downloadedSurahs = out.downloadedSurahs
        .filter(n => typeof n === 'number' && n >= 1 && n <= TOTAL_SURAHS)
        .map(n => ({ reciter, surah: n }))
    }
    return out
  }
}

function migratePrefs(raw) {
  let version = typeof raw?.version === 'number' && raw.version > 0 ? raw.version : 1
  let prefs = { ...raw }
  while (version < PREFS_VERSION) {
    const migrate = PREFS_MIGRATORS[version]
    if (typeof migrate === 'function') {
      prefs = migrate(prefs) || prefs
    }
    version += 1
  }
  prefs.version = PREFS_VERSION
  return prefs
}

// Validate persisted preferences, dropping values that no longer reference valid
// reciters/themes/fonts/surahs so the store can fall back to defaults.
function normalizePrefs(prefs) {
  const out = { ...prefs }
  // Legacy safety: numeric reciter may still appear on unversioned payloads.
  if (typeof out.reciter === 'number') {
    const found = RECITERS.find(r => r.cdnId === out.reciter)
    out.reciter = found ? found.id : undefined
  }
  if (out.reciter && !RECITERS.some(r => r.id === out.reciter)) {
    out.reciter = undefined
  }
  if (out.theme && out.theme !== 'auto' && !THEMES.some(t => t.id === out.theme)) {
    out.theme = undefined
  }
  if (out.arabicFont && !ARABIC_FONTS.some(f => f.id === out.arabicFont)) {
    out.arabicFont = undefined
  }
  if (out.surah !== undefined && (out.surah < 1 || out.surah > TOTAL_SURAHS)) {
    out.surah = undefined
  }
  // loadSurah clamps indexes past the end of the surah, but a negative or
  // non-integer index would survive that check and leave currentVerse null.
  if (out.verse !== undefined && (!Number.isInteger(out.verse) || out.verse < 0)) {
    out.verse = undefined
  }
  // Clamp into the supported range: out-of-range rates throw NotSupportedError
  // when applied to the media element on boot.
  if (typeof out.playbackSpeed === 'number' && Number.isFinite(out.playbackSpeed)) {
    out.playbackSpeed = Math.max(
      MIN_PLAYBACK_SPEED,
      Math.min(MAX_PLAYBACK_SPEED, out.playbackSpeed)
    )
  } else {
    out.playbackSpeed = undefined
  }
  if (typeof out.volume === 'number') {
    if (!Number.isFinite(out.volume)) {
      out.volume = undefined
    } else {
      out.volume = Math.max(0, Math.min(1, out.volume))
    }
  } else if (out.volume !== undefined) {
    out.volume = undefined
  }
  if (out.repeatMode && !REPEAT_MODES.has(out.repeatMode)) {
    out.repeatMode = undefined
  }
  if (out.verseRepeatCount !== undefined && !isRepeatCount(out.verseRepeatCount)) {
    out.verseRepeatCount = undefined
  }
  if (out.rangeRepeatCount !== undefined && !isRepeatCount(out.rangeRepeatCount)) {
    out.rangeRepeatCount = undefined
  }
  if (out.repeatGap !== undefined && !REPEAT_GAP_OPTIONS.includes(out.repeatGap)) {
    out.repeatGap = undefined
  }
  if (out.abRepeat !== undefined && !isValidAbRepeat(out.abRepeat, out.surah)) {
    out.abRepeat = undefined
  }
  if (out.highlightStyle && !HIGHLIGHT_STYLES.has(out.highlightStyle)) {
    out.highlightStyle = undefined
  }
  if (Array.isArray(out.extraTranslations)) {
    out.extraTranslations = out.extraTranslations.filter(
      id => typeof id === 'string' && TRANSLATION_IDS.has(id)
    )
  } else if (out.extraTranslations !== undefined) {
    out.extraTranslations = []
  }
  if (out.uiLanguage !== undefined && !UI_LOCALES.some(l => l.code === out.uiLanguage)) {
    out.uiLanguage = undefined
  }
  if (Array.isArray(out.bookmarks)) {
    // Rebuilds each entry from known fields, drops invalid ones and duplicates.
    out.bookmarks = sanitizeBookmarks(out.bookmarks)
  } else if (out.bookmarks !== undefined) {
    out.bookmarks = []
  }
  if (typeof out.tafsirSource === 'number') {
    if (!TAFSIR_IDS.has(out.tafsirSource)) {
      out.tafsirSource = undefined
    }
  } else if (out.tafsirSource !== undefined) {
    out.tafsirSource = undefined
  }
  if (out.translation && !TRANSLATION_IDS.has(out.translation)) {
    // Quran.com ids may be persisted as bare numbers; normalize them to qdc.N
    // strings so consumers can rely on string methods (startsWith, split).
    if (typeof out.translation === 'number') {
      out.translation =
        Number.isInteger(out.translation) && out.translation > 0
          ? `qdc.${out.translation}`
          : undefined
    } else if (typeof out.translation !== 'string') {
      out.translation = undefined
    }
  }
  if (Array.isArray(out.downloadedSurahs)) {
    out.downloadedSurahs = out.downloadedSurahs.filter(
      d =>
        d &&
        typeof d === 'object' &&
        isValidReciterId(d.reciter) &&
        typeof d.surah === 'number' &&
        d.surah >= 1 &&
        d.surah <= TOTAL_SURAHS
    )
  }
  if (Array.isArray(out.recentSurahs)) {
    out.recentSurahs = out.recentSurahs.filter(
      n => typeof n === 'number' && n >= 1 && n <= TOTAL_SURAHS
    )
  }
  return out
}

// The preferences object persisted to localStorage (and the source of a backup).
function persistedPrefs(store) {
  return {
    version: PREFS_VERSION,
    surah: store.currentSurahNum,
    verse: store.currentVerseIndex,
    reciter: store.currentReciter,
    translation: store.currentTranslation,
    extraTranslations: store.extraTranslations,
    arabicFont: store.arabicFont,
    arabicFontSize: store.arabicFontSize,
    translationFontSize: store.translationFontSize,
    contentWidth: store.contentWidth,
    theme: store.theme,
    uiLanguage: store.uiLanguage,
    autoHideControls: store.autoHideControls,
    wordHighlight: store.wordHighlight,
    highlightStyle: store.highlightStyle,
    verseActions: store.verseActions,
    tafsirSource: store.tafsirSource,
    showFootnotes: store.showFootnotes,
    verseEndOrnament: store.verseEndOrnament,
    justifyText: store.justifyText,
    readingMode: store.readingMode,
    readMode: store.readMode,
    tajweed: store.tajweed,
    mushafMode: store.mushafMode,
    repeatMode: store.repeatMode,
    verseRepeatCount: store.verseRepeatCount,
    rangeRepeatCount: store.rangeRepeatCount,
    repeatGap: store.repeatGap,
    abRepeat: store.abRepeat ? { surah: store.currentSurahNum, ...store.abRepeat } : null,
    playbackSpeed: store.playbackSpeed,
    volume: store.volume,
    animations: store.animations,
    bookmarks: store.bookmarks,
    recentSurahs: store.recentSurahs,
    downloadedSurahs: store.downloadedSurahs
  }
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

const _responsiveDefaults = getResponsiveDefaults()
const loadedArabicFontFamilies = new Set()
const pendingArabicFontLoads = new Map()
let latestArabicFontRequestId = 0

async function ensureArabicFontLoaded(fontId) {
  if (typeof document === 'undefined' || !document.fonts) {
    return
  }

  const font = ARABIC_FONTS.find(f => f.id === fontId)
  if (!font) {
    return
  }

  const primaryFamily = font.family.split(',')[0]?.trim()
  if (!primaryFamily) {
    return
  }

  if (loadedArabicFontFamilies.has(primaryFamily)) {
    return
  }

  let loadPromise = pendingArabicFontLoads.get(primaryFamily)
  if (!loadPromise) {
    loadPromise = Promise.race([
      Promise.all([
        document.fonts.load(`400 1em ${primaryFamily}`, 'بِسْمِ'),
        document.fonts.load(`400 2em ${primaryFamily}`, 'الرَّحْمَٰنِ')
      ]),
      new Promise(resolve => setTimeout(resolve, 2500))
    ])
      .then(() => {
        loadedArabicFontFamilies.add(primaryFamily)
      })
      .catch(() => {
        // Ignore font loading failures and fall back to the browser stack.
      })
      .finally(() => {
        pendingArabicFontLoads.delete(primaryFamily)
      })

    pendingArabicFontLoads.set(primaryFamily, loadPromise)
  }

  await loadPromise
}

export const usePlayerStore = defineStore('player', {
  state: () => ({
    currentSurahNum: 1,
    currentReciter: 'alafasy',
    currentTranslation: detectTranslationFromLocale(),
    currentVerseIndex: 0,
    verses: [],
    translationVerses: [],
    // Additional translations stacked under the primary one (alquran.cloud edition ids).
    extraTranslations: [],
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
    arabicFont: 'amiri-quran',
    arabicFontSize: _responsiveDefaults.arabicFontSize,
    translationFontSize: _responsiveDefaults.translationFontSize,
    contentWidth: _responsiveDefaults.contentWidth,
    theme: 'light',
    uiLanguage: 'en',
    autoHideControls: true,
    currentWordIndex: -1,
    wordHighlight: true,
    highlightStyle: 'flow', // 'glow' | 'background' | 'underline' | 'minimal' | 'sweep' | 'flow'
    // Per-verse action button visibility (under the verse number).
    verseActions: { bookmark: true, share: true, copy: true, tafsir: true },
    tafsirSource: 169, // quran.com tafsir id (default: Ibn Kathir, abridged, en)
    // Show clickable footnote markers in the primary translation (when available).
    showFootnotes: true,
    // Render the traditional end-of-ayah ornament inline instead of the number badge.
    verseEndOrnament: false,
    // Justify the Arabic text block (mushaf style) instead of centering it.
    justifyText: false,
    // Continuous reading layout (all verses scrollable) vs single-verse focus.
    readingMode: false,
    // Read mode: text-first continuous layout, compact player, select without auto-play.
    readMode: false,
    // Soft audio failure: text loaded but playback is unavailable for this surah/reciter.
    audioUnavailable: false,
    // Why the last audio load failed: 'network' (worth retrying), 'unavailable'
    // (no source for this surah/reciter), or null.
    audioErrorKind: null,
    // Tajweed coloring (quran.com annotated text); loaded on demand per surah.
    tajweed: false,
    tajweedVerses: [],
    // QCF v2 mushaf glyph rendering (quran.com per-page fonts); loaded per surah.
    mushafMode: false,
    qcfVerses: [],
    repeatMode: 'none', // 'none' | 'verse' | 'surah'
    abRepeat: null, // { start: verseIndex, end: verseIndex } for A-B memorization loop
    // Memorization: total plays per verse / per A-B pass (0 = forever), and
    // seconds of silence between repeats.
    verseRepeatCount: 0,
    rangeRepeatCount: 0,
    repeatGap: 0,
    playbackSpeed: 1,
    volume: 1,
    animations: true,
    isLoading: false,
    // True while loadSurah has shown the text but is still resolving audio.
    audioLoading: false,
    error: null,
    errorKind: null, // 'text' | 'audio' | null
    bookmarks: [],
    // Set once importBackup has written storage, until the page reloads.
    importPending: false,
    recentSurahs: [],
    // Offline downloads: { reciter, surah } entries explicitly cached for offline
    // use. Keyed per reciter because the cached MP3s are reciter-specific URLs.
    downloadedSurahs: [],
    downloadingSurah: null,
    // { current, total } file counts while a download is in flight, else null.
    downloadProgress: null,
    downloadError: false
  }),

  getters: {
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
    arabicFontFamily: state => {
      const font = ARABIC_FONTS.find(f => f.id === state.arabicFont)
      return font ? font.family : ARABIC_FONTS[0].family
    },
    arabicFontMetrics: state => getFontMetrics(state.arabicFont),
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

    setWordHighlight(val) {
      this.wordHighlight = val
      this.savePreferences()
    },

    setHighlightStyle(style) {
      this.highlightStyle = style
      this.savePreferences()
    },

    setVerseAction(name, value) {
      if (name in this.verseActions) {
        this.verseActions[name] = !!value
        this.savePreferences()
      }
    },

    setTafsirSource(id) {
      this.tafsirSource = id
      this.savePreferences()
    },

    setShowFootnotes(value) {
      this.showFootnotes = !!value
      this.savePreferences()
    },

    setVerseEndOrnament(value) {
      this.verseEndOrnament = !!value
      this.savePreferences()
    },

    setJustifyText(value) {
      this.justifyText = !!value
      this.savePreferences()
    },

    setReadingMode(value) {
      this.readingMode = !!value
      this.savePreferences()
    },

    setReadMode(value) {
      this.readMode = !!value
      this.savePreferences()
    },

    setUiLanguage(code) {
      this.uiLanguage = setUiLocale(code)
      this.savePreferences()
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

    async applyArabicFont(id, { save = true } = {}) {
      // Apply the id immediately so concurrent savePreferences (e.g. loadSurah)
      // never rewrites localStorage with the previous default font.
      this.arabicFont = id
      if (save) {
        this.savePreferences()
      }
      const requestId = ++latestArabicFontRequestId
      await ensureArabicFontLoaded(id)
      if (requestId !== latestArabicFontRequestId) {
        return
      }
    },

    setArabicFont(id) {
      return this.applyArabicFont(id)
    },

    setArabicFontSize(size) {
      this.arabicFontSize = size
      this.savePreferences()
    },

    setTranslationFontSize(size) {
      this.translationFontSize = size
      this.savePreferences()
    },

    setContentWidth(width) {
      this.contentWidth = width
      this.savePreferences()
    },

    setTheme(id) {
      this.theme = id
      applyThemeToDocument(id)
      this.savePreferences()
    },

    // Re-apply the theme when the OS color scheme changes (only matters for 'auto').
    bindAutoTheme() {
      if (autoThemeListenerBound || typeof window === 'undefined' || !window.matchMedia) {
        return
      }
      autoThemeListenerBound = true
      const mql = window.matchMedia('(prefers-color-scheme: dark)')
      mql.addEventListener('change', () => {
        if (this.theme === 'auto') {
          applyThemeToDocument('auto')
        }
      })
    },

    setAutoHideControls(val) {
      this.autoHideControls = val
      this.savePreferences()
    },

    setAnimations(val) {
      this.animations = val
      document.documentElement.classList.toggle('no-animations', !val)
      this.savePreferences()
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
    },

    // Immediate write for durable user actions (bookmarks, theme, surah). High-frequency
    // callers (word highlight) already debounce via SAVE_PREFS_DEBOUNCE before calling.
    // pagehide/visibility only flush a pending timer if one is ever scheduled.
    savePreferences() {
      ensurePrefsFlushListeners(this)
      if (savePrefsTimer) {
        clearTimeout(savePrefsTimer)
        savePrefsTimer = null
      }
      this.writePreferencesNow()
    },

    writePreferencesNow() {
      // An import has written its result and the page is about to reload; a
      // late save (verse advance, debounced flush) must not overwrite it.
      if (this.importPending) {
        return
      }
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(persistedPrefs(this)))
      } catch {
        // Ignore storage errors (private mode, quota, corrupt JSON).
      }
    },

    // Versioned backup of bookmarks and preferences for the Export action.
    exportBackup(now = new Date()) {
      return buildBackup({ prefs: persistedPrefs(this), bookmarks: this.bookmarks }, now)
    },

    // Apply a backup returned by parseBackup(). Writes the result to storage
    // for loadPreferences to pick up on the reload the caller performs next,
    // so imported prefs go through the same migrate/normalize path as saved
    // ones. 'merge' keeps current bookmarks and adds new ones, with imported
    // settings taking precedence; 'replace' swaps both for the file's.
    // Device state (reading position, offline downloads) is always kept.
    importBackup(backup, { mode = 'merge' } = {}) {
      const current = persistedPrefs(this)
      const imported = normalizePrefs(migratePrefs({ ...backup?.prefs, version: PREFS_VERSION }))
      for (const key of Object.keys(imported)) {
        if (imported[key] === undefined || key === 'version') {
          delete imported[key]
        }
      }
      // normalizePrefs keeps unknown translation ids for older saves; a file
      // from elsewhere may only select a translation this app lists.
      if (imported.translation !== undefined && !TRANSLATION_IDS.has(imported.translation)) {
        delete imported.translation
      }
      const base =
        mode === 'replace'
          ? {
              surah: current.surah,
              verse: current.verse,
              downloadedSurahs: current.downloadedSurahs
            }
          : current
      const bookmarks =
        mode === 'replace'
          ? sanitizeBookmarks(backup?.bookmarks)
          : mergeBookmarks(this.bookmarks, backup?.bookmarks)
      const next = { ...base, ...imported, bookmarks, version: PREFS_VERSION }
      if (savePrefsTimer) {
        clearTimeout(savePrefsTimer)
        savePrefsTimer = null
      }
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(next))
      } catch {
        throw new BackupError('storage')
      }
      this.importPending = true
      return { bookmarks: bookmarks.length }
    },

    applyResponsiveDefaults() {
      const d = getResponsiveDefaults()
      this.arabicFontSize = d.arabicFontSize
      this.translationFontSize = d.translationFontSize
      this.contentWidth = d.contentWidth
    },

    loadPreferences() {
      this.bindAutoTheme()
      ensurePrefsFlushListeners(this)
      try {
        const saved = localStorage.getItem(STORAGE_KEY)
        if (!saved) {
          // First visit: apply responsive defaults
          this.applyResponsiveDefaults()
          void ensureArabicFontLoaded(this.arabicFont)
          return
        }

        const raw = JSON.parse(saved)
        const prefs = normalizePrefs(migratePrefs(raw))
        // Always persist the current schema version after a successful load/migrate.
        if (raw?.version !== PREFS_VERSION) {
          // Defer so field assignment below is reflected in the write.
          queueMicrotask(() => this.writePreferencesNow())
        }
        const savedArabicFont = prefs.arabicFont
        if (prefs.surah) {
          this.currentSurahNum = prefs.surah
        }
        if (prefs.verse !== undefined) {
          this.currentVerseIndex = prefs.verse
        }
        if (prefs.reciter) {
          this.currentReciter = prefs.reciter
        }
        if (prefs.translation) {
          this.currentTranslation = prefs.translation
        }
        if (Array.isArray(prefs.extraTranslations)) {
          this.extraTranslations = prefs.extraTranslations
        }
        if (prefs.arabicFontSize) {
          this.arabicFontSize = prefs.arabicFontSize
        }
        if (prefs.translationFontSize) {
          this.translationFontSize = prefs.translationFontSize
        }
        if (prefs.contentWidth) {
          this.contentWidth = prefs.contentWidth
        }
        if (prefs.theme) {
          this.theme = prefs.theme
          applyThemeToDocument(prefs.theme)
        }
        if (prefs.uiLanguage) {
          this.uiLanguage = prefs.uiLanguage
        }
        if (prefs.autoHideControls !== undefined) {
          this.autoHideControls = prefs.autoHideControls
        }
        if (prefs.wordHighlight !== undefined) {
          this.wordHighlight = prefs.wordHighlight
        }
        if (prefs.highlightStyle && HIGHLIGHT_STYLES.has(prefs.highlightStyle)) {
          this.highlightStyle = prefs.highlightStyle
        }
        if (prefs.verseActions && typeof prefs.verseActions === 'object') {
          this.verseActions = {
            bookmark: prefs.verseActions.bookmark !== false,
            share: prefs.verseActions.share !== false,
            copy: prefs.verseActions.copy !== false,
            tafsir: prefs.verseActions.tafsir !== false
          }
        }
        if (typeof prefs.tafsirSource === 'number' && TAFSIR_IDS.has(prefs.tafsirSource)) {
          this.tafsirSource = prefs.tafsirSource
        }
        if (prefs.showFootnotes !== undefined) {
          this.showFootnotes = !!prefs.showFootnotes
        }
        if (prefs.verseEndOrnament !== undefined) {
          this.verseEndOrnament = !!prefs.verseEndOrnament
        }
        if (prefs.justifyText !== undefined) {
          this.justifyText = !!prefs.justifyText
        }
        if (prefs.readingMode !== undefined) {
          this.readingMode = !!prefs.readingMode
        }
        if (prefs.readMode !== undefined) {
          this.readMode = !!prefs.readMode
        }
        if (prefs.tajweed !== undefined) {
          this.tajweed = !!prefs.tajweed
        }
        if (prefs.mushafMode !== undefined) {
          this.mushafMode = !!prefs.mushafMode
        }
        if (prefs.repeatMode && REPEAT_MODES.has(prefs.repeatMode)) {
          this.repeatMode = prefs.repeatMode
        }
        if (prefs.verseRepeatCount !== undefined) {
          this.verseRepeatCount = prefs.verseRepeatCount
        }
        if (prefs.rangeRepeatCount !== undefined) {
          this.rangeRepeatCount = prefs.rangeRepeatCount
        }
        if (prefs.repeatGap !== undefined) {
          this.repeatGap = prefs.repeatGap
        }
        if (prefs.abRepeat) {
          this.abRepeat = { start: prefs.abRepeat.start, end: prefs.abRepeat.end }
        }
        if (prefs.playbackSpeed) {
          this.playbackSpeed = prefs.playbackSpeed
        }
        if (typeof prefs.volume === 'number') {
          this.volume = Math.max(0, Math.min(1, prefs.volume))
        }
        if (prefs.animations !== undefined) {
          this.animations = prefs.animations
          document.documentElement.classList.toggle('no-animations', !prefs.animations)
        }
        if (savedArabicFont) {
          void this.applyArabicFont(savedArabicFont, { save: false })
        } else {
          void ensureArabicFontLoaded(this.arabicFont)
        }
        if (Array.isArray(prefs.bookmarks)) {
          this.bookmarks = prefs.bookmarks
        }
        if (Array.isArray(prefs.recentSurahs)) {
          this.recentSurahs = prefs.recentSurahs
        }
        if (Array.isArray(prefs.downloadedSurahs)) {
          this.downloadedSurahs = prefs.downloadedSurahs
        }
      } catch {
        // Ignore storage errors (private mode, quota, corrupt JSON).
      }
    }
  }
})
