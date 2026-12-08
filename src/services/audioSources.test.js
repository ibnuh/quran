import { describe, it, expect } from 'vitest'
import { audioSourceForUrl, remainingFallbackSources } from './audioSources.js'

describe('audioSourceForUrl', () => {
  it('maps each audio host to its source', () => {
    expect(audioSourceForUrl('https://download.quranicaudio.com/qdc/x/1.mp3')).toBe('qurancdn')
    expect(audioSourceForUrl('https://verses.quran.com/x.mp3')).toBe('qurancdn')
    expect(audioSourceForUrl('https://cdn.mp3quran.net/audio/x/r1/001.mp3')).toBe('mp3quran')
    expect(audioSourceForUrl('https://cdn.islamic.network/quran/audio/1.mp3')).toBe('alquran-cloud')
    expect(audioSourceForUrl('https://everyayah.com/data/x/001001.mp3')).toBe('everyayah')
  })

  it('returns null for unknown or missing URLs', () => {
    expect(audioSourceForUrl('https://example.com/a.mp3')).toBeNull()
    expect(audioSourceForUrl('not a url')).toBeNull()
    expect(audioSourceForUrl(null)).toBeNull()
  })
})

describe('remainingFallbackSources', () => {
  it('only offers sources ranked after the current one', () => {
    expect(remainingFallbackSources('qurancdn')).toEqual(['mp3quran', 'everyayah'])
    expect(remainingFallbackSources('mp3quran')).toEqual(['everyayah'])
    expect(remainingFallbackSources('alquran-cloud')).toEqual(['everyayah'])
    expect(remainingFallbackSources('everyayah')).toEqual([])
  })

  it('skips sources already tried this load', () => {
    expect(remainingFallbackSources('qurancdn', ['mp3quran'])).toEqual(['everyayah'])
    expect(remainingFallbackSources(null, ['everyayah'])).toEqual(['mp3quran'])
  })
})
