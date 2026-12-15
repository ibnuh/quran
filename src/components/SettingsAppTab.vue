<script setup>
// App tab of the settings drawer: offline downloads, backup, install,
// updates, reset and about.
import { ref, computed, onMounted } from 'vue'
import { usePlayerStore } from '../stores/player.js'
import { t } from '../i18n/index.js'
import { safeLocalStorageRemove } from '../utils/storage.js'
import { BackupError, MAX_BACKUP_BYTES, backupFileName, parseBackup } from '../utils/backup.js'
import {
  STORAGE_KEY,
  TIP_DISMISSED_KEY,
  FOOTNOTES_ANNOUNCED_KEY,
  PWA_INSTALL_DISMISSED_KEY
} from '../config.js'

const store = usePlayerStore()

const appVersion = __APP_VERSION__

// Install app - read from global prompt captured in main.js
const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) && !window.MSStream
const isStandalone = window.matchMedia('(display-mode: standalone)').matches || navigator.standalone
const showIOSInstructions = ref(false)
const canInstall = ref(!!window.__pwaInstallPrompt)

async function installApp() {
  const prompt = window.__pwaInstallPrompt
  if (prompt) {
    try {
      // prompt() is one-shot and throws if it was already consumed (or is
      // blocked); never leave that as an unhandled rejection.
      prompt.prompt()
      await prompt.userChoice
    } catch {
      // Fall through: the prompt is spent either way.
    }
    window.__pwaInstallPrompt = null
    canInstall.value = false
  } else if (isIOS) {
    showIOSInstructions.value = !showIOSInstructions.value
  }
}

// Force update
const updateChecking = ref(false)
const updateAvailable = ref(false)
const updateStatus = ref('')

async function forceUpdate() {
  updateChecking.value = true
  updateStatus.value = ''
  try {
    const registration = await navigator.serviceWorker?.getRegistration()
    if (registration) {
      await registration.update()
      // update() may leave the new worker in installing; wait briefly for waiting.
      let waiting = registration.waiting
      if (!waiting && registration.installing) {
        waiting = await new Promise(resolve => {
          const worker = registration.installing
          if (!worker) {
            resolve(null)
            return
          }
          const onState = () => {
            if (worker.state === 'installed') {
              worker.removeEventListener('statechange', onState)
              resolve(registration.waiting || worker)
            } else if (worker.state === 'redundant') {
              worker.removeEventListener('statechange', onState)
              resolve(null)
            }
          }
          worker.addEventListener('statechange', onState)
          setTimeout(() => {
            worker.removeEventListener('statechange', onState)
            resolve(registration.waiting)
          }, 5000)
        })
      }

      if (waiting) {
        updateAvailable.value = true
        updateStatus.value = t('settings.updateFound')
        const { applyWaitingServiceWorker } = await import('../utils/swAudio.js')
        await applyWaitingServiceWorker({
          waiting,
          reloadTimeoutMs: 2000
        })
        return
      }
    }
    updateChecking.value = false
    updateStatus.value = t('settings.upToDate')
    setTimeout(() => {
      updateStatus.value = ''
    }, 3000)
  } catch (e) {
    updateChecking.value = false
    updateStatus.value = t('settings.upToDate')
    setTimeout(() => {
      updateStatus.value = ''
    }, 3000)
  }
}

// Backup: export to a JSON file, import with a merge/replace choice.
const importInput = ref(null)
const pendingImport = ref(null)
const backupStatus = ref('')
const backupError = ref('')

const IMPORT_ERROR_KEYS = {
  'too-large': 'settings.importErrorTooLarge',
  'invalid-json': 'settings.importErrorInvalid',
  'not-a-backup': 'settings.importErrorNotBackup',
  'unsupported-version': 'settings.importErrorVersion',
  empty: 'settings.importErrorEmpty',
  storage: 'settings.importErrorStorage'
}

function showBackupError(err) {
  const code = err instanceof BackupError ? err.code : 'invalid-json'
  backupStatus.value = ''
  backupError.value = t(IMPORT_ERROR_KEYS[code] || 'settings.importErrorInvalid')
}

