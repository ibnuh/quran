import { defineConfig } from 'vitest/config'
import vue from '@vitejs/plugin-vue'

// Node 25+ ships a global localStorage that shadows happy-dom's and has no
// working storage without --localstorage-file. Turn it off in test workers.
const nodeMajor = Number(process.versions.node.split('.')[0])
const execArgv = nodeMajor >= 22 ? ['--no-experimental-webstorage'] : []

export default defineConfig({
  plugins: [vue()],
  define: {
    __APP_VERSION__: JSON.stringify('test')
  },
  test: {
    environment: 'happy-dom',
    include: ['src/**/*.{test,spec}.js'],
    globals: true,
    poolOptions: {
      forks: { execArgv },
      threads: { execArgv }
    }
  }
})
