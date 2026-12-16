<script setup>
import {
  computed,
  ref,
  onMounted,
  onBeforeUnmount,
  watch,
  watchEffect,
  defineAsyncComponent
} from 'vue'
import { usePlayerStore } from '../stores/player.js'
import { useAudio } from '../composables/useAudio.js'
import { useKeyboardShortcuts } from '../composables/useKeyboardShortcuts.js'
import { useSwipe } from '../composables/useSwipe.js'
import { useScreenReader } from '../composables/useScreenReader.js'
import { usePlayback } from '../composables/usePlayback.js'
import { useWordHighlight } from '../composables/useWordHighlight.js'
import { useAutoHideControls } from '../composables/useAutoHideControls.js'
import { useMediaSession } from '../composables/useMediaSession.js'
import { useWakeLock } from '../composables/useWakeLock.js'
import { useMobileTip } from '../composables/useMobileTip.js'
import { setOverlayOpen } from '../composables/useFloatingNotices.js'
import { useDeepLink, useUrlSync } from '../composables/useDeepLink.js'
import { useSleepTimer } from '../composables/useSleepTimer.js'
import { useSeo } from '../composables/useSeo.js'
import { BEFORE_SW_UPDATE_EVENT } from '../utils/swAudio.js'
import { ensureArabicFontStylesheet } from '../utils/arabicFonts.js'
import { isRtlDocument } from '../utils/direction.js'
import THEMES, { resolveThemeId } from '../data/themes.js'
import AppHeader from '../components/AppHeader.vue'
import SettingsBar from '../components/SettingsBar.vue'
const SettingsModal = defineAsyncComponent(() => import('../components/SettingsModal.vue'))
const BookmarksPanel = defineAsyncComponent(() => import('../components/BookmarksPanel.vue'))
const SearchPanel = defineAsyncComponent(() => import('../components/SearchPanel.vue'))
const TafsirPanel = defineAsyncComponent(() => import('../components/TafsirPanel.vue'))
import VerseDisplay from '../components/VerseDisplay.vue'
const ReadingView = defineAsyncComponent(() => import('../components/ReadingView.vue'))
import PlayerControls from '../components/PlayerControls.vue'
import VerseList from '../components/VerseList.vue'
import KeyboardShortcuts from '../components/KeyboardShortcuts.vue'

const store = usePlayerStore()
const audio = useAudio()
const { announce } = useScreenReader()

// -- Panel state --
const showSettings = ref(false)
const showSettingsBar = ref(true)
const showVerses = ref(false)
const showShortcuts = ref(false)
const showBookmarks = ref(false)
const showSearch = ref(false)
const showTafsir = ref(false)
const isAnyPanelOpen = () =>
  showSettings.value ||
  showVerses.value ||
  showShortcuts.value ||
  showBookmarks.value ||
  showSearch.value ||
  showTafsir.value
// Floating notices (mobile tip, feature announcement) step aside while any
// panel is open instead of painting over its backdrop.
watchEffect(() => setOverlayOpen('panel', isAnyPanelOpen()))
onBeforeUnmount(() => setOverlayOpen('panel', false))

// -- Layout refs --
const isOnline = ref(navigator.onLine)
const mainRef = ref(null)
const headerRef = ref(null)
const controlsRef = ref(null)
const settingsBarRef = ref(null)
const tipRef = ref(null)
const headerHeight = ref(56)
const controlsHeight = ref(140)
// The desktop quick-settings bar hangs below the header (absolutely
// positioned), so headerRef's height does not include it.
const settingsBarHeight = ref(0)
const tipHeight = ref(0)

const activeThemeColors = computed(
  () => THEMES.find(t => t.id === resolveThemeId(store.theme))?.colors || THEMES[0].colors
)
const WARNING_COLOR = '#d97706'
const statusBarFill = computed(() => {
  // Match every full-screen overlay so the notch fill does not stay on the
  // bright primary color behind a dimmed panel (search, tafsir, shortcuts).
  if (
    showSettings.value ||
    showVerses.value ||
    showBookmarks.value ||
    showSearch.value ||
    showTafsir.value ||
    showShortcuts.value
  ) {
    return activeThemeColors.value.card
  }
  if (!isOnline.value) {
    return WARNING_COLOR
  }
  return activeThemeColors.value.primary
})

