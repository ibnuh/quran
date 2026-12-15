import { describe, it, expect, beforeEach } from 'vitest'
import { useFloatingNotice, setOverlayOpen, resetFloatingNotices } from './useFloatingNotices.js'

describe('useFloatingNotices', () => {
  beforeEach(() => resetFloatingNotices())

  it('shows a single requested notice', () => {
    const tip = useFloatingNotice('mobile-tip')
    expect(tip.isActive.value).toBe(false)
    tip.request(true)
    expect(tip.isActive.value).toBe(true)
    tip.request(false)
    expect(tip.isActive.value).toBe(false)
  })

  it('lets only one notice hold the slot, by priority', () => {
    const tip = useFloatingNotice('mobile-tip')
    const footnotes = useFloatingNotice('footnotes')
    const install = useFloatingNotice('install')
    install.request(true)
    tip.request(true)
    footnotes.request(true)
    expect([footnotes.isActive.value, tip.isActive.value, install.isActive.value]).toEqual([
      true,
      false,
      false
    ])
    footnotes.request(false)
    expect(tip.isActive.value).toBe(true)
    expect(install.isActive.value).toBe(false)
    tip.request(false)
    expect(install.isActive.value).toBe(true)
  })

  it('hides every notice while any overlay is open', () => {
    const footnotes = useFloatingNotice('footnotes')
    footnotes.request(true)
    setOverlayOpen('panel', true)
    setOverlayOpen('header-menu', true)
    expect(footnotes.isActive.value).toBe(false)
    setOverlayOpen('panel', false)
    expect(footnotes.isActive.value).toBe(false)
    setOverlayOpen('header-menu', false)
    expect(footnotes.isActive.value).toBe(true)
  })
})