function exportBackup() {
  backupError.value = ''
  const now = new Date()
  const json = JSON.stringify(store.exportBackup(now), null, 2)
  const url = window.URL.createObjectURL(new window.Blob([json], { type: 'application/json' }))
  const link = document.createElement('a')
  link.href = url
  link.download = backupFileName(now)
  document.body.appendChild(link)
  link.click()
  link.remove()
  // Revoking right away can cancel the download in Safari and Firefox.
  setTimeout(() => window.URL.revokeObjectURL(url), 10000)
  backupStatus.value = t('settings.backupExported')
}

function chooseImportFile() {
  backupError.value = ''
  backupStatus.value = ''
  importInput.value?.click()
}

async function onImportFile(event) {
  const input = event.target
  const file = input.files?.[0]
  // Clear the value so picking the same file again still fires change.
  input.value = ''
  pendingImport.value = null
  if (!file) {
    return
  }
  try {
    if (file.size > MAX_BACKUP_BYTES) {
      throw new BackupError('too-large')
    }
    pendingImport.value = parseBackup(await file.text())
  } catch (err) {
    showBackupError(err)
  }
}

function cancelImport() {
  pendingImport.value = null
}

function applyImport(mode) {
  const backup = pendingImport.value
  if (!backup) {
    return
  }
  try {
    store.importBackup(backup, { mode })
  } catch (err) {
    showBackupError(err)
    return
  }
  pendingImport.value = null
  backupStatus.value = t('settings.importApplied')
  // Reload so every imported setting goes through the normal boot path.
  window.location.reload()
}

// Reset settings
function resetSettings() {
  if (confirm(t('settings.resetConfirm'))) {
    safeLocalStorageRemove(STORAGE_KEY)
    safeLocalStorageRemove(TIP_DISMISSED_KEY)
    safeLocalStorageRemove(PWA_INSTALL_DISMISSED_KEY)
    safeLocalStorageRemove(FOOTNOTES_ANNOUNCED_KEY)
    window.location.reload()
  }
}

// Megabytes as a string; translated in the template so it follows a UI language switch.
const storageMb = ref('')
async function updateStorage() {
  try {
    if (navigator.storage && navigator.storage.estimate) {
      const { usage } = await navigator.storage.estimate()
      if (usage != null) {
        storageMb.value = (usage / 1048576).toFixed(1)
      }
    }
  } catch {
    storageMb.value = ''
  }
}
onMounted(updateStorage)

function toggleDownload() {
  if (store.isCurrentDownloaded) {
    // Remove deletes the cached MP3s, so the storage estimate must refresh.
    store.removeDownload(store.currentSurahNum).then(updateStorage)
  } else {
    store.downloadCurrentSurah().then(updateStorage)
  }
}

// Name the downloading surah (it may differ from the one on screen when the
// user navigates mid-download) and show a file-count fraction for per-verse
// downloads. Full-surah downloads are a single MP3, so the fraction is omitted.
const downloadButtonLabel = computed(() => {
  if (store.downloadingSurah !== null) {
    const progress = store.downloadProgress
    if (progress && progress.total > 1) {
      return t('settings.downloadingProgress', {
        surah: store.downloadingSurahName,
        current: progress.current,
        total: progress.total
      })
    }
    return t('settings.downloading', { surah: store.downloadingSurahName })
  }
  return store.isCurrentDownloaded ? t('settings.downloaded') : t('settings.download')
})

// Downloads are keyed per reciter, so the same surah saved with two reciters
// is one surah here but two entries in downloadedSurahs.
const savedSurahCount = computed(() => new Set(store.downloadedSurahs.map(d => d.surah)).size)
</script>

