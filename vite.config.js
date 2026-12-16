import { defineConfig } from 'vite'
import { execSync } from 'child_process'
import vue from '@vitejs/plugin-vue'
import tailwindcss from '@tailwindcss/vite'
import { VitePWA } from 'vite-plugin-pwa'
import { NAVIGATE_FALLBACK_DENYLIST } from './src/utils/navigationFallback.js'

// Short commit hash for __APP_VERSION__ and /version.json. Outside a git
// checkout fall back to the commit Cloudflare Pages builds, then to 'dev'.
function resolveCommitHash() {
  try {
    return execSync('git rev-parse --short HEAD', { stdio: ['ignore', 'pipe', 'ignore'] })
      .toString()
      .trim()
  } catch {
    const sha = process.env.CF_PAGES_COMMIT_SHA
    return sha ? sha.slice(0, 7) : 'dev'
  }
}

const commitHash = resolveCommitHash()

const SITE_ORIGIN = 'https://quran.ibnuhx.com'

// Emit a sitemap covering the home page and all 114 surah routes for crawlability.
function sitemapPlugin() {
  return {
    name: 'sitemap',
    generateBundle() {
      const urls = ['/'].concat(Array.from({ length: 114 }, (_, i) => `/${i + 1}`))
      const body = urls.map(u => `  <url><loc>${SITE_ORIGIN}${u}</loc></url>`).join('\n')
      const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${body}\n</urlset>\n`
      this.emitFile({ type: 'asset', fileName: 'sitemap.xml', source: xml })
    }
  }
}

// Emit /version.json ({"commit": "<short hash>"}) so a post-deploy check can
// tell which commit is live. Not precached (json is outside globPatterns).
function versionFilePlugin() {
  return {
    name: 'version-file',
    generateBundle() {
      this.emitFile({
        type: 'asset',
        fileName: 'version.json',
        source: JSON.stringify({ commit: commitHash })
      })
    }
  }
}

// Workbox plugin for the two audio routes. The routes exist only to serve
// explicit offline downloads (AUDIO_DOWNLOAD_CACHE_NAME in src/config.js, a
// no-expiry cache the page fills with full 200 responses from a CORS fetch);
// RangeRequestsPlugin then slices those for the media element's Range requests.
// Streamed audio is never stored and the route's own runtime cache is never
// read: the <audio> elements make no-cors requests, so every response is
// opaque (status 0), and an opaque body reads as empty, so slicing a cached
// one answered 206 "bytes 0--1/0" and the element failed with a Format error.
// Do not re-enable runtime caching unless the requests are CORS-mode, and never
// add a crossorigin attribute to the audio elements: cdn.islamic.network sends
// no CORS headers. The runtime cache names are kept in AUDIO_RUNTIME_CACHE_NAMES
// only so the app can delete caches older builds left behind.
// This object is stringified into the service worker: keep it self-contained.
const audioDownloadsPlugin = {
  cachedResponseWillBeUsed: async ({ request }) =>
    (await caches.match(request.url, {
      cacheName: 'quran-audio-downloads',
      ignoreVary: true
    })) || null,
  cacheWillUpdate: async () => null
}

export default defineConfig({
  define: {
    __APP_VERSION__: JSON.stringify(commitHash)
  },
  build: {
    rolldownOptions: {
      output: {
        // Rolldown (Vite 8) has no object-form manualChunks; group the Vue
        // runtime, router, store and i18n (plus their @vue/@intlify deps) here.
        codeSplitting: {
          groups: [
            {
              name: 'vue-vendor',
              test: /[\\/]node_modules[\\/](vue|vue-router|pinia|vue-i18n|@vue|@intlify)[\\/]/
            }
          ]
        }
      }
    }
  },
  plugins: [
    vue(),
    tailwindcss(),
    sitemapPlugin(),
    versionFilePlugin(),
    VitePWA({
      registerType: 'prompt',
      // The globPatterns below already pick up the icons; adding the manifest
      // icons as well listed each of them twice in the precache.
      includeManifestIcons: false,
      workbox: {
        // Stay on the old worker until the user accepts the update toast.
        // skipWaiting:true + clientsClaim caused silent mid-session takeovers that
        // reloaded the page (controllerchange) and broke in-progress audio.
        skipWaiting: false,
        clientsClaim: true,
        cleanupOutdatedCaches: true,
        // jpeg: the author photo in Settings > App > About.
        globPatterns: ['**/*.{js,css,html,woff2,png,svg,ico,jpeg}'],
        // og-image.* is only fetched by social-media crawlers; 404.html is the
        // static page for unknown files and is never part of the app.
        globIgnores: ['og-image.*', '404.html'],
        // Files (anything whose last path segment has an extension, e.g.
        // /sitemap.xml, /robots.txt, /version.json, /404.html) must reach the
        // network instead of getting the app shell.
        navigateFallbackDenylist: NAVIGATE_FALLBACK_DENYLIST,
        runtimeCaching: [
          {
            urlPattern: /^https:\/\/fonts\.googleapis\.com\/.*/i,
            handler: 'CacheFirst',
            options: {
              cacheName: 'google-fonts-css',
              expiration: { maxEntries: 10, maxAgeSeconds: 60 * 60 * 24 * 365 }
            }
          },
          {
            urlPattern: /^https:\/\/fonts\.gstatic\.com\/.*/i,
            handler: 'CacheFirst',
            options: {
              cacheName: 'google-fonts-woff2',
              expiration: { maxEntries: 10, maxAgeSeconds: 60 * 60 * 24 * 365 }
            }
          },
          {
            urlPattern: /^https:\/\/verses\.quran\.foundation\/.*/i,
            handler: 'CacheFirst',
            options: {
              cacheName: 'quran-fonts',
              expiration: { maxEntries: 5, maxAgeSeconds: 60 * 60 * 24 * 365 }
            }
          },
          {
            // QCF v2 per-page mushaf glyph fonts.
            urlPattern: /^https:\/\/static\.qurancdn\.com\/fonts\/.*/i,
            handler: 'CacheFirst',
            options: {
              cacheName: 'qcf-page-fonts',
              expiration: { maxEntries: 200, maxAgeSeconds: 60 * 60 * 24 * 365 }
            }
          },
          {
            urlPattern: /^https:\/\/api\.alquran\.cloud\/v1\/.*/i,
            handler: 'NetworkFirst',
            options: {
              cacheName: 'quran-text-api',
              expiration: { maxEntries: 50, maxAgeSeconds: 60 * 60 * 24 * 7 },
              networkTimeoutSeconds: 10
            }
          },
          {
            urlPattern: /^https:\/\/api\.qurancdn\.com\/.*/i,
            handler: 'NetworkFirst',
            options: {
              cacheName: 'quran-audio-api',
              expiration: { maxEntries: 50, maxAgeSeconds: 60 * 60 * 24 * 7 },
              networkTimeoutSeconds: 10
            }
          },
          {
            // mp3quran.net ayah timings for its full-surah audio.
            urlPattern: /^https:\/\/www\.mp3quran\.net\/api\/.*/i,
            handler: 'NetworkFirst',
            options: {
              cacheName: 'mp3quran-api',
              expiration: { maxEntries: 50, maxAgeSeconds: 60 * 60 * 24 * 7 },
              networkTimeoutSeconds: 10
            }
          },
          {
            // Whole-Quran search: never cache type-ahead queries, so they cannot
            // evict surah text from the quran-com-api cache below.
            urlPattern: /^https:\/\/api\.quran\.com\/api\/v4\/search\b.*/i,
            handler: 'NetworkOnly'
          },
          {
            // Tafsir and translation footnotes: one entry per ayah or note, so
            // keep them apart from the surah text, tajweed and Mushaf data in
            // quran-com-api, which offline reading depends on.
            urlPattern: /^https:\/\/api\.quran\.com\/api\/v4\/(tafsirs|foot_notes)\/.*/i,
            handler: 'NetworkFirst',
            options: {
              cacheName: 'quran-com-commentary',
              expiration: { maxEntries: 200, maxAgeSeconds: 60 * 60 * 24 * 30 },
              networkTimeoutSeconds: 10
            }
          },
          {
            // quran.com text, translations, tajweed and Mushaf data.
            urlPattern: /^https:\/\/api\.quran\.com\/.*/i,
            handler: 'NetworkFirst',
            options: {
              cacheName: 'quran-com-api',
              expiration: { maxEntries: 100, maxAgeSeconds: 60 * 60 * 24 * 7 },
              networkTimeoutSeconds: 10
            }
          },
          {
            // Full-surah MP3s (qurancdn and mp3quran) and the verse.quran.com mirror.
            // CacheFirst with a cache that stays empty: on a miss it still asks
            // audioDownloadsPlugin, which swaps in an offline download, and
            // otherwise goes to the network without storing the response.
            urlPattern:
              /^https:\/\/(download\.quranicaudio\.com|verses\.quran\.com|cdn\.mp3quran\.net)\/.*/i,
            handler: 'CacheFirst',
            options: {
              cacheName: 'quran-audio-files',
              // Plugins run in key order: downloads must be swapped in before
              // RangeRequestsPlugin slices the response for a Range request.
              plugins: [audioDownloadsPlugin],
              rangeRequests: true
            }
          },
          {
            // Per-verse MP3s (alquran.cloud via islamic.network, and everyayah fallback).
            urlPattern:
              /^https:\/\/(cdn\.islamic\.network\/quran\/audio|everyayah\.com\/data)\/.*/i,
            handler: 'CacheFirst',
            options: {
              cacheName: 'quran-verse-audio-files',
              plugins: [audioDownloadsPlugin],
              rangeRequests: true
            }
          }
        ]
      },
      manifest: {
        name: 'Quran Player',
        short_name: 'Quran',
        description:
          'Read and listen to the Quran with word-by-word highlighting, 30+ reciters, and translations in 28 languages.',
        theme_color: '#1a6b4b',
        background_color: '#f8f6f1',
        display: 'standalone',
        // Stable identity for the installed app, independent of start_url.
        id: '/',
        start_url: '/',
        categories: ['education', 'lifestyle'],
        lang: 'en',
        dir: 'ltr',
        icons: [
          { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
          { src: '/icons/icon-192.svg', sizes: '192x192', type: 'image/svg+xml' },
          { src: '/icons/icon-512.svg', sizes: '512x512', type: 'image/svg+xml' }
        ],
        shortcuts: [
          {
            name: 'Al-Faatiha',
            short_name: 'Faatiha',
            url: '/?surah=1',
            icons: [{ src: '/icons/icon-192.png', sizes: '192x192' }]
          },
          {
            name: 'Ya-Sin',
            short_name: 'Ya-Sin',
            url: '/?surah=36',
            icons: [{ src: '/icons/icon-192.png', sizes: '192x192' }]
          },
          {
            name: 'Al-Mulk',
            short_name: 'Mulk',
            url: '/?surah=67',
            icons: [{ src: '/icons/icon-192.png', sizes: '192x192' }]
          },
          {
            name: 'Al-Kahf',
            short_name: 'Kahf',
            url: '/?surah=18',
            icons: [{ src: '/icons/icon-192.png', sizes: '192x192' }]
          }
        ]
      }
    })
  ]
})
