# Quran Player

![Quran Player](public/og-image.png)

A clean, focused Quran reader and audio player with synchronized word-by-word highlighting. Built with Vue 3, Vite, and Tailwind CSS v4.

**Live:** [quran.ibnuhx.com](https://quran.ibnuhx.com)

![Screenshot](screenshot.png)

## Features

- **Word-by-word highlighting** - follows along with the recitation using word-level timing data at ~60fps precision
- **30+ reciters** - full surah audio via QuranCDN, falling back to mp3quran.net full surah audio, then per-verse audio via AlQuran Cloud and EveryAyah
- **55+ translations in 28 languages** - English, Arabic, French, German, Turkish, Urdu, Indonesian, and more
- **Search** - find any surah by name or number, jump to a reference like 2:255, match verses in the current surah by translation or Arabic text, or search the whole Quran (Arabic and translations, via the quran.com search API; needs a connection)
- **Shareable deep links** - every verse has a canonical URL (`/2/255`); open it to jump straight there
- **Copy verse** - copy the Arabic, translation, reference, and link in one tap
- **A-B repeat** - loop a verse range for memorization (hifz)
- **Sleep timer** - pause playback automatically after 5 to 60 minutes
- **Volume control** - independent of the system volume
- **11 themes** - Light, Dark, Black (OLED), Sepia, Midnight, Nature, Ocean, Rose, Sunset, Lavender, plus Auto (follows the OS color scheme)
- **Offline support** - installable PWA with service worker caching for fonts and API responses, and surahs downloaded for offline listening (with range-request seeking)
- **Playback controls** - adjustable speed (0.5x-2x), repeat (verse/surah), prev/next verse and surah navigation
- **Lock screen controls** - Media Session API integration for play/pause/skip from notification controls
- **Auto-hide controls** - YouTube-style controls that fade out during playback, tap to toggle
- **Swipe gestures** - swipe left/right to navigate verses on mobile
- **Keyboard shortcuts** - Space (play/pause), arrow keys (navigate), ? (help)
- **Accessible** - focus-trapped dialogs, screen-reader announcements, reduced-motion support, keyboard navigation
- **Customizable display** - Arabic font selection (Amiri Quran, Uthmanic Hafs, Amiri), adjustable font sizes, content width control
- **Responsive** - works on desktop, tablet, and mobile with landscape compact mode
- **SEO ready** - Open Graph, Twitter Cards, JSON-LD structured data

## Tech Stack

- **Vue 3** - Composition API with `<script setup>`
- **Vite** - build tool with PWA plugin
- **Tailwind CSS v4** - styling
- **Pinia** - state management
- **Vue Router** - SPA routing
- **Vitest** - unit tests
- **Playwright** - end-to-end tests
- **ESLint + Prettier** - linting and formatting

## Getting Started

```bash
# Install dependencies
npm install

# Start dev server
npm run dev

# Build for production
npm run build

# Preview production build
npm run preview

# Unit tests (Vitest)
npm run test:unit

# End-to-end tests (Playwright, against the dev server)
npm test

# Production smoke tests (builds, then runs Playwright against vite preview on port 4173)
npm run test:smoke

# Tests for the repo scripts (node:test)
npm run test:scripts

# Lint and format
npm run lint
npm run format

# Check bundle size budgets (after npm run build)
npm run size
```

### Bundle size budgets

CI runs `npm run size` after the build. [`scripts/check-bundle-size.js`](scripts/check-bundle-size.js) gzips every JS and CSS file in `dist/assets` and fails when a total goes over its budget:

| Budget | What it covers | Limit (gzip) | Measured |
| --- | --- | --- | --- |
| `totalJs` | all JS chunks, including lazy panels and locales | 184 kB | 176.0 kB |
| `totalCss` | all CSS files | 17.5 kB | 16.3 kB |
| `entryJs` | the `index-*.js` entry chunk, which blocks first render | 84 kB | 80.5 kB |

Limits sit only about 4-8% above the measured sizes, so expect to revisit them before long. When a change grows the bundle on purpose, re-run the check and raise the limit in the same PR so reviewers see it.

### Production smoke tests

[`e2e-smoke/`](e2e-smoke/) holds a handful of Playwright tests that run against the production build instead of the dev server: the app boots on `/1`, the `/2/255` deep link lands on its verse, the lazy Settings panel opens, and the service worker registers, activates and controls the page, with no uncaught page errors. [`playwright.smoke.config.js`](playwright.smoke.config.js) builds the app and serves it with `vite preview --port 4173 --strictPort`; the API and audio mocks from `e2e/fixtures.js` keep it off the network. The Playwright workflow runs it after the main suite.

### Deploy check

After every push to `main`, the [Deploy check](.github/workflows/deploy-check.yml) workflow runs [`scripts/check-deploy.mjs`](scripts/check-deploy.mjs). It polls `/version.json` on production until it serves the pushed commit (failing after 10 minutes and naming the commit still live), then checks that `/` is served as HTML with the CSP, HSTS and `nosniff` headers, that `/sw.js` is JavaScript with `no-store` caching and that `/manifest.webmanifest` answers. It also fails when a missing file under `/assets/` is not answered with a 404, or is cacheable as immutable. Run it by hand with:

```bash
node scripts/check-deploy.mjs https://quran.ibnuhx.com <full commit sha> [--timeout=<seconds>]
```

## Deployment

Built for Cloudflare Pages as static files only (no Pages Functions). Three files in `public/` configure the hosting; local dev, the unit tests and the end-to-end suite never exercise them, so check changes on the branch's preview deployment.

- `404.html` turns off Pages' single-page-app fallback. Unknown paths, including missing files under `/assets/`, get this page with a real `404` status and `Cache-Control: no-store`, so a tab running an old build can never cache HTML as a JavaScript chunk.
- `_redirects` rewrites (`200`) every path that starts with a digit (`/2`, `/2/255`) to the app shell at `/`. The target is `/` because a rewrite to `/index.html` turns into a `308` redirect. The rules take precedence over real files, so do not ship a public file whose path starts with a digit (`404.html` is the exception: Pages still uses it for not-found responses, only a direct request for `/404.html` gets the app shell). `/` and `/?surah=36` are served by `index.html` directly. Digit-leading paths that are not valid routes (`/999`, `/2abc`) still get the shell with a 200 and the app's own not-found view.
- `_headers` sets the security headers and caching:
  - A Content-Security-Policy that allows the one inline script in `index.html` (the theme bootstrap) by its `sha256` hash. Changing that script means updating the hash; `src/csp.test.js` fails until they match.
  - The policy also allows Cloudflare Web Analytics (enabled in the Pages dashboard): the beacon script from `static.cloudflareinsights.com` and its reports to `cloudflareinsights.com`.
  - `Cross-Origin-Opener-Policy`, `Permissions-Policy` (denies features the app never uses), HSTS, `nosniff`, framing denied.
  - Hashed `/assets/*` files are immutable for a year, `/icons/*` cache for a week, root images and favicons for a day. `sw.js`, `workbox-*.js` and the manifest are never cached so updates are picked up.

**Build settings:**
- Build command: `npm run build`
- Output directory: `dist`

## APIs

- [AlQuran Cloud](https://alquran.cloud) - Quran text, translations, per-verse audio
- [Quran.com / QDC](https://quran.com) - full surah audio, word-level timing segments
- [mp3quran.net](https://mp3quran.net) - fallback full surah audio with ayah-level timings
- [EveryAyah](https://everyayah.com) - last-resort per-verse audio
- [Quran Foundation](https://verses.quran.foundation) - Uthmanic Hafs font
- [Google Fonts](https://fonts.google.com) - Amiri and Amiri Quran typefaces

## Author

**Muhammad Ibnuh** - [ibnuhx.com](https://ibnuhx.com) - [@ibnuhx](https://x.com/ibnuhx) - [quran@ibnuhx.com](mailto:quran@ibnuhx.com)

## License

MIT
