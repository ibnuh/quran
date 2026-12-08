import { describe, it, expect, beforeEach } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import {
  BACKUP_APP,
  BACKUP_VERSION,
  MAX_BACKUP_BYTES,
  MAX_NOTE_LENGTH,
  BackupError,
  buildBackup,
  mergeBookmarks,
  parseBackup,
  sanitizeBackupPrefs,
  sanitizeBookmark,
  sanitizeBookmarks
} from './backup.js'
import { usePlayerStore } from '../stores/player.js'

const STORAGE_KEY = 'quran-player-prefs'

function bookmark(surahNum, verseIndex, extra = {}) {
  return {
    surahNum,
    verseIndex,
    surahName: `Surah ${surahNum}`,
    surahArabicName: '',
    verseNumber: verseIndex + 1,
    verseText: 'text',
    translationText: 'translation',
    timestamp: 1,
    ...extra
  }
}

function backupText(overrides = {}) {
  return JSON.stringify({
    app: BACKUP_APP,
    version: BACKUP_VERSION,
    exportedAt: '2026-01-01T00:00:00.000Z',
    prefs: { theme: 'dark' },
    bookmarks: [bookmark(2, 254)],
    ...overrides
  })
}

function errorCode(fn) {
  try {
    fn()
  } catch (err) {
    expect(err).toBeInstanceOf(BackupError)
    return err.code
  }
  throw new Error('expected a BackupError')
}

beforeEach(() => {
  setActivePinia(createPinia())
  localStorage.clear()
})

describe('parseBackup validation', () => {
  it('accepts a well-formed backup', () => {
    const result = parseBackup(backupText())
    expect(result.prefs).toEqual({ theme: 'dark' })
    expect(result.bookmarks).toHaveLength(1)
    expect(result.exportedAt).toBe('2026-01-01T00:00:00.000Z')
  })

  it('rejects text that is not JSON', () => {
    expect(errorCode(() => parseBackup('{not json'))).toBe('invalid-json')
    expect(errorCode(() => parseBackup(undefined))).toBe('invalid-json')
  })

  it('rejects JSON that is not a backup of this app', () => {
    expect(errorCode(() => parseBackup('[]'))).toBe('not-a-backup')
    expect(errorCode(() => parseBackup('null'))).toBe('not-a-backup')
    expect(errorCode(() => parseBackup(backupText({ app: 'other-app' })))).toBe('not-a-backup')
    expect(errorCode(() => parseBackup(backupText({ version: '1' })))).toBe('not-a-backup')
    expect(errorCode(() => parseBackup(backupText({ version: 0 })))).toBe('not-a-backup')
  })

  it('rejects backups from a newer format version', () => {
    expect(errorCode(() => parseBackup(backupText({ version: BACKUP_VERSION + 1 })))).toBe(
      'unsupported-version'
    )
  })

  it('rejects oversized input before parsing', () => {
    expect(errorCode(() => parseBackup(' '.repeat(MAX_BACKUP_BYTES + 1)))).toBe('too-large')
  })

  it('rejects a backup with nothing usable in it', () => {
    const text = backupText({ prefs: { bogus: 1 }, bookmarks: [{ surahNum: 999 }] })
    expect(errorCode(() => parseBackup(text))).toBe('empty')
  })
})

describe('sanitizeBackupPrefs', () => {
  it('keeps only known keys with values of the right type', () => {
    const prefs = sanitizeBackupPrefs({
      theme: 'dark',
      arabicFontSize: 3,
      translationFontSize: '1.2; color: red',
      contentWidth: 1000,
      animations: 'yes',
      wordHighlight: false,
      translation: '../../evil',
      extraTranslations: ['en.sahih', 'qdc.131', { x: 1 }, 'bad id'],
      verseActions: { share: false, extra: 'x' },
      __proto__: { polluted: true },
      constructor: 'x',
      surah: 5,
      verse: 3,
      downloadedSurahs: [{ reciter: 'alafasy', surah: 1 }],
      bookmarks: []
    })
    expect(prefs).toEqual({
      theme: 'dark',
      arabicFontSize: 3,
      wordHighlight: false,
      extraTranslations: ['en.sahih', 'qdc.131'],
      verseActions: { bookmark: true, share: false, copy: true, tafsir: true }
    })
    expect({}.polluted).toBeUndefined()
  })

  it('returns an empty object for non-object input', () => {
    expect(sanitizeBackupPrefs(null)).toEqual({})
    expect(sanitizeBackupPrefs([1, 2])).toEqual({})
    expect(sanitizeBackupPrefs('theme')).toEqual({})
  })
})

