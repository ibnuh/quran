<script setup>
import { nextTick, onBeforeUnmount, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { usePlayerStore } from '../stores/player.js'
import { useFocusTrap } from '../composables/useFocusTrap.js'
import { useScreenReader } from '../composables/useScreenReader.js'
import { MAX_NOTE_LENGTH } from '../utils/backup.js'

const store = usePlayerStore()
const emit = defineEmits(['close', 'select'])
const panelRef = ref(null)
const { t } = useI18n()
const { announce } = useScreenReader()

// Escape first leaves an open note editor, then closes the panel. (The trap
// listens in the capture phase, so the textarea cannot intercept it itself.)
useFocusTrap(panelRef, {
  onEscape: () => (editingKey.value ? cancelEditingNote() : emit('close')),
  autoFocus: false
})

function goToBookmark(index) {
  const bm = store.bookmarks[index]
  if (bm) {
    emit('select', bm.surahNum, bm.verseIndex)
    emit('close')
  }
}

// Two-step destructive action: the first click arms the button, the second
// clears. The armed state times out so a stale tap cannot wipe bookmarks later.
const clearArmed = ref(false)
let disarmTimer = null

function disarmClear() {
  clearArmed.value = false
  if (disarmTimer) {
    clearTimeout(disarmTimer)
    disarmTimer = null
  }
}

function clearAllBookmarks() {
  if (!clearArmed.value) {
    clearArmed.value = true
    disarmTimer = setTimeout(disarmClear, 5000)
    return
  }
  disarmClear()
  store.bookmarks = []
  store.savePreferences()
  announce(t('panels.bookmarksCleared'))
}

// Per-bookmark note editor. One card edits at a time, keyed by surah/verse so
// removing another bookmark while editing cannot retarget the draft.
const editingKey = ref(null)
const noteDraft = ref('')
const noteFields = ref({})

const keyOf = bm => `${bm.surahNum}-${bm.verseIndex}`

async function startEditingNote(bm) {
  editingKey.value = keyOf(bm)
  noteDraft.value = bm.note || ''
  await nextTick()
  noteFields.value[editingKey.value]?.focus()
}

function cancelEditingNote() {
  editingKey.value = null
  noteDraft.value = ''
}

function saveNote() {
  const index = store.bookmarks.findIndex(b => keyOf(b) === editingKey.value)
  if (index >= 0) {
    store.setBookmarkNote(index, noteDraft.value)
    announce(t('panels.noteSaved'))
  }
  cancelEditingNote()
}

function onNoteKeydown(event) {
  if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
    event.preventDefault()
    saveNote()
  }
}

onBeforeUnmount(disarmClear)
</script>

