import { SHELL_OVERLAY_CONTROL_SELECTOR } from '@dsh-claude-style/contracts/dom'
import { observeMatches, observeSizeGroup } from '@dsh-claude-style/engine/bus'
import { shown } from '@dsh-claude-style/engine/dom'
import { inPageBox } from '../../shared/page-zoom'
import type { CaptionInterval } from './placement'

interface CaptionControlReading {
  /** Every control the public overlay holds, watched for later resizing. */
  elements: readonly HTMLElement[]
  /** The horizontal space the visible ones take in the caption row. */
  obstacles: CaptionInterval[]
}

/**
 * The controls other plugins contribute to the public shell overlay, as the
 * space they occupy in the caption row. Their own owner places them; this
 * reader only measures what stands there now, in the page's pixels, and asks
 * for a pass when the set or a control's size changes.
 */
export function createCaptionControlReader(onChange: () => void) {
  const controls = observeMatches<HTMLElement>(SHELL_OVERLAY_CONTROL_SELECTOR, onChange)
  const sizes = observeSizeGroup(onChange)
  /** 按代：the controls this reader's size subscription holds, dropped whole when the feature is torn down. */
  let watched = new Set<HTMLElement>()

  function read(height: number, width: number): CaptionControlReading {
    const elements = controls.all()
    const obstacles: CaptionInterval[] = []
    for (const element of elements) {
      if (!shown(element)) continue
      const box = inPageBox(element.getBoundingClientRect())
      if (box.width <= 0 || box.height <= 0) continue
      if (box.top >= height || box.bottom <= 0 || box.left >= width || box.right <= 0) continue
      obstacles.push({ left: Math.max(0, box.left), right: Math.min(width, box.right) })
    }
    return { elements, obstacles }
  }

  function watch(elements: readonly HTMLElement[]) {
    const next = new Set(elements)
    for (const element of watched) if (!next.has(element)) sizes.delete(element)
    for (const element of next) if (!watched.has(element)) sizes.add(element)
    watched = next
  }

  return {
    read,
    watch,
    release() {
      controls.release()
      sizes.stop()
      watched.clear()
    },
  }
}
