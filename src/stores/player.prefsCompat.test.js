// Characterization tests for the persisted preferences format.
//
// The blobs below are what existing installs have in localStorage. The
// expected values were captured from the store before its preferences code
// was rewritten around a single settings schema, and must not be regenerated:
// if one of these snapshots changes, saved preferences no longer load (or
// save, export, or import) the way they used to.
import { describe, it, expect, beforeEach } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import { usePlayerStore } from './player.js'
import { STORAGE_KEY } from '../config.js'
import { BACKUP_APP, BACKUP_VERSION, parseBackup } from '../utils/backup.js'

const NOW = new Date('2026-01-02T03:04:05.000Z')

// Current format (v3), every key set to a non-default value.
const CURRENT_BLOB = {
  version: 3,
  surah: 36,
  verse: 4,
  reciter: 'abdulbasit-murattal',
  translation: 'en.sahih',
  extraTranslations: ['en.yusufali', 'en.pickthall'],
  arabicFont: 'uthmanic',
  arabicFontSize: 3.25,
  translationFontSize: 1.4,
  contentWidth: 72,
  theme: 'sepia',
  uiLanguage: 'ar',
  autoHideControls: false,
  wordHighlight: false,
  highlightStyle: 'underline',
  verseActions: { bookmark: true, share: false, copy: true, tafsir: false },
  tafsirSource: 168,
  showFootnotes: false,
  verseEndOrnament: true,
  justifyText: true,
  readingMode: true,
  readMode: true,
  tajweed: true,
  mushafMode: true,
  repeatMode: 'verse',
  verseRepeatCount: 3,
  rangeRepeatCount: 2,
  repeatGap: 5,
  abRepeat: { surah: 36, start: 1, end: 6 },
  playbackSpeed: 1.25,
  volume: 0.4,
  animations: false,
  bookmarks: [
    {
      surahNum: 36,
      verseIndex: 0,
      surahName: 'Ya-Sin',
      surahArabicName: 'يس',
      verseNumber: 1,
      verseText: 'يسٓ',
      translationText: 'Ya, Seen.',
      translationLang: 'en',
      timestamp: 1700000000000,
      note: 'Heart of the Quran'
    },
    {
      surahNum: 1,
      verseIndex: 2,
      surahName: 'Al-Faatiha',
      surahArabicName: 'الفاتحة',
      verseNumber: 3,
      verseText: 'ٱلرَّحْمَٰنِ ٱلرَّحِيمِ',
      translationText: 'The Most Compassionate, Most Merciful,',
      timestamp: 1700000001000
    }
  ],
  recentSurahs: [36, 1, 18],
  downloadedSurahs: [
    { reciter: 'abdulbasit-murattal', surah: 36 },
    { reciter: 'alafasy', surah: 1 }
  ]
}

// Unversioned (v1) save: numeric reciter cdnId, numeric quran.com translation,
// and bare surah numbers for downloads.
const V1_BLOB = {
  surah: 2,
  verse: 10,
  reciter: 2,
  translation: 20,
  downloadedSurahs: [1, 2, 999, 'x'],
  theme: 'dark',
  playbackSpeed: 0.75
}

// v2: downloads are still bare surah numbers.
const V2_BLOB = {
  version: 2,
  surah: 18,
  reciter: 'alafasy-alt',
  downloadedSurahs: [18, 0],
  bookmarks: [{ surahNum: 18, verseIndex: 9 }],
  recentSurahs: [18, 2]
}

