import { describe, it, expect } from 'vitest'
import { buildEveryAyahUrls } from './everyAyah.js'
import { isAllowedAudioUrl } from '../config.js'

describe('buildEveryAyahUrls', () => {
  it('builds one zero-padded URL per ayah', () => {
    const urls = buildEveryAyahUrls('Abdurrahmaan_As-Sudais_192kbps', 2, 286)
    expect(urls).toHaveLength(286)
    expect(urls[0]).toBe('https://everyayah.com/data/Abdurrahmaan_As-Sudais_192kbps/002001.mp3')
    expect(urls[285]).toBe('https://everyayah.com/data/Abdurrahmaan_As-Sudais_192kbps/002286.mp3')
  })

  it('produces allowlisted URLs', () => {
    expect(buildEveryAyahUrls('Alafasy_128kbps', 114, 6).every(isAllowedAudioUrl)).toBe(true)
  })

  it('returns nothing for missing folders or bad input', () => {
    expect(buildEveryAyahUrls(undefined, 1, 7)).toEqual([])
    expect(buildEveryAyahUrls('Alafasy_128kbps', 0, 7)).toEqual([])
    expect(buildEveryAyahUrls('Alafasy_128kbps', 115, 7)).toEqual([])
    expect(buildEveryAyahUrls('Alafasy_128kbps', 1, 0)).toEqual([])
  })
})
