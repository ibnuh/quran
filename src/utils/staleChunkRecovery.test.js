import { describe, it, expect } from 'vitest'
import {
  PLAYBACK_QUIET_MS,
  RELOAD_GUARD_MS,
  decideStaleChunkAction,
  initialLastPlayingAt,
  isChunkLoadError,
  parseReloadMarker,
  serializeReloadMarker,
  shouldSuppressError
} from './staleChunkRecovery.js'

const NOW = 1_700_000_000_000
const base = { online: true, build: 'abc1234', marker: null, now: NOW, lastPlayingAt: null }

describe('decideStaleChunkAction', () => {
  it('reloads when idle and online', () => {
    expect(decideStaleChunkAction(base)).toBe('reload')
  })

  it('never reloads offline, even when idle', () => {
    expect(decideStaleChunkAction({ ...base, online: false })).toBe('offline')
  })

  it('defers while audio is playing', () => {
    expect(decideStaleChunkAction({ ...base, lastPlayingAt: NOW })).toBe('defer')
  })

  it('keeps deferring until playback has been quiet long enough', () => {
    const lastPlayingAt = NOW - PLAYBACK_QUIET_MS + 1
    expect(decideStaleChunkAction({ ...base, lastPlayingAt })).toBe('defer')
    expect(decideStaleChunkAction({ ...base, lastPlayingAt: NOW - PLAYBACK_QUIET_MS })).toBe(
      'reload'
    )
  })

  it('gives up after a recent reload on the same build', () => {
    const marker = { build: 'abc1234', at: NOW - 1000 }
    expect(decideStaleChunkAction({ ...base, marker })).toBe('give-up')
    // Even while playing, giving up wins: no deferred reload either.
    expect(decideStaleChunkAction({ ...base, marker, lastPlayingAt: NOW })).toBe('give-up')
  })

  it('reloads again once the page is on a different build', () => {
    const marker = { build: 'old0001', at: NOW - 1000 }
    expect(decideStaleChunkAction({ ...base, marker })).toBe('reload')
  })

  it('reloads again on the same build once the guard window has passed', () => {
    const marker = { build: 'abc1234', at: NOW - RELOAD_GUARD_MS }
    expect(decideStaleChunkAction({ ...base, marker })).toBe('reload')
  })

  it('ignores a marker from the future (clock change)', () => {
    const marker = { build: 'abc1234', at: NOW + 60_000 }
    expect(decideStaleChunkAction({ ...base, marker })).toBe('reload')
  })

  it('checks offline before the reload guard', () => {
    const marker = { build: 'abc1234', at: NOW - 1000 }
    expect(decideStaleChunkAction({ ...base, online: false, marker })).toBe('offline')
  })
})

describe('initialLastPlayingAt', () => {
  it('is now while playing', () => {
    expect(initialLastPlayingAt('playing', NOW, null)).toBe(NOW)
    expect(initialLastPlayingAt('playing', NOW, NOW - 60_000)).toBe(NOW)
  })

  it('is the last time playback was seen when paused (e.g. a repeat gap)', () => {
    const seen = NOW - 2000
    expect(initialLastPlayingAt('paused', NOW, seen)).toBe(seen)
    expect(decideStaleChunkAction({ ...base, lastPlayingAt: seen })).toBe('defer')
  })

  it('is idle when nothing has played or Media Session is unsupported', () => {
    expect(initialLastPlayingAt('paused', NOW, null)).toBeNull()
    expect(initialLastPlayingAt('none', NOW, undefined)).toBeNull()
    expect(initialLastPlayingAt(undefined, NOW, null)).toBeNull()
  })

  it('reloads at once after a long pause', () => {
    const lastPlayingAt = initialLastPlayingAt('paused', NOW, NOW - 5 * 60_000)
    expect(decideStaleChunkAction({ ...base, lastPlayingAt })).toBe('reload')
  })
})

describe('shouldSuppressError', () => {
  it('suppresses when reloading or deferring', () => {
    expect(shouldSuppressError('reload', false)).toBe(true)
    expect(shouldSuppressError('defer', true)).toBe(true)
  })

  it('lets the error through when not recovering and nothing plays', () => {
    expect(shouldSuppressError('offline', false)).toBe(false)
    expect(shouldSuppressError('give-up', false)).toBe(false)
  })

  it('always suppresses while playing so the player stays mounted', () => {
    expect(shouldSuppressError('offline', true)).toBe(true)
    expect(shouldSuppressError('give-up', true)).toBe(true)
  })
})

describe('reload marker', () => {
  it('round-trips', () => {
    expect(parseReloadMarker(serializeReloadMarker('abc1234', NOW))).toEqual({
      build: 'abc1234',
      at: NOW
    })
  })

  it('rejects missing or malformed values', () => {
    expect(parseReloadMarker(null)).toBeNull()
    expect(parseReloadMarker('')).toBeNull()
    expect(parseReloadMarker('not json')).toBeNull()
    expect(parseReloadMarker('{"build":1,"at":2}')).toBeNull()
    expect(parseReloadMarker('{"build":"x"}')).toBeNull()
  })
})

describe('isChunkLoadError', () => {
  it.each([
    'Failed to fetch dynamically imported module: https://x/assets/A-1.js',
    'error loading dynamically imported module: https://x/assets/A-1.js',
    'Importing a module script failed.',
    'Unable to preload CSS for https://x/assets/A-1.css',
    'Couldn\'t resolve component "default" at "/:pathMatch(.*)*"'
  ])('recognises %s', message => {
    expect(isChunkLoadError(new Error(message))).toBe(true)
  })

  it('ignores other errors', () => {
    expect(isChunkLoadError(new Error('Navigation cancelled'))).toBe(false)
    expect(isChunkLoadError(undefined)).toBe(false)
  })
})
