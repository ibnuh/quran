import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { defineComponent } from 'vue'
import { mount } from '@vue/test-utils'
import { useAudio } from './useAudio.js'

// iOS Safari ignores the HTMLMediaElement volume setter, so the mute-until-seek
// window must use the muted property instead of volume = 0. These tests assert
// that muted carries the seek window while volume stays at the user setting.

class FakeAudio {
  constructor() {
    this.preload = ''
    this.src = ''
    this.currentSrc = ''
    this.readyState = 0
    this.networkState = 1
    this.duration = NaN
    this.currentTime = 0
    this.paused = true
    this.error = null
    this.playbackRate = 1
    this.volume = 1
    this.muted = false
    this.buffered = { length: 0 }
    this._listeners = new Map()
    FakeAudio.instances.push(this)
  }

  addEventListener(name, cb) {
    if (!this._listeners.has(name)) {
      this._listeners.set(name, [])
    }
    this._listeners.get(name).push(cb)
  }

  removeEventListener(name, cb) {
    const cbs = this._listeners.get(name)
    if (cbs) {
      const i = cbs.indexOf(cb)
      if (i !== -1) {
        cbs.splice(i, 1)
      }
    }
  }

  dispatch(name) {
    for (const cb of [...(this._listeners.get(name) || [])]) {
      cb()
    }
  }

  play() {
    this.paused = false
    return Promise.resolve()
  }

  pause() {
    this.paused = true
  }

  load() {
    this.currentSrc = this.src
  }

  removeAttribute(name) {
    if (name === 'src') {
      this.src = ''
      this.currentSrc = ''
    }
  }
}
FakeAudio.instances = []

function mountAudio() {
  let api = null
  const Comp = defineComponent({
    setup() {
      api = useAudio()
      return {}
    },
    template: '<div />'
  })
  const wrapper = mount(Comp)
  return { wrapper, api }
}

const URL_A = 'https://audio.test/surah-2.mp3'

describe('useAudio mute-until-seek', () => {
  let wrapper

  beforeEach(() => {
    FakeAudio.instances = []
    vi.stubGlobal('Audio', FakeAudio)
  })

  afterEach(() => {
    if (wrapper) {
      wrapper.unmount()
      wrapper = null
    }
    vi.unstubAllGlobals()
    vi.clearAllMocks()
  })

  it('uses muted (not volume) while a mid-file seek is pending', async () => {
    const mounted = mountAudio()
    wrapper = mounted.wrapper
    const el = FakeAudio.instances[0]
    el.readyState = 4
    el.duration = 100

    mounted.api.setVolume(0.8)
    const ok = await mounted.api.playAt(URL_A, 5000)

    expect(ok).toBe(true)
    expect(el.muted).toBe(true)
    // The user volume must never be clobbered to 0 for the mute window,
    // because iOS Safari ignores the volume setter entirely.
    expect(el.volume).toBe(0.8)
  })

  it('unmutes once the seek lands at the target', async () => {
    const mounted = mountAudio()
    wrapper = mounted.wrapper
    const el = FakeAudio.instances[0]
    el.readyState = 4
    el.duration = 100

    mounted.api.setVolume(0.8)
    await mounted.api.playAt(URL_A, 5000)
    expect(el.muted).toBe(true)

    el.dispatch('seeked')

    expect(el.muted).toBe(false)
    expect(el.volume).toBe(0.8)
  })

  it('does not mute for near-start playback', async () => {
    const mounted = mountAudio()
    wrapper = mounted.wrapper
    const el = FakeAudio.instances[0]
    el.readyState = 4
    el.duration = 100

    mounted.api.setVolume(0.8)
    await mounted.api.playAt(URL_A, 100)

    expect(el.muted).toBe(false)
    expect(el.volume).toBe(0.8)
  })

  it('re-applies muted on the fresh element when recreateAudio runs mid-window', async () => {
    const mounted = mountAudio()
    wrapper = mounted.wrapper
    const el1 = FakeAudio.instances[0]
    // Poisoned element forces playAt to recreate before playing.
    el1.error = { code: 3, message: 'decode' }

    mounted.api.setVolume(0.8)
    await mounted.api.playAt(URL_A, 5000)

    expect(FakeAudio.instances.length).toBeGreaterThan(1)
    const el2 = FakeAudio.instances[FakeAudio.instances.length - 1]
    expect(el2.muted).toBe(true)
    expect(el2.volume).toBe(0.8)

    // Buffer arrives, the queued seek applies, then the seek settles.
    el2.readyState = 4
    el2.duration = 100
    el2.dispatch('canplay')
    expect(el2.currentTime).toBe(5)
    expect(el2.muted).toBe(true)

    el2.dispatch('seeked')
    expect(el2.muted).toBe(false)
    expect(el2.volume).toBe(0.8)
  })

  it('keeps muted while the user changes volume during the seek window', async () => {
    const mounted = mountAudio()
    wrapper = mounted.wrapper
    const el = FakeAudio.instances[0]
    el.readyState = 4
    el.duration = 100

    mounted.api.setVolume(0.8)
    await mounted.api.playAt(URL_A, 5000)
    expect(el.muted).toBe(true)

    mounted.api.setVolume(0.5)
    expect(el.muted).toBe(true)
    expect(el.volume).toBe(0.5)

    el.dispatch('seeked')
    expect(el.muted).toBe(false)
    expect(el.volume).toBe(0.5)
  })
})

