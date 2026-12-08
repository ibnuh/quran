import { ref, onBeforeUnmount } from 'vue'
import { SLEEP_FADE_MS } from '../config.js'

export const SLEEP_END_OPTIONS = ['verse', 'surah']

// Sleep timer. start(minutes) counts down and invokes onExpire (typically pause
// playback), fading the volume out over the last fadeMs through onFade(gain).
// start('verse' | 'surah') arms a boundary instead: playback watches endOf and
// calls complete() once it has paused at the end of that verse or surah.
export function useSleepTimer(onExpire, { fadeMs = SLEEP_FADE_MS, onFade = null } = {}) {
  const activeMinutes = ref(0) // 0 means no countdown
  const endOf = ref(null) // 'verse' | 'surah' | null
  const remainingMs = ref(0)
  let timeout = null
  let interval = null
  let fadeTimeout = null
  let fadeInterval = null
  let endAt = 0
  let gain = 1

  function setGain(value) {
    if (value === gain) {
      return
    }
    gain = value
    onFade?.(value)
  }

  function clear() {
    clearTimeout(timeout)
    clearInterval(interval)
    clearTimeout(fadeTimeout)
    clearInterval(fadeInterval)
    timeout = null
    interval = null
    fadeTimeout = null
    fadeInterval = null
    activeMinutes.value = 0
    endOf.value = null
    remainingMs.value = 0
    // Restore the user's volume (after onExpire paused, so it is silent).
    setGain(1)
  }

  function expire() {
    onExpire()
    clear()
  }

  // Gain follows wall-clock time, so a throttled background tab still lands on
  // the right level (in coarser steps).
  function tick() {
    const remaining = Math.max(0, endAt - Date.now())
    remainingMs.value = remaining
    // Safety net: background tabs throttle long timeouts, so the deadline can
    // pass long before the timeout fires. Expire on wall-clock time instead of
    // letting playback overshoot; clear() in expire also cancels the stale timeout.
    if (remaining <= 0) {
      expire()
      return
    }
    if (fadeMs > 0 && remaining <= fadeMs) {
      setGain(remaining / fadeMs)
    }
  }

  function start(option) {
    clear()
    if (SLEEP_END_OPTIONS.includes(option)) {
      endOf.value = option
      return
    }
    const minutes = option
    if (!minutes) {
      return
    }
    const ms = minutes * 60000
    activeMinutes.value = minutes
    endAt = Date.now() + ms
    remainingMs.value = ms
    timeout = setTimeout(expire, ms)
    interval = setInterval(tick, 1000)
    if (fadeMs > 0) {
      fadeTimeout = setTimeout(
        () => {
          fadeTimeout = null
          fadeInterval = setInterval(tick, 100)
          tick()
        },
        Math.max(0, ms - fadeMs)
      )
    }
  }

  onBeforeUnmount(clear)

  return { activeMinutes, endOf, remainingMs, start, cancel: clear, complete: clear }
}
