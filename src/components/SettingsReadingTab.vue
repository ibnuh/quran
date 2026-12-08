<script setup>
// Reading tab of the settings drawer: read/reading modes, tajweed, footnotes.
import { usePlayerStore } from '../stores/player.js'
import ToggleRow from './ToggleRow.vue'
import { TAJWEED_RULES, tajweedColor } from '../utils/arabicText.js'

const store = usePlayerStore()
</script>

<template>
  <ToggleRow
    :label="$t('settings.readMode')"
    :hint="$t('settings.readModeHint')"
    :model-value="store.readMode"
    @update:model-value="store.setReadMode($event)"
  />

  <!-- Layout is independent of Read/Listen so readers can keep a centered verse. -->
  <div>
    <label class="block text-sm font-medium text-muted mb-1">{{
      $t('settings.readingLayout')
    }}</label>
    <p class="text-xs text-muted/60 mb-2">{{ $t('settings.readingLayoutHint') }}</p>
    <div class="grid grid-cols-2 gap-1.5">
      <button
        type="button"
        class="py-2 px-2 text-xs font-medium rounded-lg transition-colors cursor-pointer"
        :class="
          !store.readingMode ? 'bg-primary text-white' : 'bg-surface text-body hover:bg-border'
        "
        @click="store.setReadingMode(false)"
      >
        {{ $t('settings.layoutSingle') }}
      </button>
      <button
        type="button"
        class="py-2 px-2 text-xs font-medium rounded-lg transition-colors cursor-pointer"
        :class="
          store.readingMode ? 'bg-primary text-white' : 'bg-surface text-body hover:bg-border'
        "
        @click="store.setReadingMode(true)"
      >
        {{ $t('settings.layoutContinuous') }}
      </button>
    </div>
  </div>

  <ToggleRow
    :label="$t('settings.footnotes')"
    :hint="$t('settings.footnotesHint')"
    :model-value="store.showFootnotes"
    @update:model-value="store.setShowFootnotes($event)"
  />

  <!-- Tajweed colors are letter-level; the mushaf (QCF) font renders whole-word
       glyphs, so the two cannot combine. Show it disabled, not hidden. -->
  <div class="space-y-3">
    <ToggleRow
      label-class="text-sm text-body"
      :label="$t('settings.tajweed')"
      :hint="$t('settings.tajweedHint')"
      :model-value="store.tajweed"
      :disabled="store.mushafMode"
      :disabled-reason="$t('settings.tajweedUnavailableQcf')"
      @update:model-value="store.setTajweed($event)"
    />
    <div v-if="store.tajweed && !store.mushafMode" class="flex flex-wrap gap-x-3 gap-y-1.5 pt-1">
      <span
        v-for="rule in TAJWEED_RULES"
        :key="rule.key"
        class="inline-flex items-center gap-1.5 text-[0.7rem] text-muted"
      >
        <span
          class="w-2.5 h-2.5 rounded-full"
          :style="{ background: tajweedColor(rule.key) }"
        ></span>
        {{ rule.label }}
      </span>
    </div>
  </div>
</template>
