// Saving and loading preferences: the localStorage blob, its versioned
// migrations, the pagehide flush, and backup export/import. Which fields are
// persisted, and how each is validated and applied, is declared in
// settingsSchema.js.

import { BackupError, buildBackup, mergeBookmarks, sanitizeBookmarks } from '../../utils/backup.js'
import { bookmarkKey } from '../../utils/bookmarks.js'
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
  window.addEventListener('storage', e => prefsFlushStore?.syncPreferencesFromStorage(e))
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

// -- Several tabs (or a tab and the installed app) share one preferences blob.
//
// Each tab writes the whole blob, so a plain write would erase list items
// another tab added since this tab loaded. The user's lists are therefore
// three-way merged against `base`: what this tab last read from or wrote to
// storage. A change made by the other tab since `base` (added, removed, note
// edited) is applied here; a change made here since `base` is kept. That lets
// a removal win over a stale copy without storing tombstones. Everything else
// (reading position, playback and display settings) stays per tab, with the
// last writer's values in storage, as before.
//
// Merged on every `storage` event and again just before every write, which
// also covers events a frozen or backgrounded tab never received.

const syncBase = new WeakMap()

const downloadKey = d => `${d.reciter}:${d.surah}`
const KEYED_LISTS = [
  ['bookmarks', bookmarkKey, b => b.note || ''],
  ['downloadedSurahs', downloadKey, () => '']
]
const MAX_RECENT = 10

function snapshot(prefs, raw) {
  const base = { raw, recentSurahs: [...(prefs.recentSurahs || [])] }
  for (const [list, key, value] of KEYED_LISTS) {
    base[list] = new Map((prefs[list] || []).map(x => [key(x), value(x)]))
  }
  return base
}

// Keyed list: local order first, then items the other tab added.
function mergeKeyed(mine, theirs, base, key, value) {
  const theirsByKey = new Map(theirs.map(x => [key(x), x]))
  const out = []
  for (const item of mine) {
    const k = key(item)
    const other = theirsByKey.get(k)
    const changedHere = !base.has(k) || base.get(k) !== value(item)
    if (!other) {
      // Missing there: added here (keep) or removed there (drop, unless
      // it was also edited here since).
      if (changedHere) {
        out.push(item)
      }
    } else {
      out.push(!changedHere && base.get(k) !== value(other) ? other : item)
    }
  }
  const mineKeys = new Set(mine.map(key))
  for (const item of theirs) {
    // Added there (not removed here).
    if (!mineKeys.has(key(item)) && !base.has(key(item))) {
      out.push(item)
    }
  }
  return out
}

// Recent surahs are most-recent-first: the side that changed goes first.
function mergeRecent(mine, theirs, base) {
  if (mine.length === base.length && mine.every((n, i) => n === base[i])) {
    return theirs
  }
  return [...new Set([...mine, ...theirs])].slice(0, MAX_RECENT)
}

const sameItems = (a, b) => a.length === b.length && a.every((x, i) => x === b[i])

// Merge another tab's blob (a raw storage string) into the store's lists.
// Returns false when the blob cannot be used.
function mergeStored(store, raw) {
  const base = syncBase.get(store)
  if (!base || raw == null || raw === base.raw) {
    return false
  }
  let theirs
  try {
    const parsed = JSON.parse(raw)
    if (parsed?.version > PREFS_VERSION) {
      return false
    }
    theirs = normalizePrefs(migratePrefs(parsed))
  } catch {
    return false
  }
  for (const [list, key, value] of KEYED_LISTS) {
    if (Array.isArray(theirs[list])) {
      const merged = mergeKeyed(store[list], theirs[list], base[list], key, value)
      if (!sameItems(merged, store[list])) {
        store[list] = merged
      }
    }
  }
  if (Array.isArray(theirs.recentSurahs)) {
    const merged = mergeRecent(store.recentSurahs, theirs.recentSurahs, base.recentSurahs)
    if (!sameItems(merged, store.recentSurahs)) {
      store.recentSurahs = merged
    }
  }
  syncBase.set(store, snapshot(theirs, raw))
  return true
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
      // Pick up list changes another tab saved since this tab last synced.
      mergeStored(this, localStorage.getItem(STORAGE_KEY))
      const prefs = persistedPrefs(this, PREFS_VERSION)
      const raw = JSON.stringify(prefs)
      localStorage.setItem(STORAGE_KEY, raw)
      syncBase.set(this, snapshot(prefs, raw))
    } catch {
      // Ignore storage errors (private mode, quota, corrupt JSON).
    }
  },

  // `storage` event: another tab saved preferences. Only the lists are
  // merged; this tab does not write back, so tabs never ping-pong. The event
  // is only a trigger: its payload may be older than what this tab has since
  // read and written, so the current blob is merged instead. Ignored while
  // an import awaits its reload, and when the blob was removed (settings
  // reset or cleared site data in another tab).
  syncPreferencesFromStorage(event) {
    if (event?.key !== STORAGE_KEY || this.importPending) {
      return
    }
    try {
      mergeStored(this, localStorage.getItem(STORAGE_KEY))
    } catch {
      // Storage unavailable.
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
        // First visit: apply responsive defaults. Lists start empty, so a
        // second tab's first save is merged rather than overwritten.
        syncBase.set(this, snapshot(this, null))
        this.applyResponsiveDefaults()
        void ensureArabicFontLoaded(this.arabicFont)
        return
      }

      const raw = JSON.parse(saved)
      const prefs = normalizePrefs(migratePrefs(raw))
      syncBase.set(this, snapshot(prefs, saved))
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
