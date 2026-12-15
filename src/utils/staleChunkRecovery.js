// Recovery from lazy chunks that disappeared after a deploy.
//
// Cloudflare Pages drops the previous build's hashed files on every deploy, so
// a tab opened before a deploy fails when it later lazy-loads a panel, a locale
// or the not-found route. Reloading picks up the new build. This module holds
// the pure decision logic; src/main.js wires it to the browser.

// sessionStorage key holding { build, at } for the last recovery reload.
export const STALE_RELOAD_KEY = 'quran-stale-chunk-reload'

// After a recovery reload, a new failure on the same build within this window
// means the reload did not help (the server or a cache still serves the old
// build): stop instead of looping.
export const RELOAD_GUARD_MS = 10 * 60 * 1000

// Playback counts as stopped only after this long without "playing": the
// player pauses between repeats (up to 5 s, REPEAT_GAP_OPTIONS in config.js)
// and briefly between verse files, and background tabs run timers late.
export const PLAYBACK_QUIET_MS = 10_000

// How often src/main.js samples the playback state to remember when audio
// was last playing.
export const PLAYBACK_SAMPLE_MS = 1000

// Messages browsers and Vite use for a dynamic import or preload that failed,
// plus vue-router's error when a prevented preload error resolved to nothing.
const CHUNK_ERROR_RE =
  /Failed to fetch dynamically imported module|error loading dynamically imported module|Importing a module script failed|Unable to preload CSS|Couldn't resolve component/i

export function isChunkLoadError(err) {
  return CHUNK_ERROR_RE.test(String(err?.message ?? err ?? ''))
}

export function parseReloadMarker(raw) {
  try {
    const marker = JSON.parse(raw)
    if (marker && typeof marker.build === 'string' && Number.isFinite(marker.at)) {
      return { build: marker.build, at: marker.at }
    }
  } catch {
    // Missing or corrupt marker.
  }
  return null
}

export function serializeReloadMarker(build, now) {
  return JSON.stringify({ build, at: now })
}

/**
 * Decide what to do about a stale chunk.
 *
 * @param {object} state
 * @param {boolean} state.online navigator.onLine
 * @param {string} state.build this page's build (__APP_VERSION__)
 * @param {{build: string, at: number} | null} state.marker last recovery reload
 * @param {number} state.now
 * @param {number | null} state.lastPlayingAt last time audio was seen playing
 *   (now when it is playing), or null when it has not been seen playing
 * @returns {'reload' | 'defer' | 'offline' | 'give-up'}
 *   reload: reload now. defer: audio is or was just playing, check again later.
 *   offline: the failure is most likely the network, do not reload.
 *   give-up: already reloaded for this build, leave the error to the app.
 */
export function decideStaleChunkAction({ online, build, marker, now, lastPlayingAt }) {
  if (!online) {
    return 'offline'
  }
  if (
    marker &&
    marker.build === build &&
    now - marker.at >= 0 &&
    now - marker.at < RELOAD_GUARD_MS
  ) {
    return 'give-up'
  }
  if (lastPlayingAt != null && now - lastPlayingAt < PLAYBACK_QUIET_MS) {
    return 'defer'
  }
  return 'reload'
}

/**
 * lastPlayingAt at the moment of a failure: now when
 * navigator.mediaSession.playbackState (kept in step with the player by
 * useMediaSession) is "playing", otherwise the last time the sampler saw it
 * playing (null if never). Without Media Session support this is always null,
 * so the page counts as idle.
 */
export function initialLastPlayingAt(playbackState, now, lastSeenPlayingAt) {
  return playbackState === 'playing' ? now : (lastSeenPlayingAt ?? null)
}

/**
 * Whether the failing import's error should be suppressed (Vite's
 * vite:preloadError preventDefault). Suppressed imports resolve to undefined,
 * so the panel just does not open, instead of the error reaching App.vue's
 * full-screen error view, which unmounts the player and stops audio.
 */
export function shouldSuppressError(action, playing) {
  return action === 'reload' || action === 'defer' || playing
}