// -- Sleep timer --
// Timed pauses fade the volume out first; "end of verse/surah" is handled by
// playback, which pauses at that boundary.
const sleepTimer = useSleepTimer(() => playback.pause(), {
  onFade: gain => audio.setFadeGain(gain)
})

// -- Playback orchestration --
const playback = usePlayback(store, audio, { sleepTimer })
const {
  togglePlay,
  handlePrevVerse,
  handleNextVerse,
  handlePrevSurah,
  handleNextSurah,
  handleVerseSelect,
  playFromVerse,
  handleJumpToVerse,
  handleGoToJuz,
  handleGoToBookmark,
  handleSeek,
  handleSetSpeed
} = playback

// Layout is independent of Read/Listen: continuous list vs centered single verse.
const useReadingLayout = computed(() => store.readingMode)

useWordHighlight(store, audio, announce, { isRangeActive: playback.isRangeActive })
useWakeLock(audio.isPlaying)
const mediaSession = useMediaSession(
  store,
  {
    play: () => {
      if (!audio.isPlaying.value) {
        togglePlay()
      }
    },
    pause: () => {
      if (audio.isPlaying.value || playback.isRepeatGapPending()) {
        playback.pause()
      }
    },
    togglePlay,
    prevVerse: handlePrevVerse,
    nextVerse: handleNextVerse,
    prevSurah: handlePrevSurah,
    nextSurah: handleNextSurah,
    // Reuses the seek-bar path so the verse index follows lock-screen scrubs.
    seek: handleSeek
  },
  audio
)

// -- Auto-hide controls --
const {
  controlsVisible,
  toggleControls,
  onMainClick,
  onMouseMove,
  onRootTouchStart,
  onRootTouchEnd
} = useAutoHideControls({ store, audio, isAnyPanelOpen, headerRef, controlsRef })

// Continuous layout: tap inactive verse selects it (and plays in listen mode).
// Tap active verse toggles chrome. In read mode, selection never auto-plays.
function onReadingSelect(i) {
  if (i === store.currentVerseIndex) {
    toggleControls()
    return
  }
  handleVerseSelect(i, { play: !store.readMode })
}

function onPlayFromHere(i) {
  playFromVerse(i)
}

// -- Mobile tip --
const { showMobileTip, tipMessage, tipAction, checkMobileTip, applyMobileTip, dismissMobileTip } =
  useMobileTip(store)

// -- Main content insets --
// The bar is added to both edges so a short, centred verse stays put when the
// bar opens, grows (Display row) or collapses, while a long verse starts below it.
// The tip reserves its own band at the top so it never covers the verse.
const tipInset = computed(() => (showMobileTip.value && tipHeight.value ? tipHeight.value + 8 : 0))
const mainPaddingTop = computed(
  () => (headerHeight.value || 16) + settingsBarHeight.value + tipInset.value + 24
)
const mainPaddingBottom = computed(
  () => Math.max(controlsHeight.value, 16) + settingsBarHeight.value
)

// -- Deep links (/2/255) --
function jumpToAyah(ayah) {
  const idx = store.verses.findIndex(v => v.number === ayah)
  if (idx >= 0) {
    handleJumpToVerse(idx)
  }
}

let deepLinkGen = 0

