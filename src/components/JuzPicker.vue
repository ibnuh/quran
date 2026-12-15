<script setup>
import { ref, watch, onMounted, onBeforeUnmount } from 'vue'
import { usePlayerStore } from '../stores/player.js'
import JUZS from '../data/juzs.js'
import { isRtlDocument } from '../utils/direction.js'
import { setOverlayOpen } from '../composables/useFloatingNotices.js'

const store = usePlayerStore()
const emit = defineEmits(['close', 'select'])
const showPicker = ref(false)
const pickerRef = ref(null)
// Floating notices step aside while the grid is open instead of covering it.
watch(showPicker, open => setOverlayOpen('juz-menu', open))

function toggle() {
  showPicker.value = !showPicker.value
}

function selectJuz(num) {
  const juz = JUZS.find(j => j.number === num)
  if (
    juz &&
    (juz.startSurah !== store.currentSurahNum ||
      juz.startVerse !== (store.verses[store.currentVerseIndex]?.number || 0))
  ) {
    // The parent routes this through the playback seek path so the audio
    // playhead actually moves; setting the store index alone is not enough.
    emit('select', num)
  }
  showPicker.value = false
}

function onClickOutside(e) {
  if (showPicker.value && pickerRef.value && !pickerRef.value.contains(e.target)) {
    showPicker.value = false
  }
}

function onKeydown(e) {
  if (!showPicker.value) {
    return
  }
  const buttons = Array.from(pickerRef.value?.querySelectorAll('[role="grid"] button') || [])
  if (!buttons.length) {
    return
  }
  const current = buttons.indexOf(document.activeElement)
  const cols = 5
  // Grid rows render right to left in RTL, so horizontal arrows must follow
  // the visual direction to move focus the way the user expects.
  const nextKey = isRtlDocument() ? 'ArrowLeft' : 'ArrowRight'
  const prevKey = isRtlDocument() ? 'ArrowRight' : 'ArrowLeft'
  if (e.key === nextKey) {
    e.preventDefault()
    const next = current + 1
    if (next < buttons.length) {
      buttons[next].focus()
    }
  } else if (e.key === prevKey) {
    e.preventDefault()
    const prev = current - 1
    if (prev >= 0) {
      buttons[prev].focus()
    }
  } else if (e.key === 'ArrowDown') {
    e.preventDefault()
    const next = current + cols
    if (next < buttons.length) {
      buttons[next].focus()
    }
  } else if (e.key === 'ArrowUp') {
    e.preventDefault()
    const prev = current - cols
    if (prev >= 0) {
      buttons[prev].focus()
    }
  } else if (e.key === 'Escape') {
    showPicker.value = false
  }
}

onMounted(() => document.addEventListener('click', onClickOutside, true))
onBeforeUnmount(() => {
  setOverlayOpen('juz-menu', false)
  document.removeEventListener('click', onClickOutside, true)
})
</script>

<template>
  <div ref="pickerRef" class="relative juz-picker-wrapper" @keydown="onKeydown">
    <button
      class="flex items-center gap-1.5 px-1 sm:px-2.5 py-1.5 min-w-11 min-h-11 justify-center rounded-lg text-xs font-medium whitespace-nowrap cursor-pointer text-white hover:bg-white/10 active:scale-90 transition-all"
      :aria-label="$t('header.jumpToJuz')"
      @click.stop="toggle"
    >
      <!-- Phones: the label alone keeps the toolbar inside narrow screens. Below
           360px even the label is too wide in some languages and fonts, so the
           icon and the number stand in for it. -->
      <svg
        class="block min-[360px]:hidden sm:block"
        width="14"
        height="14"
        viewBox="0 0 24 24"
        fill="currentColor"
        aria-hidden="true"
      >
        <path d="M12 2L2 7l10 5 10-5-10-5zM2 17l10 5 10-5M2 12l10 5 10-5" />
      </svg>
      <span class="min-[360px]:hidden" aria-hidden="true">{{ store.currentJuz }}</span>
      <span class="hidden min-[360px]:inline">{{
        $t('header.juzLabel', { n: store.currentJuz })
      }}</span>
    </button>

    <Transition name="theme-pop">
      <div
        v-if="showPicker"
        role="grid"
        :aria-label="$t('header.selectJuz')"
        class="absolute start-0 top-full mt-2 bg-card rounded-xl shadow-2xl border border-border p-2 z-50 w-[220px]"
      >
        <div class="grid grid-cols-5 gap-1">
          <button
            v-for="juz in JUZS"
            :key="juz.number"
            class="flex items-center justify-center w-9 h-9 rounded-lg text-sm transition-colors cursor-pointer"
            :class="
              store.currentJuz === juz.number
                ? 'bg-primary text-white font-medium'
                : 'text-body hover:bg-surface'
            "
            :aria-label="'Go to juz ' + juz.number"
            @click="selectJuz(juz.number)"
          >
            {{ juz.number }}
          </button>
        </div>
      </div>
    </Transition>
  </div>
</template>
