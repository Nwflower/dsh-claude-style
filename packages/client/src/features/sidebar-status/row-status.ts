import { PART_ATTR, SIDEBAR_RUNNING_TITLE_ATTR, SIDEBAR_STATUS_ATTR } from '../../constants'
import { observeSize } from '@dsh-claude-style/engine/bus'
import { SESSION_PHASE_ATTRIBUTE, SESSION_STATUS_OUTLET_SELECTOR, SLOT_ERROR_ATTRIBUTE, SLOT_ITEM_ATTRIBUTE } from '@dsh-claude-style/contracts/dom'
import { compileAttrMatcher, hasAttrToken, setAttributeIfChanged } from '@dsh-claude-style/engine/dom'

const isStatusOutlet = compileAttrMatcher(SESSION_STATUS_OUTLET_SELECTOR)

function firstPartChild(parent: Element, token: string): Element | null {
  for (let child = parent.firstElementChild; child !== null; child = child.nextElementSibling) {
    if (hasAttrToken(child, PART_ATTR, token)) return child
  }
  return null
}

/**
 * Whether a list-slot outlet renders any visible content. List slots wrap each
 * registrant in a `[data-slot-item]` element that remains mounted when the
 * registrant returns null; empty wrappers, error boundaries and whitespace hold
 * no leading decoration.
 */
function outletHasContent(outlet: Element): boolean {
  for (let node = outlet.firstChild; node !== null; node = node.nextSibling) {
    if (node instanceof Text) {
      if (node.data.trim().length > 0) return true
      continue
    }
    if (node instanceof Element) {
      if (node.hasAttribute(SLOT_ERROR_ATTRIBUTE)) continue
      if (node.hasAttribute(SLOT_ITEM_ATTRIBUTE)) {
        if (outletHasContent(node)) return true
        continue
      }
      return true
    }
  }
  return false
}

/** Keep the host's primary status, screen-reader labels and event targets in place. */
export class RightSessionStatus {
  private title: HTMLElement | null = null
  private stopTitleSize: (() => void) | null = null
  private measured: { state: 'active' | 'idle' | 'foreign'; title: HTMLElement | null; applicable: boolean } | null = null

  constructor(readonly row: HTMLElement, private readonly changed?: () => void) {}

  /**
   * The running title this row holds after its last write, whether or not a
   * plugin has taken its glyphs over: the one title whose attributes can turn
   * the shimmer on or off.
   */
  get heldTitle(): HTMLElement | null {
    return this.title
  }

  measure() {
    const slot = firstPartChild(this.row, 'row-slot')
    let state: 'active' | 'idle' | 'foreign' = 'idle'
    let running = false
    if (slot !== null) {
      let dot: Element | null = null
      let outlet: Element | null = null
      for (let child = slot.firstElementChild; child !== null; child = child.nextElementSibling) {
        if (dot === null && child.hasAttribute(SESSION_PHASE_ATTRIBUTE)) dot = child
        if (outlet === null && isStatusOutlet(child)) outlet = child
        if (dot !== null && outlet !== null) break
      }
      const phase = dot === null ? null : dot.getAttribute(SESSION_PHASE_ATTRIBUTE)
      running = phase === 'ongoing'
      if (outlet !== null && outletHasContent(outlet)) state = 'foreign'
      else if (dot !== null && phase === 'idle') state = 'idle'
      else if (dot !== null) state = 'active'
      else {
        // An empty native outlet occupies no content; another plugin's leading decoration stays leading.
        for (let node = slot.firstChild; node !== null; node = node.nextSibling) {
          if (node instanceof Element && isStatusOutlet(node) && !outletHasContent(node)) continue
          if (node instanceof Text && node.data.trim().length === 0) continue
          state = 'foreign'
          break
        }
      }
    }
    const candidate = state === 'active' && running ? firstPartChild(this.row, 'row-title') : null
    const title = candidate instanceof HTMLElement ? candidate : null
    this.measured = { state, title, applicable: title !== null && this.titleApplicable(title) }
  }

  sync() {
    if (this.measured === null) return
    const { state, title, applicable } = this.measured
    setAttributeIfChanged(this.row, SIDEBAR_STATUS_ATTR, state)
    if (title !== this.title) {
      this.stopTitleSize?.()
      this.title = title
      this.stopTitleSize = title && this.changed ? observeSize(title, this.changed) : null
    }
    if (applicable) setAttributeIfChanged(this.row, SIDEBAR_RUNNING_TITLE_ATTR, '')
    else this.row.removeAttribute(SIDEBAR_RUNNING_TITLE_ATTR)
  }

  /** Only the host's visible plain title is painted; editors and foreign rich content keep the native marker. */
  private titleApplicable(title: HTMLElement) {
    if (!title.isConnected || title.children.length > 0 || !title.textContent?.trim() || title.isContentEditable) return false
    if (['INPUT', 'TEXTAREA', 'SELECT', 'BUTTON'].includes(title.tagName)) return false
    for (let node: HTMLElement | null = title; node; node = node.parentElement) {
      if (node.hidden || node.getAttribute('aria-hidden') === 'true') return false
      if (node === this.row) break
    }
    // Generated content can replace a plugin-hidden native title (D43).
    // Clipping our gradient to those hidden glyphs would paint a second title.
    for (const pseudo of ['::before', '::after']) {
      const content = getComputedStyle(title, pseudo).content
      if (content !== 'none' && content !== 'normal') return false
    }
    const style = getComputedStyle(title)
    const box = title.getBoundingClientRect()
    return style.display !== 'none' && style.visibility === 'visible' && Number(style.opacity) > 0 && box.width > 0 && box.height > 0
  }

  dispose() {
    this.stopTitleSize?.()
    this.stopTitleSize = null
    this.title = null
    this.measured = null
    this.row.removeAttribute(SIDEBAR_RUNNING_TITLE_ATTR)
    this.row.removeAttribute(SIDEBAR_STATUS_ATTR)
  }
}
