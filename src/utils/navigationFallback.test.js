import { describe, it, expect } from 'vitest'
import { isDeniedNavigation } from './navigationFallback.js'

describe('navigateFallbackDenylist', () => {
  it.each([
    '/',
    '/2',
    '/2/255',
    '/114/6',
    '/?surah=36',
    '/?surah=36&ayah=2',
    '/?x=a.b',
    '/?r=/a.b'
  ])('serves the app shell for %s', path => {
    expect(isDeniedNavigation(path)).toBe(false)
  })

  it.each([
    '/sitemap.xml',
    '/robots.txt',
    '/version.json',
    '/version.json?t=1',
    '/404.html',
    '/og-image.png',
    '/icons/icon-192.png',
    '/.well-known/assetlinks.json'
  ])('lets %s reach the network', path => {
    expect(isDeniedNavigation(path)).toBe(true)
  })
})
