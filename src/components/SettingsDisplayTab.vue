<script setup>
// Display tab of the settings drawer: language, Arabic font and sizes,
// layout, theme and verse action buttons.
import { computed } from 'vue'
import { usePlayerStore } from '../stores/player.js'
import SearchSelect from './SearchSelect.vue'
import ToggleRow from './ToggleRow.vue'
import ARABIC_FONTS from '../data/fonts.js'
import THEMES from '../data/themes.js'
import { t, UI_LOCALES } from '../i18n/index.js'

const store = usePlayerStore()

const uiLanguageOptions = UI_LOCALES.map(l => ({ value: l.code, label: l.name }))

// The Madani mushaf glyph font (QCF) is offered as an entry in the same dropdown rather
// than a separate toggle: picking it turns on mushaf mode, picking any real font turns it
// off. QCF_FONT_VALUE is a sentinel, not a real font id.
const QCF_FONT_VALUE = '__qcf__'
const fontOptions = computed(() => [
  ...ARABIC_FONTS.map(f => ({ value: f.id, label: `${f.name} - ${f.description}` })),
  { value: QCF_FONT_VALUE, label: t('settings.mushafFontOption') }
])
const selectedFont = computed(() => (store.mushafMode ? QCF_FONT_VALUE : store.arabicFont))
function onFontChange(value) {
  if (value === QCF_FONT_VALUE) {
    store.setMushafMode(true)
  } else {
    if (store.mushafMode) {
      store.setMushafMode(false)
    }
    store.setArabicFont(value)
  }
}

const VERSE_ACTIONS = [
  { key: 'tafsir', labelKey: 'settings.actionTafsir' },
  { key: 'bookmark', labelKey: 'settings.actionBookmark' },
  { key: 'share', labelKey: 'settings.actionShare' },
  { key: 'copy', labelKey: 'settings.actionCopy' }
]
</script>

