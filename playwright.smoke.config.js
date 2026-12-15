import { defineConfig, devices } from '@playwright/test'

// Production smoke suite: builds the app and serves dist/ with `vite preview`,
// so the minified bundle, code splitting and the generated service worker are
// exercised in a real browser. Run with `npm run test:smoke`. The main
// end-to-end suite (playwright.config.js) runs against the dev server instead.
const PORT = 4173

export default defineConfig({
  testDir: 'e2e-smoke',
  outputDir: 'test-results/smoke',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  workers: process.env.CI ? 1 : undefined,
  reporter: [['list']],
  timeout: 60000,
  expect: {
    timeout: 15000
  },
  use: {
    baseURL: `http://localhost:${PORT}`,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure'
  },
  projects: [
    {
      name: 'chromium',
      use: {
        ...devices['Desktop Chrome'],
        viewport: { width: 1280, height: 800 }
      }
    }
  ],
  webServer: {
    // Always build and serve a fresh copy: a reused server could be serving
    // an older build.
    command: `npm run build && npx vite preview --port ${PORT} --strictPort`,
    url: `http://localhost:${PORT}`,
    reuseExistingServer: false,
    timeout: 180000
  }
})
