import { describe, it, expect } from 'vitest'
import { buildMp3QuranAudioUrl, buildMp3QuranTimingUrl, mapMp3QuranTimings } from './mp3quran.js'
import { isAllowedAudioUrl } from '../config.js'
import RECITERS from '../data/reciters.js'

const SUDAIS = { slug: 'abdulrahman-sudais/r1', read: 54 }

// Shape of one ayat_timing entry (page/polygon fields omitted).
function entry(ayah, start, end) {
  return { ayah, start_time: start, end_time: end, polygon: null, page: null }
}

// Contiguous entries for ayahs from..to, 1000ms each starting at `start`.
function run(from, to, start = 0) {
  const out = []
  for (let a = from; a <= to; a++) {
    const s = start + (a - from) * 1000
    out.push(entry(a, s, s + 1000))
  }
  return out
}

describe('buildMp3QuranAudioUrl', () => {
  it('builds a zero-padded, allowlisted surah URL', () => {
    const url = buildMp3QuranAudioUrl(SUDAIS, 1)
    expect(url).toBe('https://cdn.mp3quran.net/audio/abdulrahman-sudais/r1/001.mp3')
    expect(isAllowedAudioUrl(url)).toBe(true)
    expect(buildMp3QuranAudioUrl(SUDAIS, 114)).toMatch(/\/114\.mp3$/)
  })

  it('rejects malformed sources and surah numbers', () => {
    expect(buildMp3QuranAudioUrl(undefined, 1)).toBeNull()
    expect(buildMp3QuranAudioUrl({ slug: '../evil', read: 1 }, 1)).toBeNull()
    expect(buildMp3QuranAudioUrl(SUDAIS, 0)).toBeNull()
    expect(buildMp3QuranAudioUrl(SUDAIS, 115)).toBeNull()
  })
})

describe('buildMp3QuranTimingUrl', () => {
  it('builds the ayat_timing URL', () => {
    expect(buildMp3QuranTimingUrl(SUDAIS, 2)).toBe(
      'https://www.mp3quran.net/api/v3/ayat_timing?surah=2&read=54'
    )
  })

  it('rejects a missing read id', () => {
    expect(buildMp3QuranTimingUrl({ slug: 'a/r1' }, 2)).toBeNull()
  })
})

describe('reciter mp3quran entries', () => {
  it('all build valid URLs', () => {
    const withSource = RECITERS.filter(r => r.mp3quran)
    expect(withSource.length).toBeGreaterThan(0)
    for (const r of withSource) {
      expect(isAllowedAudioUrl(buildMp3QuranAudioUrl(r.mp3quran, 1))).toBe(true)
      expect(buildMp3QuranTimingUrl(r.mp3quran, 1)).not.toBeNull()
    }
  })
})

describe('mapMp3QuranTimings', () => {
  it('maps reads that start at ayah 1, with verse 1 starting at 0', () => {
    const timings = mapMp3QuranTimings(run(1, 7, 3720), 1, 7)
    expect(timings).toHaveLength(7)
    expect(timings[0]).toEqual({
      verseKey: '1:1',
      timestampFrom: 0,
      timestampTo: 4720,
      segments: []
    })
    expect(timings[1]).toMatchObject({ verseKey: '1:2', timestampFrom: 4720, timestampTo: 5720 })
    expect(timings[6].timestampTo).toBe(10720)
  })

  it('drops an ayah 0 intro entry and folds it into verse 1', () => {
    // Al-Faatiha with an isti'adha intro: ayah 1 is the bismillah itself.
    const timings = mapMp3QuranTimings([entry(0, 0, 4495), ...run(1, 7, 4495)], 1, 7)
    expect(timings).toHaveLength(7)
    expect(timings[0]).toMatchObject({ verseKey: '1:1', timestampFrom: 0, timestampTo: 5495 })
    expect(timings[1].timestampFrom).toBe(5495)
  })

  it('handles the bismillah intro of other surahs, and At-Tawbah without one', () => {
    const baqarah = mapMp3QuranTimings([entry(0, 0, 4428), ...run(1, 286, 4428)], 2, 286)
    expect(baqarah).toHaveLength(286)
    expect(baqarah[285].verseKey).toBe('2:286')
    const tawbah = mapMp3QuranTimings(run(1, 129, 4660), 9, 129)
    expect(tawbah).toHaveLength(129)
    expect(tawbah[0].timestampFrom).toBe(0)
  })

  it('rejects a read numbered from 0 that misses the last ayah', () => {
    // Seen for some reads: entries 0..6 for Al-Faatiha's 7 ayahs.
    expect(mapMp3QuranTimings([entry(0, 0, 1000), ...run(1, 6, 1000)], 1, 7)).toBeNull()
    expect(mapMp3QuranTimings(run(0, 128), 9, 129)).toBeNull()
  })

  it('rejects counts that do not match the surah', () => {
    expect(mapMp3QuranTimings(run(1, 6), 1, 7)).toBeNull()
    expect(mapMp3QuranTimings(run(1, 8), 1, 7)).toBeNull()
    expect(mapMp3QuranTimings([], 1, 7)).toBeNull()
  })

  it('rejects out-of-order ayahs and non-monotonic or empty times', () => {
    const swapped = run(1, 3)
    ;[swapped[1], swapped[2]] = [swapped[2], swapped[1]]
    expect(mapMp3QuranTimings(swapped, 1, 3)).toBeNull()

    const backwards = run(1, 3)
    backwards[2] = entry(3, 500, 3000)
    expect(mapMp3QuranTimings(backwards, 1, 3)).toBeNull()

    const zeroLength = run(1, 3)
    zeroLength[1] = entry(2, 1000, 1000)
    expect(mapMp3QuranTimings(zeroLength, 1, 3)).toBeNull()

    const endBeforeStart = run(1, 3)
    endBeforeStart[2] = entry(3, 2000, 900)
    expect(mapMp3QuranTimings(endBeforeStart, 1, 3)).toBeNull()

    const missingTime = run(1, 3)
    missingTime[1] = { ayah: 2, start_time: null, end_time: 2000 }
    expect(mapMp3QuranTimings(missingTime, 1, 3)).toBeNull()
  })

  it('rejects non-array input', () => {
    expect(mapMp3QuranTimings(null, 1, 7)).toBeNull()
    expect(mapMp3QuranTimings({ error: 'x' }, 1, 7)).toBeNull()
    expect(mapMp3QuranTimings(run(1, 7), 1, undefined)).toBeNull()
  })
})
