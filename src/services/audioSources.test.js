import { describe, it, expect } from 'vitest'
import {
  audioSourceForUrl,
  remainingFallbackSources,
  downloadEveryAyahFolder,
  downloadableVerseUrls
} from './audioSources.js'
import RECITERS from '../data/reciters.js'

const reciter = id => RECITERS.find(r => r.id === id)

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

describe('downloadEveryAyahFolder', () => {
  it("uses the reciter's own everyayah folder", () => {
    expect(downloadEveryAyahFolder(reciter('jibreel'))).toBe('Muhammad_Jibreel_128kbps')
    expect(downloadEveryAyahFolder(reciter('husary-muallim'))).toBe('Husary_Muallim_128kbps')
  })

  it('borrows the folder of the one reciter that shares its alquran.cloud edition', () => {
    // minshawi-kids falls back to ar.minshawi, which is Minshawy_Murattal_128kbps.
    expect(downloadEveryAyahFolder(reciter('minshawi-kids'))).toBe('Minshawy_Murattal_128kbps')
  })

  it('gives up when the shared edition is ambiguous or missing', () => {
    const list = [
      { id: 'a', cloudId: 'ar.x', everyAyah: 'X1' },
      { id: 'b', cloudId: 'ar.x', everyAyah: 'X2' }
    ]
    expect(downloadEveryAyahFolder({ id: 'c', cloudId: 'ar.x' }, list)).toBe(null)
    expect(downloadEveryAyahFolder({ id: 'd', cloudId: 'ar.y' }, list)).toBe(null)
    expect(downloadEveryAyahFolder({ id: 'e', cloudId: null }, list)).toBe(null)
    expect(downloadEveryAyahFolder(undefined)).toBe(null)
  })
})

describe('downloadableVerseUrls', () => {
  const cloud = (edition, numbers) =>
    numbers.map(n => `https://cdn.islamic.network/quran/audio/128/${edition}/${n}.mp3`)

  it('maps cdn.islamic.network verses to everyayah by position', () => {
    // Al-Ikhlas (112) is ayahs 6222-6225 in alquran.cloud's global numbering.
    const urls = cloud('ar.muhammadjibreel', [6222, 6223, 6224, 6225])
    expect(downloadableVerseUrls(reciter('jibreel'), 112, urls, 4)).toEqual([
      'https://everyayah.com/data/Muhammad_Jibreel_128kbps/112001.mp3',
      'https://everyayah.com/data/Muhammad_Jibreel_128kbps/112002.mp3',
      'https://everyayah.com/data/Muhammad_Jibreel_128kbps/112003.mp3',
      'https://everyayah.com/data/Muhammad_Jibreel_128kbps/112004.mp3'
    ])
  })

  it('maps the minshawi-kids fallback through ar.minshawi', () => {
    const urls = cloud('ar.minshawi', [6222, 6223, 6224, 6225])
    expect(downloadableVerseUrls(reciter('minshawi-kids'), 112, urls, 4)[0]).toBe(
      'https://everyayah.com/data/Minshawy_Murattal_128kbps/112001.mp3'
    )
  })

  it('leaves CORS-enabled URLs unchanged', () => {
    const urls = ['https://everyayah.com/data/Alafasy_128kbps/001001.mp3']
    expect(downloadableVerseUrls(reciter('alafasy'), 1, urls, 7)).toBe(urls)
  })

  it('returns null when the cdn.islamic.network URLs cannot be mapped', () => {
    const urls = cloud('ar.muhammadjibreel', [6222, 6223, 6224, 6225])
    // Count does not match the surah.
    expect(downloadableVerseUrls(reciter('jibreel'), 112, urls.slice(1), 4)).toBe(null)
    // No everyayah folder to map to.
    expect(downloadableVerseUrls({ id: 'x', cloudId: 'ar.none' }, 112, urls, 4)).toBe(null)
    // Mixed hosts.
    const mixed = [
      ...urls.slice(0, 3),
      'https://everyayah.com/data/Muhammad_Jibreel_128kbps/112004.mp3'
    ]
    expect(downloadableVerseUrls(reciter('jibreel'), 112, mixed, 4)).toBe(null)
    expect(downloadableVerseUrls(reciter('jibreel'), 112, [], 4)).toBe(null)
  })
})
