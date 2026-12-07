import { batchAdditions, hasAddedMatch, subscribeMutations } from '@dsh-claude-style/engine/bus'
import { requestFrame } from '@dsh-claude-style/engine/frame'
import { inCurrentConversation, observeSession } from '@dsh-claude-style/engine/host'
import { isChatFoldToggle } from '../../shared/fold-toggle'
import { DARK_THEME_ATTRIBUTE, STREAMING_ATTRIBUTE, STREAMING_SELECTOR } from '@dsh-claude-style/contracts/dom'
import { CHAT_REVEAL_RUN_ATTR } from '../../constants'
import { createRevealScanner } from './reveal-diff'
import { createRevealPainter } from './reveal-paint'
import { CHAT_REVEAL_COLOR_VAR, CHAT_REVEAL_FOLD_QUIET_MS, CHAT_REVEAL_HIGHLIGHT_PREFIX, CHAT_REVEAL_STEPS, createRevealState } from './reveal-params'
import type { RevealSegment, RevealState } from './reveal-params'

/**
 * The token reveal's engine, ported from dsh-chat-ux: new characters arrive
 * faint and settle to their own colour.
 *
 * The reveal is a change of the text's own alpha, not a swap of colours:
 * characters arrive faint and come to rest, with nothing repainted in some
 * highlight colour. ::highlight() accepts no opacity — its property set is
 * small and does not include it — so alpha rides on `color`, one rule per
 * step, which the build writes from constants.ts (scripts/build/feature-sheets.mjs).
 *
 * The engine keeps its scope inside the streaming containers: the step rules
 * are scoped under [data-streaming], so elements outside one are filtered out
 * by their ancestor during style matching and pay nothing, and the observer
 * only looks at what changes inside a streaming container. The step count is
 * bounded by what those rules cost: eight steps across the fade already read as
 * continuous, and every step is another rule the page re-matches.
 *
 * A character is drawn the moment it arrives, at the faintest step, by a
 * synchronous paint right after the scan — a scheduled frame would leave one
 * frame of full-strength text, which the eye reads as a flash.
 */

export {
  CHAT_REVEAL_STEPS,
  CHAT_REVEAL_MIN_OPACITY,
  CHAT_REVEAL_MS,
  CHAT_REVEAL_HIGHLIGHT_PREFIX,
  CHAT_REVEAL_COLOR_VAR,
  CHAT_REVEAL_STAGGER_DIVISOR,
  CHAT_REVEAL_MIN_STAGGER_MS,
  CHAT_REVEAL_MAX_STAGGER_MS,
  CHAT_REVEAL_FOLD_QUIET_MS,
  CHAT_REVEAL_BURST_LIMIT,
  CHAT_REVEAL_FIRST_SIGHT_LIMIT,
  CHAT_REVEAL_FRAME_GAP_MS,
  CHAT_REVEAL_NOMINAL_FRAME_MS,
  CHAT_REVEAL_SLOW_FRAME_MS,
  CHAT_REVEAL_SLOW_FRAME_RUN,
  CHAT_REVEAL_HIDDEN_GAP_MS,
  CHAT_REVEAL_YIELD_MS,
  CHAT_REVEAL_REWRITE_DIFF_BUDGET,
  CHAT_REVEAL_LOCAL_REWRITE_LIMIT,
} from './reveal-params'

const EMPTY_SEGMENTS: readonly RevealSegment[] = []

function sameSegments(left: readonly RevealSegment[], right: readonly RevealSegment[]): boolean {
  if (left.length !== right.length) return false
  for (let i = 0; i < left.length; i += 1) {
    const a = left[i]!
    const b = right[i]!
    if (a.node !== b.node || a.start !== b.start || a.end !== b.end) return false
  }
  return true
}

/**
 * The engine's Custom Highlight table: one highlight per step, its segments
 * swapped only when a step's segments change.
 *
 * @param registry - `CSS.highlights`, checked for existence by the factory.
 * @param HighlightConstructor - the page's `Highlight`, checked to be a function.
 */
