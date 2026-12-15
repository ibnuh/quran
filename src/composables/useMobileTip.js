import { ref, computed, watch, onMounted, onBeforeUnmount } from 'vue'
import { TIP_DISMISSED_KEY, MOBILE_TIP_TIMEOUT } from '../config.js'
import { t } from '../i18n/index.js'
import { safeLocalStorageGet, safeLocalStorageSet } from '../utils/storage.js'
import { useFloatingNotice } from './useFloatingNotices.js'

// Matches the tip's `md:hidden`: wider screens never render it, so they must
// not claim the shared notice slot either.
const TIP_MAX_WIDTH = 768

// One-time mobile hint suggesting landscape mode and auto-hide controls.
export function useMobileTip(store) {
  // Whether the tip wants to show; it is only on screen while it also holds
  // the shared floating-notice slot (no panel open, no other notice showing).
  const tipWanted = ref(false)
  const tipDismissed = ref(safeLocalStorageGet(TIP_DISMISSED_KEY) === '1')
  const tipMessage = ref('')
  const tipAction = ref('') // 'auto-hide' | 'landscape' | 'both'
  const notice = useFloatingNotice('mobile-tip')
  const showMobileTip = computed(() => tipWanted.value && notice.isActive.value)
  let tipTimer = null

  function dismissPermanently() {
    clearTimeout(tipTimer)
    tipWanted.value = false
    tipDismissed.value = true
    safeLocalStorageSet(TIP_DISMISSED_KEY, '1')
  }

  function checkMobileTip() {
    if (tipDismissed.value) {
      return
    }
    const isMobile = window.innerWidth < TIP_MAX_WIDTH
    const isLandscape = window.innerWidth > window.innerHeight

    if (!isMobile) {
      tipWanted.value = false
      return
    }

    if (!isLandscape && !store.autoHideControls) {
      tipMessage.value = t('tip.both')
      tipAction.value = 'both'
      tipWanted.value = true
    } else if (!isLandscape) {
      tipMessage.value = t('tip.landscape')
      tipAction.value = 'landscape'
      tipWanted.value = true
    } else if (!store.autoHideControls) {
      tipMessage.value = t('tip.autoHide')
      tipAction.value = 'auto-hide'
      tipWanted.value = true
    } else {
      tipWanted.value = false
    }
  }

  function applyMobileTip() {
    if (!store.autoHideControls) {
      store.setAutoHideControls(true)
    }
    dismissPermanently()
  }

  watch(tipWanted, want => notice.request(want))

  // The auto-dismiss countdown only runs while the tip is actually on screen,
  // so a tip held back by a panel or another notice is not dismissed unseen.
  watch(showMobileTip, visible => {
    clearTimeout(tipTimer)
    if (visible) {
      tipTimer = setTimeout(dismissPermanently, MOBILE_TIP_TIMEOUT)
    }
  })

  watch(
    () => store.autoHideControls,
    () => checkMobileTip()
  )

  onMounted(() => {
    window.addEventListener('resize', checkMobileTip)
  })

  onBeforeUnmount(() => {
    clearTimeout(tipTimer)
    notice.request(false)
    window.removeEventListener('resize', checkMobileTip)
  })

  return {
    showMobileTip,
    tipMessage,
    tipAction,
    checkMobileTip,
    applyMobileTip,
    dismissMobileTip: dismissPermanently
  }
}