async function applyDeepLink(surah, ayah) {
  if (surah === store.currentSurahNum) {
    // Ignore route events that already match the current position (e.g. our own
    // URL sync replaces); re-jumping would restart the verse mid-playback.
    if (ayah && ayah !== store.currentVerse?.number) {
      jumpToAyah(ayah)
    }
    return
  }
  audio.stop()
  const gen = ++deepLinkGen
  let unsub = null
  const cleanup = () => {
    if (unsub) {
      unsub()
      unsub = null
    }
  }
  try {
    // Cover the case where isLoading is still true after setSurah settles.
    unsub = watch(
      () => store.isLoading,
      loading => {
        if (loading || gen !== deepLinkGen) {
          return
        }
        cleanup()
        if (!store.error && ayah) {
          jumpToAyah(ayah)
        }
      }
    )
    await store.setSurah(surah)
    if (gen !== deepLinkGen) {
      cleanup()
      return
    }
    if (store.isLoading) {
      return
    }
    cleanup()
    if (!store.error && ayah) {
      jumpToAyah(ayah)
    }
  } catch {
    cleanup()
  }
}

const deepLink = useDeepLink(applyDeepLink)

// Address bar follows in-app navigation once boot (prefs + initial deep link)
// has settled, so copying the URL always shares the verse being read.
const urlSyncEnabled = ref(false)
useUrlSync(store, urlSyncEnabled)

// -- Swipe gestures --
// Swipes follow the visual reading direction (like the mirrored seek bar and
// controls): in RTL layouts the next verse "comes from the left", so the
// physical gestures swap along with the rest of the UI.
function swipeForward() {
  if (store.canNextVerse) {
    handleNextVerse()
  }
}
function swipeBackward() {
  if (store.canPrevVerse) {
    handlePrevVerse()
  }
}
useSwipe(mainRef, {
  onSwipeLeft: () => (isRtlDocument() ? swipeBackward() : swipeForward()),
  onSwipeRight: () => (isRtlDocument() ? swipeForward() : swipeBackward())
})

useKeyboardShortcuts({
  togglePlay,
  nextVerse: handleNextVerse,
  prevVerse: handlePrevVerse,
  toggleHelp: () => {
    showShortcuts.value = !showShortcuts.value
  }
})

// -- Header/controls height tracking --
function updateHeaderHeight() {
  let newHeaderH = 0
  let newControlsH = 0
  if (headerRef.value) {
    newHeaderH = headerRef.value.offsetHeight
  }
  if (controlsRef.value) {
    newControlsH = controlsRef.value.offsetHeight
  }
  const newBarH = settingsBarRef.value?.offsetHeight || 0
  const newTipH = tipRef.value?.offsetHeight || 0
  requestAnimationFrame(() => {
    settingsBarHeight.value = newBarH
    if (newTipH) {
      tipHeight.value = newTipH
    }
    if (newHeaderH !== headerHeight.value) {
      headerHeight.value = newHeaderH
      document.documentElement.style.setProperty('--header-height', newHeaderH + 'px')
    }
    if (newControlsH !== controlsHeight.value) {
      controlsHeight.value = newControlsH
      document.documentElement.style.setProperty('--controls-height', newControlsH + 'px')
    }
  })
}

// -- Online/offline detection --
function onOnline() {
  isOnline.value = true
  // Audio that failed while offline is worth another try now.
  if (
    store.audioUnavailable &&
    store.audioErrorKind !== 'unavailable' &&
    !store.isLoading &&
    !store.audioLoading
  ) {
    void store.reloadSurah()
  }
}
function onOffline() {
  isOnline.value = false
}
// The page reloads right after this. Pause in place (which also cancels pending
// play retries) rather than stop(): stop() rewound to 0, the verse highlight
// followed the playhead to verse 1, and the reload opened there. Persist the
// verse now; the URL already carries it.
function onBeforeSwUpdate() {
  playback.pause()
  store.savePreferences()
}

let headerObserver = null
onBeforeUnmount(() => {
  if (headerObserver) {
    headerObserver.disconnect()
  }
  window.removeEventListener('online', onOnline)
  window.removeEventListener('offline', onOffline)
  window.removeEventListener(BEFORE_SW_UPDATE_EVENT, onBeforeSwUpdate)
})

// -- Document title + sharing metadata (per surah/verse) --
useSeo(store)