describe('sanitizeBookmark', () => {
  it('rebuilds a bookmark from whitelisted fields', () => {
    const clean = sanitizeBookmark(
      bookmark(1, 0, { note: '  remember  ', translationLang: 'ur', onclick: 'alert(1)' })
    )
    expect(clean.note).toBe('remember')
    expect(clean.translationLang).toBe('ur')
    expect(clean).not.toHaveProperty('onclick')
  })

  it('rejects bookmarks that cannot point at a verse', () => {
    expect(sanitizeBookmark(null)).toBeNull()
    expect(sanitizeBookmark({ surahNum: 0, verseIndex: 0 })).toBeNull()
    expect(sanitizeBookmark({ surahNum: 115, verseIndex: 0 })).toBeNull()
    expect(sanitizeBookmark({ surahNum: 1, verseIndex: -1 })).toBeNull()
    expect(sanitizeBookmark({ surahNum: 1, verseIndex: 1.5 })).toBeNull()
    expect(sanitizeBookmark({ surahNum: '1', verseIndex: 0 })).toBeNull()
  })

  it('coerces and caps loose fields', () => {
    const clean = sanitizeBookmark({
      surahNum: 1,
      verseIndex: 2,
      surahName: 42,
      verseNumber: 'x',
      note: 'n'.repeat(MAX_NOTE_LENGTH + 50),
      translationLang: 'not a lang',
      timestamp: Infinity
    })
    expect(clean.surahName).toBe('')
    expect(clean.verseNumber).toBe(3)
    expect(clean.note).toHaveLength(MAX_NOTE_LENGTH)
    expect(clean).not.toHaveProperty('translationLang')
    expect(clean.timestamp).toBe(0)
  })

  it('drops duplicate bookmarks for the same verse', () => {
    const list = sanitizeBookmarks([
      bookmark(1, 0),
      bookmark(1, 0, { note: 'dup' }),
      bookmark(1, 1)
    ])
    expect(list.map(b => b.verseIndex)).toEqual([0, 1])
    expect(list[0]).not.toHaveProperty('note')
  })
})

describe('mergeBookmarks', () => {
  it('keeps existing bookmarks and appends new ones', () => {
    const merged = mergeBookmarks(
      [bookmark(1, 0), bookmark(2, 254)],
      [bookmark(2, 254), bookmark(36, 0)]
    )
    expect(merged.map(b => `${b.surahNum}:${b.verseIndex}`)).toEqual(['1:0', '2:254', '36:0'])
  })

  it('fills in a note only where the existing bookmark has none', () => {
    const merged = mergeBookmarks(
      [bookmark(1, 0, { note: 'mine' }), bookmark(1, 1)],
      [bookmark(1, 0, { note: 'theirs' }), bookmark(1, 1, { note: 'imported' })]
    )
    expect(merged[0].note).toBe('mine')
    expect(merged[1].note).toBe('imported')
  })
})

