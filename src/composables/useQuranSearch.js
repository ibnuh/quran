import { ref, computed, watch, onScopeDispose } from 'vue'
import { searchQuran as defaultSearchQuran } from '../services/api.js'

export const QURAN_SEARCH_DEBOUNCE_MS = 350

// A page can be all repeats of verses already shown (quran.com pages over
// translation hits, so one verse recurs across pages). Skip ahead at most this
// many pages per request so "load more" always adds something without looping.
const MAX_PAGE_SKIPS = 3

// Queries that are only digits and separators are surah numbers or ayah
// references; the panel handles those locally, so they never hit the network.
const NUMERIC_QUERY = /^[\d٠-٩۰-۹\s:.,\-/]+$/
const ARABIC_SCRIPT = /[؀-ۿ]/

// Arabic roots are often 2-3 letters; Latin needs 3 to avoid matching nearly
// every verse on a stray keystroke.
export function isRemoteSearchable(query) {
  const q = String(query || '').trim()
  if (!q || NUMERIC_QUERY.test(q)) {
    return false
  }
  return q.length >= (ARABIC_SCRIPT.test(q) ? 2 : 3)
}

function isOffline() {
  return typeof navigator !== 'undefined' && navigator.onLine === false
}

/**
 * Debounced, abortable, paginated whole-Quran search.
 *
 * status: 'idle' | 'loading' | 'loading-more' | 'done' | 'error' | 'offline'
 * - typing aborts any in-flight request and restarts the debounce
 * - results are deduplicated by verse key across pages
 */
export function useQuranSearch(
  query,
  { language = () => 'en', enabled = () => true, search = defaultSearchQuran } = {}
) {
  const results = ref([])
  const status = ref('idle')
  const page = ref(0)
  const totalPages = ref(0)

  let timer = null
  let controller = null
  let seen = new Set()
  let activeQuery = ''

  const hasMore = computed(() => status.value === 'done' && page.value < totalPages.value)
  const isLoading = computed(() => status.value === 'loading' || status.value === 'loading-more')

  function cancel() {
    clearTimeout(timer)
    timer = null
    if (controller) {
      controller.abort()
      controller = null
    }
  }

  function reset() {
    cancel()
    results.value = []
    page.value = 0
    totalPages.value = 0
    seen = new Set()
  }

  async function run(startPage) {
    if (isOffline()) {
      status.value = 'offline'
      return
    }
    if (controller) {
      controller.abort()
    }
    const ctrl = new AbortController()
    controller = ctrl
    status.value = startPage > 1 ? 'loading-more' : 'loading'
    try {
      let next = startPage
      const added = []
      for (let skips = 0; skips <= MAX_PAGE_SKIPS; skips++) {
        const res = await search(activeQuery, { page: next, language: language() }, ctrl.signal)
        if (ctrl.signal.aborted) {
          return
        }
        page.value = res.page || next
        totalPages.value = res.totalPages || 0
        for (const r of res.results) {
          if (!seen.has(r.verseKey)) {
            seen.add(r.verseKey)
            added.push(r)
          }
        }
        if (added.length || page.value >= totalPages.value) {
          break
        }
        next = page.value + 1
      }
      results.value = results.value.concat(added)
      status.value = 'done'
    } catch (err) {
      if (ctrl.signal.aborted || err?.name === 'AbortError') {
        return
      }
      status.value = isOffline() ? 'offline' : 'error'
    } finally {
      if (controller === ctrl) {
        controller = null
      }
    }
  }

  function schedule() {
    reset()
    const q = String(query.value || '').trim()
    if (!enabled() || !isRemoteSearchable(q)) {
      activeQuery = ''
      status.value = 'idle'
      return
    }
    activeQuery = q
    // Show the pending state right away so the empty-state message does not
    // flash while the debounce is still waiting.
    status.value = 'loading'
    timer = setTimeout(() => {
      timer = null
      run(1)
    }, QURAN_SEARCH_DEBOUNCE_MS)
  }

  function loadMore() {
    if (hasMore.value) {
      run(page.value + 1)
    }
  }

  // Retry the failed step: the first page, or the next page after the results
  // already shown.
  function retry() {
    if (!activeQuery) {
      return
    }
    run(page.value + 1)
  }

  function onOnline() {
    if (status.value === 'offline') {
      retry()
    }
  }

  if (typeof window !== 'undefined') {
    window.addEventListener('online', onOnline)
  }

  // A primitive key, so a no-op change (e.g. a trailing space) does not restart
  // the search.
  watch(
    () => `${String(query.value || '').trim()}\u0000${language()}\u0000${enabled()}`,
    schedule,
    { immediate: true }
  )

  onScopeDispose(() => {
    cancel()
    if (typeof window !== 'undefined') {
      window.removeEventListener('online', onOnline)
    }
  })

  return { results, status, hasMore, isLoading, loadMore, retry }
}
