#!/usr/bin/env node
// Fail the build when the production bundle grows past its gzip budgets.
//
// Run after `npm run build`: `npm run size`. Dependency-free; uses node:zlib.
//
// Budgets are gzip bytes, set roughly 10-15% above the sizes measured when the
// budget was last reviewed (see "Bundle size budgets" in README.md). When a
// change legitimately grows the bundle, re-measure and raise the number in the
// same PR so the increase is visible in review.

import { readdirSync, readFileSync, existsSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gzipSync } from 'node:zlib'

const KB = 1024

export const BUDGETS = {
  // Every JS chunk in dist/assets combined (entry, vendor, lazy panels, locales).
  totalJs: 184 * KB,
  // Every CSS file in dist/assets combined.
  totalCss: 17.5 * KB,
  // The app entry chunk (index-<hash>.js), which blocks first render.
  entryJs: 84 * KB
}

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const assetsDir = join(root, 'dist', 'assets')

function gzipSize(file) {
  return gzipSync(readFileSync(file), { level: 9 }).length
}

function fmt(bytes) {
  return `${(bytes / KB).toFixed(2)} kB`
}

function main() {
  if (!existsSync(assetsDir)) {
    console.error(`check-bundle-size: ${assetsDir} not found. Run \`npm run build\` first.`)
    process.exit(1)
  }

  const files = readdirSync(assetsDir).filter(f => f.endsWith('.js') || f.endsWith('.css'))
  const rows = files
    .map(name => ({ name, gzip: gzipSize(join(assetsDir, name)) }))
    .sort((a, b) => b.gzip - a.gzip)

  const totals = { totalJs: 0, totalCss: 0, entryJs: 0 }
  for (const row of rows) {
    if (row.name.endsWith('.js')) {
      totals.totalJs += row.gzip
      // Vite names the entry chunk index-<hash>.js.
      if (/^index-[\w-]+\.js$/.test(row.name)) {
        totals.entryJs += row.gzip
      }
    } else {
      totals.totalCss += row.gzip
    }
  }

  // A renamed entry chunk would otherwise make the entry budget pass at 0 kB.
  if (!totals.entryJs) {
    console.error('check-bundle-size: no index-<hash>.js entry chunk found in dist/assets.')
    process.exit(1)
  }

  console.log('Bundle sizes (gzip):')
  for (const row of rows) {
    console.log(`  ${row.name.padEnd(48)} ${fmt(row.gzip).padStart(10)}`)
  }
  console.log('')

  let failed = false
  for (const [key, budget] of Object.entries(BUDGETS)) {
    const size = totals[key]
    const pct = ((size / budget) * 100).toFixed(1)
    const over = size > budget
    failed ||= over
    console.log(
      `${over ? 'FAIL' : 'ok  '} ${key.padEnd(9)} ${fmt(size).padStart(10)} / ${fmt(budget)} (${pct}%)`
    )
  }

  if (failed) {
    console.error(
      '\nBundle size budget exceeded. Trim the bundle or raise the budget in scripts/check-bundle-size.js.'
    )
    process.exit(1)
  }
}

main()