describe('useAudio seeking state', () => {
  let wrapper

  beforeEach(() => {
    FakeAudio.instances = []
    vi.stubGlobal('Audio', FakeAudio)
  })

  afterEach(() => {
    if (wrapper) {
      wrapper.unmount()
      wrapper = null
    }
    vi.unstubAllGlobals()
    vi.clearAllMocks()
  })

  it('clears isSeeking after the rewind that stop() makes before a surah change', async () => {
    const mounted = mountAudio()
    wrapper = mounted.wrapper
    const el = FakeAudio.instances[0]
    el.readyState = 4
    el.duration = 100
    await mounted.api.playAt(URL_A, null)
    mounted.api.pause()

    mounted.api.stop()
    // The element reports the rewind to 0 as a seek of its own.
    el.dispatch('seeking')
    el.dispatch('seeked')

    expect(mounted.api.isSeeking.value).toBe(false)
  })

  it('clears isSeeking when a new load drops the seeked event of that rewind', async () => {
    const mounted = mountAudio()
    wrapper = mounted.wrapper
    const el = FakeAudio.instances[0]
    el.readyState = 4
    el.duration = 100
    await mounted.api.playAt(URL_A, null)
    mounted.api.pause()

    mounted.api.stop()
    el.dispatch('seeking')
    // load() of the next surah discards the pending seeked event.
    el.readyState = 0
    mounted.api.load('https://audio.test/surah-3.mp3')
    el.readyState = 4
    el.dispatch('canplay')

    expect(mounted.api.isSeeking.value).toBe(false)
  })

  it('keeps isSeeking while a queued seek has not landed', async () => {
    const mounted = mountAudio()
    wrapper = mounted.wrapper
    const el = FakeAudio.instances[0]
    el.readyState = 4
    el.duration = 100
    await mounted.api.playAt(URL_A, null)

    mounted.api.seekTo(50000)
    // A seeked event for an older position must not end the pending seek.
    el.currentTime = 10
    el.dispatch('seeked')

    expect(mounted.api.isSeeking.value).toBe(true)
  })
})

