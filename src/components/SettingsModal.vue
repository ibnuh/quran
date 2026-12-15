<script setup>
import { ref, watch } from 'vue'
import { useFocusTrap } from '../composables/useFocusTrap.js'
import SettingsPlaybackTab from './SettingsPlaybackTab.vue'
import SettingsDisplayTab from './SettingsDisplayTab.vue'
import SettingsReadingTab from './SettingsReadingTab.vue'
import SettingsAppTab from './SettingsAppTab.vue'
import { isRtlDocument } from '../utils/direction.js'

const emit = defineEmits(['close'])
const panelRef = ref(null)
useFocusTrap(panelRef, { onEscape: () => emit('close'), autoFocus: false })

const activeTab = ref('playback')
const scrollRef = ref(null)
// Each tab starts at the top; the body scroller is shared, so without this a
// newly opened tab would inherit the previous tab's scroll offset.
watch(activeTab, () => {
  if (scrollRef.value) {
    scrollRef.value.scrollTop = 0
  }
})
const TABS = [
  { id: 'playback', labelKey: 'settings.tabPlayback' },
  { id: 'display', labelKey: 'settings.tabDisplay' },
  { id: 'reading', labelKey: 'settings.tabReading' },
  { id: 'app', labelKey: 'settings.tabApp' }
]

function selectTab(id) {
  activeTab.value = id
}

function onTabKeydown(event, index) {
  let next
  // Per WAI-ARIA tabs, horizontal arrows follow the visual layout, so they
  // swap in RTL where the tab strip renders right to left.
  const nextKey = isRtlDocument() ? 'ArrowLeft' : 'ArrowRight'
  const prevKey = isRtlDocument() ? 'ArrowRight' : 'ArrowLeft'
  if (event.key === nextKey || event.key === 'ArrowDown') {
    next = (index + 1) % TABS.length
  } else if (event.key === prevKey || event.key === 'ArrowUp') {
    next = (index - 1 + TABS.length) % TABS.length
  } else if (event.key === 'Home') {
    next = 0
  } else if (event.key === 'End') {
    next = TABS.length - 1
  } else {
    return
  }
  event.preventDefault()
  activeTab.value = TABS[next].id
  const tabs = panelRef.value?.querySelectorAll('[role="tab"]')
  if (tabs && tabs[next]) {
    tabs[next].focus()
  }
}
</script>

<template>
  <Transition name="settings-panel" appear>
    <div
      class="fixed top-0 right-0 bottom-0 left-0 z-50 flex justify-start"
      role="dialog"
      :aria-label="$t('settings.title')"
      aria-modal="true"
    >
      <div
        class="absolute top-0 right-0 bottom-0 left-0 bg-black/40"
        role="presentation"
        @click="emit('close')"
      ></div>

      <div ref="panelRef" class="relative w-full sm:max-w-sm h-full shadow-2xl">
        <!-- The header sits outside the scroller so its divider spans the full
             panel width instead of stopping at the scrollbar gutter. -->
        <div class="bg-card h-full flex flex-col settings-safe-area">
          <div
            class="shrink-0 bg-card z-10 border-b border-border"
            style="padding-top: max(1rem, env(safe-area-inset-top, 0px))"
          >
            <div class="flex items-center justify-between px-5 pb-3">
              <h2 class="text-base font-semibold text-body">{{ $t('settings.title') }}</h2>
              <button
                class="w-8 h-8 rounded-full flex items-center justify-center hover:bg-surface transition-colors text-muted cursor-pointer"
                :aria-label="$t('settings.close')"
                @click="emit('close')"
              >
                <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor">
                  <path
                    d="M19 6.41L17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z"
                  />
                </svg>
              </button>
            </div>
            <div
              role="tablist"
              :aria-label="$t('settings.title')"
              class="flex gap-0.5 px-3 overflow-x-auto"
            >
              <button
                v-for="(tab, index) in TABS"
                :id="'settings-tab-' + tab.id"
                :key="tab.id"
                type="button"
                role="tab"
                class="flex-1 min-w-0 px-2 py-2.5 text-xs font-medium text-center border-b-2 transition-colors cursor-pointer whitespace-nowrap"
                :class="
                  activeTab === tab.id
                    ? 'border-primary text-primary'
                    : 'border-transparent text-muted hover:text-body'
                "
                :aria-selected="activeTab === tab.id"
                :aria-controls="'settings-panel-' + tab.id"
                :tabindex="activeTab === tab.id ? 0 : -1"
                @click="selectTab(tab.id)"
                @keydown="onTabKeydown($event, index)"
              >
                {{ $t(tab.labelKey) }}
              </button>
            </div>
          </div>

          <div
            ref="scrollRef"
            class="flex-1 min-h-0 overflow-y-auto scrollable p-5"
            data-testid="settings-scroll"
          >
            <!-- Playback -->
            <div
              v-show="activeTab === 'playback'"
              id="settings-panel-playback"
              role="tabpanel"
              aria-labelledby="settings-tab-playback"
              class="space-y-5"
            >
              <SettingsPlaybackTab />
            </div>

            <!-- Display -->
            <div
              v-show="activeTab === 'display'"
              id="settings-panel-display"
              role="tabpanel"
              aria-labelledby="settings-tab-display"
              class="space-y-5"
            >
              <SettingsDisplayTab />
            </div>

            <!-- Reading -->
            <div
              v-show="activeTab === 'reading'"
              id="settings-panel-reading"
              role="tabpanel"
              aria-labelledby="settings-tab-reading"
              class="space-y-5"
            >
              <SettingsReadingTab />
            </div>

            <!-- App -->
            <div
              v-show="activeTab === 'app'"
              id="settings-panel-app"
              role="tabpanel"
              aria-labelledby="settings-tab-app"
              class="space-y-5"
            >
              <SettingsAppTab />
            </div>
          </div>
        </div>
      </div>
    </div>
  </Transition>
</template>

<style scoped>
.settings-panel-enter-active {
  transition: opacity 0.25s cubic-bezier(0.25, 1, 0.5, 1);
}
.settings-panel-leave-active {
  transition: opacity 0.2s cubic-bezier(0.25, 1, 0.5, 1);
}
.settings-panel-enter-active > :last-child {
  transition: transform 0.3s cubic-bezier(0.16, 1, 0.3, 1);
}
.settings-panel-leave-active > :last-child {
  transition: transform 0.2s cubic-bezier(0.25, 1, 0.5, 1);
}
.settings-panel-enter-from,
.settings-panel-leave-to {
  opacity: 0;
}
/* The drawer anchors to the inline-start edge (flex justify-start), which is the
   right side in RTL, so both the slide and the safe-area inset must mirror. */
.settings-panel-enter-from > :last-child,
.settings-panel-leave-to > :last-child {
  transform: translateX(-100%);
}
[dir='rtl'] .settings-panel-enter-from > :last-child,
[dir='rtl'] .settings-panel-leave-to > :last-child {
  transform: translateX(100%);
}

.settings-safe-area {
  padding-inline-start: env(safe-area-inset-left, 0px);
}
[dir='rtl'] .settings-safe-area {
  padding-inline-start: env(safe-area-inset-right, 0px);
}
</style>
