import { defineStore } from 'pinia'
import { isRepeatCount, prefDefaults } from './player/settingsSchema.js'
import { preferencesActions, preferencesState } from './player/preferences.js'
import { settingsActions, settingsGetters } from './player/settings.js'
import { libraryActions, libraryGetters, libraryState } from './player/library.js'
import { surahLoaderActions, surahLoaderGetters, surahLoaderState } from './player/surahLoader.js'
import { REPEAT_GAP_OPTIONS } from '../config.js'
import SURAHS from '../data/surahs.js'
import RECITERS from '../data/reciters.js'
import JUZS, { getJuzForVerse } from '../data/juzs.js'

export const usePlayerStore = defineStore('player', {
  state: () => ({
    // Every persisted preference, with its default (see settingsSchema.js).
    ...prefDefaults(),
    ...preferencesState(),
    ...libraryState(),
    ...surahLoaderState(),
    currentWordIndex: -1
  }),

  getters: {
    ...settingsGetters,
    ...libraryGetters,
    ...surahLoaderGetters,
    currentSurah: state => SURAHS.find(s => s.number === state.currentSurahNum),
    currentReciterData: state => RECITERS.find(r => r.id === state.currentReciter),
    currentVerse: state => state.verses[state.currentVerseIndex] || null,
    currentTranslationVerse: state => state.translationVerses[state.currentVerseIndex] || null,
    totalVerses: state => state.verses.length,
    showBismillah: state =>
      state.currentSurahNum !== 1 && state.currentSurahNum !== 9 && state.currentVerseIndex === 0,
    canPrevVerse: state => state.currentVerseIndex > 0,
    canNextVerse: state => state.currentVerseIndex < state.verses.length - 1,
    canPrevSurah: state => state.currentSurahNum > 1,
    canNextSurah: state => state.currentSurahNum < 114,
    currentJuz: state => {
      const verse = state.verses[state.currentVerseIndex]
      if (!verse) {
        return 1
      }
      return getJuzForVerse(state.currentSurahNum, verse.number)
    }
  },

  actions: {
    ...preferencesActions,
    ...settingsActions,
    ...libraryActions,
    ...surahLoaderActions,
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
    }
  }
})
