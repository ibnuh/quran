import { createApp } from 'vue'
import { createPinia } from 'pinia'
import { registerSW } from 'virtual:pwa-register'
import router from './router/index.js'
import App from './App.vue'
import {
  i18n,
  setUiLocale,
  detectUiLocale,
  isLocaleLoaded,
  loadLocaleMessages
} from './i18n/index.js'
import './assets/styles/main.css'
import { shouldAnnounceServiceWorkerUpdate } from './utils/swAudio.js'
import {
  PLAYBACK_SAMPLE_MS,
  STALE_RELOAD_KEY,
  decideStaleChunkAction,
  initialLastPlayingAt,
  isChunkLoadError,
  parseReloadMarker,
  serializeReloadMarker,
  shouldSuppressError
} from './utils/staleChunkRecovery.js'

// Stale-chunk recovery. After a deploy the previous build's lazy chunks are
// gone, so an old tab's panels, locales and not-found route fail to load.
// Reload once to pick up the new build: never offline, never twice for the same
// build (sessionStorage marker), and never while audio plays. During playback
// the reload waits until playback has stayed stopped for a few seconds; until
// then the failed panel simply does not open. The player state comes from
// navigator.mediaSession.playbackState, which useMediaSession keeps in step;
// a browser without Media Session counts as idle.
let staleRecovery = null
let lastSeenPlayingAt = null

function playbackState() {
  return navigator.mediaSession?.playbackState
}

// Remember when audio last played, so a failure during a pause between
// repeats still waits for the quiet period.
if (navigator.mediaSession) {
  setInterval(() => {
    if (playbackState() === 'playing') {
      lastSeenPlayingAt = Date.now()
    }
  }, PLAYBACK_SAMPLE_MS)
}

function readReloadMarker() {
  try {
    return parseReloadMarker(sessionStorage.getItem(STALE_RELOAD_KEY))
  } catch {
    return null
  }
}

function runStaleRecovery() {
  const recovery = staleRecovery
  const now = Date.now()
  if (playbackState() === 'playing') {
    recovery.lastPlayingAt = now
  }
  const action = decideStaleChunkAction({
    online: navigator.onLine !== false,
    build: __APP_VERSION__,
    marker: readReloadMarker(),
    now,
    lastPlayingAt: recovery.lastPlayingAt
  })
  if (action === 'defer' || action === 'offline') {
    // Still playing, or the connection dropped while waiting: check again.
    setTimeout(runStaleRecovery, 500)
    return
  }
  if (action !== 'reload') {
    staleRecovery = null
    return
  }
  try {
    // Without a stored marker a reload could loop: then do not reload at all.
    sessionStorage.setItem(STALE_RELOAD_KEY, serializeReloadMarker(__APP_VERSION__, now))
  } catch {
    staleRecovery = null
    return
  }
  if (recovery.url) {
    window.location.assign(recovery.url)
  } else {
    window.location.reload()
  }
}

// Returns whether the failing import's error should be suppressed.
function onStaleChunk(url) {
  const playing = playbackState() === 'playing'
  if (staleRecovery) {
    // A failed route navigation leaves the address bar on the old route; land
    // on the route the user asked for.
    if (url) {
      staleRecovery.url = url
    }
    // Already handled (several chunks of one panel, or the router reporting
    // the same failure): keep the earlier decision.
    return shouldSuppressError(staleRecovery.action, playing)
  }
  const now = Date.now()
  const lastPlayingAt = initialLastPlayingAt(playbackState(), now, lastSeenPlayingAt)
  const action = decideStaleChunkAction({
    online: navigator.onLine !== false,
    build: __APP_VERSION__,
    marker: readReloadMarker(),
    now,
    lastPlayingAt
  })
  if (action === 'reload' || action === 'defer') {
    staleRecovery = { action, url: url || null, lastPlayingAt }
    // Run after the current task, so a router error for the same failure can
    // still set the target URL first.
    setTimeout(runStaleRecovery, 0)
  }
  // Otherwise nothing is kept: a later failure (e.g. back online) decides afresh.
  return shouldSuppressError(action, playing)
}

