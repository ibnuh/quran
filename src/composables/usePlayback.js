import { ref, watch, nextTick, onBeforeUnmount } from 'vue'
import { getPreloadCount } from '../config.js'
import { safeLocalStorageGet } from '../utils/storage.js'
import JUZS from '../data/juzs.js'

// Playback orchestration: play/pause, verse and surah navigation, repeat handling,
// continuous cross-surah playback, and verse-mode audio preloading.
// options.sleepTimer (useSleepTimer) lets playback pause at the end of a verse
// or surah when the timer is set to one of those boundaries.
export function usePlayback(store, audio, options = {}) {
  const sleepTimer = options.sleepTimer || null
  const continuingPlayback = ref(false)
  // Surah that just finished when continuous play was requested. Resume only after
  // currentSurahNum advances past this value so we never replay the ended surah.
  let continueFromSurah = null
  let bookmarkJumpGen = 0

  // -- Verse-by-verse preloader --
  const preloadCache = []

  function clearPreload() {
    preloadCache.forEach(a => {
      a.src = ''
      a.load()
    })
    preloadCache.length = 0
  }

  function preloadAhead() {
    if (store.playbackMode !== 'verse') {
      return
    }
    clearPreload()
    const count = getPreloadCount()
    const start = store.currentVerseIndex + 1
    const end = Math.min(start + count, store.audioUrls.length)
    for (let i = start; i < end; i++) {
      const a = new Audio()
      a.preload = 'auto'
      a.src = store.audioUrls[i]
      preloadCache.push(a)
    }
  }

  // -- Preload next surah near the end of the current one --
  let preloadedNext = false
  watch(
    () => store.currentVerseIndex,
    idx => {
      if (!preloadedNext && store.totalVerses > 0 && idx >= store.totalVerses - 3) {
        preloadedNext = true
        store.preloadNextSurah()
      }
    }
  )
  watch(
    () => store.currentSurahNum,
    () => {
      preloadedNext = false
    }
  )

  // -- Source fallback --
  // When the current source stalls or errors, switch this surah to the next
  // fallback source (mp3quran full surah, then everyayah per verse; each once
  // per load, see store.switchToFallbackAudio) and carry on from the current
  // verse. The handler must answer synchronously, so it claims the failure and
  // resumes once the switch, which may fetch timings, settles.
  // Play intent of the failures since the last resume. Sticky until consumed:
  // the new source can fail while it is only being preloaded (wantsPlayback
  // false) before the switch that the user's play request started resumes.
  let fallbackWantsPlayback = false

  function resumeOnNewSource(wantsPlayback) {
    clearPreload()
    if (store.currentVerseIndex >= store.totalVerses) {
      store.currentVerseIndex = 0
    }
    if (!wantsPlayback) {
      return
    }
    if (store.playbackMode === 'full') {
      const timing = store.verseTimings[store.currentVerseIndex]
      void audio.playAt(store.audioUrl, timing ? timing.timestampFrom : null)
    } else {
      void audio.loadAndPlay(store.audioUrls[store.currentVerseIndex])
      preloadAhead()
    }
  }

  if (typeof audio.onSourceFailed === 'function') {
    audio.onSourceFailed((failedUrl, { wantsPlayback = true } = {}) => {
      // Offline, every remote source fails the same way.
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        return false
      }
      if (store.isLoading) {
        return false
      }
      // Ignore failures of a source the user already moved away from.
      const current =
        store.playbackMode === 'full' ? store.audioUrl : store.audioUrls[store.currentVerseIndex]
      if (!current || current !== failedUrl) {
        return false
      }
      // A switch is already under way: let it pick up this play request too.
      if (store.audioFallbackPending) {
        fallbackWantsPlayback = fallbackWantsPlayback || wantsPlayback
        return true
      }
      if (!store.nextAudioFallback()) {
        return false
      }
      fallbackWantsPlayback = fallbackWantsPlayback || wantsPlayback
      void store.switchToFallbackAudio().then(switched => {
        const play = fallbackWantsPlayback
        fallbackWantsPlayback = false
        if (switched) {
          resumeOnNewSource(play)
        }
      })
      return true
    })
  }

  function hasPlayableAudio() {
    return store.canPlayAudio
  }

  // -- Memorization repeat progress --
  // Counts are total plays (0 = forever). Progress is transient: explicit
  // navigation, a new range, or new counts start it over.
  const verseRepeat = { index: -1, plays: 0, done: false }
  let rangePlays = 0
  const rangeDone = ref(false)
  let gapTimer = null

  function cancelRepeatGap() {
    if (gapTimer) {
      clearTimeout(gapTimer)
      gapTimer = null
    }
  }

  function resetVerseRepeat(index = -1) {
    verseRepeat.index = index
    verseRepeat.plays = 0
    verseRepeat.done = false
  }

  function resetRepeatProgress() {
    cancelRepeatGap()
    resetVerseRepeat()
    rangePlays = 0
    rangeDone.value = false
  }

  // The A-B range while it still has passes left; null once its count is used up.
  function activeRange() {
    return rangeDone.value ? null : store.abRepeat
  }

  function isRangeActive() {
    return !!activeRange()
  }

  // One play of verse `index` finished: true when it should play again.
  // Once done, further end events for the same verse (time watcher, then
  // `ended`) never count again.
  function verseShouldRepeat(index) {
    if (verseRepeat.index !== index) {
      resetVerseRepeat(index)
    }
    if (verseRepeat.done) {
      return false
    }
    verseRepeat.plays++
    const limit = store.verseRepeatCount
    if (limit && verseRepeat.plays >= limit) {
      verseRepeat.done = true
      return false
    }
    return true
  }

  // One pass of the A-B range finished: true when it should play again.
  function rangeShouldRepeat() {
    if (rangeDone.value) {
      return false
    }
    rangePlays++
    const limit = store.rangeRepeatCount
    if (limit && rangePlays >= limit) {
      rangeDone.value = true
      return false
    }
    return true
  }

  // Run fn now, or after the configured silence between repeats. fn receives
  // true when playback was paused for the gap and must be restarted.
  function afterRepeatGap(fn) {
    cancelRepeatGap()
    const ms = (store.repeatGap || 0) * 1000
    if (ms <= 0) {
      fn(false)
      return
    }
    const surah = store.currentSurahNum
    audio.pause()
    gapTimer = setTimeout(() => {
      gapTimer = null
      if (store.currentSurahNum === surah) {
        fn(true)
      }
    }, ms)
  }

  // Play verse `index` from its start. With seek, the running full-surah element
  // just jumps back instead of restarting.
  function replayVerse(index, { seek = false } = {}) {
    const moved = index !== store.currentVerseIndex
    store.currentVerseIndex = index
    store.currentWordIndex = -1
    if (store.playbackMode === 'full' && store.audioUrl) {
      const timing = store.verseTimings[index]
      if (seek && timing) {
        audio.seekTo(timing.timestampFrom)
      } else {
        void audio.playAt(store.audioUrl, timing ? timing.timestampFrom : null)
      }
    } else if (store.audioUrls.length) {
      void audio.loadAndPlay(store.audioUrls[index])
      if (moved) {
        preloadAhead()
      }
    }
  }

  function verseEndMs(index) {
    const timing = store.verseTimings[index]
    if (!timing) {
      return null
    }
    if (timing.timestampTo != null) {
      return timing.timestampTo
    }
    return store.verseTimings[index + 1]?.timestampFrom ?? null
  }

  // -- Sleep timer boundaries ("end of this verse/surah") --
  function sleepBoundary() {
    return sleepTimer?.endOf?.value || null
  }

  function finishSleep() {
    cancelRepeatGap()
    audio.pause()
    sleepTimer?.complete?.()
  }

  // Pause that also cancels a pending repeat gap, which would otherwise
  // restart audio after an external pause (sleep timer, media keys).
  function pause() {
    cancelRepeatGap()
    audio.pause()
  }

  function isRepeatGapPending() {
    return gapTimer != null
  }

  // True when the playhead is already inside the current verse window (within 750ms).
  function isNearCurrentVerse() {
    const timing = store.verseTimings[store.currentVerseIndex]
    if (!timing) {
      return false
    }
    // If the media element is poisoned (post-SW-update demuxer error), never treat
    // the playhead as trustworthy — always pass an explicit startMs on the next play.
    if (typeof audio.hasMediaError === 'function' && audio.hasMediaError()) {
      return false
    }
    if (typeof audio.isHealthy === 'function' && !audio.isHealthy()) {
      return false
    }
    const t = audio.currentTimeMs.value
    const from = timing.timestampFrom
    const to =
      timing.timestampTo != null
        ? timing.timestampTo
        : store.verseTimings[store.currentVerseIndex + 1]?.timestampFrom
    if (t + 750 < from) {
      return false
    }
    if (to != null && t > to + 250) {
      return false
    }
    return true
  }

  function clearContinuingPlayback() {
    continuingPlayback.value = false
    continueFromSurah = null
  }

  // True from the moment a continuation starts playing until the current watcher
  // flush ends. When the next surah comes from the in-memory cache (preloaded
  // near the end of this one), nextSurah() loads it synchronously, so the
  // audioUrl and surah watchers are still queued behind the resume. They must
  // still treat the change as an auto-advance: their stop()/load() used to
  // cancel the play that the resume had just started (AbortError, playback
  // stopped at the surah boundary).
  let resumingContinuation = false

  function startContinuation() {
    clearContinuingPlayback()
    resumingContinuation = true
    void nextTick(() => {
      resumingContinuation = false
    })
  }

  function isAutoAdvancing() {
    return continuingPlayback.value || resumingContinuation
  }

  async function resumeContinuingPlayback() {
    if (!continuingPlayback.value) {
      return
    }
    // nextSurah has not advanced yet (watcher can fire on the flag flip alone).
    if (continueFromSurah != null && store.currentSurahNum === continueFromSurah) {
      return
    }
    if (store.isLoading) {
      return
    }
    if (store.error || store.audioUnavailable) {
      clearContinuingPlayback()
      return
    }

    if (store.playbackMode === 'full' && store.audioUrl) {
      startContinuation()
      await audio.loadAndPlay(store.audioUrl)
      return
    }

    if (store.playbackMode === 'verse' && store.audioUrls.length > 0) {
      startContinuation()
      store.currentVerseIndex = 0
      store.currentWordIndex = -1
      const ok = await audio.loadAndPlay(store.audioUrls[0])
      if (ok) {
        preloadAhead()
      }
      return
    }

    // Mode not ready yet (e.g. load still settling); leave flag for a later tick.
    if (!store.playbackMode) {
      return
    }
    clearContinuingPlayback()
  }

  // -- Controls --
  function togglePlay() {
    const debugOn =
      typeof window !== 'undefined' &&
      (safeLocalStorageGet('quran-debug-audio') === '1' ||
        /(?:\?|&)debugAudio=1(?:&|$)/.test(window.location?.search || ''))
    if (debugOn) {
      console.info('[playback] togglePlay', {
        isPlaying: audio.isPlaying.value,
        hasPlayable: hasPlayableAudio(),
        mode: store.playbackMode,
        audioUrl: store.audioUrl ? String(store.audioUrl).slice(-50) : null,
        verseIndex: store.currentVerseIndex,
        timings: store.verseTimings?.length || 0,
        near: isNearCurrentVerse(),
        currentTimeMs: audio.currentTimeMs.value,
        audioUnavailable: store.audioUnavailable
      })
    }
    // Playing again during a repeat gap starts right away.
    cancelRepeatGap()
    if (audio.isPlaying.value) {
      audio.pause()
      return
    }
    if (!hasPlayableAudio()) {
      if (debugOn) {
        console.warn('[playback] blocked: no playable audio', {
          audioUnavailable: store.audioUnavailable,
          mode: store.playbackMode,
          audioUrl: store.audioUrl,
          audioUrls: store.audioUrls?.length
        })
      }
      return
    }
    if (store.playbackMode === 'full' && store.audioUrl) {
      // Start at the selected ayah when the playhead is elsewhere (e.g. user jumped
      // to ayah 6, or we restored position before the file was ready).
      // playAt() must call HTMLMediaElement.play() inside this click stack so the
      // browser keeps user-gesture activation (awaiting network first blocks autoplay).
      const timing = store.verseTimings[store.currentVerseIndex]
      const startMs = !isNearCurrentVerse() && timing ? timing.timestampFrom : null
      if (debugOn) {
        console.info('[playback] full playAt', { startMs, timingFrom: timing?.timestampFrom })
      }
      void audio.playAt(store.audioUrl, startMs).then(ok => {
        if (debugOn) {
          console.info('[playback] playAt result', ok, window.__getAudioSnapshot?.())
        }
      })
    } else if (store.playbackMode === 'verse' && store.audioUrls.length) {
      void audio.loadAndPlay(store.audioUrls[store.currentVerseIndex]).then(ok => {
        if (debugOn) {
          console.info('[playback] verse loadAndPlay result', ok)
        }
      })
      preloadAhead()
    }
  }

  function handlePrevVerse() {
    resetRepeatProgress()
    store.prevVerse()
    if (store.playbackMode === 'full') {
      const timing = store.verseTimings[store.currentVerseIndex]
      if (timing) {
        audio.seekTo(timing.timestampFrom)
      }
    } else if (audio.isPlaying.value) {
      audio.loadAndPlay(store.audioUrls[store.currentVerseIndex])
      preloadAhead()
    }
  }

  function handleNextVerse() {
    // At the last verse there is nowhere to advance; seeking or reloading here
    // would restart the verse that is already playing (keyboard/swipe path,
    // since the UI button is disabled at the boundary).
    if (!store.canNextVerse) {
      return
    }
    resetRepeatProgress()
    store.nextVerse()
    if (store.playbackMode === 'full') {
      const timing = store.verseTimings[store.currentVerseIndex]
      if (timing) {
        audio.seekTo(timing.timestampFrom)
      }
    } else if (audio.isPlaying.value) {
      audio.loadAndPlay(store.audioUrls[store.currentVerseIndex])
      preloadAhead()
    }
  }

  function handlePrevSurah() {
    audio.stop()
    store.prevSurah()
  }

  function handleNextSurah() {
    audio.stop()
    store.nextSurah()
  }

  // Select a verse. By default starts (or continues) playback.
  // Pass { play: false } for read-mode focus without auto-play.
  function handleVerseSelect(index, options = {}) {
    const play = options.play !== false
    resetRepeatProgress()
    store.setVerse(index)
    if (!play || !hasPlayableAudio()) {
      return
    }
    if (store.playbackMode === 'full' && store.audioUrl) {
      const timing = store.verseTimings[index]
      const startMs = timing ? timing.timestampFrom : null
      void audio.playAt(store.audioUrl, startMs)
    } else {
      void audio.loadAndPlay(store.audioUrls[index])
      preloadAhead()
    }
  }

  // Start playback from the current (or given) verse. Used by Read mode "Play from here".
  function playFromVerse(index = store.currentVerseIndex) {
    handleVerseSelect(index, { play: true })
  }

  function handleJumpToVerse(index) {
    resetRepeatProgress()
    store.setVerse(index)
    const wasPlaying = audio.isPlaying.value
    if (store.playbackMode === 'full' && store.audioUrl) {
      const timing = store.verseTimings[index]
      const startMs = timing ? timing.timestampFrom : 0
      if (wasPlaying) {
        void audio.playAt(store.audioUrl, startMs)
      } else {
        audio.load(store.audioUrl)
        audio.seekTo(startMs)
      }
    } else if (store.audioUrls.length) {
      if (wasPlaying) {
        void audio.loadAndPlay(store.audioUrls[index])
        preloadAhead()
      }
    }
  }

  // Jump to a juz. When the juz starts inside the current surah, go through the
  // verse seek path: writing only the index would be snapped back to the playhead
  // by the word-highlight loop within one frame. Cross-surah jumps keep using
  // setJuz, which loads the new surah and persists the target verse.
  async function handleGoToJuz(num) {
    const juz = JUZS.find(j => j.number === num)
    if (!juz) {
      return
    }
    if (juz.startSurah === store.currentSurahNum) {
      const idx = store.verses.findIndex(v => v.number === juz.startVerse)
      if (idx >= 0) {
        handleJumpToVerse(idx)
        return
      }
    }
    audio.stop()
    await store.setJuz(num)
  }

  async function handleGoToBookmark(surahNum, verseIndex) {
    if (surahNum === store.currentSurahNum) {
      handleJumpToVerse(verseIndex)
      return
    }

    audio.stop()
    const gen = ++bookmarkJumpGen
    let unsub = null
    const cleanup = () => {
      if (unsub) {
        unsub()
        unsub = null
      }
    }
    try {
      // Watch covers edge cases where isLoading flips after setSurah settles.
      unsub = watch(
        () => store.isLoading,
        loading => {
          if (loading || gen !== bookmarkJumpGen) {
            return
          }
          cleanup()
          if (!store.error) {
            handleJumpToVerse(verseIndex)
          }
        }
      )
      await store.setSurah(surahNum)
      if (gen !== bookmarkJumpGen) {
        cleanup()
        return
      }
      if (store.isLoading) {
        // Let the watcher finish the jump when loading ends.
        return
      }
      cleanup()
      if (!store.error) {
        handleJumpToVerse(verseIndex)
      }
    } catch {
      // Ignore abort/network errors; UI already surfaces store.error.
      cleanup()
    }
  }

  function handleSeek(ratio) {
    resetRepeatProgress()
    if (store.playbackMode === 'full' && store.audioUrl) {
      // A scrub is an explicit user action, so it is safe to attach the source here.
      // The target can then be queued against API duration while media bytes load.
      audio.load(store.audioUrl)
    }
    const targetMs = audio.seek(ratio)
    if (targetMs == null || store.playbackMode !== 'full') {
      return
    }
    const index = store.getVerseIndexAtTime(targetMs)
    if (index !== store.currentVerseIndex) {
      store.currentVerseIndex = index
      store.currentWordIndex = -1
      store.savePreferences()
    }
  }

  function handleSetSpeed(speed) {
    store.setPlaybackSpeed(speed)
    audio.setPlaybackRate(speed)
  }

  // -- Audio "ended" handling: repeat modes, verse advance, continuous playback --
  audio.onEnded(() => {
    cancelRepeatGap()
    const full = store.playbackMode === 'full' && !!store.audioUrl
    const idx = store.currentVerseIndex

    if (sleepBoundary() === 'verse') {
      // Resume later from the next verse rather than replaying this one.
      if (!full && store.canNextVerse) {
        store.nextVerse()
        store.currentWordIndex = -1
      }
      finishSleep()
      return
    }

    // A-B repeat (memorization) takes precedence over other repeat modes until
    // its pass count is used up; then playback carries on normally.
    const ab = activeRange()
    if (ab) {
      if (!full && idx < ab.end) {
        store.nextVerse()
        void audio.loadAndPlay(store.audioUrls[store.currentVerseIndex])
        preloadAhead()
        return
      }
      if (rangeShouldRepeat()) {
        afterRepeatGap(() => replayVerse(ab.start))
        return
      }
    }

    if (store.repeatMode === 'verse' && verseShouldRepeat(idx)) {
      afterRepeatGap(() => replayVerse(idx))
      return
    }

    if (!full && store.canNextVerse) {
      store.nextVerse()
      void audio.loadAndPlay(store.audioUrls[store.currentVerseIndex])
      preloadAhead()
      return
    }

    // The surah finished.
    if (sleepBoundary() === 'surah') {
      finishSleep()
      return
    }

    if (store.repeatMode === 'surah') {
      store.currentVerseIndex = 0
      store.currentWordIndex = -1
      if (full) {
        void audio.playAt(store.audioUrl, 0)
      } else if (store.audioUrls.length) {
        void audio.loadAndPlay(store.audioUrls[0])
        preloadAhead()
      }
      return
    }

    if (store.canNextSurah) {
      continueFromSurah = store.currentSurahNum
      continuingPlayback.value = true
      store.nextSurah()
      return
    }

    audio.stop()
    store.currentWordIndex = -1
  })

  // When the surah audio URL changes while the app is already running, keep the
  // element in sync. Do not eager-load on first mount (immediate): post-SW-update
  // mid-file restore seeks poison the element before the user hits Play.
  // Continuous cross-surah resume for full mode is handled by resumeContinuingPlayback.
  watch(
    () => store.audioUrl,
    (url, prev) => {
      if (!url || store.playbackMode !== 'full') {
        return
      }
      if (isAutoAdvancing()) {
        return
      }
      // Skip the initial empty→url transition from loadSurah on boot.
      if (prev == null && !audio.isPlaying.value) {
        return
      }
      const wasPlaying = audio.isPlaying.value
      audio.stop()
      if (wasPlaying) {
        void audio.loadAndPlay(url)
      } else {
        audio.load(url)
      }
    }
  )

  // Resume continuous playback after the next surah finishes loading (full or verse).
  watch(
    () => [
      continuingPlayback.value,
      store.currentSurahNum,
      store.isLoading,
      store.playbackMode,
      store.audioUrl,
      store.audioUrls.length,
      store.error,
      store.audioUnavailable
    ],
    () => {
      if (!continuingPlayback.value) {
        return
      }
      void resumeContinuingPlayback()
    }
  )

  // Stop audio when the surah or reciter changes (unless we are auto-advancing).
  watch(
    () => [store.currentSurahNum, store.currentReciter],
    () => {
      resetRepeatProgress()
      if (isAutoAdvancing()) {
        return
      }
      audio.stop()
    }
  )

  // The timing API knows the full duration before the media element has metadata.
  watch(
    () => store.audioDurationMs,
    ms => {
      audio.setExpectedDuration(ms)
    },
    { immediate: true }
  )

  // Keep the audio element's rate in sync with the stored speed.
  watch(
    () => store.playbackSpeed,
    speed => {
      audio.setPlaybackRate(speed)
    }
  )

  // Keep the audio element's volume in sync with the stored volume.
  watch(
    () => store.volume,
    v => {
      audio.setVolume(v)
    }
  )

  // A new range or new counts start the repeat progress over.
  watch(
    () => [
      store.abRepeat?.start,
      store.abRepeat?.end,
      store.verseRepeatCount,
      store.rangeRepeatCount
    ],
    () => resetRepeatProgress()
  )

  // A-B and single-verse repeat in full mode: when the playhead leaves the
  // active window, seek back. Ignore while seeking so scrubbing is not fought.
  watch(
    () => store.currentVerseIndex,
    (idx, prev) => {
      if (store.playbackMode !== 'full' || !audio.isPlaying.value) {
        return
      }
      if (gapTimer || audio.isSeeking?.value || audio.isVerseSeekActive?.()) {
        return
      }

      // Sleep "end of this verse": the playhead ran into the next verse.
      if (sleepBoundary() === 'verse' && idx === prev + 1) {
        finishSleep()
        return
      }

      const ab = activeRange()
      if (!ab) {
        return
      }
      if (idx > ab.end || idx < ab.start) {
        const timing = store.verseTimings[ab.start]
        if (timing) {
          store.currentVerseIndex = ab.start
          store.currentWordIndex = -1
          audio.seekTo(timing.timestampFrom)
        }
      }
    }
  )

  // Full-mode single-verse repeat: keep the playhead inside the current verse.
  // Also re-enforce A-B using live time (in case index did not tick yet).
  watch(
    () => audio.currentTimeMs.value,
    timeMs => {
      if (store.playbackMode !== 'full' || !audio.isPlaying.value) {
        return
      }
      if (gapTimer || audio.isSeeking?.value || audio.isVerseSeekActive?.()) {
        return
      }

      if (sleepBoundary() === 'verse') {
        const to = verseEndMs(store.currentVerseIndex)
        if (to != null && timeMs + 40 >= to) {
          if (store.canNextVerse) {
            store.nextVerse()
            store.currentWordIndex = -1
          }
          finishSleep()
          return
        }
      }

      const ab = activeRange()
      if (ab) {
        const startTiming = store.verseTimings[ab.start]
        if (!startTiming) {
          return
        }
        const endMs = verseEndMs(ab.end)
        if (endMs != null && timeMs >= endMs && rangeShouldRepeat()) {
          afterRepeatGap(paused => replayVerse(ab.start, { seek: !paused }))
        }
        // Once the passes are used up, the playhead runs on past B.
        return
      }

      if (store.repeatMode !== 'verse') {
        return
      }
      const idx = store.currentVerseIndex
      const timing = store.verseTimings[idx]
      if (!timing) {
        return
      }
      const from = timing.timestampFrom
      const to = verseEndMs(idx)
      if (to == null) {
        return
      }
      // Undershoot after a seek: pull back into the verse without counting a play.
      if (timeMs + 750 < from) {
        store.currentWordIndex = -1
        audio.seekTo(from)
        return
      }
      if (timeMs + 40 < to) {
        return
      }
      if (verseShouldRepeat(idx)) {
        afterRepeatGap(paused => replayVerse(idx, { seek: !paused }))
      } else if (store.canNextVerse) {
        // Plays used up: move the verse lock along with the playhead.
        store.nextVerse()
        store.currentWordIndex = -1
      }
    }
  )

  onBeforeUnmount(cancelRepeatGap)
  onBeforeUnmount(clearPreload)

  return {
    continuingPlayback,
    preloadAhead,
    hasPlayableAudio,
    togglePlay,
    handlePrevVerse,
    handleNextVerse,
    handlePrevSurah,
    handleNextSurah,
    handleVerseSelect,
    playFromVerse,
    handleJumpToVerse,
    handleGoToJuz,
    handleGoToBookmark,
    handleSeek,
    handleSetSpeed,
    pause,
    isRepeatGapPending,
    isRangeActive
  }
}
