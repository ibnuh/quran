// Centralized configuration and constants.
// Keep magic numbers and storage keys here so they have a single source of truth.

// -- Persistence --
export const STORAGE_KEY = 'quran-player-prefs'
export const TIP_DISMISSED_KEY = 'quran-tip-dismissed'
export const PWA_INSTALL_DISMISSED_KEY = 'quran-pwa-install-dismissed'
// Fingerprint of a waiting service worker the user already dismissed with Later.
// Cleared when a newer waiting worker appears or the user accepts an update.
export const PWA_UPDATE_DISMISSED_KEY = 'quran-pwa-update-dismissed'
// One-time “what's new” banners for returning users (key includes feature id).
export const FOOTNOTES_ANNOUNCED_KEY = 'quran-footnotes-announced'
// Set just before a user-accepted SW update reloads the page; cleared after boot recovery.
export const SW_JUST_UPDATED_KEY = 'quran-sw-just-updated'
// Cache names of the two Workbox audio routes (must match vite.config.js).
// The service worker no longer stores streamed audio in them; the names are
// kept so clearAudioRuntimeCaches can delete what older builds left behind.
export const AUDIO_RUNTIME_CACHE_NAMES = ['quran-audio-files', 'quran-verse-audio-files']
// Explicit offline downloads: no expiry, never purged on update, and served by
// the service worker's audio routes (literal in vite.config.js).
export const AUDIO_DOWNLOAD_CACHE_NAME = 'quran-audio-downloads'
// Bump when the persisted preferences shape changes in a non-additive way.
export const PREFS_VERSION = 3

// -- API endpoints --
export const TEXT_API = 'https://api.alquran.cloud/v1'
export const AUDIO_API = 'https://api.qurancdn.com/api/qdc/audio/reciters'
export const QURANCOM_API = 'https://api.quran.com/api/v4'

// Hosts allowed for playable audio URLs (full-surah + per-verse CDNs).
export const ALLOWED_AUDIO_HOSTS = [
  'download.quranicaudio.com',
  'verses.quran.com',
  'cdn.islamic.network',
  'everyayah.com',
  'cdn.mp3quran.net'
]

// -- Networking --
export const MAX_RETRIES = 2
export const RETRY_DELAY = 1000
// Per-attempt fetch deadline. A stalled response (captive portal, dead Wi-Fi,
// hung CDN) must fail fast enough to retry instead of hanging the caller forever.
export const FETCH_TIMEOUT = 15000

// Reject audio src values that are not HTTPS URLs on an allowlisted host.
export function isAllowedAudioUrl(url) {
  if (!url || typeof url !== 'string') {
    return false
  }
  try {
    const parsed = new URL(url)
    if (parsed.protocol !== 'https:') {
      return false
    }
    return ALLOWED_AUDIO_HOSTS.some(
      host => parsed.hostname === host || parsed.hostname.endsWith(`.${host}`)
    )
  } catch {
    return false
  }
}

// Keep only allowlisted HTTPS audio URLs; drop the rest.
export function filterAllowedAudioUrls(urls) {
  if (!Array.isArray(urls)) {
    return []
  }
  return urls.filter(isAllowedAudioUrl)
}

// -- In-memory surah cache (LRU) --
export const SURAH_CACHE_MAX = 5

// -- UI timing --
export const AUTO_HIDE_DELAY = 3000
export const SAVE_PREFS_DEBOUNCE = 1000
export const MOBILE_TIP_TIMEOUT = 8000

// -- Playback --
export const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 2]
export const SLEEP_TIMER_OPTIONS = [5, 10, 15, 30, 45, 60]
// Volume fade before a timed sleep pause.
export const SLEEP_FADE_MS = 5000
// Memorization repeat counts are total plays; 0 means repeat forever (JSON
// cannot persist Infinity).
export const REPEAT_COUNT_OPTIONS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 0]
export const MAX_REPEAT_COUNT = 10
// Seconds of silence between repeats.
export const REPEAT_GAP_OPTIONS = [0, 1, 2, 3, 5]

// Quran has 114 surahs.
export const TOTAL_SURAHS = 114

// -- Responsive breakpoints (px) and per-breakpoint display defaults --
export const RESPONSIVE_DEFAULTS = [
  { maxWidth: 480, arabicFontSize: 1.8, translationFontSize: 0.95, contentWidth: 100 },
  { maxWidth: 768, arabicFontSize: 2.0, translationFontSize: 1.0, contentWidth: 95 },
  { maxWidth: 1024, arabicFontSize: 2.5, translationFontSize: 1.1, contentWidth: 85 },
  { maxWidth: Infinity, arabicFontSize: 3.2, translationFontSize: 1.3, contentWidth: 80 }
]

export function getResponsiveDefaults(
  width = typeof window !== 'undefined' ? window.innerWidth : 1280
) {
  const match =
    RESPONSIVE_DEFAULTS.find(d => width < d.maxWidth) ||
    RESPONSIVE_DEFAULTS[RESPONSIVE_DEFAULTS.length - 1]
  return {
    arabicFontSize: match.arabicFontSize,
    translationFontSize: match.translationFontSize,
    contentWidth: match.contentWidth
  }
}

// Verse-mode preload count by connection quality.
export function getPreloadCount(
  connection = typeof navigator !== 'undefined' ? navigator.connection : null
) {
  if (!connection) {
    return 3
  }
  if (connection.effectiveType === '4g') {
    return 5
  }
  if (connection.effectiveType === '3g') {
    return 3
  }
  return 1
}
