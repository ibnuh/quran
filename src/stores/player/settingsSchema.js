// The single list of persisted preferences.
//
// Each field is declared once here, and everything else is derived from this
// list: the store's initial state, normalizing a saved blob, the object written
// to localStorage, applying a saved blob to the store, which fields a replace
// import keeps, and the backup file's preference allowlist (utils/backup.js).
//
// Field properties:
//   key        Name in the persisted JSON (and in backup files).
//   state      Store state property, when it differs from `key`.
//   default    Initial state value. A function is called once per store, so
//              objects and arrays are never shared between stores.
//   normalize  (value, prefs) => value | undefined. Runs on a saved (or
//              imported) blob after migration, only for keys that are set;
//              undefined drops the value so the store keeps its default.
//              `prefs` is the blob normalized so far, in field order.
//   load       (store, value) => void. Applies a normalized value to the
//              store; each field keeps its own gate (truthy, defined, array).
//   save       store => value written to localStorage. Defaults to the
//              state value.
//   backup     Type guard for a backup file's value (utils/backup.js). Fields
//              without one are not exported or imported. Value-level checks
//              still happen in `normalize` when the import is loaded.
//   device     Describes this device rather than the user's settings, so a
//              replace import keeps the current value.
//
// The persisted format is versioned by PREFS_VERSION (config.js); migrations
// from older versions live in preferences.js. Field order is the key order of
// the saved JSON and of a backup's prefs, so append new fields where they fit
// rather than reordering existing ones.

import {
  TOTAL_SURAHS,
  SPEEDS,
  MAX_REPEAT_COUNT,
  REPEAT_GAP_OPTIONS,
  getResponsiveDefaults
} from '../../config.js'
import { UI_LOCALES } from '../../i18n/index.js'
import SURAHS from '../../data/surahs.js'
import RECITERS from '../../data/reciters.js'
import ARABIC_FONTS from '../../data/fonts.js'
import TRANSLATIONS from '../../data/translations.js'
import THEMES, { applyThemeToDocument } from '../../data/themes.js'
import TAFSIRS from '../../data/tafsirs.js'
import { sanitizeBookmarks } from '../../utils/bookmarks.js'
import {
  asBoolean,
  asInteger,
  asString,
  inRange,
  isFiniteNumber,
  isPlainObject
} from '../../utils/guards.js'

export const DEFAULT_RECITER_ID = 'alafasy'
export const HIGHLIGHT_STYLES = new Set([
  'glow',
  'background',
  'underline',
  'minimal',
  'sweep',
  'flow'
])
export const REPEAT_MODES = new Set(['none', 'verse', 'surah'])
export const TRANSLATION_IDS = new Set(TRANSLATIONS.map(t => t.identifier))
const TAFSIR_IDS = new Set(TAFSIRS.map(t => t.id))
const MIN_PLAYBACK_SPEED = Math.min(...SPEEDS)
const MAX_PLAYBACK_SPEED = Math.max(...SPEEDS)

// Computed once when the app starts, like the rest of the initial state.
const responsiveDefaults = getResponsiveDefaults()

export function isValidReciterId(id) {
  return typeof id === 'string' && RECITERS.some(r => r.id === id)
}

