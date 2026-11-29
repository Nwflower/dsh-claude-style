/**
 * An additive external control: a consumer plugin mounts the skin's own
 * reasoning-effort slider into its own card and drives it from its own state,
 * so the model picker's card stays the skin's alone (entry.ts registers it).
 *
 * The caller owns the card element, its fixed positioning, its
 * `dsh-claude-popover-card` class and its `data-open="true"` attribute: the
 * apex dot-matrix loop (features/effort/matrix.ts) plays only while
 * `data-open="true"` stands on the `.dsh-claude-effort-popover` ancestor, so
 * the skin never builds or places a popover of its own here.
 */
import { createEffortControl } from './features/effort/slider'

/** What the caller's own state says about the model in force. */
export interface EffortCardSource {
  reasoning: { defaultEffort?: string; efforts: { id: string; name: string }[] }
  effective: string | undefined
  label: string
}

/** The handles a caller drives after mount: repaint, wake the frame loop, measure the track. */
export interface EffortCardDrive {
  update(): void
  wake(): void
  measure(): void
}

export interface EffortCardOptions {
  /** The caller-owned card element, already in the document. */
  card: HTMLElement
  /** The caller's current ladder and level. */
  read: () => EffortCardSource | null
  onPick: (levelId: string | undefined) => void
  /**
   * Marks the control unavailable: a `data-disabled` attribute on the slider
   * root and `aria-disabled="true"` on its track, which the caller's own
   * stylesheet dims. The slider has no button to disable, so the skin cannot
   * swallow the input for a caller that has not asked it to — the caller's
   * pointer guard is the other half.
   */
  disabled?: boolean
  /** Called once after insertion with the drive handles. */
  onReady?: (drive: EffortCardDrive) => void
}

declare module './core/external-controls' {
  interface ClaudeControlMountMap {
    'effort-card': EffortCardOptions
  }
}

/**
 * Mount the skin's effort slider into a caller's card element and hand back the
 * handles its own state drives it with.
 *
 * @param options - the caller's card, read source, commit sink and readiness hook.
 * @returns a teardown that disposes the slider and takes its element out.
 */
export function mountEffortCard(options: EffortCardOptions): () => void {
  const { card, read, onPick, disabled } = options
  const control = createEffortControl({ read, onPick })
  control.el.setAttribute('data-dsh-claude-external-control', 'effort-card')
  applyDisabled(control.el, disabled === true)
  card.appendChild(control.el)
  // Paint the knob and labels once, right after insertion: the caller opens a
  // card onto a level it already knows, and no scheduler pass reaches this node.
  control.update()
  options.onReady?.({
    update: () => control.update(),
    wake: () => control.wake(),
    measure: () => control.measure(),
  })
  let disposed = false
  return () => {
    if (disposed) return
    disposed = true
    // The slider's own waits (a hold's listeners, a pending frame, the echo
    // wait) outlive the node, so dispose before the caller drops the card.
    control.dispose()
    control.el.remove()
  }
}

/** Write the disabled marks the caller's stylesheet and pointer guard read. */
function applyDisabled(el: HTMLElement, disabled: boolean) {
  const track = el.querySelector<HTMLElement>('[role="slider"]')
  if (disabled) {
    el.setAttribute('data-disabled', '')
    if (track !== null) track.setAttribute('aria-disabled', 'true')
  } else {
    el.removeAttribute('data-disabled')
    if (track !== null) track.removeAttribute('aria-disabled')
  }
}
