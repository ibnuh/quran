// Saving and loading preferences: the localStorage blob, its versioned
// migrations, the pagehide flush, and backup export/import. Which fields are
// persisted, and how each is validated and applied, is declared in
// settingsSchema.js.

import { BackupError, buildBackup, mergeBookmarks, sanitizeBookmarks } from '../../utils/backup.js'
import { STORAGE_KEY, PREFS_VERSION, TOTAL_SURAHS } from '../../config.js'
import RECITERS from '../../data/reciters.js'
import {
  DEFAULT_RECITER_ID,
  DEVICE_PREF_KEYS,
  TRANSLATION_IDS,
  applyPrefs,
  isValidReciterId,
  normalizePrefs,
  persistedPrefs
} from './settingsSchema.js'
import { ensureArabicFontLoaded } from './settings.js'

let savePrefsTimer = null
let prefsFlushStore = null
let prefsFlushListenersBound = false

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

export const preferencesState = () => ({
  // Set once importBackup has written storage, until the page reloads.
  importPending: false
})

export const preferencesActions = {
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
      localStorage.setItem(STORAGE_KEY, JSON.stringify(persistedPrefs(this, PREFS_VERSION)))
    } catch {
      // Ignore storage errors (private mode, quota, corrupt JSON).
    }
  },

  // Versioned backup of bookmarks and preferences for the Export action.
  exportBackup(now = new Date()) {
    return buildBackup(
      { prefs: persistedPrefs(this, PREFS_VERSION), bookmarks: this.bookmarks },
      now
    )
  },

  // Apply a backup returned by parseBackup(). Writes the result to storage
  // for loadPreferences to pick up on the reload the caller performs next,
  // so imported prefs go through the same migrate/normalize path as saved
  // ones. 'merge' keeps current bookmarks and adds new ones, with imported
  // settings taking precedence; 'replace' swaps both for the file's.
  // Device state (reading position, offline downloads) is always kept.
  importBackup(backup, { mode = 'merge' } = {}) {
    const current = persistedPrefs(this, PREFS_VERSION)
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
        ? Object.fromEntries(DEVICE_PREF_KEYS.map(key => [key, current[key]]))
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
      applyPrefs(this, prefs)
      if (prefs.arabicFont) {
        void this.applyArabicFont(prefs.arabicFont, { save: false })
      } else {
        void ensureArabicFontLoaded(this.arabicFont)
      }
    } catch {
      // Ignore storage errors (private mode, quota, corrupt JSON).
    }
  }
}
