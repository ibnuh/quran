import { ref, onBeforeUnmount } from 'vue'
import { safeLocalStorageGet } from '../utils/storage.js'

// Enable with localStorage.quran-debug-audio = '1' or ?debugAudio=1
const DEBUG_AUDIO =
  typeof window !== 'undefined' &&
  (safeLocalStorageGet('quran-debug-audio') === '1' ||
    /(?:\?|&)debugAudio=1(?:&|$)/.test(window.location.search || ''))
function dbg(...args) {
  if (DEBUG_AUDIO) {
    console.info('[audio]', ...args)
  }
}

export function useAudio() {
  let audio = new Audio()
  audio.preload = 'auto'
  let blobUrl = null

  const isPlaying = ref(false)
  const isLoading = ref(false)
  const isSeeking = ref(false)
  const progress = ref(0)
  const currentTimeMs = ref(0)
  const duration = ref(0)
  const buffered = ref(0)
  const playbackRate = ref(1)
  const volume = ref(1)
  const playFailed = ref(false)
  const lastError = ref(null)

  let onTimeUpdateCb = null
  let onEndedCb = null
  let verseSeekUntil = 0
  // Seek requested before enough media is buffered; applied when safe.
  let pendingSeekMs = null
  let activeSeekTargetMs = null
  let seekSettleTimer = null
  let loadTimeoutTimer = null
  let stallTimer = null
  let playIntentId = 0
  // Temporarily mute while a mid-file seek is pending so t=0 never audibly flashes.
  let muteUntilSeek = false
  // Sleep-timer fade multiplier applied on top of the user volume.
  let fadeGain = 1
  const MUTE_SEEK_THRESHOLD_MS = 250
  const LOAD_TIMEOUT_MS = 20000
  // A source that stops sending bytes mid-file (after the load timeout is
  // disarmed) only produces waiting/stalled; give up on it after this long
  // without progress.
  const STALL_TIMEOUT_MS = 25000
  // Last-resort blob reload (loadViaBlob): only for files small enough to hold
  // in memory, never for an autoplay rejection, and never for longer than this.
  // 25 MB is about 26 min at 128 kbps: every per-verse file and most surahs fit,
  // the long surahs (up to ~143 MB) do not. Duration-based estimates assume
  // 128 kbps; the response's Content-Length is checked as well.
  const BLOB_MAX_BYTES = 25 * 1024 * 1024
  const BLOB_ASSUMED_BYTES_PER_SEC = 16000
  const BLOB_FETCH_TIMEOUT_MS = 15000
  let blobFetchController = null
  // Name of the last play() rejection (NotAllowedError = autoplay policy).
  let lastPlayRejection = null
  // Called as cb(url, { reason, wantsPlayback }) when the current source cannot
  // be played (stall, decode or network error). wantsPlayback is false when the
  // source was only being preloaded. Returns true when the caller switched to
  // another source; playAt then stops retrying the dead URL.
  let sourceFailedHandler = null
  // URL most recently handed to load(), and how many playAt() calls are running.
  let currentSourceUrl = null
  let playAtDepth = 0

  function onSourceFailed(cb) {
    sourceFailedHandler = cb
  }

  function trySourceFallback(url, reason, wantsPlayback = true) {
    if (!sourceFailedHandler || !url) {
      return false
    }
    try {
      const switched = Boolean(sourceFailedHandler(url, { reason, wantsPlayback }))
      if (switched) {
        dbg('source fallback', { reason, url: url.slice(-60) })
      }
      return switched
    } catch (e) {
      dbg('source fallback handler threw', e && (e.message || e))
      return false
    }
  }

  function nextPlayIntent() {
    playIntentId += 1
    abortBlobFetch()
    return playIntentId
  }

  function cancelPendingPlay() {
    playIntentId += 1
    abortBlobFetch()
  }

  function abortBlobFetch() {
    if (blobFetchController) {
      blobFetchController.abort()
      blobFetchController = null
    }
  }

  function isCurrentPlayIntent(intent) {
    return intent === playIntentId
  }

  function publishDebug(extra = {}) {
    if (typeof window === 'undefined') {
      return
    }
    window.__audioDebug = {
      src: (audio.currentSrc || audio.src || '').slice(-80),
      readyState: audio.readyState,
      networkState: audio.networkState,
      duration: audio.duration,
      currentTime: audio.currentTime,
      paused: audio.paused,
      error: audio.error ? { code: audio.error.code, message: audio.error.message } : null,
      pendingSeekMs,
      activeSeekTargetMs,
      isPlaying: isPlaying.value,
      isLoading: isLoading.value,
      isSeeking: isSeeking.value,
      ...extra,
      at: Date.now()
    }
  }

  if (typeof window !== 'undefined') {
    window.__forceKillAudio = () => {
      dbg('forceKillAudio')
      cancelPendingPlay()
      try {
        audio.pause()
      } catch {
        // ignore
      }
      audio.removeAttribute('src')
      try {
        audio.load()
      } catch {
        // ignore
      }
      audio.src = ''
      isPlaying.value = false
      isLoading.value = false
      progress.value = 0
      currentTimeMs.value = 0
      duration.value = 0
      clearSeekState()
      clearLoadTimeout()
      clearPlayFailed()
      publishDebug({ forceKilled: true })
    }
    window.__getAudioSnapshot = () => ({
      src: audio.currentSrc || audio.src,
      readyState: audio.readyState,
      networkState: audio.networkState,
      duration: audio.duration,
      currentTime: audio.currentTime,
      paused: audio.paused,
      error: audio.error ? { code: audio.error.code, message: audio.error.message } : null,
      pendingSeekMs,
      activeSeekTargetMs,
      isPlaying: isPlaying.value
    })
  }

  function snapshot(label) {
    publishDebug({ label })
    if (!DEBUG_AUDIO) {
      return
    }
    dbg(label, {
      src: (audio.currentSrc || audio.src || '').slice(-60),
      readyState: audio.readyState,
      networkState: audio.networkState,
      duration: audio.duration,
      currentTime: audio.currentTime,
      paused: audio.paused,
      error: audio.error ? { code: audio.error.code, message: audio.error.message } : null,
      pendingSeekMs,
      activeSeekTargetMs,
      isPlaying: isPlaying.value
    })
  }

  function syncProgressFromTarget(targetMs) {
    currentTimeMs.value = targetMs
    if (duration.value > 0) {
      progress.value = (targetMs / duration.value) * 100
    }
  }

  function syncProgressFromElement() {
    if (activeSeekTargetMs != null) {
      syncProgressFromTarget(activeSeekTargetMs)
      return
    }
    currentTimeMs.value = audio.currentTime * 1000
    if (Number.isFinite(audio.duration) && audio.duration > 0) {
      progress.value = (audio.currentTime / audio.duration) * 100
      duration.value = audio.duration * 1000
    }
  }

  function setExpectedDuration(ms) {
    const expected = Number(ms)
    duration.value = Number.isFinite(expected) && expected > 0 ? expected : 0
    if (activeSeekTargetMs != null) {
      syncProgressFromTarget(activeSeekTargetMs)
    }
  }

  function clearSeekSettleTimer() {
    clearTimeout(seekSettleTimer)
    seekSettleTimer = null
  }

  function clearLoadTimeout() {
    clearTimeout(loadTimeoutTimer)
    loadTimeoutTimer = null
  }

  function armLoadTimeout() {
    clearLoadTimeout()
    clearStallWatchdog()
    loadTimeoutTimer = setTimeout(() => {
      loadTimeoutTimer = null
      if (!isLoading.value && pendingSeekMs == null && activeSeekTargetMs == null) {
        return
      }
      dbg('load timeout')
      giveUpOnSource('timeout', playAtDepth > 0 || isPlaying.value)
    }, LOAD_TIMEOUT_MS)
  }

  // Stop waiting on the current source: show the failed state (Retry) and let
  // the caller switch to another source when one is left.
  function giveUpOnSource(reason, wantsPlayback) {
    markPlayFailed(reason)
    isLoading.value = false
    isSeeking.value = false
    clearSeekState()
    clearStallWatchdog()
    try {
      audio.pause()
    } catch {
      // ignore
    }
    isPlaying.value = false
    trySourceFallback(currentSourceUrl, reason, wantsPlayback)
  }

  function clearStallWatchdog() {
    clearTimeout(stallTimer)
    stallTimer = null
  }

  // Armed by waiting/stalled while the element is meant to be playing. Fires
  // only when the playhead has not moved at all since then: Chromium also
  // fires stalled while it plays on happily from the buffer. A pause, a new
  // load (which has its own timeout) or playback resuming disarms it, and
  // while offline the offline handling owns recovery, so it keeps waiting.
  function armStallWatchdog(el) {
    if (stallTimer || loadTimeoutTimer || el !== audio || el.paused) {
      return
    }
    const fromTime = el.currentTime
    stallTimer = setTimeout(() => {
      stallTimer = null
      if (el !== audio || el.paused || el.ended) {
        return
      }
      const moved = Math.abs(el.currentTime - fromTime) > 0.25
      const offline = typeof navigator !== 'undefined' && navigator.onLine === false
      if (moved || offline) {
        if (el.readyState < 3) {
          armStallWatchdog(el)
        }
        return
      }
      dbg('stall timeout', { currentTime: el.currentTime, readyState: el.readyState })
      giveUpOnSource('stall', true)
    }, STALL_TIMEOUT_MS)
  }

  function clearSeekState() {
    pendingSeekMs = null
    activeSeekTargetMs = null
    isSeeking.value = false
    clearSeekSettleTimer()
    releaseMuteUntilSeek()
  }

  // iOS Safari ignores the HTMLMediaElement volume setter, so the seek window
  // must ride on muted. volume stays reserved for the user setting.
  function applyElementVolume() {
    audio.volume = volume.value * fadeGain
    audio.muted = muteUntilSeek
  }

  function beginMuteUntilSeek() {
    muteUntilSeek = true
    audio.muted = true
  }

  function releaseMuteUntilSeek() {
    if (!muteUntilSeek) {
      return
    }
    muteUntilSeek = false
    applyElementVolume()
  }

  function markPlayFailed(reason = 'error') {
    playFailed.value = true
    lastError.value = reason
  }

  function clearPlayFailed() {
    playFailed.value = false
    lastError.value = null
  }

  function settleSeekIfAtTarget(force = false) {
    if (pendingSeekMs != null || activeSeekTargetMs == null) {
      return false
    }
    const liveMs = audio.currentTime * 1000
    if (!force && Math.abs(liveMs - activeSeekTargetMs) > 750) {
      return false
    }
    activeSeekTargetMs = null
    isSeeking.value = false
    verseSeekUntil = Date.now() + 600
    clearSeekSettleTimer()
    releaseMuteUntilSeek()
    syncProgressFromElement()
    return true
  }

  function scheduleSeekSettleFallback() {
    clearSeekSettleTimer()
    seekSettleTimer = setTimeout(() => settleSeekIfAtTarget(true), 10000)
  }

  // Mid-file seeks need more than bare metadata. Seeking immediately after a SW
  // takeover often throws PIPELINE_ERROR_READ / demuxer errors (reproduced locally).
  function canSafelySeek() {
    if (!Number.isFinite(audio.duration) || audio.duration <= 0) {
      return false
    }
    if (audio.error) {
      return false
    }
    // HAVE_FUTURE_DATA (3) or HAVE_ENOUGH_DATA (4).
    return audio.readyState >= 3
  }

  function applyPendingSeek() {
    if (pendingSeekMs == null) {
      return false
    }
    if (!canSafelySeek()) {
      return false
    }
    const sec = Math.max(0, Math.min(pendingSeekMs / 1000, Math.max(0, audio.duration - 0.05)))
    try {
      const moved = Math.abs(audio.currentTime - sec) > 0.05
      isSeeking.value = moved
      activeSeekTargetMs = sec * 1000
      audio.currentTime = sec
      currentTimeMs.value = sec * 1000
      verseSeekUntil = Date.now() + 600
      pendingSeekMs = null
      if (moved) {
        scheduleSeekSettleFallback()
      } else {
        settleSeekIfAtTarget(true)
      }
      // If we already landed at the target (no move), mute was released in settle.
      // Otherwise keep muted until seeked/settled.
      if (!moved || activeSeekTargetMs == null) {
        releaseMuteUntilSeek()
      }
      dbg('seek applied', { sec })
      return true
    } catch (e) {
      dbg('seek failed', e)
      return false
    }
  }

  function revokeBlobUrl() {
    if (blobUrl) {
      try {
        URL.revokeObjectURL(blobUrl)
      } catch {
        // ignore
      }
      blobUrl = null
    }
  }

  function bindAudioEvents(el) {
    el.addEventListener('timeupdate', () => {
      if (el !== audio) {
        return
      }
      settleSeekIfAtTarget()
      syncProgressFromElement()
      if (onTimeUpdateCb) {
        onTimeUpdateCb(currentTimeMs.value)
      }
    })

    el.addEventListener('progress', () => {
      if (el !== audio) {
        return
      }
      if (el.buffered.length > 0 && el.duration) {
        buffered.value = (el.buffered.end(el.buffered.length - 1) / el.duration) * 100
      }
      // Buffer growth can make a pending mid-file seek safe.
      applyPendingSeek()
    })

    el.addEventListener('loadedmetadata', () => {
      if (el !== audio) {
        return
      }
      dbg('loadedmetadata', { duration: el.duration })
      syncProgressFromElement()
      // Do NOT seek here for mid-file positions — wait for canplay/progress.
    })

    el.addEventListener('canplay', () => {
      if (el !== audio) {
        return
      }
      dbg('canplay', { readyState: el.readyState })
      applyPendingSeek()
      isLoading.value = false
      clearLoadTimeout()
    })

    el.addEventListener('canplaythrough', () => {
      if (el !== audio) {
        return
      }
      applyPendingSeek()
      isLoading.value = false
      clearLoadTimeout()
    })

    el.addEventListener('loadstart', () => {
      if (el === audio) {
        isLoading.value = true
        armLoadTimeout()
      }
    })

    el.addEventListener('waiting', () => {
      if (el === audio) {
        isLoading.value = true
        armStallWatchdog(el)
      }
    })

    el.addEventListener('stalled', () => {
      if (el === audio) {
        isLoading.value = true
        armStallWatchdog(el)
      }
    })

    el.addEventListener('seeking', () => {
      // Only seeks the app queued count. stop() rewinding to 0 also fires
      // seeking, and a load() right after it can drop the matching seeked.
      if (el === audio && (activeSeekTargetMs != null || pendingSeekMs != null)) {
        isSeeking.value = true
      }
    })

    el.addEventListener('seeked', () => {
      if (el !== audio) {
        return
      }
      if (settleSeekIfAtTarget()) {
        return
      }
      // A seek the app did not queue (stop() rewinding to 0 before a surah
      // change) raises isSeeking through the seeking event but has no target
      // to settle; without this the button stayed on "Seeking audio".
      if (activeSeekTargetMs == null && pendingSeekMs == null) {
        isSeeking.value = false
      }
    })

    el.addEventListener('ended', () => {
      if (el !== audio) {
        return
      }
      isPlaying.value = false
      isLoading.value = false
      clearSeekState()
      clearLoadTimeout()
      clearStallWatchdog()
      progress.value = 0
      currentTimeMs.value = 0
      if (onEndedCb) {
        onEndedCb()
      }
    })

    el.addEventListener('play', () => {
      if (el !== audio) {
        return
      }
      isPlaying.value = true
      isLoading.value = el.readyState < 3
      dbg('play event')
    })

    el.addEventListener('playing', () => {
      if (el !== audio) {
        return
      }
      dbg('playing event', { currentTime: el.currentTime })
      applyPendingSeek()
      isLoading.value = false
      clearLoadTimeout()
      clearStallWatchdog()
    })

    el.addEventListener('pause', () => {
      if (el !== audio) {
        return
      }
      isPlaying.value = false
      clearStallWatchdog()
      dbg('pause event')
    })

    el.addEventListener('error', () => {
      if (el !== audio) {
        return
      }
      const wasPlaying = isPlaying.value
      isPlaying.value = false
      isLoading.value = false
      clearSeekState()
      clearLoadTimeout()
      clearStallWatchdog()
      const mediaErr = el.error
      const reason = mediaErr
        ? `media-${mediaErr.code}${mediaErr.message ? `:${mediaErr.message}` : ''}`
        : 'error'
      markPlayFailed(reason)
      snapshot('error event')
      // playAt() runs its own recovery; only fall back here for errors that hit
      // after playback started (for example the network dropping mid-surah).
      if (playAtDepth === 0) {
        trySourceFallback(currentSourceUrl, reason, wasPlaying)
      }
    })
  }

  bindAudioEvents(audio)

  function recreateAudio() {
    dbg('recreateAudio')
    try {
      audio.pause()
    } catch {
      // ignore
    }
    audio.removeAttribute('src')
    try {
      audio.load()
    } catch {
      // ignore
    }
    revokeBlobUrl()
    clearLoadTimeout()
    clearStallWatchdog()
    audio = new Audio()
    audio.preload = 'auto'
    audio.playbackRate = playbackRate.value
    applyElementVolume()
    bindAudioEvents(audio)
  }

  function resolveUrl(url) {
    if (!url) {
      return ''
    }
    try {
      return new URL(url, window.location.href).href
    } catch {
      return url
    }
  }

  function hasLoadedUrl(url) {
    if (!url) {
      return false
    }
    const current = audio.currentSrc || audio.src || ''
    if (!current) {
      return false
    }
    // Blob recovery URLs are not equal to the original CDN url.
    if (current.startsWith('blob:')) {
      return false
    }
    return current === resolveUrl(url)
  }

  function isElementHealthy() {
    return !audio.error && audio.networkState !== HTMLMediaElement.NETWORK_NO_SOURCE
  }

  function isHealthy() {
    return isElementHealthy()
  }

  function hasMediaError() {
    return !!audio.error
  }

  function load(url) {
    if (!url) {
      return
    }
    if (hasLoadedUrl(url) && isElementHealthy() && audio.readyState >= 1) {
      dbg('load skip (already loaded)', url.slice(-40))
      isLoading.value = audio.readyState < 3
      applyPendingSeek()
      return
    }
    // Preserve a pending seek across reloads of the same logical source only when
    // the caller has already set pendingSeekMs for this play.
    dbg('load', url.slice(-60))
    currentSourceUrl = url
    isLoading.value = true
    armLoadTimeout()
    revokeBlobUrl()
    audio.src = url
    audio.load()
  }

  /**
   * After a service-worker update, CacheFirst audio can leave the media pipeline
   * unable to demux the same URL. Fetch a fresh copy (network-first via no-store
   * where possible) and play from a blob: URL that the SW does not intercept as
   * a range-request audio route.
   */
  async function loadViaBlob(url, intent = playIntentId) {
    dbg('loadViaBlob', url.slice(-60))
    isLoading.value = true
    recreateAudio()
    // Cache-bust query to miss a stale SW runtime cache entry.
    const loadCacheBusted = () => {
      const bust = url.includes('?') ? `&_swb=${Date.now()}` : `?_swb=${Date.now()}`
      audio.src = url + bust
      audio.load()
    }
    if ((duration.value / 1000) * BLOB_ASSUMED_BYTES_PER_SEC > BLOB_MAX_BYTES) {
      dbg('loadViaBlob skipped: file too large', duration.value)
      loadCacheBusted()
      return false
    }
    const controller = new AbortController()
    blobFetchController = controller
    const timer = setTimeout(() => controller.abort(), BLOB_FETCH_TIMEOUT_MS)
    try {
      const res = await fetch(url, {
        mode: 'cors',
        credentials: 'omit',
        // Prefer a real network response; SW may still intercept, but many
        // implementations revalidate on reload/no-store.
        cache: 'reload',
        signal: controller.signal
      })
      if (!res.ok) {
        throw new Error(`blob fetch ${res.status}`)
      }
      if (Number(res.headers.get('content-length')) > BLOB_MAX_BYTES) {
        controller.abort()
        throw new Error('blob fetch: file too large')
      }
      const blob = await res.blob()
      if (!isCurrentPlayIntent(intent)) {
        return false
      }
      revokeBlobUrl()
      blobUrl = URL.createObjectURL(blob)
      audio.src = blobUrl
      audio.load()
      return true
    } catch (e) {
      // A newer play or a pause took over: leave its element alone.
      if (!isCurrentPlayIntent(intent)) {
        return false
      }
      // Hosts without CORS headers (cdn.islamic.network) always land here;
      // that is not a new failure, just no blob.
      dbg('loadViaBlob failed, fallback to direct', e && (e.message || e))
      loadCacheBusted()
      return false
    } finally {
      clearTimeout(timer)
      if (blobFetchController === controller) {
        blobFetchController = null
      }
    }
  }

  async function playFromElement(intent = playIntentId) {
    if (!isCurrentPlayIntent(intent)) {
      return false
    }
    audio.playbackRate = playbackRate.value
    applyElementVolume()
    if (audio.readyState < 3) {
      isLoading.value = true
    }
    lastPlayRejection = null
    snapshot('playFromElement before')
    try {
      await audio.play()
      if (!isCurrentPlayIntent(intent)) {
        return false
      }
      // If play "succeeded" but an error is already latched (or arrives immediately),
      // treat it as failure so recovery can run.
      if (audio.error) {
        dbg('playFromElement ok but error present')
        isPlaying.value = false
        isLoading.value = false
        return false
      }
      if (audio.readyState >= 3) {
        isLoading.value = false
        clearLoadTimeout()
      }
      clearPlayFailed()
      snapshot('playFromElement ok')
      return true
    } catch (e) {
      dbg('playFromElement failed', e && (e.name || e.message || e))
      lastPlayRejection = (e && e.name) || null
      isPlaying.value = false
      isLoading.value = false
      return false
    }
  }

  function waitFor(
    predicate,
    timeoutMs,
    events = ['loadedmetadata', 'canplay', 'canplaythrough', 'progress', 'error']
  ) {
    return new Promise(resolve => {
      if (predicate()) {
        resolve(true)
        return
      }
      let settled = false
      const done = ok => {
        if (settled) {
          return
        }
        settled = true
        clearTimeout(timer)
        for (const ev of events) {
          audio.removeEventListener(ev, onEv)
        }
        resolve(ok)
      }
      const onEv = () => {
        if (audio.error) {
          done(false)
          return
        }
        if (predicate()) {
          done(true)
        }
      }
      const timer = setTimeout(() => done(predicate()), timeoutMs)
      for (const ev of events) {
        audio.addEventListener(ev, onEv)
      }
    })
  }

  /**
   * Load `url`, optionally seek to startMs, then play.
   *
   * Critical: call HTMLMediaElement.play() as early as possible inside the user
   * gesture. Awaiting network first drops transient activation (NotAllowedError).
   *
   * After PWA Update, mid-file seeks on a just-claimed SW can poison the element
   * (PIPELINE_ERROR_READ). Recovery: recreate + blob/network reload of the source.
   */
  async function playAt(url, startMs = null) {
    playAtDepth += 1
    try {
      return await playAtInner(url, startMs)
    } finally {
      playAtDepth -= 1
    }
  }

  async function playAtInner(url, startMs = null) {
    const intent = nextPlayIntent()
    const requestedStartMs =
      startMs != null && Number.isFinite(startMs) && startMs >= 0 ? startMs : activeSeekTargetMs
    dbg('playAt', { url: url ? url.slice(-60) : null, startMs })
    if (!url) {
      return false
    }

    clearPlayFailed()

    // Mute until a mid-file seek lands so the audible head never flashes t=0.
    const needsMute =
      requestedStartMs != null &&
      Number.isFinite(requestedStartMs) &&
      requestedStartMs > MUTE_SEEK_THRESHOLD_MS
    if (needsMute) {
      beginMuteUntilSeek()
    } else {
      releaseMuteUntilSeek()
    }

    // If the current element is already poisoned (common right after SW update
    // + restore seek), start from a clean element before touching play().
    if (audio.error || !isElementHealthy()) {
      dbg('playAt: unhealthy element, recreating first')
      recreateAudio()
      if (requestedStartMs != null) {
        queueSeek(requestedStartMs)
      }
    }

    load(url)

    if (requestedStartMs != null) {
      queueSeek(requestedStartMs)
      applyPendingSeek()
    }

    // First attempt: play immediately (keeps user-gesture activation).
    if (await playFromElement(intent)) {
      applyPendingSeek()
      // Brief settle: if demuxer errors right after play, recover below.
      await new Promise(r => setTimeout(r, 120))
      if (!isCurrentPlayIntent(intent)) {
        return false
      }
      if (!audio.error && !audio.paused) {
        return true
      }
      dbg('playAt: died right after first play', audio.error)
    }
    if (isAutoplayBlocked()) {
      return settleAutoplayBlocked(intent)
    }

    // Immediate recovery path — do not wait multi-seconds on a dead element.
    // A scrub made while play() was waiting must supersede the verse boundary
    // captured at startup. Recovery should always follow the newest visible target.
    const retrySeek =
      activeSeekTargetMs ??
      pendingSeekMs ??
      (currentTimeMs.value > 0 ? currentTimeMs.value : requestedStartMs)
    recreateAudio()
    if (!isCurrentPlayIntent(intent)) {
      return false
    }
    if (needsMute || (retrySeek != null && retrySeek > MUTE_SEEK_THRESHOLD_MS)) {
      beginMuteUntilSeek()
    }
    load(url)
    if (retrySeek != null && Number.isFinite(retrySeek) && retrySeek >= 0) {
      queueSeek(retrySeek)
    }
    await waitFor(() => audio.readyState >= 1 && !audio.error, 2500)
    if (!isCurrentPlayIntent(intent)) {
      return false
    }
    applyPendingSeek()
    if (await playFromElement(intent)) {
      await new Promise(r => setTimeout(r, 120))
      if (!isCurrentPlayIntent(intent)) {
        return false
      }
      if (!audio.error && !audio.paused) {
        return true
      }
    }

    if (isAutoplayBlocked()) {
      return settleAutoplayBlocked(intent)
    }

    // Two attempts on this URL failed. Prefer another source over downloading
    // the whole file (100+ MB for a long surah) into a blob.
    // Only for a real media error: a play() rejection without one is usually an
    // autoplay block, and the source itself is fine. Stalls reach the fallback
    // through the load timeout instead.
    if (audio.error && trySourceFallback(url, `media-${audio.error.code}`)) {
      return false
    }

    // Last resort: bypass broken SW audio cache via blob / cache-bust.
    await loadViaBlob(url, intent)
    if (!isCurrentPlayIntent(intent)) {
      return false
    }
    if (needsMute || (retrySeek != null && retrySeek > MUTE_SEEK_THRESHOLD_MS)) {
      beginMuteUntilSeek()
    }
    if (retrySeek != null && Number.isFinite(retrySeek) && retrySeek >= 0) {
      queueSeek(retrySeek)
    }
    await waitFor(() => canSafelySeek() || (audio.readyState >= 1 && !audio.error), 5000)
    if (!isCurrentPlayIntent(intent)) {
      return false
    }
    applyPendingSeek()
    if (await playFromElement(intent)) {
      applyPendingSeek()
      const ok = !audio.error
      if (!ok) {
        markPlayFailed(audio.error ? `media-${audio.error.code}` : 'error')
        clearSeekState()
      }
      return ok
    }
    isLoading.value = false
    clearSeekState()
    markPlayFailed('play-failed')
    return false
  }

  // play() was refused by the autoplay policy (no user gesture: next surah,
  // repeat gap, resume after a source switch). The source is fine and no
  // reload or download will change the browser's mind: settle in the paused
  // state so the next tap on Play starts it. A queued seek target is kept, so
  // that tap resumes at the right verse.
  function isAutoplayBlocked() {
    return lastPlayRejection === 'NotAllowedError' && !audio.error
  }

  function settleAutoplayBlocked(intent) {
    if (!isCurrentPlayIntent(intent)) {
      return false
    }
    dbg('play blocked by autoplay policy')
    isPlaying.value = false
    isLoading.value = false
    isSeeking.value = false
    releaseMuteUntilSeek()
    return false
  }

  async function loadAndPlay(url) {
    return playAt(url, null)
  }

  async function play(url) {
    if (url) {
      return playAt(url, null)
    }
    const intent = nextPlayIntent()
    const existing = audio.currentSrc || audio.src
    if (!existing || existing.startsWith('blob:')) {
      dbg('play() no durable source')
      return false
    }
    if (!audio.error && (await playFromElement(intent))) {
      return true
    }
    if (!isCurrentPlayIntent(intent)) {
      return false
    }
    return playAt(existing, currentTimeMs.value || null)
  }

  function pause() {
    cancelPendingPlay()
    audio.pause()
    isLoading.value = false
    isSeeking.value = false
    clearLoadTimeout()
  }

  function stop() {
    cancelPendingPlay()
    audio.pause()
    audio.currentTime = 0
    progress.value = 0
    currentTimeMs.value = 0
    buffered.value = 0
    isLoading.value = false
    clearSeekState()
    clearLoadTimeout()
  }

  // Keep the requested target authoritative until the media element confirms it.
  // This prevents stale timeupdate events from snapping the UI back while loading.
  function queueSeek(ms) {
    if (!Number.isFinite(ms) || ms < 0) {
      return null
    }
    const maxMs = duration.value > 0 ? Math.max(0, duration.value - 50) : ms
    const targetMs = Math.max(0, Math.min(ms, maxMs))
    pendingSeekMs = targetMs
    activeSeekTargetMs = targetMs
    isSeeking.value = Boolean(audio.currentSrc || audio.src)
    syncProgressFromTarget(targetMs)
    verseSeekUntil = Date.now() + 600
    if (canSafelySeek()) {
      applyPendingSeek()
    } else {
      dbg('seek queued until buffered', targetMs)
    }
    return targetMs
  }

  // Queue mid-file seeks until the element can safely demux at that offset.
  function seekTo(ms) {
    return queueSeek(ms)
  }

  function isVerseSeekActive() {
    return activeSeekTargetMs != null || pendingSeekMs != null || Date.now() < verseSeekUntil
  }

  function seek(ratio) {
    if (!Number.isFinite(ratio) || duration.value <= 0) {
      return null
    }
    const clamped = Math.max(0, Math.min(1, ratio))
    return queueSeek(clamped * duration.value)
  }

  function setPlaybackRate(rate) {
    playbackRate.value = rate
    audio.playbackRate = rate
  }

  function setVolume(value) {
    const v = Math.max(0, Math.min(1, value))
    volume.value = v
    applyElementVolume()
  }

  // Temporary multiplier on the user volume (sleep timer fade-out). Kept apart
  // from volume so the persisted setting and the slider never move. iOS Safari
  // ignores element volume, so there the fade is silent and the pause abrupt.
  function setFadeGain(gain) {
    const g = Number.isFinite(gain) ? Math.max(0, Math.min(1, gain)) : 1
    if (g === fadeGain) {
      return
    }
    fadeGain = g
    applyElementVolume()
  }

  function dismissPlayFailed() {
    clearPlayFailed()
  }

  function getLiveTimeMs() {
    return activeSeekTargetMs ?? audio.currentTime * 1000
  }

  function onTimeUpdate(cb) {
    onTimeUpdateCb = cb
  }
  function onEnded(cb) {
    onEndedCb = cb
  }

  onBeforeUnmount(() => {
    try {
      audio.pause()
    } catch {
      // ignore
    }
    audio.src = ''
    clearSeekSettleTimer()
    clearLoadTimeout()
    clearStallWatchdog()
    revokeBlobUrl()
  })

  return {
    isPlaying,
    isLoading,
    isSeeking,
    progress,
    currentTimeMs,
    duration,
    buffered,
    playbackRate,
    volume,
    playFailed,
    lastError,
    onSourceFailed,
    setExpectedDuration,
    load,
    loadAndPlay,
    playAt,
    play,
    pause,
    stop,
    seekTo,
    seek,
    isVerseSeekActive,
    setFadeGain,
    isHealthy,
    hasMediaError,
    setPlaybackRate,
    setVolume,
    dismissPlayFailed,
    getLiveTimeMs,
    onTimeUpdate,
    onEnded
  }
}