// Wrong types and out-of-range values in a current-version blob.
const JUNK_BLOB = {
  version: 3,
  surah: 200,
  verse: -1,
  reciter: 'nobody',
  translation: 'xx.unknown',
  extraTranslations: 'en.sahih',
  arabicFont: 'comic-sans',
  arabicFontSize: 0,
  translationFontSize: '2',
  contentWidth: 999,
  theme: 'neon',
  uiLanguage: 'fr',
  autoHideControls: 'yes',
  wordHighlight: 0,
  highlightStyle: 'blink',
  verseActions: { share: 0, copy: false },
  tafsirSource: 'ibn-kathir',
  showFootnotes: 'no',
  verseEndOrnament: 1,
  justifyText: null,
  readingMode: 0,
  readMode: '',
  tajweed: 'true',
  mushafMode: null,
  repeatMode: 'forever',
  verseRepeatCount: 11,
  rangeRepeatCount: 1.5,
  repeatGap: 4,
  abRepeat: { surah: 1, start: 0, end: 99 },
  playbackSpeed: 9,
  volume: -2,
  animations: 'off',
  bookmarks: { surahNum: 1 },
  recentSurahs: [0, 5, 115, '7'],
  downloadedSurahs: [{ reciter: 'nobody', surah: 1 }, { reciter: 'alafasy', surah: 120 }, null]
}

beforeEach(() => {
  setActivePinia(createPinia())
  localStorage.clear()
  document.documentElement.removeAttribute('data-theme')
  document.documentElement.classList.remove('no-animations')
})

function load(blob) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(blob))
  const store = usePlayerStore()
  store.loadPreferences()
  return store
}

function snapshotState(store) {
  return {
    state: JSON.parse(JSON.stringify(store.$state)),
    dataTheme: document.documentElement.getAttribute('data-theme'),
    noAnimations: document.documentElement.classList.contains('no-animations')
  }
}

// The upgrade write runs in a microtask after loadPreferences.
async function storedAfterLoad() {
  await Promise.resolve()
  return localStorage.getItem(STORAGE_KEY)
}

function storedAfterSave(store) {
  store.savePreferences()
  return localStorage.getItem(STORAGE_KEY)
}

