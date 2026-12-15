<script setup>
// Playback tab of the settings drawer: surah, reciter, translations, word
// highlight, repeat and speed.
import { ref, computed } from 'vue'
import { usePlayerStore } from '../stores/player.js'
import SearchSelect from './SearchSelect.vue'
import ToggleRow from './ToggleRow.vue'
import SURAHS from '../data/surahs.js'
import RECITERS from '../data/reciters.js'
import TRANSLATIONS, { LANGUAGES, getTranslationLanguage } from '../data/translations.js'
import { translationHasFootnotes } from '../utils/translationText.js'
import { t } from '../i18n/index.js'
import { REPEAT_COUNT_OPTIONS, REPEAT_GAP_OPTIONS } from '../config.js'

const store = usePlayerStore()

const selectedLanguage = ref(getTranslationLanguage(store.currentTranslation) || 'en')

const surahOptions = computed(() =>
  SURAHS.map(s => ({
    value: s.number,
    label: `${s.number}. ${s.englishName} - ${s.englishNameTranslation}`
  }))
)
const reciterOptions = computed(() => RECITERS.map(r => ({ value: r.id, label: r.name })))
const languageOptions = computed(() =>
  LANGUAGES.filter(l => TRANSLATIONS.some(t => t.language === l.code)).map(l => ({
    value: l.code,
    label: l.name
  }))
)
const footnotesBadge = computed(() => t('settings.footnotesBadge'))

const translationOptions = computed(() =>
  TRANSLATIONS.filter(tr => tr.language === selectedLanguage.value).map(tr => ({
    value: tr.identifier,
    label: tr.englishName,
    badge: translationHasFootnotes(tr.identifier) ? footnotesBadge.value : ''
  }))
)
// Extra translations are alquran.cloud editions (quran.com qdc.* are excluded), and
// exclude the current primary and any already added.
const extraTranslationOptions = computed(() =>
  TRANSLATIONS.filter(
    tr =>
      !tr.identifier.startsWith('qdc.') &&
      tr.identifier !== store.currentTranslation &&
      !store.extraTranslations.includes(tr.identifier)
  ).map(tr => ({
    value: tr.identifier,
    label: `${tr.englishName} (${tr.language})`,
    badge: translationHasFootnotes(tr.identifier) ? footnotesBadge.value : ''
  }))
)

const currentTranslationHasFootnotes = computed(() =>
  translationHasFootnotes(store.currentTranslation)
)
const extraTranslationChips = computed(() =>
  store.extraTranslations.map(id => {
    const t = TRANSLATIONS.find(x => x.identifier === id)
    return { id, label: t ? t.englishName : id }
  })
)

const HIGHLIGHT_STYLES = [
  { value: 'glow', label: 'Glow' },
  { value: 'background', label: 'Background' },
  { value: 'underline', label: 'Underline' },
  { value: 'sweep', label: 'Sweep' },
  { value: 'flow', label: 'Flow' },
  { value: 'minimal', label: 'Minimal' }
]
const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 2]
const REPEAT_COUNT_ROWS = [
  { key: 'verseRepeatCount', set: n => store.setVerseRepeatCount(n) },
  { key: 'rangeRepeatCount', set: n => store.setRangeRepeatCount(n) }
]

const REPEAT_MODES = [
  { value: 'none', label: 'Off' },
  { value: 'verse', label: 'Verse' },
  { value: 'surah', label: 'Surah' }
]

function onLanguageChange(code) {
  selectedLanguage.value = code
  const firstTranslation = TRANSLATIONS.find(t => t.language === code)
  if (firstTranslation) {
    store.setTranslation(firstTranslation.identifier)
  }
}
</script>

