// Backup file format for exporting and importing bookmarks + preferences.
//
// A backup is untrusted input: users may hand-edit it, or pick an unrelated
// JSON file. Everything here whitelists keys and coerces types so that what
// reaches the store is the same shape the app writes itself. The store then
// runs its own prefs normalizer on top (valid reciter/theme/font ids, etc.).

import { TOTAL_SURAHS } from '../config.js'

export const BACKUP_APP = 'quran-player'
export const BACKUP_VERSION = 1
// A real backup is a few kB per hundred bookmarks; anything this large is not ours.
export const MAX_BACKUP_BYTES = 2 * 1024 * 1024
export const MAX_BOOKMARKS = 5000
export const MAX_NOTE_LENGTH = 1000
const MAX_NAME_LENGTH = 200
const MAX_TEXT_LENGTH = 10000
// Al-Baqarah, the longest surah, has 286 verses.
const MAX_VERSE_INDEX = 285

export class BackupError extends Error {
  constructor(code) {
    super(code)
    this.name = 'BackupError'
    // 'too-large' | 'invalid-json' | 'not-a-backup' | 'unsupported-version' | 'empty'
    this.code = code
  }
}

const isPlainObject = v => v !== null && typeof v === 'object' && !Array.isArray(v)
const isFiniteNumber = v => typeof v === 'number' && Number.isFinite(v)

function inRange(min, max) {
  return v => (isFiniteNumber(v) && v >= min && v <= max ? v : undefined)
}

const asString = max => v => (typeof v === 'string' && v.length <= max ? v : undefined)
const asBoolean = v => (typeof v === 'boolean' ? v : undefined)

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
  tafsirSource: v => (Number.isInteger(v) ? v : undefined),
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
  verseRepeatCount: v => (Number.isInteger(v) ? v : undefined),
  rangeRepeatCount: v => (Number.isInteger(v) ? v : undefined),
  repeatGap: v => (Number.isInteger(v) ? v : undefined),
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

function cleanString(value, max) {
  return typeof value === 'string' ? value.slice(0, max) : ''
}

// BCP 47 primary language subtag, as used in data/translations.js.
const LANG_RE = /^[a-z]{2,3}$/

// Rebuild a bookmark from whitelisted fields, or return null when it cannot
// point at a real verse. Used for both localStorage and imported files.
export function sanitizeBookmark(entry) {
  if (!isPlainObject(entry)) {
    return null
  }
  const { surahNum, verseIndex } = entry
  if (!Number.isInteger(surahNum) || surahNum < 1 || surahNum > TOTAL_SURAHS) {
    return null
  }
  if (!Number.isInteger(verseIndex) || verseIndex < 0 || verseIndex > MAX_VERSE_INDEX) {
    return null
  }
  const bookmark = {
    surahNum,
    verseIndex,
    surahName: cleanString(entry.surahName, MAX_NAME_LENGTH),
    surahArabicName: cleanString(entry.surahArabicName, MAX_NAME_LENGTH),
    verseNumber:
      Number.isInteger(entry.verseNumber) && entry.verseNumber >= 1
        ? entry.verseNumber
        : verseIndex + 1,
    verseText: cleanString(entry.verseText, MAX_TEXT_LENGTH),
    translationText: cleanString(entry.translationText, MAX_TEXT_LENGTH),
    timestamp: isFiniteNumber(entry.timestamp) ? entry.timestamp : 0
  }
  if (typeof entry.translationLang === 'string' && LANG_RE.test(entry.translationLang)) {
    bookmark.translationLang = entry.translationLang
  }
  const note = cleanString(entry.note, MAX_NOTE_LENGTH).trim()
  if (note) {
    bookmark.note = note
  }
  return bookmark
}

export const bookmarkKey = b => `${b.surahNum}-${b.verseIndex}`

// Sanitize a list of bookmarks, dropping invalid entries and duplicates (the
// surah/verse pair is the list's v-for key) and capping the count.
export function sanitizeBookmarks(list) {
  if (!Array.isArray(list)) {
    return []
  }
  const seen = new Set()
  const out = []
  for (const entry of list) {
    const bookmark = sanitizeBookmark(entry)
    if (!bookmark || seen.has(bookmarkKey(bookmark))) {
      continue
    }
    seen.add(bookmarkKey(bookmark))
    out.push(bookmark)
    if (out.length >= MAX_BOOKMARKS) {
      break
    }
  }
  return out
}

// Union of two bookmark lists. Existing bookmarks keep their place; an imported
// note fills in only where the existing bookmark has none, so a merge never
// silently overwrites something the user wrote on this device.
export function mergeBookmarks(existing, incoming) {
  const out = sanitizeBookmarks(existing)
  const byKey = new Map(out.map(b => [bookmarkKey(b), b]))
  for (const bookmark of sanitizeBookmarks(incoming)) {
    const current = byKey.get(bookmarkKey(bookmark))
    if (current) {
      if (!current.note && bookmark.note) {
        current.note = bookmark.note
      }
      continue
    }
    if (out.length >= MAX_BOOKMARKS) {
      break
    }
    byKey.set(bookmarkKey(bookmark), bookmark)
    out.push(bookmark)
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