onMounted(async () => {
  // Delete the audio runtime caches older builds filled with opaque responses
  // that could not be replayed (see vite.config.js). The service worker no
  // longer reads or writes them, so this only reclaims storage: run it on every
  // boot, without waiting, for users who got the new worker without the update
  // toast. Explicit downloads live in their own cache and survive this.
  try {
    const { consumeSwJustUpdated, clearAudioRuntimeCaches } = await import('../utils/swAudio.js')
    consumeSwJustUpdated()
    void clearAudioRuntimeCaches()
  } catch {
    // ignore
  }

  store.loadPreferences()
  // Keep the downloads list honest about what is actually cached.
  void store.reconcileDownloads()

  // A deep link (/2/255 or ?surah=36) takes precedence over restored prefs.
  const { surah, ayah } = deepLink.initial()
  if (surah) {
    store.currentSurahNum = surah
    store.currentVerseIndex = 0
  }

  audio.setPlaybackRate(store.playbackSpeed)
  audio.setVolume(store.volume)
  await store.loadSurah()
  if (surah && ayah) {
    const idx = store.verses.findIndex(v => v.number === ayah)
    if (idx >= 0) {
      store.currentVerseIndex = idx
    }
  }
  // Do NOT load+seek full-surah audio on mount for mid-surah restores.
  // After a PWA Update, eager mid-file seeks poison the media pipeline
  // (PIPELINE_ERROR_READ) until a hard reload. Verse index is already restored;
  // Play will attach the source and seek in the user-gesture path.
  mediaSession.update()
  urlSyncEnabled.value = true
  checkMobileTip()
  // Non-default Arabic faces are not in index.html; inject their stylesheets on demand.
  ensureArabicFontStylesheet(store.arabicFont)

  window.addEventListener('online', onOnline)
  window.addEventListener('offline', onOffline)
  window.addEventListener(BEFORE_SW_UPDATE_EVENT, onBeforeSwUpdate)
  headerObserver = new ResizeObserver(updateHeaderHeight)
  if (headerRef.value) {
    headerObserver.observe(headerRef.value)
  }
  if (controlsRef.value) {
    headerObserver.observe(controlsRef.value)
  }
  if (settingsBarRef.value) {
    headerObserver.observe(settingsBarRef.value)
  }
  if (tipRef.value) {
    headerObserver.observe(tipRef.value)
  }
  updateHeaderHeight()
})

// The tip mounts and unmounts with its transition; keep its height measured.
watch(tipRef, (el, prev) => {
  if (!headerObserver) {
    return
  }
  if (prev) {
    headerObserver.unobserve(prev)
  }
  if (el) {
    headerObserver.observe(el)
  }
  updateHeaderHeight()
})

watch(
  () => store.arabicFont,
  fontId => {
    ensureArabicFontStylesheet(fontId)
  }
)
</script>

