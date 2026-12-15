import { createI18n } from 'vue-i18n'
import en from './locales/en.js'

// Supported UI locales. dir drives layout mirroring for right-to-left languages.
export const UI_LOCALES = [
  { code: 'en', name: 'English', dir: 'ltr' },
  { code: 'ar', name: 'العربية', dir: 'rtl' },
  { code: 'ur', name: 'اردو', dir: 'rtl' }
]

// Arabic has six plural forms (CLDR: zero, one, two, few, many, other). Messages
// that spell out all six use them; shorter ones fall back to the default rule.
export function arabicPluralRule(choice, choicesLength, orgRule) {
  if (choicesLength < 6) {
    return orgRule ? orgRule(choice, choicesLength) : Math.min(Math.abs(choice), choicesLength - 1)
  }
  const n = Math.abs(choice)
  const mod100 = n % 100
  if (n === 0) {
    return 0
  }
  if (n === 1) {
    return 1
  }
  if (n === 2) {
    return 2
  }
  if (mod100 >= 3 && mod100 <= 10) {
    return 3
  }
  if (mod100 >= 11) {
    return 4
  }
  return 5
}

export const i18n = createI18n({
  legacy: false,
  globalInjection: true,
  locale: 'en',
  fallbackLocale: 'en',
  // English ships in the entry chunk as the fallback; the others load on demand
  // (and are precached by the service worker, so they still work offline).
  messages: { en },
  missingWarn: false,
  fallbackWarn: false,
  pluralRules: { ar: arabicPluralRule }
})

const LOCALE_LOADERS = {
  ar: () => import('./locales/ar.js'),
  ur: () => import('./locales/ur.js')
}
const pendingLoads = new Map()
let requestedLocale = 'en'

export function isLocaleLoaded(code) {
  return i18n.global.availableLocales.includes(code)
}

// Fetch a locale's messages once. Resolves true when they are available and
// false when the chunk failed to load (the UI then stays in English); never rejects.
export function loadLocaleMessages(code) {
  if (isLocaleLoaded(code)) {
    return Promise.resolve(true)
  }
  const loader = LOCALE_LOADERS[code]
  if (!loader) {
    return Promise.resolve(false)
  }
  if (!pendingLoads.has(code)) {
    const load = loader()
      .then(mod => {
        i18n.global.setLocaleMessage(code, mod.default)
        return true
      })
      .catch(() => {
        // Allow a retry on the next switch (e.g. after coming back online).
        pendingLoads.delete(code)
        return false
      })
    pendingLoads.set(code, load)
  }
  return pendingLoads.get(code)
}

function applyLocale(loc) {
  i18n.global.locale.value = loc.code
  if (typeof document !== 'undefined') {
    document.documentElement.setAttribute('lang', loc.code)
    document.documentElement.setAttribute('dir', loc.dir)
  }
}

// Translate from non-component code (store, composables).
export function t(key, params) {
  return i18n.global.t(key, params || {})
}

// Apply a UI locale: switch messages and set the document lang/dir for RTL mirroring.
// Returns the resolved code synchronously (callers persist it). When the
// locale's messages are not loaded yet, the switch happens once they arrive,
// so lang/dir never disagree with the text on screen.
export function setUiLocale(code) {
  const loc = UI_LOCALES.find(l => l.code === code) || UI_LOCALES[0]
  requestedLocale = loc.code
  if (isLocaleLoaded(loc.code)) {
    applyLocale(loc)
  } else {
    void loadLocaleMessages(loc.code).then(ok => {
      // Ignore a slow load the user has already switched away from.
      if (ok && requestedLocale === loc.code) {
        applyLocale(loc)
      }
    })
  }
  return loc.code
}

// Pick an initial UI locale from the browser languages.
export function detectUiLocale() {
  const langs = (typeof navigator !== 'undefined' &&
    (navigator.languages || [navigator.language])) || ['en']
  for (const l of langs) {
    const code = (l || '').split('-')[0].toLowerCase()
    if (UI_LOCALES.some(x => x.code === code)) {
      return code
    }
  }
  return 'en'
}