<template>
  <div class="space-y-2">
    <button
      class="w-full flex items-center justify-center gap-2 px-3 py-2.5 rounded-lg text-sm font-medium cursor-pointer transition-colors disabled:opacity-60"
      :class="
        store.isCurrentDownloaded
          ? 'bg-primary/10 text-primary'
          : 'bg-surface text-body hover:bg-border'
      "
      :disabled="store.downloadingSurah !== null || !store.totalVerses || store.audioLoading"
      @click="toggleDownload"
    >
      <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor">
        <path
          v-if="store.isCurrentDownloaded"
          d="M9 16.17L4.83 12l-1.42 1.41L9 19 21 7l-1.41-1.41z"
        />
        <path v-else d="M19 9h-4V3H9v6H5l7 7 7-7zM5 18v2h14v-2H5z" />
      </svg>
      {{ downloadButtonLabel }}
    </button>
    <button
      v-if="store.downloadingSurah !== null"
      type="button"
      class="w-full px-3 py-1.5 rounded-lg text-xs font-medium bg-surface text-body hover:bg-border transition-colors cursor-pointer"
      @click="store.cancelDownload()"
    >
      {{ $t('settings.downloadCancel') }}
    </button>
    <p v-if="store.downloadError" class="text-xs text-red-500 text-center">
      {{ $t('settings.downloadFailed') }}
    </p>
    <p v-if="storageMb || store.downloadedSurahs.length" class="text-xs text-muted text-center">
      {{ $t('settings.surahsSaved', { count: savedSurahCount }, savedSurahCount)
      }}<span v-if="storageMb"> · {{ $t('settings.storageUsed', { mb: storageMb }) }}</span>
    </p>
  </div>

  <div class="space-y-2">
    <button
      v-if="canInstall || (isIOS && !isStandalone)"
      class="w-full flex items-center gap-3 px-3 py-2.5 rounded-lg bg-primary/10 text-primary text-sm font-medium hover:bg-primary/20 transition-colors cursor-pointer"
      @click="installApp"
    >
      <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor">
        <path
          d="M18 15v3H6v-3H4v3c0 1.1.9 2 2 2h12c1.1 0 2-.9 2-2v-3h-2zm-1-4l-1.41-1.41L13 12.17V4h-2v8.17L8.41 9.59 7 11l5 5 5-5z"
        />
      </svg>
      {{ $t('settings.install') }}
    </button>
    <div
      v-if="showIOSInstructions"
      class="px-3 py-2 bg-surface rounded-lg text-xs text-muted leading-relaxed"
    >
      <p class="font-medium text-body mb-1">{{ $t('settings.iosInstallTitle') }}</p>
      <ol class="list-decimal list-inside space-y-0.5" lang="en" dir="ltr">
        <li>Tap the <span class="font-medium">Share</span> button in Safari</li>
        <li>Scroll down and tap <span class="font-medium">Add to Home Screen</span></li>
        <li>Tap <span class="font-medium">Add</span></li>
      </ol>
    </div>

    <button
      class="w-full flex items-center gap-3 px-3 py-2.5 rounded-lg bg-surface text-body text-sm hover:bg-border transition-colors cursor-pointer"
      :disabled="updateChecking"
      @click="forceUpdate"
    >
      <svg
        width="16"
        height="16"
        viewBox="0 0 24 24"
        fill="currentColor"
        :class="updateChecking ? 'animate-spin' : ''"
      >
        <path
          d="M17.65 6.35A7.958 7.958 0 0012 4c-4.42 0-7.99 3.58-7.99 8s3.57 8 7.99 8c3.73 0 6.84-2.55 7.73-6h-2.08A5.99 5.99 0 0112 18c-3.31 0-6-2.69-6-6s2.69-6 6-6c1.66 0 3.14.69 4.22 1.78L13 11h7V4l-2.35 2.35z"
        />
      </svg>
      {{ updateChecking ? $t('settings.checking') : updateStatus || $t('settings.checkUpdates') }}
    </button>

    <button
      class="w-full flex items-center gap-3 px-3 py-2.5 rounded-lg bg-surface text-red-500 text-sm hover:bg-red-50 transition-colors cursor-pointer"
      @click="resetSettings"
    >
      <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor">
        <path
          d="M12 5V1L7 6l5 5V7c3.31 0 6 2.69 6 6s-2.69 6-6 6-6-2.69-6-6H4c0 4.42 3.58 8 8 8s8-3.58 8-8-3.58-8-8-8z"
        />
      </svg>
      {{ $t('settings.reset') }}
    </button>
  </div>

  <section class="space-y-2" aria-labelledby="settings-backup-title">
    <h3 id="settings-backup-title" class="text-sm font-semibold text-body">
      {{ $t('settings.backupTitle') }}
    </h3>
    <p class="text-xs text-muted leading-relaxed">{{ $t('settings.backupHint') }}</p>
    <!-- One column: the drawer is at most 24rem wide, too narrow for two
         translated labels side by side without wrapping. -->
    <div class="grid grid-cols-1 gap-2">
      <button
        type="button"
        data-testid="backup-export"
        class="w-full flex items-center justify-center gap-2 px-3 py-2.5 rounded-lg bg-surface text-body text-sm hover:bg-border transition-colors cursor-pointer"
        @click="exportBackup"
      >
        <svg
          class="shrink-0"
          width="16"
          height="16"
          viewBox="0 0 24 24"
          fill="currentColor"
          aria-hidden="true"
        >
          <path d="M19 9h-4V3H9v6H5l7 7 7-7zM5 18v2h14v-2H5z" />
        </svg>
        {{ $t('settings.exportBackup') }}
      </button>
      <button
        type="button"
        data-testid="backup-import"
        class="w-full flex items-center justify-center gap-2 px-3 py-2.5 rounded-lg bg-surface text-body text-sm hover:bg-border transition-colors cursor-pointer"
        @click="chooseImportFile"
      >
        <svg
          class="shrink-0"
          width="16"
          height="16"
          viewBox="0 0 24 24"
          fill="currentColor"
          aria-hidden="true"
        >
          <path d="M5 20h14v-2H5v2zm0-10h4v6h6v-6h4l-7-7-7 7z" />
        </svg>
        {{ $t('settings.importBackup') }}
      </button>
    </div>
    <input
      ref="importInput"
      type="file"
      accept="application/json,.json"
      class="hidden"
      data-testid="backup-file-input"
      tabindex="-1"
      aria-hidden="true"
      @change="onImportFile"
    />
    <div
      v-if="pendingImport"
      class="rounded-lg border border-border p-3 space-y-2"
      role="group"
      aria-labelledby="settings-import-summary"
    >
      <p id="settings-import-summary" class="text-sm text-body">
        {{
          $t('settings.importSummary', {
            bookmarks: pendingImport.bookmarks.length,
            settings: Object.keys(pendingImport.prefs).length
          })
        }}
      </p>
      <button
        type="button"
        data-testid="backup-import-merge"
        class="w-full text-start px-3 py-2 rounded-lg bg-primary/10 text-primary hover:bg-primary/20 transition-colors cursor-pointer"
        @click="applyImport('merge')"
      >
        <span class="block text-sm font-medium">{{ $t('settings.importMerge') }}</span>
        <span class="block text-xs opacity-80">{{ $t('settings.importMergeHint') }}</span>
      </button>
      <button
        type="button"
        data-testid="backup-import-replace"
        class="w-full text-start px-3 py-2 rounded-lg bg-surface text-red-500 hover:bg-border transition-colors cursor-pointer"
        @click="applyImport('replace')"
      >
        <span class="block text-sm font-medium">{{ $t('settings.importReplace') }}</span>
        <span class="block text-xs opacity-80">{{ $t('settings.importReplaceHint') }}</span>
      </button>
      <button
        type="button"
        class="w-full px-3 py-1.5 rounded-lg text-xs text-muted hover:bg-surface transition-colors cursor-pointer"
        @click="cancelImport"
      >
        {{ $t('settings.importCancel') }}
      </button>
    </div>
    <p v-if="backupError" class="text-xs text-red-500" role="alert">
      {{ backupError }}
    </p>
    <p class="text-xs text-muted" role="status">{{ backupStatus }}</p>
  </section>

  <div>
    <h3 class="text-sm font-semibold text-body mb-3">{{ $t('settings.about') }}</h3>
    <!-- English-only copy: isolate it as LTR so punctuation stays in place in
         the Arabic/Urdu (RTL) UI. -->
    <p class="text-xs text-muted leading-relaxed mb-4" lang="en" dir="ltr">
      I wanted a Quran player that felt clean and focused, something I could open and immediately
      start reading or listening. This app pairs each verse with its translation and highlights
      words in sync with the recitation, so you can follow along naturally.
    </p>
    <div class="flex items-center gap-3 mb-4">
      <img
        src="/author.jpeg"
        alt="Muhammad Ibnuh"
        class="w-10 h-10 rounded-full object-cover shrink-0"
      />
      <div>
        <p class="text-sm font-medium text-body">Muhammad Ibnuh</p>
        <a
          href="https://ibnuhx.com"
          target="_blank"
          rel="noopener noreferrer"
          class="text-xs text-primary hover:underline"
          >ibnuhx.com</a
        >
      </div>
    </div>
    <div class="flex items-center gap-3 flex-wrap">
      <a
        href="mailto:quran@ibnuhx.com"
        class="inline-flex items-center gap-1.5 text-xs text-muted hover:text-primary transition-colors"
      >
        <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor">
          <path
            d="M20 4H4c-1.1 0-1.99.9-1.99 2L2 18c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2V6c0-1.1-.9-2-2-2zm0 4l-8 5-8-5V6l8 5 8-5v2z"
          />
        </svg>
        quran@ibnuhx.com
      </a>
      <a
        href="https://x.com/ibnuhx"
        target="_blank"
        rel="noopener noreferrer"
        class="inline-flex items-center gap-1.5 text-xs text-muted hover:text-primary transition-colors"
      >
        <svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor">
          <path
            d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z"
          />
        </svg>
        <span dir="ltr">@ibnuhx</span>
      </a>
    </div>

    <div class="mt-4 p-3 bg-surface rounded-lg">
      <div class="flex items-center gap-2 mb-1.5">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" class="text-primary">
          <path
            d="M12 2C6.477 2 2 6.477 2 12c0 4.42 2.865 8.17 6.839 9.49.5.092.682-.217.682-.482 0-.237-.009-.866-.013-1.7-2.782.604-3.369-1.34-3.369-1.34-.454-1.156-1.11-1.464-1.11-1.464-.908-.62.069-.608.069-.608 1.003.07 1.531 1.03 1.531 1.03.892 1.529 2.341 1.087 2.91.831.092-.646.35-1.086.636-1.337-2.22-.253-4.555-1.11-4.555-4.943 0-1.091.39-1.984 1.029-2.683-.103-.253-.446-1.27.098-2.647 0 0 .84-.269 2.75 1.025A9.578 9.578 0 0112 6.836c.85.004 1.705.115 2.504.337 1.909-1.294 2.747-1.025 2.747-1.025.546 1.377.203 2.394.1 2.647.64.699 1.028 1.592 1.028 2.683 0 3.842-2.339 4.687-4.566 4.935.359.309.678.919.678 1.852 0 1.336-.012 2.415-.012 2.743 0 .267.18.578.688.48C19.138 20.167 22 16.418 22 12c0-5.523-4.477-10-10-10z"
          />
        </svg>
        <span class="text-xs font-semibold text-body">Open Source</span>
      </div>
      <p class="text-[0.65rem] text-muted leading-relaxed mb-2" lang="en" dir="ltr">
        This project is open source under the MIT License. Contributions, bug reports, and feature
        requests are welcome.
      </p>
      <a
        href="https://github.com/ibnuh/quran"
        target="_blank"
        rel="noopener noreferrer"
        class="inline-flex items-center gap-1.5 text-xs text-primary hover:underline font-medium"
      >
        github.com/ibnuh/quran
        <svg width="10" height="10" viewBox="0 0 24 24" fill="currentColor">
          <path
            d="M19 19H5V5h7V3H5a2 2 0 00-2 2v14a2 2 0 002 2h14c1.1 0 2-.9 2-2v-7h-2v7zM14 3v2h3.59l-9.83 9.83 1.41 1.41L19 6.41V10h2V3h-7z"
          />
        </svg>
      </a>
    </div>

    <div class="mt-5 pt-4 border-t border-border">
      <h4 class="text-xs font-semibold text-muted mb-3">Powered by</h4>
      <div class="space-y-2.5">
        <a
          href="https://alquran.cloud"
          target="_blank"
          rel="noopener noreferrer"
          class="flex items-start gap-2.5 group"
        >
          <div
            class="w-6 h-6 rounded bg-primary/10 text-primary flex items-center justify-center shrink-0 mt-0.5"
          >
            <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor">
              <path
                d="M21 3H3c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h18c1.1 0 2-.9 2-2V5c0-1.1-.9-2-2-2zm0 16H3V5h18v14zM5 15h14v2H5zm0-4h14v2H5zm0-4h14v2H5z"
              />
            </svg>
          </div>
          <div>
            <p class="text-xs font-medium text-body group-hover:text-primary transition-colors">
              AlQuran Cloud
            </p>
            <p class="text-[0.65rem] text-muted">Quran text, translations, per-verse audio</p>
          </div>
        </a>
        <a
          href="https://quran.com"
          target="_blank"
          rel="noopener noreferrer"
          class="flex items-start gap-2.5 group"
        >
          <div
            class="w-6 h-6 rounded bg-primary/10 text-primary flex items-center justify-center shrink-0 mt-0.5"
          >
            <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor">
              <path
                d="M12 3v9.28a4.39 4.39 0 00-1.5-.28C8.01 12 6 14.01 6 16.5S8.01 21 10.5 21c2.31 0 4.2-1.75 4.45-4H15V6h4V3h-7z"
              />
            </svg>
          </div>
          <div>
            <p class="text-xs font-medium text-body group-hover:text-primary transition-colors">
              Quran.com / QDC
            </p>
            <p class="text-[0.65rem] text-muted">Full surah audio, word-level timing</p>
          </div>
        </a>
        <a
          href="https://verses.quran.foundation"
          target="_blank"
          rel="noopener noreferrer"
          class="flex items-start gap-2.5 group"
        >
          <div
            class="w-6 h-6 rounded bg-primary/10 text-primary flex items-center justify-center shrink-0 mt-0.5"
          >
            <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor">
              <path
                d="M9.93 13.5h4.14L12 7.98zM20 2H4c-1.1 0-2 .9-2 2v16c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2V4c0-1.1-.9-2-2-2zm-4.05 16.5l-1.14-3H9.17l-1.12 3H5.96l5.11-13h1.86l5.11 13h-2.09z"
              />
            </svg>
          </div>
          <div>
            <p class="text-xs font-medium text-body group-hover:text-primary transition-colors">
              Quran Foundation
            </p>
            <p class="text-[0.65rem] text-muted">Uthmanic Hafs font</p>
          </div>
        </a>
        <a
          href="https://fonts.google.com"
          target="_blank"
          rel="noopener noreferrer"
          class="flex items-start gap-2.5 group"
        >
          <div
            class="w-6 h-6 rounded bg-primary/10 text-primary flex items-center justify-center shrink-0 mt-0.5"
          >
            <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor">
              <path
                d="M9.93 13.5h4.14L12 7.98zM20 2H4c-1.1 0-2 .9-2 2v16c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2V4c0-1.1-.9-2-2-2zm-4.05 16.5l-1.14-3H9.17l-1.12 3H5.96l5.11-13h1.86l5.11 13h-2.09z"
              />
            </svg>
          </div>
          <div>
            <p class="text-xs font-medium text-body group-hover:text-primary transition-colors">
              Google Fonts
            </p>
            <p class="text-[0.65rem] text-muted">Amiri and Amiri Quran typefaces</p>
          </div>
        </a>
      </div>
    </div>

    <p class="mt-4 text-[0.6rem] text-muted/50 text-center tabular-nums">
      Version
      <a
        :href="'https://github.com/ibnuh/quran/commit/' + appVersion"
        target="_blank"
        rel="noopener noreferrer"
        class="hover:text-primary transition-colors"
        >{{ appVersion }}</a
      >
    </p>
  </div>
</template>
