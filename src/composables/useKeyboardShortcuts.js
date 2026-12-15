import { onMounted, onBeforeUnmount } from 'vue'
import { isRtlDocument } from '../utils/direction.js'

// Widgets that use the arrow keys (and often Space) themselves: shortcuts must
// never steal keys from them.
const ARROW_WIDGETS = [
  '[role="slider"]',
  '[role="spinbutton"]',
  '[role="scrollbar"]',
  '[role="menu"]',
  '[role="menubar"]',
  '[role="menuitem"]',
  '[role="menuitemradio"]',
  '[role="menuitemcheckbox"]',
  '[role="listbox"]',
  '[role="option"]',
  '[role="combobox"]',
  '[role="tablist"]',
  '[role="tab"]',
  '[role="radiogroup"]',
  '[role="radio"]',
  '[role="grid"]',
  '[role="tree"]',
  '[role="treegrid"]',
  'select',
  'input',
  'textarea',
  'audio',
  'video'
].join(', ')

// Ordinary activatable controls: Space/Enter keep their native click, but arrows
// and ? still work so a mouse click on "Next" does not disable the shortcuts.
const ACTIVATABLE =
  'button, a[href], summary, [role="button"], [role="link"], [role="switch"], [role="checkbox"]'

export function useKeyboardShortcuts({ togglePlay, nextVerse, prevVerse, toggleHelp }) {
  function handler(e) {
    // Leave browser and OS combos alone (Alt+Left is back, Ctrl/Meta belong to
    // the system); preventDefault on these would hijack navigation.
    if (e.altKey || e.ctrlKey || e.metaKey || e.defaultPrevented) {
      return
    }
    const target = e.target
    if (!target || typeof target.closest !== 'function') {
      return
    }
    if (target.isContentEditable || target.closest(ARROW_WIDGETS)) {
      return
    }
    // Don't handle shortcuts inside a dialog, while a modal is open (focus can stay
    // on the button that opened it) or while a control's popup is expanded; ? still
    // toggles help.
    if (
      e.key !== '?' &&
      (target.closest('[role="dialog"], [role="alertdialog"], dialog') ||
        target.closest('[aria-expanded="true"]') ||
        document.querySelector('[aria-modal="true"], dialog[open]'))
    ) {
      return
    }

    if (e.key === '?') {
      e.preventDefault()
      if (toggleHelp) {
        toggleHelp()
      }
      return
    }

    if (e.code === 'Space') {
      // A focused button or link activates natively on Space; toggling play too
      // would double-fire (e.g. Space on the play button).
      if (target.closest(ACTIVATABLE)) {
        return
      }
      e.preventDefault()
      // Holding Space auto-repeats keydown; toggling on each one would rapidly
      // flip play/pause. Arrows keep repeating for fast navigation.
      if (!e.repeat) {
        togglePlay()
      }
    } else if (e.code === 'ArrowRight' || e.code === 'ArrowLeft') {
      e.preventDefault()
      // Horizontal arrows follow the visual direction, matching the mirrored
      // seek bar and controls: in RTL layouts the next verse sits to the left.
      const forwardCode = isRtlDocument() ? 'ArrowLeft' : 'ArrowRight'
      if (e.code === forwardCode) {
        nextVerse()
      } else {
        prevVerse()
      }
    }
  }

  onMounted(() => document.addEventListener('keydown', handler))
  onBeforeUnmount(() => document.removeEventListener('keydown', handler))
}