function createRevealHighlights(registry: HighlightRegistry, HighlightConstructor: typeof Highlight) {
  const highlights: (Highlight | null)[] = new Array(CHAT_REVEAL_STEPS).fill(null)
  const lastSegments: (readonly RevealSegment[])[] = new Array(CHAT_REVEAL_STEPS).fill(EMPTY_SEGMENTS)

  const clearHighlights = () => {
    for (let step = 0; step < CHAT_REVEAL_STEPS; step += 1) {
      lastSegments[step] = EMPTY_SEGMENTS
      if (highlights[step] === null) continue
      registry.delete(CHAT_REVEAL_HIGHLIGHT_PREFIX + step)
      highlights[step] = null
    }
  }

  const showStep = (step: number, segments: readonly RevealSegment[]) => {
    const previous = lastSegments[step] ?? EMPTY_SEGMENTS
    if (sameSegments(previous, segments)) return
    let highlight = highlights[step] ?? null
    if (segments.length === 0) {
      lastSegments[step] = EMPTY_SEGMENTS
      if (highlight !== null && highlight.size > 0) highlight.clear()
      return
    }
    lastSegments[step] = segments.slice()
    if (highlight === null) {
      highlight = new HighlightConstructor()
      highlights[step] = highlight
      registry.set(CHAT_REVEAL_HIGHLIGHT_PREFIX + step, highlight)
    } else {
      highlight.clear()
    }
    // A StaticRange does not track DOM changes, and every frame builds them
    // from the fresh snapshot, so tracking is not needed; a live Range would
    // have the page fix its boundaries on every DOM change until collected.
    for (let i = 0; i < segments.length; i += 1) {
      const segment = segments[i]!
      highlight.add(new StaticRange({
        startContainer: segment.node,
        startOffset: segment.start,
        endContainer: segment.node,
        endOffset: segment.end,
      }))
    }
  }

  return { clearHighlights, showStep }
}

function createRunColorBatchPublisher() {
  const readUnder = new WeakMap<Element, string>()

  const publishBatch = (elements: Iterable<HTMLElement>) => {
    let theme: string | null = null
    const pending: { element: HTMLElement, color: string, inherited: string }[] = []
    for (const element of elements) {
      if (!element.isConnected) continue
      if (theme === null) theme = document.body.hasAttribute(DARK_THEME_ATTRIBUTE) ? 'dark ' : 'light '
      const decidedBy = theme + (element.getAttribute('class') ?? '')
      if (readUnder.get(element) === decidedBy) continue
      readUnder.set(element, decidedBy)
      const style = window.getComputedStyle(element)
      pending.push({
        element,
        color: style.color,
        inherited: style.getPropertyValue(CHAT_REVEAL_COLOR_VAR).trim(),
      })
    }
    // Write only after every read completes so multi-element batches do not
    // interleave writes before subsequent `getComputedStyle` reads (D107).
    for (let i = 0; i < pending.length; i += 1) {
      const { element, color, inherited } = pending[i]!
      if (!element.hasAttribute(CHAT_REVEAL_RUN_ATTR)) element.setAttribute(CHAT_REVEAL_RUN_ATTR, '')
      if (inherited === color) continue
      if (pending.length > 1 && element.style.getPropertyValue(CHAT_REVEAL_COLOR_VAR) === '') {
        let inheritedFromBatch = false
        for (let ancestor = element.parentElement; ancestor !== null; ancestor = ancestor.parentElement) {
          const own = ancestor.style.getPropertyValue(CHAT_REVEAL_COLOR_VAR).trim()
          if (own === '') continue
          inheritedFromBatch = own === color
          break
        }
        if (inheritedFromBatch) continue
      }
      element.style.setProperty(CHAT_REVEAL_COLOR_VAR, color)
    }
  }

  const publishOne = (element: HTMLElement | null) => {
    if (element !== null) publishBatch([element])
  }

  return { publishOne, publishBatch }
}

/**
 * Publish an element's own colour to CHAT_REVEAL_COLOR_VAR.
 *
 * What matters is the colour the markdown layer actually paints — a link's
 * token, a syntax token, a list marker — not what this module last wrote.
 * The computed colour is read once per element and read again only when what
 * decides it changes: the element's own class (the markdown layer recolours a
 * token by renaming its class, or by replacing the element, which is a new
 * key) and the page's light or dark theme.
 *
 * A value inherited from an ancestor already is its colour (bold inside a
 * paragraph, body text inside a list item), so nothing is written then: an
 * inline style is a style invalidation, and it would wake anything else on
 * the page watching style attributes.
 *
 * @returns the publisher: give it the element a segment renders in.
 */
export function createRunColorPublisher() {
  return createRunColorBatchPublisher().publishOne
}

/**
 * Install the reveal engine: the step rules' mark, the scan observer, the
 * paint frames and the reader-fold guard.
 *
 * @returns the disposer, or null when this browser cannot draw the fade at all.
 *     The reader's animation choice is the installer's business
 *     (chat-reveal.ts), which has to take a running engine down with it.
 */
