// Backup file format for exporting and importing bookmarks + preferences.
//
// A backup is untrusted input: users may hand-edit it, or pick an unrelated
// JSON file. Everything here whitelists keys and coerces types so that what
// reaches the store is the same shape the app writes itself. The store then
// runs its own prefs normalizer on top (valid reciter/theme/font ids, etc.).

import { TOTAL_SURAHS } from '../config.js'
import { asBoolean, asInteger, asString, inRange, isPlainObject } from './guards.js'
import { sanitizeBookmarks } from './bookmarks.js'

export {
  MAX_BOOKMARKS,
  MAX_NOTE_LENGTH,
  bookmarkKey,
  mergeBookmarks,
  sanitizeBookmark,
  sanitizeBookmarks
} from './bookmarks.js'

export const BACKUP_APP = 'quran-player'
export const BACKUP_VERSION = 1
// A real backup is a few kB per hundred bookmarks; anything this large is not ours.
export const MAX_BACKUP_BYTES = 2 * 1024 * 1024

export class BackupError extends Error {
  constructor(code) {
    super(code)
    this.name = 'BackupError'
    // 'too-large' | 'invalid-json' | 'not-a-backup' | 'unsupported-version' | 'empty'
    this.code = code
  }
}

// Translation ids end up in API request paths: alquran.cloud editions look
// like en.sahih, quran.com ones like qdc.131 (older saves used bare numbers).
const TRANSLATION_ID_RE = /^(?:[a-z]{2,3}\.[a-z0-9_-]{1,60}|qdc\.\d{1,6})$/
const asTranslationId = v => {
  if (Number.isInteger(v) && v > 0) {
    return v
  }
  return typeof v === 'string' && TRANSLATION_ID_RE.test(v) ? v : undefined
}

// Every preference a backup may carry, with a type guard. Value-level checks
// (is this a known reciter id?) happen afterwards in the store's normalizer.
// Device-specific state is deliberately absent: the reading position (surah,
// verse) and downloadedSurahs, which describes this device's audio cache.
const PREF_FIELDS = {
  reciter: asString(100),
  translation: asTranslationId,
  extraTranslations: v =>
    Array.isArray(v) ? v.filter(id => typeof asTranslationId(id) === 'string') : undefined,
  arabicFont: asString(100),
  // Ranges match the sliders in Settings.
  arabicFontSize: inRange(1.5, 5),
  translationFontSize: inRange(0.8, 2.5),
  contentWidth: inRange(30, 100),
  theme: asString(100),
  uiLanguage: asString(10),
  autoHideControls: asBoolean,
  wordHighlight: asBoolean,
  highlightStyle: asString(50),
  verseActions: v =>
    isPlainObject(v)
      ? {
          bookmark: v.bookmark !== false,
          share: v.share !== false,
          copy: v.copy !== false,
          tafsir: v.tafsir !== false
        }
      : undefined,
  tafsirSource: asInteger,
  showFootnotes: asBoolean,
  verseEndOrnament: asBoolean,
  justifyText: asBoolean,
  readingMode: asBoolean,
  readMode: asBoolean,
  tajweed: asBoolean,
  mushafMode: asBoolean,
  repeatMode: asString(20),
  // Counts and gap are range-checked by the store's normalizer. The A-B range
  // is tied to a surah, like the reading position, so it is not carried over.
  verseRepeatCount: asInteger,
  rangeRepeatCount: asInteger,
  repeatGap: asInteger,
  playbackSpeed: inRange(0.25, 4),
  volume: inRange(0, 1),
  animations: asBoolean,
  recentSurahs: v =>
    Array.isArray(v)
      ? v.filter(n => Number.isInteger(n) && n >= 1 && n <= TOTAL_SURAHS).slice(0, 10)
      : undefined
}

export const BACKUP_PREF_KEYS = Object.keys(PREF_FIELDS)

// Keep only known preference keys with values of the right type.
export function sanitizeBackupPrefs(prefs) {
  const out = {}
  if (!isPlainObject(prefs)) {
    return out
  }
  for (const key of BACKUP_PREF_KEYS) {
    if (!Object.prototype.hasOwnProperty.call(prefs, key)) {
      continue
    }
    const value = PREF_FIELDS[key](prefs[key])
    if (value !== undefined) {
      out[key] = value
    }
  }
  return out
}

export function buildBackup({ prefs, bookmarks }, now = new Date()) {
  return {
    app: BACKUP_APP,
    version: BACKUP_VERSION,
    exportedAt: now.toISOString(),
    prefs: sanitizeBackupPrefs(prefs),
    bookmarks: sanitizeBookmarks(bookmarks)
  }
}

export function backupFileName(now = new Date()) {
  return `quran-player-backup-${now.toISOString().slice(0, 10)}.json`
}

// Parse and validate backup file text. Throws BackupError with a code the UI
// maps to a message; returns sanitized { prefs, bookmarks, exportedAt }.
export function parseBackup(text) {
  if (typeof text !== 'string') {
    throw new BackupError('invalid-json')
  }
  if (text.length > MAX_BACKUP_BYTES) {
    throw new BackupError('too-large')
  }
  let data
  try {
    data = JSON.parse(text)
  } catch {
    throw new BackupError('invalid-json')
  }
  if (!isPlainObject(data) || data.app !== BACKUP_APP) {
    throw new BackupError('not-a-backup')
  }
  if (!Number.isInteger(data.version) || data.version < 1) {
    throw new BackupError('not-a-backup')
  }
  if (data.version > BACKUP_VERSION) {
    throw new BackupError('unsupported-version')
  }
  const prefs = sanitizeBackupPrefs(data.prefs)
  const bookmarks = sanitizeBookmarks(data.bookmarks)
  if (!Object.keys(prefs).length && !bookmarks.length) {
    throw new BackupError('empty')
  }
  return {
    prefs,
    bookmarks,
    exportedAt: typeof data.exportedAt === 'string' ? data.exportedAt.slice(0, 40) : null
  }
}
