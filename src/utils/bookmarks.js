// Bookmark sanitizing, shared by saved preferences and backup files. Both are
// untrusted, so every bookmark is rebuilt from whitelisted, type-checked fields.

import { TOTAL_SURAHS } from '../config.js'
import { isFiniteNumber, isPlainObject } from './guards.js'

export const MAX_BOOKMARKS = 5000
export const MAX_NOTE_LENGTH = 1000
const MAX_NAME_LENGTH = 200
const MAX_TEXT_LENGTH = 10000
// Al-Baqarah, the longest surah, has 286 verses.
const MAX_VERSE_INDEX = 285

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