describe('saved preferences compatibility', () => {
  it('loads a current-format blob unchanged', async () => {
    const store = load(CURRENT_BLOB)
    expect(snapshotState(store)).toMatchInlineSnapshot(`
      {
        "dataTheme": "sepia",
        "noAnimations": true,
        "state": {
          "abRepeat": {
            "end": 6,
            "start": 1,
          },
          "animations": false,
          "arabicFont": "uthmanic",
          "arabicFontSize": 3.25,
          "audioDurationMs": 0,
          "audioErrorKind": null,
          "audioFallbackPending": false,
          "audioFallbacksTried": [],
          "audioLoading": false,
          "audioUnavailable": false,
          "audioUrl": null,
          "audioUrls": [],
          "autoHideControls": false,
          "bookmarks": [
            {
              "note": "Heart of the Quran",
              "surahArabicName": "يس",
              "surahName": "Ya-Sin",
              "surahNum": 36,
              "timestamp": 1700000000000,
              "translationLang": "en",
              "translationText": "Ya, Seen.",
              "verseIndex": 0,
              "verseNumber": 1,
              "verseText": "يسٓ",
            },
            {
              "surahArabicName": "الفاتحة",
              "surahName": "Al-Faatiha",
              "surahNum": 1,
              "timestamp": 1700000001000,
              "translationText": "The Most Compassionate, Most Merciful,",
              "verseIndex": 2,
              "verseNumber": 3,
              "verseText": "ٱلرَّحْمَٰنِ ٱلرَّحِيمِ",
            },
          ],
          "contentWidth": 72,
          "currentReciter": "abdulbasit-murattal",
          "currentSurahNum": 36,
          "currentTranslation": "en.sahih",
          "currentVerseIndex": 4,
          "currentWordIndex": -1,
          "downloadError": false,
          "downloadProgress": null,
          "downloadedSurahs": [
            {
              "reciter": "abdulbasit-murattal",
              "surah": 36,
            },
            {
              "reciter": "alafasy",
              "surah": 1,
            },
          ],
          "downloadingSurah": null,
          "error": null,
          "errorKind": null,
          "extraTranslationVerses": [],
          "extraTranslations": [
            "en.yusufali",
            "en.pickthall",
          ],
          "highlightStyle": "underline",
          "importPending": false,
          "isLoading": false,
          "justifyText": true,
          "mushafMode": true,
          "playbackMode": null,
          "playbackSpeed": 1.25,
          "qcfVerses": [],
          "rangeRepeatCount": 2,
          "readMode": true,
          "readingMode": true,
          "recentSurahs": [
            36,
            1,
            18,
          ],
          "repeatGap": 5,
          "repeatMode": "verse",
          "showFootnotes": false,
          "tafsirSource": 168,
          "tajweed": true,
          "tajweedVerses": [],
          "theme": "sepia",
          "translationFontSize": 1.4,
          "translationVerses": [],
          "uiLanguage": "ar",
          "verseActions": {
            "bookmark": true,
            "copy": true,
            "share": false,
            "tafsir": false,
          },
          "verseEndOrnament": true,
          "verseRepeatCount": 3,
          "verseTimings": [],
          "verses": [],
          "volume": 0.4,
          "wordHighlight": false,
        },
      }
    `)
    // Already current: no upgrade write, storage is the original blob.
    expect(await storedAfterLoad()).toBe(JSON.stringify(CURRENT_BLOB))
    expect(storedAfterSave(store)).toMatchInlineSnapshot(
      `"{"version":3,"surah":36,"verse":4,"reciter":"abdulbasit-murattal","translation":"en.sahih","extraTranslations":["en.yusufali","en.pickthall"],"arabicFont":"uthmanic","arabicFontSize":3.25,"translationFontSize":1.4,"contentWidth":72,"theme":"sepia","uiLanguage":"ar","autoHideControls":false,"wordHighlight":false,"highlightStyle":"underline","verseActions":{"bookmark":true,"share":false,"copy":true,"tafsir":false},"tafsirSource":168,"showFootnotes":false,"verseEndOrnament":true,"justifyText":true,"readingMode":true,"readMode":true,"tajweed":true,"mushafMode":true,"repeatMode":"verse","verseRepeatCount":3,"rangeRepeatCount":2,"repeatGap":5,"abRepeat":{"surah":36,"start":1,"end":6},"playbackSpeed":1.25,"volume":0.4,"animations":false,"bookmarks":[{"surahNum":36,"verseIndex":0,"surahName":"Ya-Sin","surahArabicName":"يس","verseNumber":1,"verseText":"يسٓ","translationText":"Ya, Seen.","timestamp":1700000000000,"translationLang":"en","note":"Heart of the Quran"},{"surahNum":1,"verseIndex":2,"surahName":"Al-Faatiha","surahArabicName":"الفاتحة","verseNumber":3,"verseText":"ٱلرَّحْمَٰنِ ٱلرَّحِيمِ","translationText":"The Most Compassionate, Most Merciful,","timestamp":1700000001000}],"recentSurahs":[36,1,18],"downloadedSurahs":[{"reciter":"abdulbasit-murattal","surah":36},{"reciter":"alafasy","surah":1}]}"`
    )
  })

  it('migrates and loads an unversioned (v1) blob', async () => {
    const store = load(V1_BLOB)
    expect(snapshotState(store)).toMatchInlineSnapshot(`
      {
        "dataTheme": "dark",
        "noAnimations": false,
        "state": {
          "abRepeat": null,
          "animations": true,
          "arabicFont": "amiri-quran",
          "arabicFontSize": 3.2,
          "audioDurationMs": 0,
          "audioErrorKind": null,
          "audioFallbackPending": false,
          "audioFallbacksTried": [],
          "audioLoading": false,
          "audioUnavailable": false,
          "audioUrl": null,
          "audioUrls": [],
          "autoHideControls": true,
          "bookmarks": [],
          "contentWidth": 80,
          "currentReciter": "abdulbasit-murattal",
          "currentSurahNum": 2,
          "currentTranslation": "qdc.20",
          "currentVerseIndex": 10,
          "currentWordIndex": -1,
          "downloadError": false,
          "downloadProgress": null,
          "downloadedSurahs": [
            {
              "reciter": "abdulbasit-murattal",
              "surah": 1,
            },
            {
              "reciter": "abdulbasit-murattal",
              "surah": 2,
            },
          ],
          "downloadingSurah": null,
          "error": null,
          "errorKind": null,
          "extraTranslationVerses": [],
          "extraTranslations": [],
          "highlightStyle": "flow",
          "importPending": false,
          "isLoading": false,
          "justifyText": false,
          "mushafMode": false,
          "playbackMode": null,
          "playbackSpeed": 0.75,
          "qcfVerses": [],
          "rangeRepeatCount": 0,
          "readMode": false,
          "readingMode": false,
          "recentSurahs": [],
          "repeatGap": 0,
          "repeatMode": "none",
          "showFootnotes": true,
          "tafsirSource": 169,
          "tajweed": false,
          "tajweedVerses": [],
          "theme": "dark",
          "translationFontSize": 1.3,
          "translationVerses": [],
          "uiLanguage": "en",
          "verseActions": {
            "bookmark": true,
            "copy": true,
            "share": true,
            "tafsir": true,
          },
          "verseEndOrnament": false,
          "verseRepeatCount": 0,
          "verseTimings": [],
          "verses": [],
          "volume": 1,
          "wordHighlight": true,
        },
      }
    `)
    expect(await storedAfterLoad()).toMatchInlineSnapshot(
      `"{"version":3,"surah":2,"verse":10,"reciter":"abdulbasit-murattal","translation":"qdc.20","extraTranslations":[],"arabicFont":"amiri-quran","arabicFontSize":3.2,"translationFontSize":1.3,"contentWidth":80,"theme":"dark","uiLanguage":"en","autoHideControls":true,"wordHighlight":true,"highlightStyle":"flow","verseActions":{"bookmark":true,"share":true,"copy":true,"tafsir":true},"tafsirSource":169,"showFootnotes":true,"verseEndOrnament":false,"justifyText":false,"readingMode":false,"readMode":false,"tajweed":false,"mushafMode":false,"repeatMode":"none","verseRepeatCount":0,"rangeRepeatCount":0,"repeatGap":0,"abRepeat":null,"playbackSpeed":0.75,"volume":1,"animations":true,"bookmarks":[],"recentSurahs":[],"downloadedSurahs":[{"reciter":"abdulbasit-murattal","surah":1},{"reciter":"abdulbasit-murattal","surah":2}]}"`
    )
  })

  it('migrates and loads a v2 blob', async () => {
    const store = load(V2_BLOB)
    expect(snapshotState(store)).toMatchInlineSnapshot(`
      {
        "dataTheme": null,
        "noAnimations": false,
        "state": {
          "abRepeat": null,
          "animations": true,
          "arabicFont": "amiri-quran",
          "arabicFontSize": 3.2,
          "audioDurationMs": 0,
          "audioErrorKind": null,
          "audioFallbackPending": false,
          "audioFallbacksTried": [],
          "audioLoading": false,
          "audioUnavailable": false,
          "audioUrl": null,
          "audioUrls": [],
          "autoHideControls": true,
          "bookmarks": [
            {
              "surahArabicName": "",
              "surahName": "",
              "surahNum": 18,
              "timestamp": 0,
              "translationText": "",
              "verseIndex": 9,
              "verseNumber": 10,
              "verseText": "",
            },
          ],
          "contentWidth": 80,
          "currentReciter": "alafasy-alt",
          "currentSurahNum": 18,
          "currentTranslation": "en.sahih",
          "currentVerseIndex": 0,
          "currentWordIndex": -1,
          "downloadError": false,
          "downloadProgress": null,
          "downloadedSurahs": [
            {
              "reciter": "alafasy-alt",
              "surah": 18,
            },
          ],
          "downloadingSurah": null,
          "error": null,
          "errorKind": null,
          "extraTranslationVerses": [],
          "extraTranslations": [],
          "highlightStyle": "flow",
          "importPending": false,
          "isLoading": false,
          "justifyText": false,
          "mushafMode": false,
          "playbackMode": null,
          "playbackSpeed": 1,
          "qcfVerses": [],
          "rangeRepeatCount": 0,
          "readMode": false,
          "readingMode": false,
          "recentSurahs": [
            18,
            2,
          ],
          "repeatGap": 0,
          "repeatMode": "none",
          "showFootnotes": true,
          "tafsirSource": 169,
          "tajweed": false,
          "tajweedVerses": [],
          "theme": "light",
          "translationFontSize": 1.3,
          "translationVerses": [],
          "uiLanguage": "en",
          "verseActions": {
            "bookmark": true,
            "copy": true,
            "share": true,
            "tafsir": true,
          },
          "verseEndOrnament": false,
          "verseRepeatCount": 0,
          "verseTimings": [],
          "verses": [],
          "volume": 1,
          "wordHighlight": true,
        },
      }
    `)
    expect(await storedAfterLoad()).toMatchInlineSnapshot(
      `"{"version":3,"surah":18,"verse":0,"reciter":"alafasy-alt","translation":"en.sahih","extraTranslations":[],"arabicFont":"amiri-quran","arabicFontSize":3.2,"translationFontSize":1.3,"contentWidth":80,"theme":"light","uiLanguage":"en","autoHideControls":true,"wordHighlight":true,"highlightStyle":"flow","verseActions":{"bookmark":true,"share":true,"copy":true,"tafsir":true},"tafsirSource":169,"showFootnotes":true,"verseEndOrnament":false,"justifyText":false,"readingMode":false,"readMode":false,"tajweed":false,"mushafMode":false,"repeatMode":"none","verseRepeatCount":0,"rangeRepeatCount":0,"repeatGap":0,"abRepeat":null,"playbackSpeed":1,"volume":1,"animations":true,"bookmarks":[{"surahNum":18,"verseIndex":9,"surahName":"","surahArabicName":"","verseNumber":10,"verseText":"","translationText":"","timestamp":0}],"recentSurahs":[18,2],"downloadedSurahs":[{"reciter":"alafasy-alt","surah":18}]}"`
    )
  })

  it('drops invalid values from a junk blob', async () => {
    const store = load(JUNK_BLOB)
    expect(snapshotState(store)).toMatchInlineSnapshot(`
      {
        "dataTheme": null,
        "noAnimations": false,
        "state": {
          "abRepeat": null,
          "animations": "off",
          "arabicFont": "amiri-quran",
          "arabicFontSize": 3.2,
          "audioDurationMs": 0,
          "audioErrorKind": null,
          "audioFallbackPending": false,
          "audioFallbacksTried": [],
          "audioLoading": false,
          "audioUnavailable": false,
          "audioUrl": null,
          "audioUrls": [],
          "autoHideControls": "yes",
          "bookmarks": [],
          "contentWidth": 999,
          "currentReciter": "alafasy",
          "currentSurahNum": 1,
          "currentTranslation": "xx.unknown",
          "currentVerseIndex": 0,
          "currentWordIndex": -1,
          "downloadError": false,
          "downloadProgress": null,
          "downloadedSurahs": [],
          "downloadingSurah": null,
          "error": null,
          "errorKind": null,
          "extraTranslationVerses": [],
          "extraTranslations": [],
          "highlightStyle": "flow",
          "importPending": false,
          "isLoading": false,
          "justifyText": false,
          "mushafMode": false,
          "playbackMode": null,
          "playbackSpeed": 2,
          "qcfVerses": [],
          "rangeRepeatCount": 0,
          "readMode": false,
          "readingMode": false,
          "recentSurahs": [
            5,
          ],
          "repeatGap": 0,
          "repeatMode": "none",
          "showFootnotes": true,
          "tafsirSource": 169,
          "tajweed": true,
          "tajweedVerses": [],
          "theme": "light",
          "translationFontSize": "2",
          "translationVerses": [],
          "uiLanguage": "en",
          "verseActions": {
            "bookmark": true,
            "copy": false,
            "share": true,
            "tafsir": true,
          },
          "verseEndOrnament": true,
          "verseRepeatCount": 0,
          "verseTimings": [],
          "verses": [],
          "volume": 0,
          "wordHighlight": 0,
        },
      }
    `)
    expect(storedAfterSave(store)).toMatchInlineSnapshot(
      `"{"version":3,"surah":1,"verse":0,"reciter":"alafasy","translation":"xx.unknown","extraTranslations":[],"arabicFont":"amiri-quran","arabicFontSize":3.2,"translationFontSize":"2","contentWidth":999,"theme":"light","uiLanguage":"en","autoHideControls":"yes","wordHighlight":0,"highlightStyle":"flow","verseActions":{"bookmark":true,"share":true,"copy":false,"tafsir":true},"tafsirSource":169,"showFootnotes":true,"verseEndOrnament":true,"justifyText":false,"readingMode":false,"readMode":false,"tajweed":true,"mushafMode":false,"repeatMode":"none","verseRepeatCount":0,"rangeRepeatCount":0,"repeatGap":0,"abRepeat":null,"playbackSpeed":2,"volume":0,"animations":"off","bookmarks":[],"recentSurahs":[5],"downloadedSurahs":[]}"`
    )
  })

  it('starts from defaults with nothing saved', () => {
    const store = usePlayerStore()
    store.loadPreferences()
    expect(snapshotState(store)).toMatchInlineSnapshot(`
      {
        "dataTheme": null,
        "noAnimations": false,
        "state": {
          "abRepeat": null,
          "animations": true,
          "arabicFont": "amiri-quran",
          "arabicFontSize": 3.2,
          "audioDurationMs": 0,
          "audioErrorKind": null,
          "audioFallbackPending": false,
          "audioFallbacksTried": [],
          "audioLoading": false,
          "audioUnavailable": false,
          "audioUrl": null,
          "audioUrls": [],
          "autoHideControls": true,
          "bookmarks": [],
          "contentWidth": 80,
          "currentReciter": "alafasy",
          "currentSurahNum": 1,
          "currentTranslation": "en.sahih",
          "currentVerseIndex": 0,
          "currentWordIndex": -1,
          "downloadError": false,
          "downloadProgress": null,
          "downloadedSurahs": [],
          "downloadingSurah": null,
          "error": null,
          "errorKind": null,
          "extraTranslationVerses": [],
          "extraTranslations": [],
          "highlightStyle": "flow",
          "importPending": false,
          "isLoading": false,
          "justifyText": false,
          "mushafMode": false,
          "playbackMode": null,
          "playbackSpeed": 1,
          "qcfVerses": [],
          "rangeRepeatCount": 0,
          "readMode": false,
          "readingMode": false,
          "recentSurahs": [],
          "repeatGap": 0,
          "repeatMode": "none",
          "showFootnotes": true,
          "tafsirSource": 169,
          "tajweed": false,
          "tajweedVerses": [],
          "theme": "light",
          "translationFontSize": 1.3,
          "translationVerses": [],
          "uiLanguage": "en",
          "verseActions": {
            "bookmark": true,
            "copy": true,
            "share": true,
            "tafsir": true,
          },
          "verseEndOrnament": false,
          "verseRepeatCount": 0,
          "verseTimings": [],
          "verses": [],
          "volume": 1,
          "wordHighlight": true,
        },
      }
    `)
    expect(storedAfterSave(store)).toMatchInlineSnapshot(
      `"{"version":3,"surah":1,"verse":0,"reciter":"alafasy","translation":"en.sahih","extraTranslations":[],"arabicFont":"amiri-quran","arabicFontSize":3.2,"translationFontSize":1.3,"contentWidth":80,"theme":"light","uiLanguage":"en","autoHideControls":true,"wordHighlight":true,"highlightStyle":"flow","verseActions":{"bookmark":true,"share":true,"copy":true,"tafsir":true},"tafsirSource":169,"showFootnotes":true,"verseEndOrnament":false,"justifyText":false,"readingMode":false,"readMode":false,"tajweed":false,"mushafMode":false,"repeatMode":"none","verseRepeatCount":0,"rangeRepeatCount":0,"repeatGap":0,"abRepeat":null,"playbackSpeed":1,"volume":1,"animations":true,"bookmarks":[],"recentSurahs":[],"downloadedSurahs":[]}"`
    )
  })

  it('exports the same backup', () => {
    const store = load(CURRENT_BLOB)
    expect(store.exportBackup(NOW)).toMatchInlineSnapshot(`
      {
        "app": "quran-player",
        "bookmarks": [
          {
            "note": "Heart of the Quran",
            "surahArabicName": "يس",
            "surahName": "Ya-Sin",
            "surahNum": 36,
            "timestamp": 1700000000000,
            "translationLang": "en",
            "translationText": "Ya, Seen.",
            "verseIndex": 0,
            "verseNumber": 1,
            "verseText": "يسٓ",
          },
          {
            "surahArabicName": "الفاتحة",
            "surahName": "Al-Faatiha",
            "surahNum": 1,
            "timestamp": 1700000001000,
            "translationText": "The Most Compassionate, Most Merciful,",
            "verseIndex": 2,
            "verseNumber": 3,
            "verseText": "ٱلرَّحْمَٰنِ ٱلرَّحِيمِ",
          },
        ],
        "exportedAt": "2026-01-02T03:04:05.000Z",
        "prefs": {
          "animations": false,
          "arabicFont": "uthmanic",
          "arabicFontSize": 3.25,
          "autoHideControls": false,
          "contentWidth": 72,
          "extraTranslations": [
            "en.yusufali",
            "en.pickthall",
          ],
          "highlightStyle": "underline",
          "justifyText": true,
          "mushafMode": true,
          "playbackSpeed": 1.25,
          "rangeRepeatCount": 2,
          "readMode": true,
          "readingMode": true,
          "recentSurahs": [
            36,
            1,
            18,
          ],
          "reciter": "abdulbasit-murattal",
          "repeatGap": 5,
          "repeatMode": "verse",
          "showFootnotes": false,
          "tafsirSource": 168,
          "tajweed": true,
          "theme": "sepia",
          "translation": "en.sahih",
          "translationFontSize": 1.4,
          "uiLanguage": "ar",
          "verseActions": {
            "bookmark": true,
            "copy": true,
            "share": false,
            "tafsir": false,
          },
          "verseEndOrnament": true,
          "verseRepeatCount": 3,
          "volume": 0.4,
          "wordHighlight": false,
        },
        "version": 1,
      }
    `)
  })

  it('imports a backup in merge and replace mode the same way', () => {
    // Through parseBackup, as the Settings import does.
    const backup = parseBackup(
      JSON.stringify({
        app: BACKUP_APP,
        version: BACKUP_VERSION,
        prefs: {
          ...JUNK_BLOB,
          reciter: 'alafasy',
          translation: 'en.yusufali',
          theme: 'midnight',
          playbackSpeed: 2,
          recentSurahs: [3, 4]
        },
        bookmarks: [
          { surahNum: 36, verseIndex: 0, note: 'Imported note' },
          { surahNum: 2, verseIndex: 254, verseNumber: 255, timestamp: 5 }
        ]
      })
    )

    const merged = load(CURRENT_BLOB)
    merged.importBackup(backup, { mode: 'merge' })
    expect(JSON.parse(localStorage.getItem(STORAGE_KEY))).toMatchInlineSnapshot(`
      {
        "abRepeat": {
          "end": 6,
          "start": 1,
          "surah": 36,
        },
        "animations": false,
        "arabicFont": "uthmanic",
        "arabicFontSize": 3.25,
        "autoHideControls": false,
        "bookmarks": [
          {
            "note": "Heart of the Quran",
            "surahArabicName": "يس",
            "surahName": "Ya-Sin",
            "surahNum": 36,
            "timestamp": 1700000000000,
            "translationLang": "en",
            "translationText": "Ya, Seen.",
            "verseIndex": 0,
            "verseNumber": 1,
            "verseText": "يسٓ",
          },
          {
            "surahArabicName": "الفاتحة",
            "surahName": "Al-Faatiha",
            "surahNum": 1,
            "timestamp": 1700000001000,
            "translationText": "The Most Compassionate, Most Merciful,",
            "verseIndex": 2,
            "verseNumber": 3,
            "verseText": "ٱلرَّحْمَٰنِ ٱلرَّحِيمِ",
          },
          {
            "surahArabicName": "",
            "surahName": "",
            "surahNum": 2,
            "timestamp": 5,
            "translationText": "",
            "verseIndex": 254,
            "verseNumber": 255,
            "verseText": "",
          },
        ],
        "contentWidth": 72,
        "downloadedSurahs": [
          {
            "reciter": "abdulbasit-murattal",
            "surah": 36,
          },
          {
            "reciter": "alafasy",
            "surah": 1,
          },
        ],
        "extraTranslations": [
          "en.yusufali",
          "en.pickthall",
        ],
        "highlightStyle": "underline",
        "justifyText": true,
        "mushafMode": true,
        "playbackSpeed": 2,
        "rangeRepeatCount": 2,
        "readMode": true,
        "readingMode": true,
        "recentSurahs": [
          3,
          4,
        ],
        "reciter": "alafasy",
        "repeatGap": 5,
        "repeatMode": "verse",
        "showFootnotes": false,
        "surah": 36,
        "tafsirSource": 168,
        "tajweed": true,
        "theme": "midnight",
        "translation": "en.yusufali",
        "translationFontSize": 1.4,
        "uiLanguage": "ar",
        "verse": 4,
        "verseActions": {
          "bookmark": true,
          "copy": false,
          "share": true,
          "tafsir": true,
        },
        "verseEndOrnament": true,
        "verseRepeatCount": 3,
        "version": 3,
        "volume": 0.4,
        "wordHighlight": false,
      }
    `)

    setActivePinia(createPinia())
    const replaced = load(CURRENT_BLOB)
    replaced.importBackup(backup, { mode: 'replace' })
    expect(JSON.parse(localStorage.getItem(STORAGE_KEY))).toMatchInlineSnapshot(`
      {
        "bookmarks": [
          {
            "note": "Imported note",
            "surahArabicName": "",
            "surahName": "",
            "surahNum": 36,
            "timestamp": 0,
            "translationText": "",
            "verseIndex": 0,
            "verseNumber": 1,
            "verseText": "",
          },
          {
            "surahArabicName": "",
            "surahName": "",
            "surahNum": 2,
            "timestamp": 5,
            "translationText": "",
            "verseIndex": 254,
            "verseNumber": 255,
            "verseText": "",
          },
        ],
        "downloadedSurahs": [
          {
            "reciter": "abdulbasit-murattal",
            "surah": 36,
          },
          {
            "reciter": "alafasy",
            "surah": 1,
          },
        ],
        "playbackSpeed": 2,
        "recentSurahs": [
          3,
          4,
        ],
        "reciter": "alafasy",
        "surah": 36,
        "theme": "midnight",
        "translation": "en.yusufali",
        "verse": 4,
        "verseActions": {
          "bookmark": true,
          "copy": false,
          "share": true,
          "tafsir": true,
        },
        "version": 3,
      }
    `)
  })
})
