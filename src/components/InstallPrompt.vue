<script setup>
import { ref, watch, onMounted, onBeforeUnmount } from 'vue'
import { PWA_INSTALL_DISMISSED_KEY } from '../config.js'
import { safeLocalStorageGet, safeLocalStorageSet } from '../utils/storage.js'
import { useFloatingNotice } from '../composables/useFloatingNotices.js'

const show = ref(false)
// Shares one slot with the other floating notices and stays out of the way
// of open panels (it renders above their backdrops otherwise).
const notice = useFloatingNotice('install')
watch(show, want => notice.request(want))
const DISMISSED_KEY = PWA_INSTALL_DISMISSED_KEY

function isStandaloneDisplay() {
  try {
    if (window.matchMedia('(display-mode: standalone)').matches) {
      return true
    }
  } catch {
    // ignore
  }
  // iOS Safari home-screen apps.
  return !!navigator.standalone
}

function checkPrompt() {
  // Already installed: never nudge to install again.
  if (isStandaloneDisplay()) {
    show.value = false
    window.__pwaInstallPrompt = null
    return
  }
  if (!window.__pwaInstallPrompt) {
    return
  }
  const dismissed = safeLocalStorageGet(DISMISSED_KEY)
  if (dismissed) {
    return
  }
  setTimeout(() => {
    if (
      !isStandaloneDisplay() &&
      window.__pwaInstallPrompt &&
      !safeLocalStorageGet(DISMISSED_KEY)
    ) {
      show.value = true
    }
  }, 3000)
}

async function install() {
  const prompt = window.__pwaInstallPrompt
  if (!prompt) {
    return
  }
  try {
    // prompt() is one-shot and throws if it was already consumed (or is
    // blocked); never leave that as an unhandled rejection.
    prompt.prompt()
    await prompt.userChoice
  } catch {
    // Fall through: the prompt is spent either way.
  }
  show.value = false
  window.__pwaInstallPrompt = null
  // Accepted or dismissed native UI: do not keep re-offering install chrome.
  // One install (or one deliberate decline) is enough until the user clears site data.
  safeLocalStorageSet(DISMISSED_KEY, '1')
}

function dismiss() {
  show.value = false
  safeLocalStorageSet(DISMISSED_KEY, '1')
}

function onInstalled() {
  show.value = false
  window.__pwaInstallPrompt = null
  safeLocalStorageSet(DISMISSED_KEY, '1')
}

onMounted(() => {
  if (isStandaloneDisplay()) {
    return
  }
  window.addEventListener('appinstalled', onInstalled)
  // Check if prompt was already captured globally
  if (window.__pwaInstallPrompt) {
    checkPrompt()
  } else {
    // If not yet, wait for it
    window.addEventListener('beforeinstallprompt', checkPrompt)
  }
})
onBeforeUnmount(() => {
  notice.request(false)
  window.removeEventListener('appinstalled', onInstalled)
  window.removeEventListener('beforeinstallprompt', checkPrompt)
})
</script>

<template>
  <Transition name="install-toast">
    <div
      v-if="show && notice.isActive.value"
      class="fixed left-4 right-4 sm:left-auto sm:right-6 sm:w-80 z-30 bg-card border border-border rounded-xl shadow-2xl px-4 py-3 flex items-center gap-3"
      style="bottom: calc(var(--controls-height, 8rem) + 0.75rem)"
      role="status"
      aria-live="polite"
    >
      <svg
        class="shrink-0 text-primary"
        width="20"
        height="20"
        viewBox="0 0 24 24"
        fill="currentColor"
      >
        <path
          d="M18 15v3H6v-3H4v3c0 1.1.9 2 2 2h12c1.1 0 2-.9 2-2v-3h-2zm-1-4l-1.41-1.41L13 12.17V4h-2v8.17L8.41 9.59 7 11l5 5 5-5z"
        />
      </svg>
      <div class="flex-1 min-w-0">
        <p class="text-sm font-medium text-body">{{ $t('install.title') }}</p>
        <p class="text-xs text-muted">{{ $t('install.description') }}</p>
      </div>
      <button
        class="shrink-0 bg-primary text-white text-xs font-medium px-3 py-1.5 rounded-lg cursor-pointer hover:bg-primary-dark transition-colors"
        @click="install"
      >
        {{ $t('install.install') }}
      </button>
      <button
        class="shrink-0 text-muted cursor-pointer p-1"
        :aria-label="$t('install.dismiss')"
        @click="dismiss"
      >
        <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor">
          <path
            d="M19 6.41L17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z"
          />
        </svg>
      </button>
    </div>
  </Transition>
</template>

<style scoped>
.install-toast-enter-active,
.install-toast-leave-active {
  transition:
    opacity 0.3s ease,
    transform 0.3s ease;
}
.install-toast-enter-from,
.install-toast-leave-to {
  opacity: 0;
  transform: translateY(1rem);
}
</style>