<template>
  <Transition name="panel" appear>
    <div
      class="fixed top-0 right-0 bottom-0 left-0 z-50 flex justify-end"
      role="dialog"
      :aria-label="$t('panels.bookmarks')"
      aria-modal="true"
    >
      <div
        class="absolute top-0 right-0 bottom-0 left-0 bg-black/40"
        role="presentation"
        @click="emit('close')"
      ></div>

      <div ref="panelRef" class="relative w-full sm:max-w-md lg:max-w-lg h-full shadow-2xl">
        <div class="bg-card h-full overflow-y-auto">
          <div
            class="sticky top-0 bg-card z-10 flex items-center justify-between gap-3 px-4 pb-3 border-b border-border"
            style="padding-top: max(0.75rem, env(safe-area-inset-top, 0px))"
          >
            <div class="min-w-0 min-h-[2.375rem] flex flex-col justify-center">
              <h3 class="text-sm font-semibold text-muted uppercase tracking-wider">
                {{ $t('panels.bookmarks') }}
              </h3>
            </div>
            <div class="flex items-center gap-2 shrink-0">
              <button
                v-if="store.bookmarks.length > 0"
                class="text-xs cursor-pointer transition-colors px-2 py-1 rounded-lg"
                :class="
                  clearArmed
                    ? 'text-red-500 font-semibold bg-red-500/10 hover:bg-red-500/20'
                    : 'text-muted hover:text-red-500 hover:bg-surface'
                "
                @click="clearAllBookmarks"
              >
                {{ clearArmed ? $t('panels.clearAllConfirm') : $t('panels.clearAll') }}
              </button>
              <button
                class="w-8 h-8 rounded-full flex items-center justify-center bg-surface hover:bg-border/60 hover:text-body transition-colors text-muted cursor-pointer"
                :aria-label="$t('panels.close')"
                @click="emit('close')"
              >
                <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor">
                  <path
                    d="M19 6.41L17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z"
                  />
                </svg>
              </button>
            </div>
          </div>

          <div
            v-if="store.bookmarks.length === 0"
            class="flex flex-col items-center justify-center py-20 px-4 text-center"
          >
            <svg class="w-12 h-12 text-muted/30 mb-4" viewBox="0 0 24 24" fill="currentColor">
              <path d="M17 3H7c-1.1 0-1.99.9-1.99 2L5 21l7-3 7 3V5c0-1.1-.9-2-2-2z" />
            </svg>
            <p class="text-sm text-body">{{ $t('panels.noBookmarks') }}</p>
            <p class="bookmarks-empty-hint text-xs mt-1">{{ $t('panels.noBookmarksHint') }}</p>
          </div>

          <ul v-else class="p-4 space-y-2 list-none m-0 panel-list-safe-area">
            <li
              v-for="(bm, i) in store.bookmarks"
              :key="bm.surahNum + '-' + bm.verseIndex"
              class="bookmark-card relative w-full rounded-xl border border-border hover:border-primary/30 hover:bg-surface transition-colors group"
            >
              <button
                type="button"
                class="w-full text-left p-3.5 pe-12 cursor-pointer bg-transparent border-0"
                @click="goToBookmark(i)"
              >
                <span class="block text-xs font-semibold text-primary tracking-wide mb-1.5">
                  {{ bm.surahName }}
                  <span class="text-muted font-medium">· {{ bm.verseNumber }}</span>
                </span>
                <p
                  class="text-lg leading-relaxed text-arabic mb-1.5 select-text"
                  dir="rtl"
                  lang="ar"
                >
                  {{ bm.verseText }}
                </p>
                <p
                  v-if="bm.translationText"
                  class="text-xs text-muted/70 line-clamp-2 select-text text-start"
                  dir="auto"
                  :lang="bm.translationLang"
                >
                  {{ bm.translationText }}
                </p>
                <p
                  v-if="bm.note && editingKey !== keyOf(bm)"
                  class="bookmark-note mt-2 text-xs text-body whitespace-pre-wrap break-words text-start"
                  dir="auto"
                  data-testid="bookmark-note"
                >
                  {{ bm.note }}
                </p>
              </button>
              <div v-if="editingKey === keyOf(bm)" class="px-3.5 pb-3.5 space-y-2">
                <textarea
                  :ref="el => (noteFields[keyOf(bm)] = el)"
                  v-model="noteDraft"
                  class="w-full min-h-20 rounded-lg border border-border bg-card text-body text-sm p-2 resize-y"
                  dir="auto"
                  :maxlength="MAX_NOTE_LENGTH"
                  :placeholder="$t('panels.notePlaceholder')"
                  :aria-label="
                    $t('panels.noteLabel', { surah: bm.surahName, verse: bm.verseNumber })
                  "
                  data-testid="bookmark-note-input"
                  @keydown="onNoteKeydown"
                ></textarea>
                <div class="flex justify-end gap-2">
                  <button
                    type="button"
                    class="text-xs px-3 py-1.5 rounded-lg text-muted hover:bg-surface cursor-pointer"
                    @click="cancelEditingNote"
                  >
                    {{ $t('panels.cancelNote') }}
                  </button>
                  <button
                    type="button"
                    class="text-xs px-3 py-1.5 rounded-lg bg-primary text-white hover:bg-primary-dark cursor-pointer"
                    data-testid="bookmark-note-save"
                    @click="saveNote"
                  >
                    {{ $t('panels.saveNote') }}
                  </button>
                </div>
              </div>
              <div v-else class="px-3.5 pb-2.5 -mt-1.5">
                <button
                  type="button"
                  class="text-xs text-muted hover:text-primary px-1 py-0.5 rounded cursor-pointer"
                  data-testid="bookmark-note-edit"
                  :aria-label="
                    (bm.note ? $t('panels.editNote') : $t('panels.addNote')) +
                    ': ' +
                    $t('panels.noteLabel', { surah: bm.surahName, verse: bm.verseNumber })
                  "
                  @click="startEditingNote(bm)"
                >
                  {{ bm.note ? $t('panels.editNote') : $t('panels.addNote') }}
                </button>
              </div>
              <button
                type="button"
                class="bookmark-remove absolute top-2.5 end-2.5 shrink-0 w-8 h-8 rounded-full flex items-center justify-center text-muted hover:bg-red-500/10 hover:text-red-500 transition-colors cursor-pointer"
                :aria-label="
                  $t('panels.removeBookmarkItem', {
                    surah: bm.surahName,
                    verse: bm.verseNumber
                  })
                "
                @click="store.removeBookmark(i)"
              >
                <svg
                  width="14"
                  height="14"
                  viewBox="0 0 24 24"
                  fill="currentColor"
                  aria-hidden="true"
                >
                  <path
                    d="M19 6.41L17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z"
                  />
                </svg>
              </button>
            </li>
          </ul>
        </div>
      </div>
    </div>
  </Transition>
</template>

<style scoped>
.panel-enter-active {
  transition: opacity 0.25s cubic-bezier(0.25, 1, 0.5, 1);
}
.panel-leave-active {
  transition: opacity 0.2s cubic-bezier(0.25, 1, 0.5, 1);
}
.panel-enter-active > :last-child {
  transition: transform 0.3s cubic-bezier(0.16, 1, 0.3, 1);
}
.panel-leave-active > :last-child {
  transition: transform 0.2s cubic-bezier(0.25, 1, 0.5, 1);
}
.panel-enter-from,
.panel-leave-to {
  opacity: 0;
}
/* The drawer anchors to the inline-end edge (flex justify-end), which is the
   left side in RTL, so both the slide and the safe-area inset must mirror. */
.panel-enter-from > :last-child,
.panel-leave-to > :last-child {
  transform: translateX(100%);
}
[dir='rtl'] .panel-enter-from > :last-child,
[dir='rtl'] .panel-leave-to > :last-child {
  transform: translateX(-100%);
}

.panel-list-safe-area {
  padding-inline-end: max(1rem, env(safe-area-inset-right, 0px));
}
[dir='rtl'] .panel-list-safe-area {
  padding-inline-end: max(1rem, env(safe-area-inset-left, 0px));
}

/* Muted alone dips below 4.5:1 on the card in the lighter themes (ocean, lavender,
   rose, midnight); a touch of body color keeps the hint readable everywhere. */
.bookmarks-empty-hint {
  color: color-mix(in srgb, var(--color-muted) 70%, var(--color-body));
}

/* On fine pointers, de-emphasize remove until hover so the card stays calm.
   Keyboard focus anywhere in the card (including the button itself) shows it. */
@media (hover: hover) and (pointer: fine) {
  .bookmark-remove {
    opacity: 0;
  }
  .bookmark-card:hover .bookmark-remove,
  .bookmark-card:focus-within .bookmark-remove,
  .bookmark-remove:focus-visible {
    opacity: 1;
  }
}
</style>
