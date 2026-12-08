// Full-surah audio from mp3quran.net, with per-ayah timings from its
// ayat_timing API. Used after qurancdn and before per-verse audio. It has no
// word segments, so word highlighting is off for this source.
export const MP3QURAN_AUDIO_BASE = 'https://cdn.mp3quran.net/audio'
export const MP3QURAN_TIMING_API = 'https://www.mp3quran.net/api/v3/ayat_timing'

const SLUG_RE = /^[a-z0-9-]+\/r\d+$/

function pad3(n) {
  return String(n).padStart(3, '0')
}

function isSurahNumber(n) {
  return Number.isInteger(n) && n >= 1 && n <= 114
}

// MP3 for one surah, or null when the reciter entry or surah is malformed.
export function buildMp3QuranAudioUrl(source, surahNumber) {
  if (!source || !SLUG_RE.test(String(source.slug)) || !isSurahNumber(surahNumber)) {
    return null
  }
  return `${MP3QURAN_AUDIO_BASE}/${source.slug}/${pad3(surahNumber)}.mp3`
}

export function buildMp3QuranTimingUrl(source, surahNumber) {
  if (!source || !Number.isInteger(source.read) || source.read < 1 || !isSurahNumber(surahNumber)) {
    return null
  }
  return `${MP3QURAN_TIMING_API}?surah=${surahNumber}&read=${source.read}`
}

function isTime(n) {
  return typeof n === 'number' && Number.isFinite(n) && n >= 0
}

// Map an ayat_timing response to the app's verseTimings shape, or return null
// when it does not line up with the surah.
//
// Some reads have an extra `ayah: 0` entry for the intro (isti'adha, and the
// bismillah outside Al-Faatiha), others start straight at ayah 1. The intro is
// dropped and verse 1 starts at 0 so playing from the top includes it, as
// with qurancdn. The remaining entries must be exactly ayahs 1..ayahCount
// with strictly increasing starts and non-empty ranges: a few reads number
// some surahs from 0 or skip the last ayah, and guessing a shift there would
// highlight the wrong verse, so those surahs fall through to the next source.
export function mapMp3QuranTimings(entries, surahNumber, ayahCount) {
  if (!Array.isArray(entries) || !Number.isInteger(ayahCount) || ayahCount < 1) {
    return null
  }
  const ayahs = entries.filter(e => !(e && e.ayah === 0))
  if (ayahs.length !== ayahCount) {
    return null
  }
  const timings = []
  for (let i = 0; i < ayahs.length; i++) {
    const e = ayahs[i]
    if (!e || e.ayah !== i + 1 || !isTime(e.start_time) || !isTime(e.end_time)) {
      return null
    }
    if (e.end_time <= e.start_time) {
      return null
    }
    if (i > 0 && e.start_time <= ayahs[i - 1].start_time) {
      return null
    }
    timings.push({
      verseKey: `${surahNumber}:${i + 1}`,
      timestampFrom: i === 0 ? 0 : e.start_time,
      timestampTo: e.end_time,
      segments: []
    })
  }
  return timings
}