<template>
  <div
    class="fixed top-0 right-0 bottom-0 left-0 bg-surface overflow-hidden overscroll-x-none max-w-full"
    @mousemove="onMouseMove"
    @touchstart.capture.passive="onRootTouchStart"
    @touchend.capture.passive="onRootTouchEnd"
  >
    <div
      class="fixed top-0 left-0 right-0 z-[60] pointer-events-none"
      :style="{ height: 'env(safe-area-inset-top, 0px)', background: statusBarFill }"
    ></div>

    <!-- Offline banner -->
    <Transition name="offline-bar">
      <div
        v-if="!isOnline"
        class="absolute top-0 left-0 right-0 z-50 bg-amber-600 text-white text-center text-xs pb-1.5 px-4 font-medium"
        style="padding-top: max(0.375rem, env(safe-area-inset-top, 0px))"
        role="status"
        aria-live="polite"
      >
        {{ $t('app.offline') }}
      </div>
    </Transition>

    <div
      ref="headerRef"
      class="absolute top-0 left-0 right-0 z-40"
      :style="{
        transition:
          'transform 0.3s cubic-bezier(0.25, 1, 0.5, 1), opacity 0.3s cubic-bezier(0.25, 1, 0.5, 1)'
      }"
      :class="
        controlsVisible
          ? 'translate-y-0 opacity-100'
          : '-translate-y-full opacity-0 pointer-events-none'
      "
      :inert="!controlsVisible"
      :aria-hidden="controlsVisible ? undefined : 'true'"
    >
      <AppHeader
        @open-settings="showSettings = true"
        @toggle-settings-bar="showSettingsBar = !showSettingsBar"
        @toggle-verses="showVerses = !showVerses"
        @toggle-shortcuts="showShortcuts = !showShortcuts"
        @toggle-bookmarks="showBookmarks = !showBookmarks"
        @toggle-search="showSearch = !showSearch"
        @select-juz="handleGoToJuz"
      />
      <div ref="settingsBarRef" class="absolute top-full left-0 right-0 pointer-events-none">
        <SettingsBar :visible="showSettingsBar" @collapse="showSettingsBar = false" />
      </div>
    </div>

    <main
      ref="mainRef"
      class="h-full flex flex-col overflow-y-auto overflow-x-hidden scrollable cursor-pointer max-w-full"
      :style="{
        transition: 'padding-top 0.3s cubic-bezier(0.25, 1, 0.5, 1)',
        paddingTop: mainPaddingTop + 'px',
        paddingLeft: 'max(1rem, env(safe-area-inset-left, 0px))',
        paddingRight: 'max(1rem, env(safe-area-inset-right, 0px))',
        paddingBottom: mainPaddingBottom + 'px',
        // Center the verse when it fits, but fall back to top-aligned and scrollable
        // when it is taller than the viewport so long ayahs are never clipped.
        justifyContent: 'safe center'
      }"
      @click="onMainClick"
    >
      <VerseDisplay
        v-if="!useReadingLayout || store.isLoading || store.error || !store.totalVerses"
        class="mx-auto"
        @retry="store.loadSurah()"
        @open-tafsir="showTafsir = true"
      />
      <ReadingView
        v-else
        @select="onReadingSelect"
        @play-from="onPlayFromHere"
        @open-tafsir="showTafsir = true"
      />
    </main>

    <div
      ref="controlsRef"
      class="fixed bottom-0 left-0 right-0 z-40 bg-card/80 backdrop-blur-sm border-t border-border"
      :style="{
        transition:
          'transform 0.3s cubic-bezier(0.25, 1, 0.5, 1), opacity 0.3s cubic-bezier(0.25, 1, 0.5, 1)'
      }"
      style="padding-bottom: env(safe-area-inset-bottom, 0px)"
      :class="
        controlsVisible
          ? 'translate-y-0 opacity-100'
          : 'translate-y-full opacity-0 pointer-events-none'
      "
      :inert="!controlsVisible"
      :aria-hidden="controlsVisible ? undefined : 'true'"
    >
      <PlayerControls
        :is-playing="audio.isPlaying.value"
        :is-loading="audio.isLoading.value || store.audioLoading"
        :is-seeking="audio.isSeeking.value"
        :play-failed="audio.playFailed.value"
        :progress="audio.progress.value"
        :buffered="audio.buffered.value"
        :current-time-ms="audio.currentTimeMs.value"
        :duration-ms="audio.duration.value"
        :sleep-minutes="sleepTimer.activeMinutes.value"
        :sleep-remaining-ms="sleepTimer.remainingMs.value"
        :sleep-end-of="sleepTimer.endOf.value || ''"
        :compact="store.readMode"
        @toggle-play="togglePlay"
        @prev-verse="handlePrevVerse"
        @next-verse="handleNextVerse"
        @prev-surah="handlePrevSurah"
        @next-surah="handleNextSurah"
        @seek="handleSeek"
        @set-speed="handleSetSpeed"
        @jump-to-verse="handleJumpToVerse"
        @set-sleep="sleepTimer.start"
        @retry-play="togglePlay"
        @dismiss-play-failed="audio.dismissPlayFailed()"
      />
    </div>

    <!-- Residual progress when chrome is auto-hidden -->
    <Transition name="residual-progress">
      <div
        v-if="!controlsVisible && (audio.progress.value > 0 || audio.isPlaying.value)"
        class="residual-progress fixed bottom-0 left-0 right-0 z-30 h-[3px] pointer-events-none"
        :class="{ 'residual-progress-playing': audio.isPlaying.value }"
        aria-hidden="true"
      >
        <div
          class="residual-progress-fill h-full transition-[width] duration-150 ease-linear"
          :style="{ width: Math.min(100, Math.max(0, audio.progress.value)) + '%' }"
        ></div>
      </div>
    </Transition>

    <SettingsModal v-if="showSettings" @close="showSettings = false" />
    <VerseList
      v-if="showVerses"
      @close="showVerses = false"
      @select="i => handleVerseSelect(i, { play: !store.readMode })"
    />
    <BookmarksPanel
      v-if="showBookmarks"
      @close="showBookmarks = false"
      @select="handleGoToBookmark"
    />
    <KeyboardShortcuts v-if="showShortcuts" @close="showShortcuts = false" />
    <SearchPanel
      v-if="showSearch"
      @close="showSearch = false"
      @select-surah="applyDeepLink($event)"
      @select-verse="handleJumpToVerse"
      @select-ayah="applyDeepLink($event.surah, $event.ayah)"
    />
    <TafsirPanel v-if="showTafsir" @close="showTafsir = false" />

    <!-- Mobile tip -->
    <Transition name="tip">
      <div
        v-if="showMobileTip"
        ref="tipRef"
        class="mobile-tip fixed left-4 right-4 z-30 flex items-center gap-3 bg-card border border-border rounded-xl shadow-xl px-4 py-3 md:hidden"
        :style="{ top: headerHeight + settingsBarHeight + 8 + 'px' }"
      >
        <svg
          class="shrink-0 text-primary"
          width="18"
          height="18"
          viewBox="0 0 24 24"
          fill="currentColor"
        >
          <path
            d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm1 15h-2v-6h2v6zm0-8h-2V7h2v2z"
          />
        </svg>
        <p class="text-xs text-body flex-1">{{ tipMessage }}</p>
        <button
          v-if="tipAction === 'auto-hide' || tipAction === 'both'"
          class="shrink-0 bg-primary text-white text-xs font-medium px-3 py-1.5 rounded-lg cursor-pointer"
          @click="applyMobileTip"
        >
          {{ tipAction === 'both' ? $t('tip.enableAutoHide') : $t('tip.enable') }}
        </button>
        <button
          class="shrink-0 text-muted cursor-pointer p-1"
          :aria-label="$t('tip.dismiss')"
          @click="dismissMobileTip"
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor">
            <path
              d="M19 6.41L17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z"
            />
          </svg>
        </button>
      </div>
    </Transition>
  </div>
