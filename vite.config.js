import { defineConfig } from 'vite'
import { execSync } from 'child_process'
import vue from '@vitejs/plugin-vue'
import tailwindcss from '@tailwindcss/vite'
import { VitePWA } from 'vite-plugin-pwa'

const commitHash = execSync('git rev-parse --short HEAD').toString().trim()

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

// Workbox plugin for the two audio routes. Explicit offline downloads live in
// their own cache (AUDIO_DOWNLOAD_CACHE_NAME in src/config.js) with no expiry,
// so serve them before the runtime cache. Download fetches use cache: 'no-store'
// and are kept out of the runtime cache so each file is stored once.
// This object is stringified into the service worker: keep it self-contained.
const audioDownloadsPlugin = {
  cachedResponseWillBeUsed: async ({ request, cachedResponse }) =>
    (await caches.match(request.url, {
      cacheName: 'quran-audio-downloads',
      ignoreVary: true
    })) || cachedResponse,
  cacheWillUpdate: async ({ request, response }) => (request.cache === 'no-store' ? null : response)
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
    VitePWA({
      registerType: 'prompt',
      workbox: {
        // Stay on the old worker until the user accepts the update toast.
        // skipWaiting:true + clientsClaim caused silent mid-session takeovers that
        // reloaded the page (controllerchange) and broke in-progress audio.
        skipWaiting: false,
        clientsClaim: true,
        cleanupOutdatedCaches: true,
        globPatterns: ['**/*.{js,css,html,woff2,png,svg,ico}'],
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
            // quran.com text, translations, tajweed, and tafsir.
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
            urlPattern:
              /^https:\/\/(download\.quranicaudio\.com|verses\.quran\.com|cdn\.mp3quran\.net)\/.*/i,
            handler: 'CacheFirst',
            options: {
              cacheName: 'quran-audio-files',
              cacheableResponse: { statuses: [0, 200, 206] },
              expiration: { maxEntries: 80, maxAgeSeconds: 60 * 60 * 24 * 30 },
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
              cacheableResponse: { statuses: [0, 200, 206] },
              expiration: { maxEntries: 300, maxAgeSeconds: 60 * 60 * 24 * 30 },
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
