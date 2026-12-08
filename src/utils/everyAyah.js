// Per-verse fallback audio from everyayah.com. URLs are built locally from the
// reciter's folder name, so this source needs no API lookup and still works when
// the qurancdn and alquran.cloud APIs are down.
export const EVERYAYAH_BASE = 'https://everyayah.com/data'

function pad3(n) {
  return String(n).padStart(3, '0')
}

// One URL per ayah, in verse-index order (index 0 is ayah 1).
export function buildEveryAyahUrls(folder, surahNumber, ayahCount) {
  if (!folder || !Number.isInteger(surahNumber) || surahNumber < 1 || surahNumber > 114) {
    return []
  }
  if (!Number.isInteger(ayahCount) || ayahCount < 1) {
    return []
  }
  const base = `${EVERYAYAH_BASE}/${encodeURIComponent(folder)}/${pad3(surahNumber)}`
  return Array.from({ length: ayahCount }, (_, i) => `${base}${pad3(i + 1)}.mp3`)
}
