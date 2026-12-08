import { defineStore } from 'pinia'
import { prefDefaults } from './player/settingsSchema.js'
import { preferencesActions, preferencesState } from './player/preferences.js'
import { settingsActions, settingsGetters } from './player/settings.js'
import { libraryActions, libraryGetters, libraryState } from './player/library.js'
import { surahLoaderActions, surahLoaderGetters, surahLoaderState } from './player/surahLoader.js'
import { playbackActions, playbackGetters, playbackState } from './player/playback.js'

// The player store is one Pinia store, so components keep a single
// usePlayerStore() API, assembled from focused modules under ./player/:
//
//   settingsSchema.js  every persisted preference: default, validation,
//                      save/load and backup rules (state comes from here)
//   preferences.js     saving/loading the prefs blob, migrations, backups
//   settings.js        display and reading settings, fonts, theme
//   library.js         bookmarks, recent surahs, offline downloads
//   surahLoader.js     surah text, audio sources and fallbacks, tajweed/QCF
//   playback.js        reading position, navigation, repeat, speed, volume
//
// Every module's getters and actions run with `this` bound to the whole
// store, so they can use each other's state and actions.

// Merge module fragments, refusing duplicate names so one module can never
// silently replace another's state, getter or action.
function compose(kind, ...parts) {
  const out = {}
  for (const part of parts) {
    for (const key of Object.keys(part)) {
      if (Object.hasOwn(out, key)) {
        throw new Error(`usePlayerStore: duplicate ${kind} "${key}"`)
      }
    }
    Object.assign(out, part)
  }
  return out
}

const getters = compose(
  'getter',
  playbackGetters,
  settingsGetters,
  libraryGetters,
  surahLoaderGetters
)

const actions = compose(
  'action',
  preferencesActions,
  settingsActions,
  libraryActions,
  surahLoaderActions,
  playbackActions
)

export const usePlayerStore = defineStore('player', {
  state: () =>
    compose(
      'state',
      prefDefaults(),
      preferencesState(),
      libraryState(),
      surahLoaderState(),
      playbackState()
    ),
  getters,
  actions
})
