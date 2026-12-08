import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { defineComponent, ref, nextTick } from 'vue'
import { mount } from '@vue/test-utils'
import { useQuranSearch, isRemoteSearchable, QURAN_SEARCH_DEBOUNCE_MS } from './useQuranSearch.js'

const hit = key => {
  const [surah, ayah] = key.split(':').map(Number)
  return { verseKey: key, surah, ayah, arabicHtml: '', translationHtml: key, translationName: '' }
}

function mountSearch(search, opts = {}) {
  const query = ref('')
  let api
  const Comp = defineComponent({
    setup() {
      api = useQuranSearch(query, { search, ...opts })
      return {}
    },
    template: '<div />'
  })
  const wrapper = mount(Comp)
  return { wrapper, query, api }
}

async function typeAndSettle(query, value) {
  query.value = value
  await nextTick()
  await vi.advanceTimersByTimeAsync(QURAN_SEARCH_DEBOUNCE_MS)
}

describe('isRemoteSearchable', () => {
  it('needs 3 Latin or 2 Arabic characters', () => {
    expect(isRemoteSearchable('me')).toBe(false)
    expect(isRemoteSearchable('mer')).toBe(true)
    expect(isRemoteSearchable('رب')).toBe(true)
    expect(isRemoteSearchable('ر')).toBe(false)
  })

  it('skips numbers and ayah references, which are handled locally', () => {
    expect(isRemoteSearchable('255')).toBe(false)
    expect(isRemoteSearchable('2:255')).toBe(false)
    expect(isRemoteSearchable('٢:٢٥٥')).toBe(false)
    expect(isRemoteSearchable('1 8')).toBe(false)
  })
})

describe('useQuranSearch', () => {
  let onLine

  beforeEach(() => {
    vi.useFakeTimers()
    onLine = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true)
  })

  afterEach(() => {
    onLine.mockRestore()
    vi.useRealTimers()
  })

  it('debounces typing into a single request', async () => {
    const search = vi.fn(async () => ({ results: [hit('1:1')], page: 1, totalPages: 1 }))
    const { query, api } = mountSearch(search, { language: () => 'ur' })

    query.value = 'mer'
    await nextTick()
    query.value = 'merc'
    await nextTick()
    query.value = 'mercy'
    await nextTick()
    expect(api.status.value).toBe('loading')
    expect(search).not.toHaveBeenCalled()

    await vi.advanceTimersByTimeAsync(QURAN_SEARCH_DEBOUNCE_MS)
    expect(search).toHaveBeenCalledTimes(1)
    expect(search.mock.calls[0][0]).toBe('mercy')
    expect(search.mock.calls[0][1]).toEqual({ page: 1, language: 'ur' })
    expect(api.status.value).toBe('done')
    expect(api.results.value.map(r => r.verseKey)).toEqual(['1:1'])
    expect(api.hasMore.value).toBe(false)
  })

  it('aborts a stale request and ignores its late result', async () => {
    const pending = []
    const search = vi.fn(
      (q, _opts, signal) =>
        new Promise(resolve => {
          pending.push({ q, signal, resolve })
        })
    )
    const { query, api } = mountSearch(search)

    await typeAndSettle(query, 'mercy')
    expect(pending).toHaveLength(1)

    await typeAndSettle(query, 'patience')
    expect(pending[0].signal.aborted).toBe(true)
    expect(pending).toHaveLength(2)

    pending[0].resolve({ results: [hit('7:151')], page: 1, totalPages: 1 })
    pending[1].resolve({ results: [hit('2:153')], page: 1, totalPages: 1 })
    await vi.runAllTimersAsync()

    expect(api.results.value.map(r => r.verseKey)).toEqual(['2:153'])
  })

  it('loads more pages and dedupes verses repeated across pages', async () => {
    const pages = {
      1: { results: [hit('7:151'), hit('9:117')], page: 1, totalPages: 4 },
      2: { results: [hit('7:151')], page: 2, totalPages: 4 },
      3: { results: [hit('9:117'), hit('1:3')], page: 3, totalPages: 4 }
    }
    const search = vi.fn(async (q, { page }) => pages[page])
    const { query, api } = mountSearch(search)

    await typeAndSettle(query, 'mercy')
    expect(api.results.value.map(r => r.verseKey)).toEqual(['7:151', '9:117'])
    expect(api.hasMore.value).toBe(true)

    // Page 2 only repeats 7:151, so it skips ahead to page 3.
    api.loadMore()
    await vi.runAllTimersAsync()
    expect(search.mock.calls.map(c => c[1].page)).toEqual([1, 2, 3])
    expect(api.results.value.map(r => r.verseKey)).toEqual(['7:151', '9:117', '1:3'])
    expect(api.hasMore.value).toBe(true)
  })

  it('reports errors and retries the failed page', async () => {
    const search = vi
      .fn()
      .mockRejectedValueOnce(Object.assign(new Error('HTTP 500'), { kind: 'http' }))
      .mockResolvedValueOnce({ results: [hit('2:255')], page: 1, totalPages: 1 })
    const { query, api } = mountSearch(search)

    await typeAndSettle(query, 'throne')
    expect(api.status.value).toBe('error')

    api.retry()
    await vi.runAllTimersAsync()
    expect(search.mock.calls.map(c => c[1].page)).toEqual([1, 1])
    expect(api.status.value).toBe('done')
    expect(api.results.value.map(r => r.verseKey)).toEqual(['2:255'])
  })

  it('shows offline without a request, then searches when back online', async () => {
    onLine.mockReturnValue(false)
    const search = vi.fn(async () => ({ results: [hit('2:255')], page: 1, totalPages: 1 }))
    const { query, api } = mountSearch(search)

    await typeAndSettle(query, 'throne')
    expect(api.status.value).toBe('offline')
    expect(search).not.toHaveBeenCalled()

    onLine.mockReturnValue(true)
    window.dispatchEvent(new Event('online'))
    await vi.runAllTimersAsync()
    expect(search).toHaveBeenCalledTimes(1)
    expect(api.status.value).toBe('done')
  })

  it('stays idle when disabled or for short and numeric queries', async () => {
    const enabled = ref(true)
    const search = vi.fn()
    const { query, api } = mountSearch(search, { enabled: () => enabled.value })

    await typeAndSettle(query, 'me')
    await typeAndSettle(query, '2:255')
    expect(api.status.value).toBe('idle')

    enabled.value = false
    await typeAndSettle(query, 'mercy')
    expect(api.status.value).toBe('idle')
    expect(search).not.toHaveBeenCalled()
  })

  it('aborts in-flight work on unmount', async () => {
    let signal
    const search = vi.fn((q, o, s) => {
      signal = s
      return new Promise(() => {})
    })
    const { wrapper, query } = mountSearch(search)
    await typeAndSettle(query, 'mercy')
    wrapper.unmount()
    expect(signal.aborted).toBe(true)
  })
})
