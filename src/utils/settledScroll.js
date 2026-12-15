// Scroll an element into a scroll container's visible band and keep it there while
// the layout settles. A single scrollIntoView is not enough in long lists that use
// `content-visibility: auto`: rows above the target are laid out with a placeholder
// height and take their real height only once rendered near the viewport, so the
// target drifts away right after the jump. Late font and text loads do the same.

const SETTLE_MS = 2500
const STABLE_FRAMES = 12
const TOLERANCE_PX = 2

export function findScrollParent(el) {
  let node = el?.parentElement
  while (node && node !== document.body) {
    const overflowY = getComputedStyle(node).overflowY
    if (overflowY === 'auto' || overflowY === 'scroll') {
      return node
    }
    node = node.parentElement
  }
  return document.scrollingElement || document.documentElement
}

function prefersReducedMotion() {
  return typeof window.matchMedia === 'function'
    ? window.matchMedia('(prefers-reduced-motion: reduce)').matches
    : false
}

/**
 * The scrollTop that puts `el` in the scroller's visible band: centred when it
 * fits, otherwise with its start at the top of the band so long verses are not
 * cut off at the top. The band excludes the scroller's padding (where fixed
 * chrome overlays it) plus the given extra insets.
 */
export function targetScrollTop(
  el,
  scroller,
  { insetTop = 0, insetBottom = 0, block = 'center' } = {}
) {
  const cs = getComputedStyle(scroller)
  const sr = scroller.getBoundingClientRect()
  const er = el.getBoundingClientRect()
  const bandTop = sr.top + (parseFloat(cs.paddingTop) || 0) + insetTop
  const bandBottom = sr.bottom - (parseFloat(cs.paddingBottom) || 0) - insetBottom
  const band = bandBottom - bandTop
  const offset = block === 'center' && er.height < band ? (band - er.height) / 2 : 0
  const max = scroller.scrollHeight - scroller.clientHeight
  return Math.max(0, Math.min(max, scroller.scrollTop + er.top - bandTop - offset))
}

/**
 * Scroll `getEl()` into view and re-align it every frame until its position has
 * been stable for a while (and fonts have loaded), the user scrolls, or the time
 * runs out. Short hops animate smoothly; far jumps are instant. Returns a cancel
 * function; starting a new settle should cancel the previous one.
 */
export function settleScrollIntoView(getEl, options = {}) {
  const { smooth = false, scroller: givenScroller, ...bandOptions } = options
  const first = getEl()
  if (!first) {
    return () => {}
  }
  const scroller = givenScroller || findScrollParent(first)
  let cancelled = false
  let raf = 0
  let timer = 0
  let stable = 0
  const startedAt = performance.now()

  const userEvents = ['wheel', 'touchstart', 'pointerdown', 'keydown']
  function cancel() {
    if (cancelled) {
      return
    }
    cancelled = true
    cancelAnimationFrame(raf)
    clearTimeout(timer)
    for (const type of userEvents) {
      scroller.removeEventListener(type, cancel)
    }
  }
  for (const type of userEvents) {
    scroller.addEventListener(type, cancel, { passive: true })
  }

  function align() {
    const el = getEl()
    if (!el) {
      return 0
    }
    const top = targetScrollTop(el, scroller, bandOptions)
    const delta = top - scroller.scrollTop
    if (Math.abs(delta) > TOLERANCE_PX) {
      scroller.scrollTo({ top, behavior: 'instant' })
    }
    return delta
  }

  function tick() {
    if (cancelled) {
      return
    }
    const fontsLoading = document.fonts?.status === 'loading'
    stable = Math.abs(align()) > TOLERANCE_PX || fontsLoading ? 0 : stable + 1
    if (stable >= STABLE_FRAMES || performance.now() - startedAt > SETTLE_MS) {
      cancel()
      return
    }
    raf = requestAnimationFrame(tick)
  }

  const top = targetScrollTop(first, scroller, bandOptions)
  const distance = Math.abs(top - scroller.scrollTop)
  if (smooth && distance < scroller.clientHeight * 1.5 && !prefersReducedMotion()) {
    // Animate the short hop, then correct whatever moved during the animation.
    scroller.scrollTo({ top, behavior: 'smooth' })
    timer = setTimeout(() => {
      raf = requestAnimationFrame(tick)
    }, 450)
  } else {
    scroller.scrollTo({ top, behavior: 'instant' })
    raf = requestAnimationFrame(tick)
  }
  return cancel
}
