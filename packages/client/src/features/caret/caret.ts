import { CARET_ATTR, CARET_FIELD_ATTR, CARET_HOST_ATTR, CARET_LAYER_ATTR, CARET_MOTION_OFF, CARET_VISIBLE_ATTR, QUIET_ATTR } from '../../constants'
import { observeSize, subscribeMutations } from '@dsh-claude-style/engine/bus'
import { requestFrame } from '@dsh-claude-style/engine/frame'
import { readPrefs, subscribePrefs } from '../../core/prefs'
import { caretClipToField, caretMeasurePlain, caretMeasureRich, noteFacesLoaded, noteMeasuredFamily, resetMeasuredFamilies } from './caret-measure'
import type { CaretBox, CaretReading } from './caret-measure'
import { inPagePixels } from '../../shared/page-zoom'
import { COMPOSER_INPUT_SELECTOR, COMPOSER_TEXTAREA_SELECTOR } from '@dsh-claude-style/contracts/dom'

/**
 * The composer caret's motion, ported from dsh-chat-ux: the browser's own
 * caret is pressed down and one is drawn in its place, so moving it can
 * carry a transition.
 *
 * The browser's caret has no animatable property beyond its colour and its
 * blink, so a transition has only one road: make it transparent and draw
 * one. The contenteditable input is measured through the collapsed Range the
 * browser keeps; a textarea in the seat or the relocated question card, such
 * as a question's answer box or a queued message's inline editor, is measured
 * through a hidden mirror (caret-measure.ts).
 *
 * What the switch means (the settings page's on/off choice):
 *
 *   on      the caret is drawn and every move transitions;
 *   off     nothing is taken over at all: no drawn caret, no mark, the
 *           browser's own caret throughout. That road is also the fallback,
 *           because the one way this effect really hurts a reader is a
 *           caret that cannot be seen.
 *
 * Two more rules, both measured in a real Chromium: the first frame the
 * drawn caret appears writes its place with no transition (otherwise it
 * slides in from wherever it last was), and a measurement that fails hands
 * the native caret back rather than leaving the surface with none.
 */
/** The blink animation, by name; the stylesheet's keyframes carry the same name by hand. */
export const CARET_BLINK_NAME = 'dsh-claude-caret-blink'
/** The drawn caret's colour, on the element itself: read off the native caret when taking over. */
export const CARET_COLOR_PROPERTY = '--dsh-claude-caret-color'
/** How long after a focus change to look again: a session switch leaves a few frames between the focus and a selection that is ready. */
export const CARET_FOCUS_SETTLE_MS = 120

/** One surface's drawn state: the drawn caret, whether it shows, and the container it sits in (marked when the skin made it a positioning context). */
interface CaretLayer {
  caret: HTMLDivElement
  visible: boolean
  host: HTMLElement
  markedHost: boolean
  /** Cached blink CSSAnimation resolved in the read phase so write never calls getAnimations() (D40). */
  blinkAnim: CSSAnimation | null
  lastTransform: string
  lastHeight: string
}

/**
 * Whether an element is an editable surface this takes over, and which kind.
 * @param element - usually whatever holds the focus right now.
 * @returns 'rich' for the composer input, 'plain' for a textarea in the
 *     composer seat or a field of the skin's own, null for anything else.
 */
export function caretSurfaceOf(element: Element) {
  if (element.matches(COMPOSER_INPUT_SELECTOR)) return 'rich'
  if (element instanceof HTMLInputElement && element.hasAttribute(CARET_FIELD_ATTR)) {
    return element.disabled || element.readOnly ? null : 'plain'
  }
  if (element instanceof HTMLTextAreaElement && (element.matches(COMPOSER_TEXTAREA_SELECTOR) || element.closest('[data-dsh-claude-question-surface]') !== null)) {
    return element.disabled || element.readOnly ? null : 'plain'
  }
  return null
}

/**
 * Draw the caret in place of the browser's own, for the whole page.
 *
 * @param read - reads the mode in force now; it is read on every frame's
 *     sync, so changing it at runtime needs no reinstall.
 * @returns { resync, dispose }: resync queues a sync for the next frame,
 *     dispose takes every listener, drawn caret and mark away.
 */
