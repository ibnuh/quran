// Two tabs (or a tab and the installed app) share one preferences blob in
// localStorage. Each test drives two stores on separate Pinia instances as
// the two tabs; `deliver` hands a tab the storage event the browser would
// send it after the other tab's write.
import { describe, it, expect, beforeEach } from 'vitest'
import { createPinia } from 'pinia'
import { usePlayerStore } from './player.js'
import { STORAGE_KEY, PREFS_VERSION } from '../config.js'
import { BACKUP_APP, BACKUP_VERSION, parseBackup } from '../utils/backup.js'
import { persistedPrefs } from './player/settingsSchema.js'

const bookmark = (surahNum, verseIndex, extra = {}) => ({
  surahNum,
  verseIndex,
  surahName: `Surah ${surahNum}`,
  surahArabicName: '',
  verseNumber: verseIndex + 1,
  verseText: 'نص',
  translationText: 'Text',
  timestamp: 1700000000000 + verseIndex,
  ...extra
})

const keys = list => list.map(b => `${b.surahNum}-${b.verseIndex}`)
const stored = () => JSON.parse(localStorage.getItem(STORAGE_KEY))

function openTab() {
  const store = usePlayerStore(createPinia())
  store.loadPreferences()
  return store
}

function deliver(tab, key = STORAGE_KEY) {
  tab.syncPreferencesFromStorage({ key, newValue: localStorage.getItem(key) })
}

// Mirrors the bookmark actions: change the list, then save.
function addBookmark(tab, b) {
  tab.bookmarks.push(b)
  tab.savePreferences()
}

const indexOf = (tab, s, v) => tab.bookmarks.findIndex(b => b.surahNum === s && b.verseIndex === v)

beforeEach(() => {
  localStorage.clear()
  localStorage.setItem(
    STORAGE_KEY,
    JSON.stringify({
      version: PREFS_VERSION,
      surah: 2,
      verse: 5,
      theme: 'dark',
      bookmarks: [bookmark(1, 0)],
      recentSurahs: [2, 1],
      downloadedSurahs: [{ reciter: 'alafasy', surah: 1 }]
    })
  )
})

describe('bookmarks across tabs', () => {
  it('keeps a bookmark added in another tab when this tab saves after the event', () => {
    const a = openTab()
    const b = openTab()
    addBookmark(a, bookmark(2, 3))
    deliver(b)
    expect(keys(b.bookmarks)).toEqual(['1-0', '2-3'])
    b.currentVerseIndex = 6
    b.savePreferences()
    expect(keys(stored().bookmarks)).toEqual(['1-0', '2-3'])
  })

  it('keeps a bookmark added in another tab even if this tab saves before the event arrives', () => {
    const a = openTab()
    const b = openTab()
    addBookmark(a, bookmark(2, 3))
    // b never saw the event (backgrounded, frozen, or the event is late).
    b.currentVerseIndex = 6
    b.savePreferences()
    expect(keys(stored().bookmarks)).toEqual(['1-0', '2-3'])
    expect(keys(b.bookmarks)).toEqual(['1-0', '2-3'])
  })

  it('keeps bookmarks added in both tabs', () => {
    const a = openTab()
    const b = openTab()
    addBookmark(a, bookmark(2, 3))
    addBookmark(b, bookmark(3, 4))
    expect(keys(stored().bookmarks)).toEqual(['1-0', '3-4', '2-3'])
    deliver(a)
    expect(keys(a.bookmarks)).toEqual(['1-0', '2-3', '3-4'])
  })

  it('does not resurrect a bookmark removed in another tab from a stale copy', () => {
    const a = openTab()
    const b = openTab()
    a.removeBookmark(indexOf(a, 1, 0))
    expect(stored().bookmarks).toEqual([])
    // b still holds the removed bookmark and saves without seeing the event.
    expect(keys(b.bookmarks)).toEqual(['1-0'])
    b.currentVerseIndex = 6
    b.savePreferences()
    expect(stored().bookmarks).toEqual([])
    expect(b.bookmarks).toEqual([])
  })

  it('drops a bookmark removed in another tab when the event arrives', () => {
    const a = openTab()
    const b = openTab()
    a.removeBookmark(indexOf(a, 1, 0))
    deliver(b)
    expect(b.bookmarks).toEqual([])
  })

  it('applies "clear all" from another tab and does not bring the bookmarks back', () => {
    const a = openTab()
    addBookmark(a, bookmark(2, 3))
    const b = openTab()
    a.bookmarks = []
    a.savePreferences()
    b.currentVerseIndex = 6
    b.savePreferences()
    expect(stored().bookmarks).toEqual([])
    expect(b.bookmarks).toEqual([])
  })

  it('carries note edits and note removals across tabs', () => {
    const a = openTab()
    const b = openTab()
    a.setBookmarkNote(indexOf(a, 1, 0), 'Remember this')
    deliver(b)
    expect(b.bookmarks[0].note).toBe('Remember this')
    b.savePreferences()
    expect(stored().bookmarks[0].note).toBe('Remember this')

    a.setBookmarkNote(indexOf(a, 1, 0), '')
    // b saves with the stale note before seeing the event: the removal wins.
    b.savePreferences()
    expect(stored().bookmarks[0].note).toBeUndefined()
    expect(b.bookmarks[0].note).toBeUndefined()
  })

  it('keeps a note written here when the other tab saved an older copy', () => {
    const a = openTab()
    const b = openTab()
    b.setBookmarkNote(indexOf(b, 1, 0), 'Mine')
    // a has not seen b's note and saves an unrelated change.
    a.currentVerseIndex = 9
    a.savePreferences()
    expect(stored().bookmarks[0].note).toBe('Mine')
    deliver(b)
    expect(b.bookmarks[0].note).toBe('Mine')
  })
})