export function isRepeatCount(n) {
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

function verseActionsFrom(v) {
  return {
    bookmark: v.bookmark !== false,
    share: v.share !== false,
    copy: v.copy !== false,
    tafsir: v.tafsir !== false
  }
}

// Backup guard for translation ids, which end up in API request paths:
// alquran.cloud editions look like en.sahih, quran.com ones like qdc.131
// (older saves used bare numbers).
const TRANSLATION_ID_RE = /^(?:[a-z]{2,3}\.[a-z0-9_-]{1,60}|qdc\.\d{1,6})$/
function asTranslationId(v) {
  if (Number.isInteger(v) && v > 0) {
    return v
  }
  return typeof v === 'string' && TRANSLATION_ID_RE.test(v) ? v : undefined
}

// Load gates. Each mirrors how the field has always been read back, so a
// saved falsy or odd-typed value keeps behaving the way it did.
const ifTruthy = field => (store, v) => {
  if (v) {
    store[field] = v
  }
}
const ifDefined = field => (store, v) => {
  if (v !== undefined) {
    store[field] = v
  }
}
const ifDefinedFlag = field => (store, v) => {
  if (v !== undefined) {
    store[field] = !!v
  }
}
const ifArray = field => (store, v) => {
  if (Array.isArray(v)) {
    store[field] = v
  }
}

// A boolean preference stored as-is.
const flag = (key, defaultValue) => ({
  key,
  default: defaultValue,
  load: ifDefinedFlag(key),
  backup: asBoolean
})

export const PREF_FIELDS = [
  {
    key: 'surah',
    state: 'currentSurahNum',
    default: 1,
    device: true,
    normalize: v => (v < 1 || v > TOTAL_SURAHS ? undefined : v),
    load: ifTruthy('currentSurahNum')
  },
  {
    key: 'verse',
    state: 'currentVerseIndex',
    default: 0,
    device: true,
    // loadSurah clamps indexes past the end of the surah, but a negative or
    // non-integer index would survive that check and leave currentVerse null.
    normalize: v => (!Number.isInteger(v) || v < 0 ? undefined : v),
    load: ifDefined('currentVerseIndex')
  },
  {
    key: 'reciter',
    state: 'currentReciter',
    default: DEFAULT_RECITER_ID,
    normalize: v => {
      // Legacy safety: a numeric reciter (cdnId) may still appear on unversioned payloads.
      if (typeof v === 'number') {
        const found = RECITERS.find(r => r.cdnId === v)
        v = found ? found.id : undefined
      }
      return v && !RECITERS.some(r => r.id === v) ? undefined : v
    },
    load: ifTruthy('currentReciter'),
    backup: asString(100)
  },
  {
    key: 'translation',
    state: 'currentTranslation',
    default: detectTranslationFromLocale,
    // Unknown string ids are kept (quran.com translations this app does not
    // list); importBackup is stricter.
    normalize: v => {
      if (!v || TRANSLATION_IDS.has(v)) {
        return v
      }
      // Quran.com ids may be persisted as bare numbers; normalize them to qdc.N
      // strings so consumers can rely on string methods (startsWith, split).
      if (typeof v === 'number') {
        return Number.isInteger(v) && v > 0 ? `qdc.${v}` : undefined
      }
      return typeof v === 'string' ? v : undefined
    },
    load: ifTruthy('currentTranslation'),
    backup: asTranslationId
  },
  {
    // Additional translations stacked under the primary one (alquran.cloud edition ids).
    key: 'extraTranslations',
    default: () => [],
    normalize: v =>
      Array.isArray(v) ? v.filter(id => typeof id === 'string' && TRANSLATION_IDS.has(id)) : [],
    load: ifArray('extraTranslations'),
    backup: v =>
      Array.isArray(v) ? v.filter(id => typeof asTranslationId(id) === 'string') : undefined
  },
  {
    key: 'arabicFont',
    default: 'amiri-quran',
    normalize: v => (v && !ARABIC_FONTS.some(f => f.id === v) ? undefined : v),
    // Applied by loadPreferences after the other fields, because it also
    // starts loading the font face.
    load: null,
    backup: asString(100)
  },
  // Backup ranges match the sliders in Settings.
  {
    key: 'arabicFontSize',
    default: () => responsiveDefaults.arabicFontSize,
    load: ifTruthy('arabicFontSize'),
    backup: inRange(1.5, 5)
  },
  {
    key: 'translationFontSize',
    default: () => responsiveDefaults.translationFontSize,
    load: ifTruthy('translationFontSize'),
    backup: inRange(0.8, 2.5)
  },
  {
    key: 'contentWidth',
    default: () => responsiveDefaults.contentWidth,
    load: ifTruthy('contentWidth'),
    backup: inRange(30, 100)
  },
  {
    key: 'theme',
    default: 'light',
    normalize: v => (v && v !== 'auto' && !THEMES.some(t => t.id === v) ? undefined : v),
    load: (store, v) => {
      if (v) {
        store.theme = v
        applyThemeToDocument(v)
      }
    },
    backup: asString(100)
  },
  {
    key: 'uiLanguage',
    default: 'en',
    normalize: v => (UI_LOCALES.some(l => l.code === v) ? v : undefined),
    load: ifTruthy('uiLanguage'),
    backup: asString(10)
  },
  {
    key: 'autoHideControls',
    default: true,
    load: ifDefined('autoHideControls'),
    backup: asBoolean
  },
  {
    key: 'wordHighlight',
    default: true,
    load: ifDefined('wordHighlight'),
    backup: asBoolean
  },
  {
    key: 'highlightStyle',
    default: 'flow',
    normalize: v => (v && !HIGHLIGHT_STYLES.has(v) ? undefined : v),
    load: (store, v) => {
      if (v && HIGHLIGHT_STYLES.has(v)) {
        store.highlightStyle = v
      }
    },
    backup: asString(50)
  },
  {
    // Per-verse action button visibility (under the verse number).
    key: 'verseActions',
    default: () => ({ bookmark: true, share: true, copy: true, tafsir: true }),
    load: (store, v) => {
      if (v && typeof v === 'object') {
        store.verseActions = verseActionsFrom(v)
      }
    },
    backup: v => (isPlainObject(v) ? verseActionsFrom(v) : undefined)
  },
  {
    // quran.com tafsir id (default: Ibn Kathir, abridged, en)
    key: 'tafsirSource',
    default: 169,
    normalize: v => (typeof v === 'number' && TAFSIR_IDS.has(v) ? v : undefined),
    load: (store, v) => {
      if (typeof v === 'number' && TAFSIR_IDS.has(v)) {
        store.tafsirSource = v
      }
    },
    backup: asInteger
  },
  // Clickable footnote markers in the primary translation (when available).
  flag('showFootnotes', true),
  // The traditional end-of-ayah ornament inline instead of the number badge.
  flag('verseEndOrnament', false),
  // Justify the Arabic text block (mushaf style) instead of centering it.
  flag('justifyText', false),
  // Continuous reading layout (all verses scrollable) vs single-verse focus.
  flag('readingMode', false),
  // Read mode: text-first continuous layout, compact player, select without auto-play.
  flag('readMode', false),
  // Tajweed coloring (quran.com annotated text); loaded on demand per surah.
  flag('tajweed', false),
  // QCF v2 mushaf glyph rendering (quran.com per-page fonts); loaded per surah.
  flag('mushafMode', false),
  {
    key: 'repeatMode',
    default: 'none',
    normalize: v => (v && !REPEAT_MODES.has(v) ? undefined : v),
    load: (store, v) => {
      if (v && REPEAT_MODES.has(v)) {
        store.repeatMode = v
      }
    },
    backup: asString(20)
  },
  // Memorization: total plays per verse / per A-B pass (0 = forever), and
  // seconds of silence between repeats.
  {
    key: 'verseRepeatCount',
    default: 0,
    normalize: v => (isRepeatCount(v) ? v : undefined),
    load: ifDefined('verseRepeatCount'),
    backup: asInteger
  },
  {
    key: 'rangeRepeatCount',
    default: 0,
    normalize: v => (isRepeatCount(v) ? v : undefined),
    load: ifDefined('rangeRepeatCount'),
    backup: asInteger
  },
  {
    key: 'repeatGap',
    default: 0,
    normalize: v => (REPEAT_GAP_OPTIONS.includes(v) ? v : undefined),
    load: ifDefined('repeatGap'),
    backup: asInteger
  },
  {
    // A-B memorization loop over verse indexes: { start, end } in state. It is
    // saved with its surah and dropped on load when that does not match, so
    // like the reading position it is neither backed up nor kept on a replace
    // import.
    key: 'abRepeat',
    default: null,
    normalize: (v, prefs) => (isValidAbRepeat(v, prefs.surah) ? v : undefined),
    load: (store, v) => {
      if (v) {
        store.abRepeat = { start: v.start, end: v.end }
      }
    },
    save: store => (store.abRepeat ? { surah: store.currentSurahNum, ...store.abRepeat } : null)
  },
  {
    key: 'playbackSpeed',
    default: 1,
    // Clamp into the supported range: out-of-range rates throw NotSupportedError
    // when applied to the media element on boot.
    normalize: v =>
      typeof v === 'number' && Number.isFinite(v)
        ? Math.max(MIN_PLAYBACK_SPEED, Math.min(MAX_PLAYBACK_SPEED, v))
        : undefined,
    load: ifTruthy('playbackSpeed'),
    backup: inRange(0.25, 4)
  },
  {
    key: 'volume',
    default: 1,
    normalize: v => (isFiniteNumber(v) ? Math.max(0, Math.min(1, v)) : undefined),
    load: (store, v) => {
      if (typeof v === 'number') {
        store.volume = Math.max(0, Math.min(1, v))
      }
    },
    backup: inRange(0, 1)
  },
  {
    key: 'animations',
    default: true,
    load: (store, v) => {
      if (v !== undefined) {
        store.animations = v
        document.documentElement.classList.toggle('no-animations', !v)
      }
    },
    backup: asBoolean
  },
  {
    // Exported as the backup's own bookmarks list, not as a preference.
    key: 'bookmarks',
    default: () => [],
    // Rebuilds each entry from known fields, drops invalid ones and duplicates.
    normalize: v => (Array.isArray(v) ? sanitizeBookmarks(v) : []),
    load: ifArray('bookmarks')
  },
  {
    key: 'recentSurahs',
    default: () => [],
    normalize: v =>
      Array.isArray(v) ? v.filter(n => typeof n === 'number' && n >= 1 && n <= TOTAL_SURAHS) : v,
    load: ifArray('recentSurahs'),
    backup: v =>
      Array.isArray(v)
        ? v.filter(n => Number.isInteger(n) && n >= 1 && n <= TOTAL_SURAHS).slice(0, 10)
        : undefined
  },
  {
    // Offline downloads: { reciter, surah } entries explicitly cached for
    // offline use. Keyed per reciter because the cached MP3s are
    // reciter-specific URLs. Describes this device's cache, so never backed up.
    key: 'downloadedSurahs',
    default: () => [],
    device: true,
    normalize: v =>
      Array.isArray(v)
        ? v.filter(
            d =>
              d &&
              typeof d === 'object' &&
              isValidReciterId(d.reciter) &&
              typeof d.surah === 'number' &&
              d.surah >= 1 &&
              d.surah <= TOTAL_SURAHS
          )
        : v,
    load: ifArray('downloadedSurahs')
  }
]

const stateKey = field => field.state || field.key

// Initial store state for every preference.
export function prefDefaults() {
  const out = {}
  for (const field of PREF_FIELDS) {
    out[stateKey(field)] = typeof field.default === 'function' ? field.default() : field.default
  }
  return out
}

// Validate a migrated blob, dropping values that no longer reference valid
// reciters/themes/fonts/surahs so the store falls back to defaults. Unknown
// keys pass through untouched.
export function normalizePrefs(prefs) {
  const out = { ...prefs }
  for (const field of PREF_FIELDS) {
    if (field.normalize && out[field.key] !== undefined) {
      out[field.key] = field.normalize(out[field.key], out)
    }
  }
  return out
}

// Apply a normalized blob to the store (all fields with a load gate).
export function applyPrefs(store, prefs) {
  for (const field of PREF_FIELDS) {
    if (field.load) {
      field.load(store, prefs[field.key])
    }
  }
}

// The preferences object persisted to localStorage (and the source of a backup).
export function persistedPrefs(store, version) {
  const out = { version }
  for (const field of PREF_FIELDS) {
    out[field.key] = field.save ? field.save(store) : store[stateKey(field)]
  }
  return out
}

// Persisted keys a replace import keeps from the current device.
export const DEVICE_PREF_KEYS = PREF_FIELDS.filter(f => f.device).map(f => f.key)

// Backup type guards by persisted key, in field order.
export const BACKUP_PREF_FIELDS = Object.fromEntries(
  PREF_FIELDS.filter(f => f.backup).map(f => [f.key, f.backup])
)