export function createCaretMotion(read: () => string) {
  /** One drawn state per editable surface; only one surface holds the focus at a time, so this usually holds one. */
  const layers = new Map<HTMLElement, CaretLayer>()
  let queued = false
  /** Cancels the frame queued; null when there is none, so dispose can cancel it. */
  let cancelFrame: (() => void) | null = null
  /** The settle a focus change waits out before the surface is looked at again. */
  let focusSettleTimer: number | null = null
  /**
   * Cancels the one-off frame that gives the transition back after an
   * instant landing; null when there is none, so dispose can cancel it too —
   * an untracked frame here would outlive the teardown and write into a
   * released layer.
   */
  let cancelTransitionFrame: (() => void) | null = null
  /**
   * The settle after an input-method composition: a commit need not fire
   * `selectionchange`, so the caret is measured once the browser has landed the
   * committed selection. Null when no composition just ended.
   */
  let cancelCompositionFrame: (() => void) | null = null
  /**
   * After dispose, nothing acts.
   *
   * A frame callback and the two timers behind syncAfterFocusChange can
   * still be in flight; letting them run would rebuild the drawn caret and
   * re-attach the observer after the native caret's mark is gone — leaving
   * a reader with neither.
   */
  let disposed = false
  /**
   * The last move was the End key.
   *
   * One offset at a soft wrap has two places: the previous line's end and
   * the next line's start. A textarea does not say which side it means, and
   * Chromium draws at the line's end after End and at its start otherwise —
   * so this is remembered.
   */
  let endKeyed = false
  /**
   * Where the measuring probes are built. Hosting the probes inside an open
   * shadow root keeps probe DOM insertions/removals out of document.body's
   * MutationObserver tree and isolates layout/style recalc.
   */
  const probeHome = document.createElement('div')
  probeHome.style.cssText = 'position:fixed;top:0;left:0;width:0;height:0;contain:layout style;pointer-events:none;visibility:hidden'
  probeHome.setAttribute(QUIET_ATTR, '')
  const probeRoot = probeHome.attachShadow({ mode: 'open' })
  document.body.appendChild(probeHome)
  const observedShadowRoots = new WeakSet<ShadowRoot>()
  const shadowScrollStops: (() => void)[] = []

  function deepestActiveElement(): Element | null {
    let active: Element | null = document.activeElement
    while (active !== null && active.shadowRoot !== null && active.shadowRoot.activeElement !== null) {
      active = active.shadowRoot.activeElement
    }
    return active
  }

  const queue = () => {
    if (disposed || queued) return
    queued = true
    // The measurement is a read and the drawing is a write: the pass's read
    // phase takes it, before any feature writes this frame (D40). A read taken
    // after them pays for the layout they dirtied.
    cancelFrame = requestFrame({
      read() {
        resolve()
      },
      write() {
        cancelFrame = null
        queued = false
        if (disposed) return
        apply()
      },
    })
  }

  /** Any input answers the End leaning: what follows stands where the input landed. */
  const markTyped = () => {
    endKeyed = false
  }

  const noteKey = (event: KeyboardEvent) => {
    if (event.key === 'Shift' || event.key === 'Control' || event.key === 'Meta' || event.key === 'Alt') return
    endKeyed = event.key === 'End' && !event.shiftKey
  }

  /** Where a pointer lands is the browser's decision, so the last End's leaning no longer stands. */
  const clearEndKey = () => {
    endKeyed = false
  }

  /**
   * A plain surface scrolled on its own: the drawn caret is not inside it and
   * does not come along, so it is measured again. scroll does not bubble,
   * hence the capture listener; every scroll on the page passes here and only
   * a surface already taken over is acted on.
   */
  const followPlainScroll = (event: Event) => {
    const target = event.composedPath()[0] ?? event.target
    if (!(target instanceof HTMLTextAreaElement) && !(target instanceof HTMLInputElement)) return
    if (!layers.has(target)) return
    queue()
  }

  /**
   * An editable surface's content, editability or identity changed.
   *
   * selectionchange does not cover those silent changes: clearing a draft
   * need not move the selection and the browser fires nothing at all; on a
   * session switch the editor is still binding and contenteditable goes
   * false for a moment, the browser takes the focus away, and its return is
   * another event that never comes. The plain surface does not ride this:
   * its content is not in the DOM.
   */
  const onContentChange = () => {
    if (read() === CARET_MOTION_OFF) return
    queue()
  }
  /** The rich surfaces watched, each with what stops watching it. */
  const watchedSurfaces = new Map<HTMLElement, () => void>()

  /**
   * Watch a rich surface. Watching the same one twice is idempotent; a
   * surface that has left the page is let go here.
   */
  const observeComposer = (input: HTMLElement) => {
    for (const [surface, stop] of watchedSurfaces) {
      if (surface.isConnected) continue
      stop()
      watchedSurfaces.delete(surface)
    }
    if (watchedSurfaces.has(input)) return
    const stopMutations = subscribeMutations(input, {
      childList: true,
      subtree: true,
      characterData: true,
      attributeFilter: ['contenteditable', 'data-composer-input'],
    }, onContentChange)
    // Lines can change height with no edit and no selection event: the draft's
    // in-place rendering resizes them in a frame's write phase, after this
    // frame's measurement was read (D115). The surface's size moving says so.
    const stopSize = observeSize(input, onContentChange)
    watchedSurfaces.set(input, () => {
      stopMutations()
      stopSize()
    })
  }

  /** The focus is on this surface and no caret has been drawn yet: the gap a session switch leaves. */
  const needsTakeover = () => {
    const active = deepestActiveElement()
    if (!(active instanceof HTMLElement) || caretSurfaceOf(active) === null) return false
    return !active.hasAttribute(CARET_ATTR)
  }

  /**
   * Look again after a focus change.
   *
   * A session switch leaves a few frames between the focus leaving the old
   * surface and landing on the new one, with no event in between: the
   * browser moves the selection silently, and focusin does not even always
   * arrive (the new element may exist before the editor binds). Both
   * directions are listened for, since either can be the last word. Only a
   * surface not taken over yet is looked at again — an already drawn caret
   * is left alone, or its blink would restart.
   */
  const syncAfterFocusChange = () => {
    queue()
    // One settle at a time: a focus change during the wait replaces it, the way
    // the wait itself is about the surface the last change landed on.
    if (focusSettleTimer !== null) window.clearTimeout(focusSettleTimer)
    focusSettleTimer = window.setTimeout(() => {
      focusSettleTimer = null
      if (needsTakeover()) queue()
    }, CARET_FOCUS_SETTLE_MS)
  }

  const hide = (layer: CaretLayer) => {
    if (!layer.visible) return
    layer.caret.removeAttribute(CARET_VISIBLE_ATTR)
    layer.visible = false
    layer.blinkAnim = null
  }

  const release = (input: HTMLElement, layer: CaretLayer) => {
    layer.blinkAnim = null
    layer.caret.remove()
    input.removeAttribute(CARET_ATTR)
    if (layer.markedHost) layer.host.removeAttribute(CARET_HOST_ATTR)
  }

  /**
   * This surface's drawn caret; one is built when there is none.
   * @param hostShape - the parent's display and position, read in the pass's
   * read phase; null when the read phase found a layer standing on that parent.
   */
  const layerFor = (input: HTMLElement, hostShape: CaretHostShape | null) => {
    const host = input.parentElement
    if (host === null) return null
    const known = layers.get(input)
    if (known !== undefined && known.host === host) {
      // A React re-render takes the caret away with it: put it back and let
      // it land afresh.
      if (known.caret.isConnected) return known
      host.appendChild(known.caret)
      known.visible = false
      known.blinkAnim = null
      return known
    }
    if (known !== undefined) {
      release(input, known)
      layers.delete(input)
    }
    // The drawn caret is placed against the container's padding box, so the
    // container has to be a positioning context. When it is not, a mark is
    // written and the stylesheet turns it relative — a question card's field
    // and a queued row are both like that. A display: contents container has
    // no box of its own, and marking it would do nothing: better to leave the
    // native caret alone. A layer the read phase found standing and the write
    // phase finds gone has its parent read here, outside the pass.
    const hostStyle = hostShape ?? readHostShape(host)
    if (hostStyle.display === 'contents') return null
    const markedHost = hostStyle.position === 'static'
    if (markedHost) host.setAttribute(CARET_HOST_ATTR, '')
    const caret = document.createElement('div')
    caret.setAttribute(CARET_LAYER_ATTR, '')
    // The scheduler reads the insertion of a marked node as no change (D40).
    caret.setAttribute(QUIET_ATTR, '')
    host.appendChild(caret)
    const root = host.getRootNode()
    if (root instanceof ShadowRoot && !observedShadowRoots.has(root)) {
      observedShadowRoots.add(root)
      root.addEventListener('scroll', followPlainScroll, { capture: true, passive: true })
      shadowScrollStops.push(() => root.removeEventListener('scroll', followPlainScroll, true))
    }
    if (input.isContentEditable) observeComposer(input)
    const layer: CaretLayer = { caret, visible: false, host, markedHost, blinkAnim: null, lastTransform: '', lastHeight: '' }
    layers.set(input, layer)
    return layer
  }

  /**
   * Read the native caret's colour at the moment of taking over, so the drawn
   * one can be painted with it.
   *
   * It is only readable while the mark is not written yet; afterwards the
   * computed value is transparent. An auto colour follows the text colour.
   */
  const nativeCaretColour = (input: HTMLElement) => {
    const style = getComputedStyle(input)
    // A transparent computed colour means the native caret is already pressed
    // down — another plugin's caret took this surface over first. Copying that
    // would draw nothing at all, so the text colour stands in; it is also what
    // an auto colour means.
    return style.caretColor === 'auto' || style.caretColor === 'rgba(0, 0, 0, 0)' ? style.color : style.caretColor
  }

  const adoptCaretColour = (colour: string, layer: CaretLayer) => {
    layer.caret.style.setProperty(CARET_COLOR_PROPERTY, colour)
  }

  /** The host's display and position, which decide whether a layer can stand on it: a style read, so a read phase takes it. */
  const readHostShape = (host: HTMLElement): CaretHostShape => {
    const style = getComputedStyle(host)
    return { display: style.display, position: style.position }
  }

  /** The host's padding-box border and its own scroll: a layout read, so a read phase takes it. */
  const readHostEdge = (host: HTMLElement): CaretHostEdge => ({
    clientLeft: host.clientLeft,
    clientTop: host.clientTop,
    scrollLeft: host.scrollLeft,
    scrollTop: host.scrollTop,
  })

  /** Resolve the snapped transform and height strings for one caret box relative to its host. */
  const caretGeometry = (box: CaretBox, rect: DOMRect, edge: CaretHostEdge) => {
    // Snapped to whole pixels. The native caret sits on the pixel grid, and a
    // box landing on a fraction gets antialiased into a grey fringe that reads
    // as a different caret. The cost is up to half a pixel, which is invisible.
    const left = Math.round(inPagePixels(box.left - rect.left) - edge.clientLeft + edge.scrollLeft)
    const top = Math.round(inPagePixels(box.top - rect.top) - edge.clientTop + edge.scrollTop)
    return {
      transform: 'translate(' + left + 'px, ' + top + 'px)',
      height: inPagePixels(box.height) + 'px',
    }
  }

  /**
   * Put the drawn caret on this viewport box.
   * @param hostRect - the host's box, read in the pass's read phase; null when
   * the layer was rebuilt onto another host and it has to be read here.
   */
  const drawCaret = (layer: CaretLayer, box: CaretBox, hostRect: DOMRect | null, hostEdge: CaretHostEdge | null) => {
    // Absolute positioning goes by the container's padding box and follows
    // its own scroll: the border comes off the difference and the scrolled
    // distance goes back on. The measurement is in the viewport's pixels and
    // the layer is placed in the page's own, which the reader's page zoom
    // scales (shared/page-zoom.ts).
    const rect = hostRect ?? layer.host.getBoundingClientRect()
    // A rebuilt layer's host is read here, outside the pass that measured the
    // other one; the common path carries both values from its read phase.
    const edge = hostEdge ?? readHostEdge(layer.host)
    // The frame that lands without a transition has to arrive instantly; the
    // transition comes back on the next one.
    const fresh = !layer.visible
    const { transform, height } = caretGeometry(box, rect, edge)
    if (fresh) layer.caret.style.transitionProperty = 'none'
    if (layer.lastTransform !== transform) {
      layer.lastTransform = transform
      layer.caret.style.transform = transform
    }
    if (layer.lastHeight !== height) {
      layer.lastHeight = height
      layer.caret.style.height = height
    }
    if (fresh) {
      if (cancelTransitionFrame !== null) cancelTransitionFrame()
      cancelTransitionFrame = requestFrame({
        write() {
          cancelTransitionFrame = null
          if (disposed) return
          layer.caret.style.transitionProperty = ''
        },
      })
      layer.visible = true
      layer.blinkAnim = null
      layer.caret.setAttribute(CARET_VISIBLE_ATTR, '')
    }
  }

  /** What the read phase resolved, for the write phase of the same frame. */
  let plan: {
    /** The motion is off: every drawn caret goes, and the mark with it. */
    off: boolean
    target: HTMLElement | null
    host: HTMLElement | null
    hostRect: DOMRect | null
    reading: CaretReading | null
    /** Clipped caret viewport box resolved in the read phase (D40). */
    box: CaretBox | null
    /** The native caret's colour, read before the mark is written (D40). */
    colour: string | null
    /** The host's padding-box border and scroll, read with the box (D40). */
    hostEdge: CaretHostEdge | null
    /** The host's display and position, read when no layer stands on it yet (D40). */
    hostShape: CaretHostShape | null
  } | null = null

/** A host's display and position, read in the pass's read phase. */
interface CaretHostShape {
  display: string
  position: string
}

/** A host's box edges and its own scroll, read in the pass's read phase. */
interface CaretHostEdge {
  clientLeft: number
  clientTop: number
  scrollLeft: number
  scrollTop: number
}

  /** The pass's read phase: whose caret this frame draws, and where it sits. */
  const resolve = () => {
    plan = null
    // off is absolute: the drawn caret and the mark go away together and the
    // native caret comes back. Keeping them only leaves the reader with none.
    if (read() === CARET_MOTION_OFF) {
      plan = { off: true, target: null, host: null, hostRect: null, reading: null, box: null, colour: null, hostEdge: null, hostShape: null }
      return
    }
    // An input-method composition keeps the same drawn caret width as ordinary
    // typing. Its collapsed range is measured where the IME puts it, and the
    // settle after compositionend measures the committed selection once more.
    const selection = document.getSelection()
    const active = deepestActiveElement()
    const kind = active instanceof HTMLElement ? caretSurfaceOf(active) : null
    // A rich surface holding the focus is watched even before it is editable:
    // contenteditable goes false for a moment on a session switch, and
    // watching the attribute is the only way to catch its return.
    if (kind === 'rich' && active instanceof HTMLElement) observeComposer(active)
    // A caret only exists on the editable surface holding the focus: the hero
    // input has none, and with several sessions only one holds it. A selection
    // (a candidate word during composition included) has no caret.
    let target: HTMLElement | null = null
    let range: Range | null = null
    if (kind === 'rich' && active instanceof HTMLElement && active.isContentEditable
      && selection !== null && selection.isCollapsed && selection.rangeCount > 0) {
      const candidate = selection.getRangeAt(0)
      if (active.contains(candidate.startContainer)) {
        target = active
        range = candidate
      }
    }
    if (kind === 'plain' && (active instanceof HTMLTextAreaElement || active instanceof HTMLInputElement)
      && active.selectionStart === active.selectionEnd) {
      target = active
    }
    if (target === null) {
      plan = { off: false, target: null, host: null, hostRect: null, reading: null, box: null, colour: null, hostEdge: null, hostShape: null }
      return
    }
    const reading = target instanceof HTMLTextAreaElement || target instanceof HTMLInputElement
      ? caretMeasurePlain(target, endKeyed, probeRoot)
      : range === null ? null : caretMeasureRich(target, range, probeRoot)
    // The faces this surface is drawn in are the ones whose arrival moves it.
    noteMeasuredFamily(target)
    // The layer's host is the surface's parent, and the drawn caret is placed
    // against its box: read here for the same reason the caret is.
    const host = target.parentElement instanceof HTMLElement ? target.parentElement : null
    // The native caret's colour is readable only while the mark is not written
    // yet, and reading it here keeps it in the frame's read phase (D40).
    const colour = target === null || target.hasAttribute(CARET_ATTR) ? null : nativeCaretColour(target)
    const standing = layers.get(target)
    const hostRect = host === null ? null : host.getBoundingClientRect()
    const hostEdge = host === null ? null : readHostEdge(host)
    const box = reading === null ? null : (reading.field === null ? reading.box : caretClipToField(target, reading.field, reading.box))
    // Restart the blink animation only when the caret actually moved, and do so
    // inside the read phase while Blink's style tree is clean rather than inside
    // write() where CSSAnimation.currentTime triggers a full style recalc (D40).
    if (standing !== undefined && standing.visible && standing.caret.isConnected
      && standing.host === host && hostRect !== null && hostEdge !== null && box !== null && box.height > 0) {
      const nextGeom = caretGeometry(box, hostRect, hostEdge)
      if (standing.lastTransform !== nextGeom.transform || standing.lastHeight !== nextGeom.height) {
        if (standing.blinkAnim === null || standing.blinkAnim.playState === 'idle') {
          let found: CSSAnimation | null = null
          for (const animation of standing.caret.getAnimations()) {
            if (animation instanceof CSSAnimation && animation.animationName === CARET_BLINK_NAME) {
              found = animation
              break
            }
          }
          standing.blinkAnim = found
        }
        if (standing.blinkAnim !== null && standing.blinkAnim.playState !== 'idle') {
          standing.blinkAnim.currentTime = 0
        }
      }
    }
    plan = {
      off: false,
      target,
      host,
      hostRect,
      reading,
      box,
      colour,
      hostEdge,
      // A session switch brings a new input area, whose parent has no layer
      // yet: its style is read here, beside the box, where the write phase
      // would compute the styles of the transcript the switch just mounted.
      hostShape: host === null || standing?.host === host ? null : readHostShape(host),
    }
  }

  /** The pass's write phase: the caret the read phase resolved is drawn. */
  const apply = () => {
    const pending = plan
    plan = null
    if (pending === null) return
    if (pending.off) {
      for (const [input, layer] of layers) release(input, layer)
      layers.clear()
      return
    }
    const target = pending.target
    for (const [input, layer] of layers) {
      // A session switch replaces the whole input area, and answering a
      // question card or saving a queued row unmounts one whole; the caret
      // that came along goes with it.
      if (!input.isConnected) {
        release(input, layer)
        layers.delete(input)
        // Its content watch goes too: a subscription left behind would keep the
        // removed surface and its subtree in the bus's registry.
        const stopWatching = watchedSurfaces.get(input)
        if (stopWatching !== undefined) {
          stopWatching()
          watchedSurfaces.delete(input)
        }
        continue
      }
      if (input === target) continue
      // The caret is not this surface's, or there is none: hide the drawn one
      // and give the native caret back. The mark only stands while a drawn
      // caret really exists, so taking it away is safe at any other time.
      hide(layer)
      input.removeAttribute(CARET_ATTR)
    }
    if (target === null) return
    const layer = layerFor(target, pending.hostShape)
    if (layer === null) return
    // The mark is written only after a caret was really drawn. A measurement
    // that fails gives the native caret back: a transparent native caret
    // beside no drawn one is the one failure that really hurts a reader, so
    // every failed measurement returns to the start rather than holding on.
    if (pending.reading === null) {
      target.removeAttribute(CARET_ATTR)
      hide(layer)
      return
    }
    if (!target.hasAttribute(CARET_ATTR) && pending.colour !== null) adoptCaretColour(pending.colour, layer)
    // A plain surface's own scrolled-away part is not drawn. That is not a
    // failed measurement — the native caret is invisible there too — so the
    // mark still stands. The clip goes by the box the measurement read.
    const box = pending.box
    // The layer may have been rebuilt onto another host since the read, in
    // which case its box was not read and is read here.
    if (box === null || !(box.height > 0)) {
      // A box with no height draws a caret nothing can see, and the native one
      // is already pressed down by then: the field goes back to the browser's
      // caret rather than standing with no caret at all.
      target.removeAttribute(CARET_ATTR)
      hide(layer)
      return
    }
    const sameHost = layer.host === pending.host
    drawCaret(layer, box, sameHost ? pending.hostRect : null, sameHost ? pending.hostEdge : null)
    target.setAttribute(CARET_ATTR, '')
  }

  document.addEventListener('selectionchange', queue)
  document.addEventListener('focusin', syncAfterFocusChange)
  document.addEventListener('focusout', syncAfterFocusChange)
  // Any input resets the End leaning: it arrives before selectionchange.
  document.addEventListener('beforeinput', markTyped)
  /**
   * A field whose words changed: the caret is measured again.
   *
   * A value written by code — the model picker's clear, a script — moves the
   * selection to the start with no selectionchange at all, so the drawn caret
   * would stay where the old words ended. The input event is what such a write
   * announces itself with, and the caret follows it.
   */
  const onFieldInput = (event: Event) => {
    const target = event.composedPath()[0] ?? event.target
    if (target instanceof Element && caretSurfaceOf(target) !== null) queue()
  }
  /**
   * A composition starts: the next frame draws at the composition's selection.
   * A composition ends: the browser may update the committed selection after
   * this event without another `selectionchange`, so measure again once two
   * frames have passed.
   */
  const onCompositionStart = () => queue()
  const onCompositionEnd = () => {
    if (cancelCompositionFrame !== null) cancelCompositionFrame()
    cancelCompositionFrame = requestFrame({
      write() {
        cancelCompositionFrame = null
        queue()
      },
    })
  }
  document.addEventListener('input', onFieldInput, true)
  document.addEventListener('compositionstart', onCompositionStart, true)
  document.addEventListener('compositionend', onCompositionEnd, true)
  // Which side of a soft wrap is meant: whether the last move was End.
  document.addEventListener('keydown', noteKey, true)
  document.addEventListener('pointerdown', clearEndKey, true)
  document.addEventListener('scroll', followPlainScroll, { capture: true, passive: true })
  window.addEventListener('resize', queue)
  // The shipped faces arrive after the first frame and wrap differently, so the
  // caret is measured again — and every probe reading taken before them is
  // dropped, since the same words now measure differently. A face no measured
  // surface is drawn in moves nothing (caret-measure.ts).
  const onFacesLoaded = (event: FontFaceSetLoadEvent) => {
    if (noteFacesLoaded(event.fontfaces)) queue()
  }
  document.fonts.addEventListener('loadingdone', onFacesLoaded)

  return {
    resync: queue,
    dispose: () => {
      disposed = true
      if (cancelFrame !== null) cancelFrame()
      cancelFrame = null
      if (cancelTransitionFrame !== null) cancelTransitionFrame()
      cancelTransitionFrame = null
      if (focusSettleTimer !== null) window.clearTimeout(focusSettleTimer)
      focusSettleTimer = null
      if (cancelCompositionFrame !== null) cancelCompositionFrame()
      cancelCompositionFrame = null
      document.removeEventListener('selectionchange', queue)
      document.removeEventListener('focusin', syncAfterFocusChange)
      document.removeEventListener('focusout', syncAfterFocusChange)
      document.removeEventListener('beforeinput', markTyped)
      document.removeEventListener('input', onFieldInput, true)
      document.removeEventListener('compositionstart', onCompositionStart, true)
      document.removeEventListener('compositionend', onCompositionEnd, true)
      document.removeEventListener('keydown', noteKey, true)
      document.removeEventListener('pointerdown', clearEndKey, true)
      document.removeEventListener('scroll', followPlainScroll, true)
      window.removeEventListener('resize', queue)
      document.fonts.removeEventListener('loadingdone', onFacesLoaded)
      for (const stop of watchedSurfaces.values()) stop()
      watchedSurfaces.clear()
      for (const [input, layer] of layers) release(input, layer)
      layers.clear()
      for (const stop of shadowScrollStops) stop()
      shadowScrollStops.length = 0
      probeHome.remove()
    },
  }
}

/**
 * Install the caret motion and keep it in step with the preference.
 */
export function install() {
  // dsh-chat-ux draws its own caret on the same surfaces, and two drawn
  // carets blink out of phase: the entry keeps this uninstalled while that
  // plugin is on the page (the manifest).
  const motion = createCaretMotion(() => readPrefs().caretMotion)
  const stopPrefs = subscribePrefs(() => {
    resetMeasuredFamilies()
    motion.resync()
  })
  // The switch installs this feature mid-session: the surface the reader is in
  // already holds the focus, and no selection event follows to draw its caret.
  motion.resync()
  return () => {
    stopPrefs()
    motion.dispose()
  }
}
