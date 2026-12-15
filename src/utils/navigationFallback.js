// Navigations the service worker must not answer with the app shell
// (Workbox navigateFallbackDenylist, used by vite.config.js).
//
// App routes are /, /<surah>, /<surah>/<ayah> and the legacy /?surah=36, none
// of which has a dot in its last path segment. Files such as /sitemap.xml,
// /robots.txt, /version.json and /404.html do, and must reach the network.
//
// Workbox tests each pattern against pathname + search, so the pattern only
// looks at the part before "?": a dot in the query string must not count.
export const NAVIGATE_FALLBACK_DENYLIST = [/^[^?]*\/[^/?]*\.[^/?]*(\?.*)?$/]

export function isDeniedNavigation(pathnameAndSearch) {
  return NAVIGATE_FALLBACK_DENYLIST.some(re => re.test(pathnameAndSearch))
}