describe('useAudio mid-file stall watchdog', () => {
  let wrapper
  let onLine

  beforeEach(() => {
    FakeAudio.instances = []
    vi.stubGlobal('Audio', FakeAudio)
    vi.useFakeTimers()
    onLine = true
    vi.spyOn(navigator, 'onLine', 'get').mockImplementation(() => onLine)
  })

  afterEach(() => {
    if (wrapper) {
      wrapper.unmount()
      wrapper = null
    }
    vi.useRealTimers()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  async function startPlaying() {
    const mounted = mountAudio()
    wrapper = mounted.wrapper
    const el = FakeAudio.instances[0]
    el.readyState = 4
    el.duration = 600
    const failed = vi.fn(() => false)
    mounted.api.onSourceFailed(failed)
    const pending = mounted.api.playAt(URL_A, null)
    await vi.advanceTimersByTimeAsync(200)
    expect(await pending).toBe(true)
    el.currentTime = 42
    el.readyState = 2
    return { api: mounted.api, el, failed }
  }

  it('gives up on a source that stops sending bytes while playing', async () => {
    const { api, el, failed } = await startPlaying()

    el.dispatch('waiting')
    await vi.advanceTimersByTimeAsync(24000)
    expect(api.playFailed.value).toBe(false)
    await vi.advanceTimersByTimeAsync(2000)

    expect(api.playFailed.value).toBe(true)
    expect(api.lastError.value).toBe('stall')
    expect(api.isLoading.value).toBe(false)
    expect(el.paused).toBe(true)
    expect(failed).toHaveBeenCalledWith(URL_A, { reason: 'stall', wantsPlayback: true })
  })

  it('does not fire when the playhead keeps moving (stalled from a full buffer)', async () => {
    const { api, el, failed } = await startPlaying()

    el.dispatch('stalled')
    el.readyState = 4
    await vi.advanceTimersByTimeAsync(10000)
    el.currentTime = 52
    await vi.advanceTimersByTimeAsync(60000)

    expect(api.playFailed.value).toBe(false)
    expect(failed).not.toHaveBeenCalled()
  })

  it('does not fire once the user pauses', async () => {
    const { api, el, failed } = await startPlaying()

    el.dispatch('waiting')
    api.pause()
    el.dispatch('pause')
    await vi.advanceTimersByTimeAsync(60000)

    expect(api.playFailed.value).toBe(false)
    expect(failed).not.toHaveBeenCalled()
  })

  it('does not fire while offline', async () => {
    const { api, el, failed } = await startPlaying()

    onLine = false
    el.dispatch('waiting')
    await vi.advanceTimersByTimeAsync(80000)

    expect(api.playFailed.value).toBe(false)
    expect(failed).not.toHaveBeenCalled()
  })

  it('does not fire when playback resumes', async () => {
    const { api, el, failed } = await startPlaying()

    el.dispatch('waiting')
    await vi.advanceTimersByTimeAsync(5000)
    el.readyState = 4
    el.dispatch('playing')
    await vi.advanceTimersByTimeAsync(60000)

    expect(api.playFailed.value).toBe(false)
    expect(failed).not.toHaveBeenCalled()
  })
})

describe('useAudio last-resort blob reload', () => {
  let wrapper
  let fetchMock

  beforeEach(() => {
    FakeAudio.instances = []
    vi.stubGlobal('Audio', FakeAudio)
    fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:x')
    vi.useFakeTimers()
  })

  afterEach(() => {
    if (wrapper) {
      wrapper.unmount()
      wrapper = null
    }
    vi.useRealTimers()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  function rejectPlay(name) {
    vi.spyOn(FakeAudio.prototype, 'play').mockImplementation(() =>
      Promise.reject(Object.assign(new Error(name), { name }))
    )
  }

  function mounted(durationMs) {
    const m = mountAudio()
    wrapper = m.wrapper
    if (durationMs) {
      m.api.setExpectedDuration(durationMs)
    }
    return m.api
  }

  const lastSrc = () => FakeAudio.instances[FakeAudio.instances.length - 1].src

  it('never downloads, recreates or reports a failure for an autoplay rejection', async () => {
    rejectPlay('NotAllowedError')
    const api = mounted(60000)

    const pending = api.playAt(URL_A, 20000)
    await vi.advanceTimersByTimeAsync(10000)

    expect(await pending).toBe(false)
    expect(fetchMock).not.toHaveBeenCalled()
    expect(FakeAudio.instances).toHaveLength(1)
    expect(api.isLoading.value).toBe(false)
    expect(api.isSeeking.value).toBe(false)
    expect(api.isPlaying.value).toBe(false)
    expect(api.playFailed.value).toBe(false)
    expect(FakeAudio.instances[0].muted).toBe(false)
  })

  it('keeps the blob reload for a short per-verse file', async () => {
    rejectPlay('AbortError')
    fetchMock.mockResolvedValue({
      ok: true,
      headers: new Headers({ 'content-length': '90000' }),
      blob: () => Promise.resolve(new Blob(['x']))
    })
    const api = mounted(6000)

    const pending = api.playAt('https://audio.test/verse-1.mp3', null)
    await vi.advanceTimersByTimeAsync(10000)
    await pending

    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock.mock.calls[0][1].signal).toBeInstanceOf(AbortSignal)
    expect(lastSrc()).toBe('blob:x')
  })

  it('skips the download for a long surah and reloads it directly', async () => {
    rejectPlay('AbortError')
    const api = mounted(3 * 3600 * 1000)

    const pending = api.playAt(URL_A, null)
    await vi.advanceTimersByTimeAsync(10000)
    await pending

    expect(fetchMock).not.toHaveBeenCalled()
    expect(lastSrc()).toMatch(/surah-2\.mp3\?_swb=\d+$/)
  })

  it('aborts the download when the response is larger than the cap', async () => {
    rejectPlay('AbortError')
    let signal = null
    const blob = vi.fn()
    fetchMock.mockImplementation((url, opts) => {
      signal = opts.signal
      return Promise.resolve({
        ok: true,
        headers: new Headers({ 'content-length': String(143 * 1024 * 1024) }),
        blob
      })
    })
    const api = mounted(0)

    const pending = api.playAt(URL_A, null)
    await vi.advanceTimersByTimeAsync(10000)
    await pending

    expect(signal.aborted).toBe(true)
    expect(blob).not.toHaveBeenCalled()
    expect(lastSrc()).toMatch(/\?_swb=\d+$/)
  })

  it('times the download out', async () => {
    rejectPlay('AbortError')
    let signal = null
    fetchMock.mockImplementation(
      (url, opts) =>
        new Promise((resolve, reject) => {
          signal = opts.signal
          opts.signal.addEventListener('abort', () =>
            reject(Object.assign(new Error('aborted'), { name: 'AbortError' }))
          )
        })
    )
    const api = mounted(6000)

    const pending = api.playAt(URL_A, null)
    await vi.advanceTimersByTimeAsync(30000)
    await pending

    expect(signal.aborted).toBe(true)
    expect(lastSrc()).toMatch(/\?_swb=\d+$/)
  })

  it('aborts the download and leaves the element alone when the user pauses', async () => {
    rejectPlay('AbortError')
    let signal = null
    fetchMock.mockImplementation(
      (url, opts) =>
        new Promise((resolve, reject) => {
          signal = opts.signal
          opts.signal.addEventListener('abort', () =>
            reject(Object.assign(new Error('aborted'), { name: 'AbortError' }))
          )
        })
    )
    const api = mounted(6000)

    const pending = api.playAt(URL_A, null)
    await vi.advanceTimersByTimeAsync(3000)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    api.pause()
    await vi.advanceTimersByTimeAsync(10000)

    expect(await pending).toBe(false)
    expect(signal.aborted).toBe(true)
    expect(lastSrc()).not.toMatch(/_swb/)
  })
})
