import { observeMatches } from '@dsh-claude-style/engine/bus'
import { NATIVE_SIDEBAR_TOGGLE_SELECTOR, SIDEBAR_COLLAPSED_ATTRIBUTE, SIDEBAR_TOGGLE_SELECTOR } from '@dsh-claude-style/contracts/dom'
import { LIVELY_ZEN_ATTR } from '../../constants'

/** Cmd/Ctrl + . folds the sidebar through the host's own toggle and quiets the chrome. */
export function installZen() {
  const toggles = observeMatches<HTMLElement>(`${SIDEBAR_TOGGLE_SELECTOR}, ${NATIVE_SIDEBAR_TOGGLE_SELECTOR}`)
  const collapsed = observeMatches(`[${SIDEBAR_COLLAPSED_ATTRIBUTE}]`)
  let folded = false
  function onKey(event: KeyboardEvent) {
    if (event.key !== '.' || !(event.metaKey || event.ctrlKey) || event.shiftKey || event.altKey) return
    event.preventDefault()
    const zen = document.body.toggleAttribute(LIVELY_ZEN_ATTR)
    // Leaving reopens the sidebar only where entering was what closed it.
    if (zen) folded = collapsed.all().length === 0
    if (folded) toggles.all()[0]?.click()
  }
  document.addEventListener('keydown', onKey, true)
  return () => {
    document.removeEventListener('keydown', onKey, true)
    document.body.removeAttribute(LIVELY_ZEN_ATTR)
    toggles.release()
    collapsed.release()
  }
}
