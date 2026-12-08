// Display and reading preferences: fonts, theme, layout, highlight and verse
// action options. Their defaults and persistence live in settingsSchema.js.

import { getResponsiveDefaults } from '../../config.js'
import { setUiLocale } from '../../i18n/index.js'
import ARABIC_FONTS, { getFontMetrics } from '../../data/fonts.js'
import { applyThemeToDocument } from '../../data/themes.js'

let autoThemeListenerBound = false
const loadedArabicFontFamilies = new Set()
const pendingArabicFontLoads = new Map()
let latestArabicFontRequestId = 0

export async function ensureArabicFontLoaded(fontId) {
  if (typeof document === 'undefined' || !document.fonts) {
    return
  }

  const font = ARABIC_FONTS.find(f => f.id === fontId)
  if (!font) {
    return
  }

  const primaryFamily = font.family.split(',')[0]?.trim()
  if (!primaryFamily) {
    return
  }

  if (loadedArabicFontFamilies.has(primaryFamily)) {
    return
  }

  let loadPromise = pendingArabicFontLoads.get(primaryFamily)
  if (!loadPromise) {
    loadPromise = Promise.race([
      Promise.all([
        document.fonts.load(`400 1em ${primaryFamily}`, 'بِسْمِ'),
        document.fonts.load(`400 2em ${primaryFamily}`, 'الرَّحْمَٰنِ')
      ]),
      new Promise(resolve => setTimeout(resolve, 2500))
    ])
      .then(() => {
        loadedArabicFontFamilies.add(primaryFamily)
      })
      .catch(() => {
        // Ignore font loading failures and fall back to the browser stack.
      })
      .finally(() => {
        pendingArabicFontLoads.delete(primaryFamily)
      })

    pendingArabicFontLoads.set(primaryFamily, loadPromise)
  }

  await loadPromise
}

export const settingsGetters = {
  arabicFontFamily: state => {
    const font = ARABIC_FONTS.find(f => f.id === state.arabicFont)
    return font ? font.family : ARABIC_FONTS[0].family
  },

  arabicFontMetrics: state => getFontMetrics(state.arabicFont)
}

export const settingsActions = {
  setWordHighlight(val) {
    this.wordHighlight = val
    this.savePreferences()
  },

  setHighlightStyle(style) {
    this.highlightStyle = style
    this.savePreferences()
  },

  setVerseAction(name, value) {
    if (name in this.verseActions) {
      this.verseActions[name] = !!value
      this.savePreferences()
    }
  },

  setTafsirSource(id) {
    this.tafsirSource = id
    this.savePreferences()
  },

  setShowFootnotes(value) {
    this.showFootnotes = !!value
    this.savePreferences()
  },

  setVerseEndOrnament(value) {
    this.verseEndOrnament = !!value
    this.savePreferences()
  },

  setJustifyText(value) {
    this.justifyText = !!value
    this.savePreferences()
  },

  setReadingMode(value) {
    this.readingMode = !!value
    this.savePreferences()
  },

  setReadMode(value) {
    this.readMode = !!value
    this.savePreferences()
  },

  setUiLanguage(code) {
    this.uiLanguage = setUiLocale(code)
    this.savePreferences()
  },

  async applyArabicFont(id, { save = true } = {}) {
    // Apply the id immediately so concurrent savePreferences (e.g. loadSurah)
    // never rewrites localStorage with the previous default font.
    this.arabicFont = id
    if (save) {
      this.savePreferences()
    }
    const requestId = ++latestArabicFontRequestId
    await ensureArabicFontLoaded(id)
    if (requestId !== latestArabicFontRequestId) {
      return
    }
  },

  setArabicFont(id) {
    return this.applyArabicFont(id)
  },

  setArabicFontSize(size) {
    this.arabicFontSize = size
    this.savePreferences()
  },

  setTranslationFontSize(size) {
    this.translationFontSize = size
    this.savePreferences()
  },

  setContentWidth(width) {
    this.contentWidth = width
    this.savePreferences()
  },

  setTheme(id) {
    this.theme = id
    applyThemeToDocument(id)
    this.savePreferences()
  },

  // Re-apply the theme when the OS color scheme changes (only matters for 'auto').
  bindAutoTheme() {
    if (autoThemeListenerBound || typeof window === 'undefined' || !window.matchMedia) {
      return
    }
    autoThemeListenerBound = true
    const mql = window.matchMedia('(prefers-color-scheme: dark)')
    mql.addEventListener('change', () => {
      if (this.theme === 'auto') {
        applyThemeToDocument('auto')
      }
    })
  },

  setAutoHideControls(val) {
    this.autoHideControls = val
    this.savePreferences()
  },

  setAnimations(val) {
    this.animations = val
    document.documentElement.classList.toggle('no-animations', !val)
    this.savePreferences()
  },

  applyResponsiveDefaults() {
    const d = getResponsiveDefaults()
    this.arabicFontSize = d.arabicFontSize
    this.translationFontSize = d.translationFontSize
    this.contentWidth = d.contentWidth
  }
}
