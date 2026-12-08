import { describe, it, expect } from 'vitest'
import TRANSLATIONS, { LANGUAGES, getTranslationLanguage } from './translations.js'

describe('getTranslationLanguage', () => {
  it('returns the language of a listed translation', () => {
    expect(getTranslationLanguage('en.sahih')).toBe('en')
    expect(getTranslationLanguage('qdc.798')).toBe('yuw')
  })

  it('maps every listed translation to a known language code', () => {
    const codes = new Set(LANGUAGES.map(l => l.code))
    for (const t of TRANSLATIONS) {
      expect(codes.has(getTranslationLanguage(t.identifier))).toBe(true)
    }
  })

  it('falls back to a known <lang>.<name> prefix', () => {
    expect(getTranslationLanguage('ur.someone')).toBe('ur')
  })

  it('returns undefined when the language is unknown', () => {
    expect(getTranslationLanguage('qdc.999999')).toBeUndefined()
    expect(getTranslationLanguage('xx.unknown')).toBeUndefined()
    expect(getTranslationLanguage(42)).toBeUndefined()
    expect(getTranslationLanguage(undefined)).toBeUndefined()
  })
})
