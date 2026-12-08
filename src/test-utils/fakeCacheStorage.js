// Minimal in-memory Cache Storage for unit tests (happy-dom has no `caches`).
// Keys are URL strings; stored responses are returned as clones when possible.
export function createFakeCacheStorage() {
  const stores = new Map()

  function keyOf(request) {
    return typeof request === 'string' ? request : request.url
  }

  function read(entries, request) {
    const res = entries.get(keyOf(request))
    if (!res) {
      return undefined
    }
    return typeof res.clone === 'function' ? res.clone() : res
  }

  function cacheFor(name) {
    if (!stores.has(name)) {
      stores.set(name, new Map())
    }
    const entries = stores.get(name)
    return {
      async put(request, response) {
        entries.set(keyOf(request), response)
      },
      async match(request) {
        return read(entries, request)
      },
      async delete(request) {
        return entries.delete(keyOf(request))
      },
      async keys() {
        return [...entries.keys()].map(url => ({ url }))
      }
    }
  }

  return {
    stores,
    // URLs currently stored in the named cache.
    urls(name) {
      return [...(stores.get(name)?.keys() || [])]
    },
    async open(name) {
      return cacheFor(name)
    },
    async has(name) {
      return stores.has(name)
    },
    async delete(name) {
      return stores.delete(name)
    },
    async keys() {
      return [...stores.keys()]
    },
    async match(request, { cacheName } = {}) {
      const names = cacheName ? [cacheName] : [...stores.keys()]
      for (const name of names) {
        const hit = stores.get(name) && read(stores.get(name), request)
        if (hit) {
          return hit
        }
      }
      return undefined
    }
  }
}