describe('other preferences across tabs', () => {
  it("does not adopt the other tab's reading position or settings", () => {
    const a = openTab()
    const b = openTab()
    b.currentSurahNum = 18
    b.currentVerseIndex = 9
    b.theme = 'sepia'
    b.savePreferences()
    a.currentSurahNum = 36
    a.currentVerseIndex = 1
    addBookmark(a, bookmark(36, 1))
    deliver(b)
    expect(b.currentSurahNum).toBe(18)
    expect(b.currentVerseIndex).toBe(9)
    expect(b.theme).toBe('sepia')
    expect(keys(b.bookmarks)).toEqual(['1-0', '36-1'])
    // Storage holds the last writer's position, as before.
    b.savePreferences()
    expect(stored()).toMatchObject({ surah: 18, verse: 9, theme: 'sepia' })
  })

  it('merges offline downloads, including removals', () => {
    const a = openTab()
    const b = openTab()
    const kept = b.downloadedSurahs[0]
    a.downloadedSurahs.push({ reciter: 'alafasy', surah: 36 })
    a.savePreferences()
    deliver(b)
    expect(b.downloadedSurahs).toEqual([
      { reciter: 'alafasy', surah: 1 },
      { reciter: 'alafasy', surah: 36 }
    ])
    // Existing entries keep their identity (reconcileDownloads filters by it).
    expect(b.downloadedSurahs[0]).toBe(kept)

    a.downloadedSurahs = a.downloadedSurahs.filter(d => d.surah !== 1)
    a.savePreferences()
    b.savePreferences()
    expect(stored().downloadedSurahs).toEqual([{ reciter: 'alafasy', surah: 36 }])
  })

  it('merges recent surahs, most recent first', () => {
    const a = openTab()
    const b = openTab()
    a.addRecentSurah(18)
    deliver(b)
    expect(b.recentSurahs).toEqual([18, 2, 1])
    b.addRecentSurah(36)
    a.addRecentSurah(67)
    // a saved last without seeing b's 36: both survive, a's own first.
    expect(stored().recentSurahs).toEqual([67, 18, 2, 1, 36])
  })

  it('writes exactly what it did before when no other tab is open', () => {
    const a = openTab()
    a.currentVerseIndex = 7
    addBookmark(a, bookmark(2, 3))
    expect(localStorage.getItem(STORAGE_KEY)).toBe(JSON.stringify(persistedPrefs(a, PREFS_VERSION)))
  })

  it('merges a second tab opened on a first visit', () => {
    localStorage.clear()
    const a = openTab()
    const b = openTab()
    addBookmark(a, bookmark(2, 3))
    b.savePreferences()
    expect(keys(stored().bookmarks)).toEqual(['2-3'])
  })
})