describe('store export and import', () => {
  it('exports a versioned file without device-only state', () => {
    const store = usePlayerStore()
    store.theme = 'dark'
    store.bookmarks = [bookmark(1, 0, { note: 'hi' })]
    store.downloadedSurahs = [{ reciter: 'alafasy', surah: 1 }]
    const data = store.exportBackup(new Date('2026-02-03T04:05:06Z'))
    expect(data).toMatchObject({
      app: BACKUP_APP,
      version: BACKUP_VERSION,
      exportedAt: '2026-02-03T04:05:06.000Z'
    })
    expect(data.prefs.theme).toBe('dark')
    expect(data.prefs).not.toHaveProperty('downloadedSurahs')
    expect(data.prefs).not.toHaveProperty('surah')
    expect(data.prefs).not.toHaveProperty('bookmarks')
    expect(data.bookmarks[0].note).toBe('hi')
  })

  it('round-trips through parseBackup and loadPreferences', () => {
    const source = usePlayerStore()
    source.theme = 'dark'
    source.highlightStyle = 'underline'
    source.bookmarks = [bookmark(2, 254, { note: 'Ayat al-Kursi' })]
    const text = JSON.stringify(source.exportBackup())

    setActivePinia(createPinia())
    localStorage.clear()
    const target = usePlayerStore()
    target.importBackup(parseBackup(text), { mode: 'replace' })

    setActivePinia(createPinia())
    const reloaded = usePlayerStore()
    reloaded.loadPreferences()
    expect(reloaded.theme).toBe('dark')
    expect(reloaded.highlightStyle).toBe('underline')
    expect(reloaded.bookmarks).toHaveLength(1)
    expect(reloaded.bookmarks[0].note).toBe('Ayat al-Kursi')
  })

  it('merge keeps current bookmarks and device state and applies imported settings', () => {
    const store = usePlayerStore()
    store.theme = 'light'
    store.wordHighlight = false
    store.currentSurahNum = 18
    store.downloadedSurahs = [{ reciter: 'alafasy', surah: 18 }]
    store.bookmarks = [bookmark(18, 9)]
    store.importBackup(
      parseBackup(
        backupText({ prefs: { theme: 'dark' }, bookmarks: [bookmark(18, 9), bookmark(36, 0)] })
      ),
      { mode: 'merge' }
    )
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY))
    expect(saved.theme).toBe('dark')
    expect(saved.wordHighlight).toBe(false)
    expect(saved.surah).toBe(18)
    expect(saved.downloadedSurahs).toEqual([{ reciter: 'alafasy', surah: 18 }])
    expect(saved.bookmarks.map(b => b.surahNum)).toEqual([18, 36])
  })

  it('replace drops current bookmarks and unlisted settings but keeps device state', () => {
    const store = usePlayerStore()
    store.wordHighlight = false
    store.currentSurahNum = 18
    store.downloadedSurahs = [{ reciter: 'alafasy', surah: 18 }]
    store.bookmarks = [bookmark(18, 9)]
    store.importBackup(parseBackup(backupText()), { mode: 'replace' })
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY))
    expect(saved.theme).toBe('dark')
    expect(saved).not.toHaveProperty('wordHighlight')
    expect(saved.surah).toBe(18)
    expect(saved.downloadedSurahs).toEqual([{ reciter: 'alafasy', surah: 18 }])
    expect(saved.bookmarks.map(b => b.surahNum)).toEqual([2])
  })

  it('drops imported values the store does not recognise', () => {
    const store = usePlayerStore()
    store.theme = 'light'
    store.importBackup(
      parseBackup(
        backupText({
          prefs: {
            theme: 'no-such-theme',
            reciter: 'no-such-reciter',
            uiLanguage: 'xx',
            highlightStyle: 'neon',
            tafsirSource: 999999,
            translation: 'zz.fake',
            extraTranslations: ['en.sahih', 'zz.fake']
          }
        })
      ),
      { mode: 'merge' }
    )
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY))
    expect(saved.theme).toBe('light')
    expect(saved.reciter).toBe(store.currentReciter)
    expect(saved.uiLanguage).toBe('en')
    expect(saved.highlightStyle).toBe('flow')
    expect(saved.tafsirSource).toBe(169)
    expect(saved.translation).toBe(store.currentTranslation)
    expect(saved.extraTranslations).toEqual(['en.sahih'])
  })

  it('blocks later saves from overwriting the import before reload', () => {
    const store = usePlayerStore()
    store.importBackup(parseBackup(backupText()), { mode: 'replace' })
    store.theme = 'light'
    store.bookmarks = []
    store.savePreferences()
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY))
    expect(saved.theme).toBe('dark')
    expect(saved.bookmarks).toHaveLength(1)
  })
})

describe('bookmark notes', () => {
  it('sets, trims, caps and clears a note', () => {
    const store = usePlayerStore()
    store.bookmarks = [bookmark(1, 0)]
    store.setBookmarkNote(0, '  hello  ')
    expect(store.bookmarks[0].note).toBe('hello')
    store.setBookmarkNote(0, 'x'.repeat(MAX_NOTE_LENGTH + 10))
    expect(store.bookmarks[0].note).toHaveLength(MAX_NOTE_LENGTH)
    store.setBookmarkNote(0, '   ')
    expect(store.bookmarks[0]).not.toHaveProperty('note')
    expect(JSON.parse(localStorage.getItem(STORAGE_KEY)).bookmarks[0]).not.toHaveProperty('note')
  })

  it('ignores an out-of-range index', () => {
    const store = usePlayerStore()
    store.setBookmarkNote(3, 'x')
    expect(store.bookmarks).toEqual([])
  })

  it('includes notes in buildBackup output', () => {
    const data = buildBackup({ prefs: {}, bookmarks: [bookmark(1, 0, { note: 'n' })] })
    expect(data.bookmarks[0].note).toBe('n')
  })
})