// Vite dispatches this (cancelable) when a dynamic import or its CSS fails.
// preventDefault makes the import resolve to undefined instead of throwing.
window.addEventListener('vite:preloadError', event => {
  if (onStaleChunk(null)) {
    event.preventDefault()
  }
})

// Note: the saved theme (data-theme + theme-color meta) and animations setting are
// applied before first paint by a blocking inline script in index.html, so the
// OS/PWA status bar never snapshots the default green. The store re-applies on load.

// Apply the saved or detected UI language (and RTL direction) before mount.
let initialLocale
try {
  const saved = JSON.parse(localStorage.getItem('quran-player-prefs') || '{}')
  initialLocale = setUiLocale(saved.uiLanguage || detectUiLocale())
} catch {
  initialLocale = setUiLocale('en')
}

// Non-English messages are a separate chunk. Wait for it before mounting so
// the first paint is already in the right language, but never block the app:
// a failed or stalled load mounts in English.
const LOCALE_LOAD_TIMEOUT = 3000

// Capture PWA install prompt globally (fires before components mount)
window.addEventListener('beforeinstallprompt', e => {
  e.preventDefault()
  window.__pwaInstallPrompt = e
})

// The not-found route is lazy. Registering any onError handler stops
// vue-router logging navigation errors itself, so log the rest here.
router.onError((err, to) => {
  if (isChunkLoadError(err)) {
    onStaleChunk(to?.fullPath)
  } else {
    console.error(err)
  }
})

const app = createApp(App)
app.use(createPinia())
app.use(router)
app.use(i18n)
if (isLocaleLoaded(initialLocale)) {
  app.mount('#app')
} else {
  Promise.race([
    loadLocaleMessages(initialLocale),
    new Promise(resolve => setTimeout(resolve, LOCALE_LOAD_TIMEOUT))
  ]).then(() => app.mount('#app'))
}

// PWA update prompt. registerType: 'prompt' + skipWaiting:false means a new worker
// stays waiting until the user accepts. Do NOT reload on controllerchange here:
// that caused silent auto-updates mid-session. Only UpdatePrompt / Settings reload
// after an explicit user action.
//
// Workbox can emit "waiting" more than once for the same waiting worker (periodic
// registration.update, tab focus). Gate announcements so the toast only opens once
// per distinct SW build, and never right after a user-accepted update.
let lastAnnouncedFingerprint = null
let announceInFlight = false

async function announceUpdateIfNeeded(updateSW) {
  if (announceInFlight) {
    return
  }
  announceInFlight = true
  try {
    const registration = await navigator.serviceWorker?.getRegistration()
    const { announce, fingerprint } = await shouldAnnounceServiceWorkerUpdate(registration)
    if (!announce) {
      return
    }
    if (fingerprint && fingerprint === lastAnnouncedFingerprint) {
      return
    }
    lastAnnouncedFingerprint = fingerprint
    window.dispatchEvent(new CustomEvent('sw-update-available', { detail: { updateSW } }))
  } catch {
    // Offline / no SW - ignore.
  } finally {
    announceInFlight = false
  }
}

const updateSW = registerSW({
  immediate: true,
  onNeedRefresh() {
    void announceUpdateIfNeeded(updateSW)
  },
  onRegisteredSW(_, registration) {
    if (!registration) {
      return
    }
    // update() rejects while offline; swallow it so periodic checks never
    // surface as unhandled promise rejections.
    const checkForUpdate = () => {
      registration.update().catch(() => {})
    }
    // Periodic update check while the tab stays open.
    setInterval(checkForUpdate, 30 * 60 * 1000)
    // Re-check when the user returns to the tab (covers long backgrounded sessions).
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') {
        checkForUpdate()
      }
    })
  }
})