describe('storage events', () => {
  it('reaches the store through a real window storage event', () => {
    const a = openTab()
    const b = openTab()
    addBookmark(a, bookmark(2, 3))
    // b was the last store to bind the listeners.
    b.savePreferences()
    window.dispatchEvent(
      new StorageEvent('storage', { key: STORAGE_KEY, newValue: localStorage.getItem(STORAGE_KEY) })
    )
    expect(keys(b.bookmarks)).toEqual(['1-0', '2-3'])
  })

  it('ignores other keys, a removed blob, unreadable JSON and newer versions', () => {
    const b = openTab()
    const before = JSON.stringify(b.bookmarks)
    const put = (key, value) => {
      if (value === null) {
        localStorage.removeItem(key)
      } else {
        localStorage.setItem(key, value)
      }
      b.syncPreferencesFromStorage({ key, newValue: value })
    }
    put('other', '{"bookmarks":[]}')
    b.syncPreferencesFromStorage({ key: null, newValue: null })
    put(STORAGE_KEY, '{not json')
    put(STORAGE_KEY, JSON.stringify({ version: PREFS_VERSION + 1, bookmarks: [] }))
    put(STORAGE_KEY, null)
    expect(JSON.stringify(b.bookmarks)).toBe(before)
  })

  it('does not apply a late event whose payload is older than what this tab saved', () => {
    const a = openTab()
    const b = openTab()
    addBookmark(a, bookmark(2, 3))
    const v1 = localStorage.getItem(STORAGE_KEY)
    // b saves (merging v1) and removes, adds and annotates before a's
    // event with the v1 payload arrives.
    b.removeBookmark(indexOf(b, 1, 0))
    addBookmark(b, bookmark(3, 4))
    b.setBookmarkNote(indexOf(b, 2, 3), 'Late')
    b.syncPreferencesFromStorage({ key: STORAGE_KEY, newValue: v1 })
    expect(keys(b.bookmarks)).toEqual(['2-3', '3-4'])
    expect(b.bookmarks[0].note).toBe('Late')
  })

  it('does not write anything in response to an event', () => {
    const a = openTab()
    const b = openTab()
    addBookmark(a, bookmark(2, 3))
    const raw = localStorage.getItem(STORAGE_KEY)
    deliver(b)
    expect(localStorage.getItem(STORAGE_KEY)).toBe(raw)
  })
})

describe('backup import with another tab open', () => {
  const backupText = bookmarks =>
    JSON.stringify({
      app: BACKUP_APP,
      version: BACKUP_VERSION,
      exportedAt: '2026-01-01T00:00:00.000Z',
      prefs: {},
      bookmarks
    })

  it("keeps the imported bookmarks when the other tab saves, and the importing tab ignores the other tab's saves", () => {
    const importing = openTab()
    const other = openTab()
    importing.importBackup(parseBackup(backupText([bookmark(50, 2)])), { mode: 'replace' })
    expect(keys(stored().bookmarks)).toEqual(['50-2'])
    // The other tab saves (verse advance) before or after the event.
    other.currentVerseIndex = 8
    other.savePreferences()
    expect(keys(stored().bookmarks)).toEqual(['50-2'])
    deliver(other)
    expect(keys(other.bookmarks)).toEqual(['50-2'])
    // The importing tab is about to reload: it neither merges nor writes.
    const raw = localStorage.getItem(STORAGE_KEY)
    deliver(importing)
    importing.savePreferences()
    expect(keys(importing.bookmarks)).toEqual(['1-0'])
    expect(localStorage.getItem(STORAGE_KEY)).toBe(raw)
  })
})
