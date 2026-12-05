import { CONVERSATION_SCROLL_SELECTOR } from '@dsh-claude-style/contracts/dom'
import { subscribeMutations } from '@dsh-claude-style/engine/bus'

/** Composer seat height mirrored from `[data-conversation-scroll]` past `.root`'s initial reset (0.2.3-alpha.4). */
export const WAIT_COMPOSER_HEIGHT_VAR = '--dsh-claude-wait-composer-height'
const HOST_COMPOSER_HEIGHT_VAR = '--dsh-composer-height'

/**
 * Forward each scrollport's inline `--dsh-composer-height` onto active running
 * rows without cancelling the transcript root's style-update isolation (D40).
 */
export function createComposerHeightMirror(onChange: () => void) {
  // Feature-scoped: watched scrollports are released as soon as no running row lives inside them.
  const watches = new Map<HTMLElement, () => void>()
  // Per row: WeakMap releases once the host detaches the row.
  const lastCssText = new WeakMap<HTMLElement, string>()

  function read(row: HTMLElement): string {
    const scroller = row.closest<HTMLElement>(CONVERSATION_SCROLL_SELECTOR)
    return scroller?.style.getPropertyValue(HOST_COMPOSER_HEIGHT_VAR).trim() ?? ''
  }

  function write(row: HTMLElement, value: string): void {
    if (row.style.getPropertyValue(WAIT_COMPOSER_HEIGHT_VAR) === value) return
    if (value === '') row.style.removeProperty(WAIT_COMPOSER_HEIGHT_VAR)
    else row.style.setProperty(WAIT_COMPOSER_HEIGHT_VAR, value)
    lastCssText.set(row, row.style.cssText)
  }

  function isOwnStyle(row: HTMLElement): boolean {
    return lastCssText.get(row) === row.style.cssText
  }

  function release(row: HTMLElement): void {
    write(row, '')
    lastCssText.delete(row)
  }

  function syncWatches(rows: readonly HTMLElement[]): void {
    // Call-scoped: discarded when this sync returns.
    const active = new Set<HTMLElement>()
    for (const row of rows) {
      const scroller = row.closest<HTMLElement>(CONVERSATION_SCROLL_SELECTOR)
      if (scroller !== null) active.add(scroller)
    }
    for (const [scroller, stop] of [...watches]) {
      if (active.has(scroller)) continue
      stop()
      watches.delete(scroller)
    }
    for (const scroller of active) {
      if (watches.has(scroller)) continue
      watches.set(scroller, subscribeMutations(scroller, {
        attributes: true,
        attributeFilter: ['style'],
        skipQuiet: true,
      }, onChange))
    }
  }

  function dispose(): void {
    for (const stop of [...watches.values()]) stop()
    watches.clear()
  }

  return { read, write, isOwnStyle, release, syncWatches, dispose }
}
