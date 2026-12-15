import { reactive, computed } from 'vue'

// Floating notices (feature announcement, mobile tip, install nudge) live
// outside the panels' stacking context, so they cannot simply sit under a
// modal backdrop or a header menu. Instead they share one slot: at most one
// shows at a time, and none shows while a panel, dialog or menu is open.

// Earlier entries win when several notices want the slot at once.
const PRIORITY = ['footnotes', 'mobile-tip', 'install']

// Keys of the overlays currently open (panels, header menus).
const openOverlays = reactive(new Set())
const dialogOpen = computed(() => openOverlays.size > 0)
const requested = reactive(Object.fromEntries(PRIORITY.map(id => [id, false])))

const activeNotice = computed(() => {
  if (dialogOpen.value) {
    return null
  }
  return PRIORITY.find(id => requested[id]) ?? null
})

/**
 * @param {string} key  who is reporting, e.g. 'panel' or 'header-menu'
 * @param {boolean} open
 */
export function setOverlayOpen(key, open) {
  if (open) {
    openOverlays.add(key)
  } else {
    openOverlays.delete(key)
  }
}

/**
 * @param {'footnotes' | 'mobile-tip' | 'install'} id
 * @returns {{ request: (want: boolean) => void, isActive: import('vue').ComputedRef<boolean> }}
 */
export function useFloatingNotice(id) {
  return {
    request(want) {
      requested[id] = !!want
    },
    isActive: computed(() => activeNotice.value === id)
  }
}

// Test helper: module state is shared across the app.
export function resetFloatingNotices() {
  openOverlays.clear()
  for (const id of PRIORITY) {
    requested[id] = false
  }
}