</template>

<style scoped>
.offline-bar-enter-active,
.offline-bar-leave-active {
  transition:
    opacity 0.3s cubic-bezier(0.25, 1, 0.5, 1),
    transform 0.3s cubic-bezier(0.25, 1, 0.5, 1);
}
.offline-bar-enter-from,
.offline-bar-leave-to {
  opacity: 0;
  transform: translateY(-100%);
}

.tip-enter-active {
  transition:
    opacity 0.35s cubic-bezier(0.25, 1, 0.5, 1),
    transform 0.35s cubic-bezier(0.25, 1, 0.5, 1);
}
.tip-leave-active {
  transition:
    opacity 0.2s cubic-bezier(0.25, 1, 0.5, 1),
    transform 0.2s cubic-bezier(0.25, 1, 0.5, 1);
}
.tip-enter-from,
.tip-leave-to {
  opacity: 0;
  transform: translateY(-1rem);
}

.residual-progress-enter-active,
.residual-progress-leave-active {
  transition: opacity 0.25s cubic-bezier(0.25, 1, 0.5, 1);
}
.residual-progress-enter-from,
.residual-progress-leave-to {
  opacity: 0;
}

.residual-progress-fill {
  background: var(--color-primary);
}
.residual-progress-playing .residual-progress-fill {
  box-shadow: 0 0 6px color-mix(in srgb, var(--color-primary) 35%, transparent);
}
</style>
