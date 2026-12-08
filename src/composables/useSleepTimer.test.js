import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { defineComponent } from 'vue'
import { mount } from '@vue/test-utils'
import { useSleepTimer } from './useSleepTimer.js'

function mountTimer(onExpire, options) {
  let timer
  const Comp = defineComponent({
    setup() {
      timer = useSleepTimer(onExpire, options)
      return {}
    },
    template: '<div />'
  })
  const wrapper = mount(Comp)
  return { wrapper, timer }
}

describe('useSleepTimer', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('fires onExpire once after the requested minutes', () => {
    const onExpire = vi.fn()
    const { wrapper, timer } = mountTimer(onExpire)

    timer.start(5)
    expect(timer.activeMinutes.value).toBe(5)

    vi.advanceTimersByTime(5 * 60000 - 1000)
    expect(onExpire).not.toHaveBeenCalled()

    vi.advanceTimersByTime(2000)
    expect(onExpire).toHaveBeenCalledTimes(1)
    expect(timer.activeMinutes.value).toBe(0)
    expect(timer.remainingMs.value).toBe(0)

    // No stray second fire from the interval safety net.
    vi.advanceTimersByTime(60000)
    expect(onExpire).toHaveBeenCalledTimes(1)
    wrapper.unmount()
  })

  it('updates remainingMs as time passes', () => {
    const onExpire = vi.fn()
    const { wrapper, timer } = mountTimer(onExpire)

    timer.start(10)
    expect(timer.remainingMs.value).toBe(10 * 60000)

    vi.advanceTimersByTime(60000)
    expect(timer.remainingMs.value).toBe(9 * 60000)
    wrapper.unmount()
  })

  it('expires from the interval check when the timeout is delayed past the deadline', () => {
    const onExpire = vi.fn()
    const { wrapper, timer } = mountTimer(onExpire)

    timer.start(5)

    // Simulate background timer throttling: wall clock jumps past the deadline
    // while only the 1s interval tick runs (the long timeout has not fired yet).
    vi.setSystemTime(Date.now() + 20 * 60000)
    vi.advanceTimersByTime(1000)

    expect(onExpire).toHaveBeenCalledTimes(1)
    expect(timer.activeMinutes.value).toBe(0)
    wrapper.unmount()
  })

  it('cancel stops the countdown without firing onExpire', () => {
    const onExpire = vi.fn()
    const { wrapper, timer } = mountTimer(onExpire)

    timer.start(5)
    timer.cancel()
    expect(timer.activeMinutes.value).toBe(0)

    vi.advanceTimersByTime(10 * 60000)
    expect(onExpire).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it('restarting replaces the previous countdown', () => {
    const onExpire = vi.fn()
    const { wrapper, timer } = mountTimer(onExpire)

    timer.start(5)
    vi.advanceTimersByTime(60000)
    timer.start(10)

    // The original 5 minute deadline passes without firing.
    vi.advanceTimersByTime(5 * 60000)
    expect(onExpire).not.toHaveBeenCalled()

    vi.advanceTimersByTime(5 * 60000)
    expect(onExpire).toHaveBeenCalledTimes(1)
    wrapper.unmount()
  })
})

describe('useSleepTimer fade and boundaries', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  function mountWithFade(onExpire, onFade) {
    return mountTimer(onExpire, { fadeMs: 5000, onFade })
  }

  it('fades the volume over the last seconds, then pauses and restores it', () => {
    const calls = []
    const onExpire = vi.fn(() => calls.push('expire'))
    const onFade = vi.fn(g => calls.push(g))
    const { wrapper, timer } = mountWithFade(onExpire, onFade)

    timer.start(1)
    vi.advanceTimersByTime(60000 - 5000 - 100)
    expect(onFade).not.toHaveBeenCalled()

    vi.advanceTimersByTime(2600)
    const gain = onFade.mock.calls.at(-1)[0]
    expect(gain).toBeGreaterThan(0.4)
    expect(gain).toBeLessThan(0.6)

    vi.advanceTimersByTime(2600)
    expect(onExpire).toHaveBeenCalledTimes(1)
    // Pause first, then the user's volume comes back.
    expect(calls.indexOf('expire')).toBeLessThan(calls.lastIndexOf(1))
    expect(onFade).toHaveBeenLastCalledWith(1)
    wrapper.unmount()
  })

  it('restores the volume when cancelled mid-fade', () => {
    const onExpire = vi.fn()
    const onFade = vi.fn()
    const { wrapper, timer } = mountWithFade(onExpire, onFade)

    timer.start(1)
    vi.advanceTimersByTime(58000)
    expect(onFade).toHaveBeenCalled()
    timer.cancel()
    expect(onFade).toHaveBeenLastCalledWith(1)
    expect(onExpire).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it('arms an end-of-verse or end-of-surah boundary without a countdown', () => {
    const onExpire = vi.fn()
    const onFade = vi.fn()
    const { wrapper, timer } = mountWithFade(onExpire, onFade)

    timer.start('verse')
    expect(timer.endOf.value).toBe('verse')
    expect(timer.activeMinutes.value).toBe(0)
    vi.advanceTimersByTime(120 * 60000)
    expect(onExpire).not.toHaveBeenCalled()

    timer.start('surah')
    expect(timer.endOf.value).toBe('surah')
    timer.complete()
    expect(timer.endOf.value).toBe(null)
    expect(onFade).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it('switching from a boundary to minutes clears the boundary', () => {
    const { wrapper, timer } = mountWithFade(vi.fn(), vi.fn())
    timer.start('surah')
    timer.start(15)
    expect(timer.endOf.value).toBe(null)
    expect(timer.activeMinutes.value).toBe(15)
    wrapper.unmount()
  })
})