export function createChatRevealEngine() {
  const registry = globalThis.CSS?.highlights
  const HighlightConstructor = globalThis.Highlight
  if (registry === undefined || registry === null || typeof HighlightConstructor !== 'function') return null

  const state: RevealState = createRevealState()
  for (const container of document.querySelectorAll(STREAMING_SELECTOR)) state.historyContainers.add(container)

  const { clearHighlights, showStep } = createRevealHighlights(registry, HighlightConstructor)
  const { publishOne, publishBatch } = createRunColorBatchPublisher()
  const paint = createRevealPainter(state, { clearHighlights, showStep, publishRunColors: publishBatch })
  const scan = createRevealScanner(state, { publishRunColor: publishOne, publishRunColors: publishBatch, paint, accepts: inCurrentConversation })
  let cancelBaseline: (() => void) | null = null
  // Per session: snapshots, text nodes, ranges and pending frames end on the broadcast (D91).
  const releaseSession = () => {
    cancelBaseline?.()
    cancelBaseline = null
    state.cancelPaintFrame?.()
    Object.assign(state, createRevealState())
    clearHighlights()
  }
  const stopSession = observeSession(() => {
    releaseSession()
    state.baselinePending = true
    // The broadcast only releases state before paint; scanning rides the next frame (D40).
    cancelBaseline = requestFrame({ write() { cancelBaseline = null; scan(null) } })
  })

  /**
   * Note the containers a fold is about to reflow.
   *
   * Pressing a thinking row is not the model emitting characters, but the row
   * it toggles lives inside a container that still carries data-streaming, and
   * when the folded summary happens to be a prefix of the expanded content the
   * mutation looks exactly like an append. The click is the only signal that
   * tells them apart, so it is caught before React's handler runs and the
   * containers it can reach are taken out of the reveal.
   */
  const rememberReaderFold = (event: Event) => {
    // This feature's own automatic folding is not the reader's intent: it
    // lands exactly where the reasoning stops and the answer begins.
    if (isChatFoldToggle()) return
    const target = event.target
    if (!(target instanceof Element)) return
    const until = performance.now() + CHAT_REVEAL_FOLD_QUIET_MS
    const ownContainer = target.closest(STREAMING_SELECTOR)
    if (ownContainer !== null) state.foldQuietUntil.set(ownContainer, until)
    // The control that triggers a fold can live outside the container it
    // reflows, so the subtree is swept too — on clicks only: a key event's
    // target is often the whole body, and sweeping its subtree would quiet
    // every streaming container on the page for one PageUp.
    if (event.type !== 'click') return
    for (const container of target.querySelectorAll(STREAMING_SELECTOR)) state.foldQuietUntil.set(container, until)
  }

  // Only changes inside a streaming container are looked at: a DOM change
  // anywhere else on the page (another plugin, the sidebar, a timer, the
  // composer) triggers no scan, and a change inside a container rescans only
  // that one. A full look is left to a container appearing, disappearing, or
  // gaining or losing data-streaming.
  const onRecords = (records: MutationRecord[]) => {
    let everything = false
    let hasChildList = false
    const touched = new Set<Element>()
    const changes = new Map<Element, MutationRecord[]>()
    let lastElement: Element | null | undefined = undefined
    let lastContainer: Element | null = null
    for (let i = 0; i < records.length; i += 1) {
      const record = records[i]
      // data-streaming is watched too: a streaming container is not always "a
      // newly inserted node" — when React adds the attribute to a div already
      // on the page it is one attribute change, and missing it would miss the
      // whole start of that answer.
      if (record.type === 'attributes') {
        everything = true
        break
      }
      const target = record.target
      const element = target instanceof Element ? target : target.parentElement
      if (element !== lastElement) {
        lastElement = element
        lastContainer = element?.closest(STREAMING_SELECTOR) ?? null
      }
      if (lastContainer !== null) {
        touched.add(lastContainer)
        let batch = changes.get(lastContainer)
        if (batch === undefined) {
          batch = []
          changes.set(lastContainer, batch)
        }
        batch.push(record)
      }
      if (record.type !== 'childList') continue
      hasChildList = true
      if (state.liveContainers.length > 0 && record.removedNodes.length > 0) {
        for (const removed of record.removedNodes) {
          if (state.liveContainers.some(live => live === removed || removed.contains(live))) {
            everything = true
            break
          }
        }
        if (everything) break
      }
    }
    if (!everything && hasChildList && hasAddedMatch(batchAdditions(records), STREAMING_SELECTOR)) {
      everything = true
    }
    if (everything) scan(null)
    else if (touched.size > 0) scan(touched, changes)
  }
  const stopMutations = subscribeMutations(document.body, {
    subtree: true,
    childList: true,
    characterData: true,
    attributeFilter: [STREAMING_ATTRIBUTE],
  }, onRecords)
  document.addEventListener('click', rememberReaderFold, true)
  document.addEventListener('keydown', rememberReaderFold, true)
  scan(null)

  return () => {
    stopSession()
    stopMutations()
    document.removeEventListener('click', rememberReaderFold, true)
    document.removeEventListener('keydown', rememberReaderFold, true)
    releaseSession()
  }
}