<template>
  <div>
    <label class="block text-sm font-medium text-muted mb-1.5">{{ $t('settings.surah') }}</label>
    <SearchSelect
      :model-value="store.currentSurahNum"
      :options="surahOptions"
      :placeholder="$t('settings.searchSurah')"
      :aria-label="$t('settings.surah')"
      @update:model-value="store.setSurah($event)"
    />
  </div>
  <div>
    <label class="block text-sm font-medium text-muted mb-1.5">{{ $t('settings.reciter') }}</label>
    <SearchSelect
      :model-value="store.currentReciter"
      :options="reciterOptions"
      :placeholder="$t('settings.searchReciter')"
      :aria-label="$t('settings.reciter')"
      @update:model-value="store.setReciter($event)"
    />
  </div>
  <div>
    <label class="block text-sm font-medium text-muted mb-1.5">{{
      $t('settings.translationLanguage')
    }}</label>
    <SearchSelect
      :model-value="selectedLanguage"
      :options="languageOptions"
      :placeholder="$t('settings.searchTranslation')"
      :aria-label="$t('settings.translationLanguage')"
      @update:model-value="onLanguageChange($event)"
    />
  </div>
  <div>
    <label class="block text-sm font-medium text-muted mb-1.5">{{
      $t('settings.translation')
    }}</label>
    <SearchSelect
      :model-value="store.currentTranslation"
      :options="translationOptions"
      :placeholder="$t('settings.searchTranslation')"
      :aria-label="$t('settings.translation')"
      @update:model-value="store.setTranslation($event)"
    />
    <p v-if="currentTranslationHasFootnotes" class="text-xs text-muted mt-1.5 leading-relaxed">
      {{ $t('settings.footnotesAvailableHint') }}
    </p>
  </div>
  <div>
    <label class="block text-sm font-medium text-muted mb-1.5">{{
      $t('settings.additionalTranslations')
    }}</label>
    <SearchSelect
      :model-value="null"
      :options="extraTranslationOptions"
      :placeholder="$t('settings.addTranslation')"
      :aria-label="$t('settings.additionalTranslations')"
      @update:model-value="store.addExtraTranslation($event)"
    />
    <div v-if="extraTranslationChips.length" class="flex flex-wrap gap-1.5 mt-2">
      <span
        v-for="chip in extraTranslationChips"
        :key="chip.id"
        class="inline-flex items-center gap-1 text-xs bg-surface border border-border rounded-full ps-2.5 pe-1 py-1 text-body"
      >
        <span dir="auto">{{ chip.label }}</span>
        <button
          class="w-4 h-4 rounded-full flex items-center justify-center hover:bg-border text-muted cursor-pointer"
          :aria-label="'Remove ' + chip.label"
          @click="store.removeExtraTranslation(chip.id)"
        >
          <svg width="10" height="10" viewBox="0 0 24 24" fill="currentColor">
            <path
              d="M19 6.41L17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z"
            />
          </svg>
        </button>
      </span>
    </div>
  </div>

  <div>
    <label class="block text-sm font-medium text-muted mb-3">{{
      $t('settings.playbackSpeed')
    }}</label>
    <div class="flex gap-1.5">
      <button
        v-for="s in SPEEDS"
        :key="s"
        class="flex-1 py-1.5 text-xs font-medium rounded-lg transition-colors cursor-pointer"
        :class="
          store.playbackSpeed === s
            ? 'bg-primary text-white'
            : 'bg-surface text-body hover:bg-border'
        "
        @click="store.setPlaybackSpeed(s)"
      >
        {{ s }}x
      </button>
    </div>
  </div>

  <div>
    <label class="block text-sm font-medium text-muted mb-3">{{ $t('settings.repeatMode') }}</label>
    <div class="flex gap-1.5">
      <button
        v-for="mode in REPEAT_MODES"
        :key="mode.value"
        class="flex-1 py-1.5 text-xs font-medium rounded-lg transition-colors cursor-pointer"
        :class="
          store.repeatMode === mode.value
            ? 'bg-primary text-white'
            : 'bg-surface text-body hover:bg-border'
        "
        @click="store.setRepeatMode(mode.value)"
      >
        {{ $t('repeatModes.' + mode.value) }}
      </button>
    </div>
  </div>

  <div v-for="row in REPEAT_COUNT_ROWS" :key="row.key">
    <label class="block text-sm font-medium text-muted mb-1">{{ $t('settings.' + row.key) }}</label>
    <p class="text-xs text-muted mb-3">{{ $t('settings.' + row.key + 'Hint') }}</p>
    <div class="grid grid-cols-6 gap-1.5" :data-repeat-count="row.key">
      <button
        v-for="n in REPEAT_COUNT_OPTIONS"
        :key="n"
        class="py-1.5 text-xs font-medium rounded-lg transition-colors cursor-pointer"
        :class="
          store[row.key] === n ? 'bg-primary text-white' : 'bg-surface text-body hover:bg-border'
        "
        :aria-pressed="store[row.key] === n"
        :aria-label="n === 0 ? $t('settings.repeatForever') : $t('settings.repeatTimes', { n }, n)"
        @click="row.set(n)"
      >
        {{ n === 0 ? '∞' : n }}
      </button>
    </div>
  </div>

  <div>
    <label class="block text-sm font-medium text-muted mb-3">{{ $t('settings.repeatGap') }}</label>
    <div class="flex gap-1.5" data-repeat-gap>
      <button
        v-for="sec in REPEAT_GAP_OPTIONS"
        :key="sec"
        class="flex-1 py-1.5 text-xs font-medium rounded-lg transition-colors cursor-pointer"
        :class="
          store.repeatGap === sec ? 'bg-primary text-white' : 'bg-surface text-body hover:bg-border'
        "
        :aria-pressed="store.repeatGap === sec"
        @click="store.setRepeatGap(sec)"
      >
        {{ sec === 0 ? $t('settings.repeatGapOff') : sec + 's' }}
      </button>
    </div>
  </div>

  <div class="space-y-4">
    <ToggleRow
      :label="$t('settings.wordHighlight')"
      :hint="$t('settings.wordHighlightHint')"
      :model-value="store.wordHighlight"
      :disabled="store.playbackMode === 'verse'"
      :disabled-reason="$t('settings.wordHighlightHintVerse')"
      @update:model-value="store.setWordHighlight($event)"
    />
    <div v-if="store.wordHighlight && store.playbackMode !== 'verse'">
      <label class="block text-sm font-medium text-muted mb-2">{{
        $t('settings.highlightStyle')
      }}</label>
      <div class="grid grid-cols-3 gap-1.5">
        <button
          v-for="style in HIGHLIGHT_STYLES"
          :key="style.value"
          class="py-2 text-xs font-medium rounded-lg transition-colors cursor-pointer"
          :class="
            store.highlightStyle === style.value
              ? 'bg-primary text-white'
              : 'bg-surface text-body hover:bg-border'
          "
          @click="store.setHighlightStyle(style.value)"
        >
          {{ style.label }}
        </button>
      </div>
    </div>
    <ToggleRow
      :label="$t('settings.autoHideDuringPlayback')"
      :model-value="store.autoHideControls"
      @update:model-value="store.setAutoHideControls($event)"
    />
  </div>
</template>