<template>
  <div>
    <label class="block text-sm font-medium text-muted mb-1.5">{{
      $t('settings.arabicFont')
    }}</label>
    <SearchSelect
      :model-value="selectedFont"
      :options="fontOptions"
      :placeholder="$t('settings.searchFont')"
      :aria-label="$t('settings.arabicFont')"
      @update:model-value="onFontChange($event)"
    />
  </div>

  <div>
    <label class="block text-sm font-medium text-muted mb-3">{{
      $t('settings.arabicFontSize')
    }}</label>
    <div class="flex items-center gap-3">
      <input
        type="range"
        min="1.5"
        max="5"
        step="0.1"
        :value="store.arabicFontSize"
        :aria-label="'Arabic font size: ' + store.arabicFontSize.toFixed(1)"
        class="range-field flex-1"
        @input="store.setArabicFontSize(parseFloat($event.target.value))"
      />
      <span class="font-arabic text-body w-12 text-right text-sm">{{
        store.arabicFontSize.toFixed(1)
      }}</span>
    </div>
    <p
      class="text-arabic mt-2"
      dir="rtl"
      lang="ar"
      :style="{
        fontFamily: store.arabicFontFamily,
        fontSize: Math.min(store.arabicFontSize, 2.5) + 'rem',
        lineHeight: 2
      }"
    >
      بِسْمِ اللَّهِ
    </p>
  </div>

  <div>
    <label class="block text-sm font-medium text-muted mb-3">{{
      $t('settings.translationFontSize')
    }}</label>
    <div class="flex items-center gap-3">
      <input
        type="range"
        min="0.8"
        max="2.5"
        step="0.05"
        :value="store.translationFontSize"
        :aria-label="'Translation font size: ' + store.translationFontSize.toFixed(1)"
        class="range-field flex-1"
        @input="store.setTranslationFontSize(parseFloat($event.target.value))"
      />
      <span class="text-body w-12 text-right text-sm">{{
        store.translationFontSize.toFixed(1)
      }}</span>
    </div>
    <p
      class="text-muted font-light mt-2"
      lang="en"
      :style="{ fontSize: store.translationFontSize + 'rem' }"
    >
      In the name of God
    </p>
  </div>

  <div>
    <label class="block text-sm font-medium text-muted mb-3">{{
      $t('settings.contentWidth')
    }}</label>
    <div class="flex items-center gap-3">
      <input
        type="range"
        min="30"
        max="100"
        step="5"
        :value="store.contentWidth"
        :aria-label="'Content width: ' + store.contentWidth + '%'"
        class="range-field flex-1"
        @input="store.setContentWidth(parseFloat($event.target.value))"
      />
      <span class="text-body w-12 text-right text-sm">{{ store.contentWidth }}</span>
    </div>
  </div>

  <div>
    <label class="block text-sm font-medium text-muted mb-3">{{ $t('settings.theme') }}</label>
    <div class="grid grid-cols-5 gap-2 gap-y-3">
      <button
        class="theme-swatch flex flex-col items-center gap-1.5 p-2 rounded-lg cursor-pointer"
        :class="store.theme === 'auto' ? 'bg-primary/10 ring-2 ring-primary' : 'hover:bg-surface'"
        :aria-label="$t('header.selectTheme', { name: $t('header.auto') })"
        @click="store.setTheme('auto')"
      >
        <span
          class="w-8 h-8 rounded-full border-2 overflow-hidden flex"
          style="border-color: var(--color-primary)"
        >
          <span class="w-1/2 h-full" style="background: #f8f6f1"></span>
          <span class="w-1/2 h-full" style="background: #121212"></span>
        </span>
        <span class="text-[0.65rem] text-body">{{ $t('header.auto') }}</span>
      </button>
      <button
        v-for="theme in THEMES"
        :key="theme.id"
        class="theme-swatch flex flex-col items-center gap-1.5 p-2 rounded-lg cursor-pointer"
        :class="store.theme === theme.id ? 'bg-primary/10 ring-2 ring-primary' : 'hover:bg-surface'"
        :aria-label="$t('header.selectTheme', { name: theme.name })"
        @click="store.setTheme(theme.id)"
      >
        <span
          class="w-8 h-8 rounded-full border-2"
          :style="{
            background: theme.colors.surface,
            borderColor: theme.colors.primary
          }"
        ></span>
        <span class="text-[0.65rem] text-body">{{ theme.name }}</span>
      </button>
    </div>
  </div>

  <div>
    <label class="block text-sm font-medium text-muted mb-1.5">{{
      $t('settings.uiLanguage')
    }}</label>
    <SearchSelect
      :model-value="store.uiLanguage"
      :options="uiLanguageOptions"
      :placeholder="$t('settings.uiLanguage')"
      :aria-label="$t('settings.uiLanguage')"
      @update:model-value="store.setUiLanguage($event)"
    />
  </div>

  <div class="space-y-4">
    <ToggleRow
      :label="$t('settings.animations')"
      :hint="$t('settings.animationsHint')"
      :model-value="store.animations"
      @update:model-value="store.setAnimations($event)"
    />
    <ToggleRow
      label-class="text-sm text-body"
      :label="$t('settings.justify')"
      :hint="$t('settings.justifyHint')"
      :model-value="store.justifyText"
      :disabled="store.mushafMode"
      :disabled-reason="$t('settings.justifyUnavailableQcf')"
      @update:model-value="store.setJustifyText($event)"
    />
    <ToggleRow
      label-class="text-sm text-body"
      :label="$t('settings.endOrnament')"
      :hint="$t('settings.endOrnamentHint')"
      :model-value="store.verseEndOrnament"
      :disabled="store.mushafMode"
      :disabled-reason="$t('settings.endOrnamentUnavailableQcf')"
      @update:model-value="store.setVerseEndOrnament($event)"
    />
  </div>

  <div>
    <label class="block text-sm font-medium text-muted mb-1">{{
      $t('settings.verseButtons')
    }}</label>
    <p class="text-xs text-muted/60 mb-3">{{ $t('settings.verseButtonsHint') }}</p>
    <div class="space-y-3">
      <label
        v-for="action in VERSE_ACTIONS"
        :key="action.key"
        class="flex items-center justify-between cursor-pointer"
      >
        <span class="text-sm text-body">{{ $t(action.labelKey) }}</span>
        <input
          type="checkbox"
          :checked="store.verseActions[action.key]"
          class="toggle-switch"
          @change="store.setVerseAction(action.key, $event.target.checked)"
        />
      </label>
    </div>
  </div>
</template>

<style scoped>
.theme-swatch {
  transition:
    background 0.2s cubic-bezier(0.25, 1, 0.5, 1),
    box-shadow 0.25s cubic-bezier(0.25, 1, 0.5, 1);
}
.theme-swatch:active {
  transform: scale(0.95);
}

.range-field {
  -webkit-appearance: none;
  appearance: none;
  height: 6px;
  border-radius: 3px;
  background: var(--color-border);
  outline: none;
  cursor: pointer;
}
.range-field::-webkit-slider-thumb {
  -webkit-appearance: none;
  appearance: none;
  width: 18px;
  height: 18px;
  border-radius: 50%;
  background: var(--color-primary);
  cursor: pointer;
}
.range-field::-moz-range-thumb {
  width: 18px;
  height: 18px;
  border-radius: 50%;
  border: none;
  background: var(--color-primary);
  cursor: pointer;
}

@media (pointer: coarse) {
  .range-field {
    height: 8px;
    border-radius: 4px;
  }
  .range-field::-webkit-slider-thumb {
    width: 24px;
    height: 24px;
  }
  .range-field::-moz-range-thumb {
    width: 24px;
    height: 24px;
  }
}
</style>
