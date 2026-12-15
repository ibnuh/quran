import { describe, it, expect } from 'vitest'
import { createI18n } from 'vue-i18n'
import { arabicPluralRule } from './index.js'
import en from './locales/en.js'
import ar from './locales/ar.js'
import ur from './locales/ur.js'

function makeI18n(locale) {
  return createI18n({
    legacy: false,
    locale,
    fallbackLocale: 'en',
    messages: { en, ar, ur },
    pluralRules: { ar: arabicPluralRule }
  }).global
}

describe('pluralized settings messages', () => {
  it('reads naturally in English', () => {
    const { t } = makeI18n('en')
    expect(t('settings.surahsSaved', { count: 0 }, 0)).toBe('0 surahs saved')
    expect(t('settings.surahsSaved', { count: 1 }, 1)).toBe('1 surah saved')
    expect(t('settings.surahsSaved', { count: 2 }, 2)).toBe('2 surahs saved')
    expect(t('settings.repeatTimes', { n: 1 }, 1)).toBe('Play 1 time')
    expect(t('settings.repeatTimes', { n: 3 }, 3)).toBe('Play 3 times')
  })

  it('uses the Arabic dual and few/many forms', () => {
    const { t } = makeI18n('ar')
    expect(t('settings.repeatTimes', { n: 1 }, 1)).toBe('تشغيل مرة واحدة')
    expect(t('settings.repeatTimes', { n: 2 }, 2)).toBe('تشغيل مرتين')
    expect(t('settings.repeatTimes', { n: 10 }, 10)).toBe('تشغيل 10 مرات')
    expect(t('settings.surahsSaved', { count: 0 }, 0)).toBe('لا توجد سور محفوظة')
    expect(t('settings.surahsSaved', { count: 2 }, 2)).toBe('سورتان محفوظتان')
    expect(t('settings.surahsSaved', { count: 5 }, 5)).toBe('5 سور محفوظة')
    expect(t('settings.surahsSaved', { count: 14 }, 14)).toBe('14 سورة محفوظة')
  })

  it('uses singular and plural in Urdu', () => {
    const { t } = makeI18n('ur')
    expect(t('settings.surahsSaved', { count: 1 }, 1)).toBe('1 سورت محفوظ')
    expect(t('settings.surahsSaved', { count: 3 }, 3)).toBe('3 سورتیں محفوظ')
  })
})

describe('arabicPluralRule', () => {
  it('maps counts to the six CLDR categories', () => {
    expect([0, 1, 2, 3, 10, 11, 99, 100, 102, 103].map(n => arabicPluralRule(n, 6))).toEqual([
      0, 1, 2, 3, 3, 4, 4, 5, 5, 3
    ])
  })

  it('defers to the default rule for messages with fewer forms', () => {
    const orgRule = (n, len) => (len === 2 ? (n === 1 ? 0 : 1) : 0)
    expect(arabicPluralRule(1, 2, orgRule)).toBe(0)
    expect(arabicPluralRule(5, 2, orgRule)).toBe(1)
  })
})
