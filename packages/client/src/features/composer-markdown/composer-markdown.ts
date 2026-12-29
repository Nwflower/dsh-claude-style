/**
 * The draft renders in place (D115): each Markdown block the selection does
 * not touch is drawn rendered over its own source, and the block under the
 * caret shows its source. Nothing is written into the host's editor: a
 * generated sheet hides and sizes the source lines by position, and each
 * rendered block follows the first line of its source through a CSS anchor.
 */
import { COMPOSER_CARD_SELECTOR, COMPOSER_COMPOSING_ATTRIBUTE, COMPOSER_INPUT_SELECTOR, COMPOSER_PHASE_ATTRIBUTE, COMPOSER_SCROLL_SELECTOR, COMPOSER_SENDING_PHASE } from '@dsh-claude-style/contracts/dom'
import { observeSizeGroup, subscribeMutations } from '@dsh-claude-style/engine/bus'
import { requestFrame } from '@dsh-claude-style/engine/frame'
import { findComposerInput, observeComposerCards } from '@dsh-claude-style/engine/host'
import { mountStylesheet, rewriteStylesheet } from '@dsh-claude-style/engine/stylesheet'
import { COMPOSER_LIVE_ATTR, COMPOSER_LIVE_PLUGIN_CSS, COMPOSER_LIVE_STYLE_ID, PACKAGE_NAME, QUIET_ATTR } from '../../constants'
import { renderBlock, splitBlocks } from './blocks'
import type { DraftBlock, DraftBlocks } from './blocks'
import { lineAt, readDraftLines } from './lines'
import type { DraftLine } from './lines'

const LAYER_CLASS = 'dsh-claude-composer-live'
const BLOCK_CLASS = 'dsh-claude-composer-live-block'
const GAP_CLASS = 'dsh-claude-composer-live-gap'
const LAYER_SELECTOR = '.' + LAYER_CLASS

/**
 * One indivisible rendering unit: top-level Markdown blocks that share a DOM
 * segment (such as pasted text whose embedded newlines live in one Lexical
 * text span) merge and expand to cover every logical line of their segments.
 */
interface BlockGroup {
  firstLine: number
  lastLine: number
  blocks: DraftBlock[]
}

/** Merge blocks that share a DOM segment and align each group to full segment bounds. */
function groupBlocks(lines: readonly DraftLine[], blocks: readonly DraftBlock[]): BlockGroup[] {
  const bounds = new Map<number, [number, number]>()
  lines.forEach((line, index) => {
    const existing = bounds.get(line.segment)
    if (existing === undefined) bounds.set(line.segment, [index, index])
    else existing[1] = index
  })
  const groups: BlockGroup[] = []
  for (const block of blocks) {
    const firstLine = bounds.get(lines[block.first]!.segment)![0]
    const lastLine = bounds.get(lines[block.last]!.segment)![1]
    const previous = groups.at(-1)
    if (previous !== undefined && firstLine <= previous.lastLine) {
      previous.lastLine = Math.max(previous.lastLine, lastLine)
      previous.blocks.push(block)
    } else {
      groups.push({ firstLine, lastLine, blocks: [block] })
    }
  }
  return groups
}

/**
 * Render one group as a single fragment, preserving empty lines inside a
 * multi-block or padded span as explicit line-height gaps. Returns null when
 * any block in the group renders to nothing visible, so source-only constructs
 * (reference definitions, HTML comments) are never hidden behind a shared span.
 */
function renderGroup(group: BlockGroup, links: DraftBlocks['links']): DocumentFragment | null {
  const fragment = document.createDocumentFragment()
  const appendGaps = (count: number) => {
    for (let i = 0; i < count; i++) {
      const gap = document.createElement('div')
      gap.className = GAP_CLASS
      fragment.append(gap)
    }
  }
  let cursor = group.firstLine
  for (const block of group.blocks) {
    const content = renderBlock(block.token, links)
    if (content === null) return null
    appendGaps(block.first - cursor)
    fragment.append(content)
    cursor = block.last + 1
  }
  appendGaps(group.lastLine + 1 - cursor)
  return fragment
}

/** One rendered block, kept while a block with the same source stands in the draft. */
interface BlockView {
  element: HTMLElement
  /** The rendered height the source's first line is sized to; null until measured. */
  height: number | null
}

/** Where one rendered block sits in the source, as the generated rules select it. */
interface PlacedBlock {
  view: BlockView
  anchor: string
  /** The first source line, which keeps its box and carries the anchor. */
  first: string
  /** Spans of the block's later logical lines, kept in layout at zero size so editing still sees them. */
  hiddenItems: string[]
  /** The line breaks between the block's logical lines, taken out of the layout. */
  hiddenBreaks: string[]
}

interface CardState {
  id: number
  layer: HTMLElement
  /** The input whose size is watched for this card, while it stands in the card. */
  input: HTMLElement | null
  /** Per card: views by source and occurrence, replaced on every render of this card. */
  views: Map<string, BlockView>
  /** Only lexing depends on text alone. Selection and DOM segments still determine placement (D115). */
  draft?: DraftBlocks
  placed: PlacedBlock[]
  /** Whether the last read saw an active selection inside this card's input. */
  hadActive: boolean
}

/** What one frame read of a card, for its write. */
interface DraftRead {
  input: HTMLElement
  lines: DraftLine[]
  composing: boolean
  /** The host is holding the draft while it accepts a submission; keep the blocks that were showing. */
  sending: boolean
  /** The selected line range while the input has focus, or null. */
  active: [number, number] | null
  /** The input's own font, or null when an empty draft with no rendered blocks skipped the style read. */
  font: string | null
}

function isEmptyDraft(lines: readonly DraftLine[]) {
  return lines.length === 0 || (lines.length === 1 && lines[0]!.text === '')
}

/** Exclude inert or quiet chrome clones (such as the send-flight ghost card) from live draft rendering. */
function isLiveCard(card: HTMLElement) {
  return !card.inert && card.closest(`[${QUIET_ATTR}], [inert]`) === null
}

/** The input's scroll position before this frame's sheet write, when the composer scrolls. */
interface DraftScroll {
  element: HTMLElement
  top: number
  /** Whether the scroll position was within one line of the draft's end, so the reader was following its tail. */
  atEnd: boolean
}

function draftScroll(input: HTMLElement): DraftScroll | null {
  const scroller = input.closest(COMPOSER_SCROLL_SELECTOR)
  if (!(scroller instanceof HTMLElement)) return null
  const lineHeight = Number.parseFloat(getComputedStyle(input).lineHeight)
  const gap = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight
  return { element: scroller, top: scroller.scrollTop, atEnd: gap <= (Number.isFinite(lineHeight) ? lineHeight : 0) + 1 }
}

function readDraft(input: HTMLElement, hasPlaced: boolean): DraftRead {
  const lines = readDraftLines(input)
  let active: [number, number] | null = null
  const selection = document.getSelection()
  if (input.contains(document.activeElement) && selection !== null && selection.anchorNode !== null && selection.focusNode !== null) {
    const anchor = lineAt(input, lines, selection.anchorNode, selection.anchorOffset)
    const focus = lineAt(input, lines, selection.focusNode, selection.focusOffset)
    if (anchor !== null && focus !== null) active = [Math.min(anchor, focus), Math.max(anchor, focus)]
  }
  const empty = isEmptyDraft(lines)
  return {
    input,
    lines,
    composing: input.hasAttribute(COMPOSER_COMPOSING_ATTRIBUTE),
    sending: input.getAttribute(COMPOSER_PHASE_ATTRIBUTE) === COMPOSER_SENDING_PHASE,
    active,
    font: empty && !hasPlaced ? null : getComputedStyle(input).font,
  }
}

function childSelector(card: number, paragraph: number, position: number) {
  return `[${COMPOSER_LIVE_ATTR}="${card}"] ${COMPOSER_INPUT_SELECTOR} > :nth-child(${paragraph}) > :nth-child(${position})`
}

/** The rules for every card, from the blocks placed at the last render and the heights measured since. */
function sheetText(states: Iterable<CardState>) {
  const rules: string[] = []
  for (const state of states) {
    for (const block of state.placed) {
      const height = block.view.height === null ? '' : ` block-size: ${block.view.height}px;`
      // The first line keeps one box the size of the rendering, so the caret
      // and the click that reveal the source land on it.
      rules.push(`${block.first} { display: inline-block; inline-size: 100%;${height} vertical-align: top; overflow: hidden; color: transparent; anchor-name: ${block.anchor}; }`)
      rules.push(`${block.first}::spelling-error, ${block.first}::grammar-error { text-decoration-line: none; }`)
      // A hidden text span stays in the editing layout at zero size: display:none removes it from
      // the rendered tree, and a Backspace at a later caret position then deletes it along with
      // the line breaks before it. A hidden line break can leave the layout entirely.
      if (block.hiddenItems.length > 0) rules.push(`${block.hiddenItems.join(', ')} { display: inline-block; inline-size: 0; block-size: 0; overflow: hidden; color: transparent; }`)
      if (block.hiddenBreaks.length > 0) rules.push(`${block.hiddenBreaks.join(', ')} { display: none; }`)
    }
  }
  return rules.join('\n')
}

/** Render each composer card's draft in place. */
export function install() {
  let stopped = false
  let nextCard = 0
  /** Per interface: each card's state lives until that card leaves or this feature is torn down. */
  const states = new Map<HTMLElement, CardState>()
  /** Per interface: cards coalesced into the next frame, emptied by its write or by teardown. */
  const pending = new Set<HTMLElement>()
  /** Per interface: drafts read for the next frame (`null` when the card has no input), emptied by its write or by teardown. */
  const reads = new Map<HTMLElement, DraftRead | null>()
  /** Per interface: each rendered element's view, kept while the view stands in its card. */
  const viewsByElement = new Map<Element, BlockView>()
  let cancelFrame: (() => void) | null = null
  let cancelSheetFrame: (() => void) | null = null
  let sheet = ''

  // Plain generated text, read by no part vocabulary: the engine mounts it as it is.
  const stopSheet = mountStylesheet({ id: COMPOSER_LIVE_STYLE_ID, text: sheet, packageName: PACKAGE_NAME, pluginCss: COMPOSER_LIVE_PLUGIN_CSS })
  /**
   * Size each newly rendered block's source line in the sheet that exposes it.
   *
   * A block coming back from under the caret is newly rendered. Its view starts
   * without a height, and a sheet published before the ResizeObserver reported
   * one leaves the source line at its own single-line height: the input contracts
   * by every further line of the block, then grows back a frame later. The block
   * already carries its final width from the anchor rule, so the same write reads
   * its height and republishes the sheet, all before the frame can paint.
   */
  const measureNewViews = () => {
    let measured = false
    for (const state of states.values()) {
      for (const block of state.placed) {
        if (block.view.height !== null) continue
        const height = Math.ceil(block.view.element.getBoundingClientRect().height)
        if (height <= 0) continue
        block.view.height = height
        measured = true
      }
    }
    return measured
  }
  const writeSheet = () => {
    let next = sheetText(states.values())
    if (next !== sheet) {
      if (!rewriteStylesheet(COMPOSER_LIVE_STYLE_ID, sheet, next)) throw new Error('composer-markdown: the line sheet left the page')
      sheet = next
    }
    if (!measureNewViews()) return
    next = sheetText(states.values())
    if (!rewriteStylesheet(COMPOSER_LIVE_STYLE_ID, sheet, next)) throw new Error('composer-markdown: the line sheet left the page')
    sheet = next
  }
  const scheduleSheet = () => {
    if (stopped || cancelSheetFrame !== null) return
    cancelSheetFrame = requestFrame({
      write() {
        cancelSheetFrame = null
        writeSheet()
      },
    })
  }

  // Defer the sheet update to the frame write phase: writing inside a
  // ResizeObserver callback resizes the shallower input while inputSizes and
  // the caret also observe it, producing an undelivered-notification error.
  const sizes = observeSizeGroup(entries => {
    let changed = false
    for (const entry of entries) {
      const view = viewsByElement.get(entry.target)
      const box = entry.borderBoxSize[0]
      if (view === undefined || box === undefined) continue
      const height = box.blockSize > 0 ? Math.ceil(box.blockSize) : null
      if (view.height === height) continue
      view.height = height
      changed = true
    }
    if (changed) scheduleSheet()
  })

  // A field that changes size without an edit (a new font scale, a narrower
  // column) may have changed the font the layer copies.
  const inputSizes = observeSizeGroup(entries => {
    for (const entry of entries) {
      const card = entry.target.closest(COMPOSER_CARD_SELECTOR)
      if (card instanceof HTMLElement) schedule(card)
    }
  })

  const dropView = (view: BlockView) => {
    sizes.delete(view.element)
    viewsByElement.delete(view.element)
    view.element.remove()
  }

  const remove = (card: HTMLElement) => {
    const state = states.get(card)
    if (state === undefined) return
    for (const view of state.views.values()) dropView(view)
    state.layer.remove()
    if (state.input !== null) inputSizes.delete(state.input)
    card.removeAttribute(COMPOSER_LIVE_ATTR)
    states.delete(card)
  }

  const mount = (card: HTMLElement) => {
    const layer = document.createElement('div')
    layer.className = LAYER_CLASS
    layer.setAttribute('aria-hidden', 'true')
    layer.setAttribute(QUIET_ATTR, '')
    const state: CardState = { id: ++nextCard, layer, input: null, views: new Map(), placed: [], hadActive: false }
    states.set(card, state)
    card.setAttribute(COMPOSER_LIVE_ATTR, String(state.id))
    return state
  }

  const render = (card: HTMLElement, read: DraftRead): boolean => {
    const grow = read.input.parentElement
    if (!isLiveCard(card) || !cards.all().includes(card) || !card.contains(read.input) || grow === null) {
      const existed = states.has(card)
      remove(card)
      return existed
    }
    // A composition in flight keeps every block as it stands: moving the
    // input's layout under it would drop the letters not yet committed.
    if (read.composing) return false
    // Submitting makes the host editor read-only and takes its focus before
    // the accepted draft is cleared. Rendering every block on that blur would
    // put the rendered draft on screen for the gap before the flight starts.
    if (read.sending) return false
    const existing = states.get(card)
    if (isEmptyDraft(read.lines) && (existing === undefined || (existing.placed.length === 0 && existing.views.size === 0))) {
      if (existing !== undefined) {
        delete existing.draft
        existing.hadActive = read.active !== null
        if (existing.input !== read.input) {
          if (existing.input !== null) inputSizes.delete(existing.input)
          existing.input = read.input
          inputSizes.add(read.input)
        }
      }
      return false
    }
    const state = existing ?? mount(card)
    state.hadActive = read.active !== null
    if (state.layer.parentElement !== grow || grow.lastElementChild !== state.layer) grow.append(state.layer)
    if (state.input !== read.input) {
      if (state.input !== null) inputSizes.delete(state.input)
      state.input = read.input
      inputSizes.add(read.input)
    }
    if (read.font !== null && state.layer.style.font !== read.font) state.layer.style.font = read.font

    const { lines } = read
    const draft = splitBlocks(lines.map(line => line.text), state.draft)
    const groups = groupBlocks(lines, draft.blocks)
    const reuseViews = draft.linksKey === state.draft?.linksKey
    const views = new Map<string, BlockView>()
    const placed: PlacedBlock[] = []
    const seen = new Map<string, number>()
    for (const group of groups) {
      const segments: DraftLine[] = []
      for (let i = group.firstLine; i <= group.lastLine; i++) {
        const line = lines[i]!
        if (segments.at(-1)?.segment !== line.segment) segments.push(line)
      }
      const head = segments[0]
      if (head === undefined || head.items.length !== 1 || !segments.every(line => line.plain)) continue
      if (read.active !== null && read.active[0] <= group.lastLine && read.active[1] >= group.firstLine) continue
      const raw = lines.slice(group.firstLine, group.lastLine + 1).map(line => line.text).join('\n')
      const occurrence = seen.get(raw) ?? 0
      seen.set(raw, occurrence + 1)
      const key = occurrence + '\u0000' + raw
      let view = reuseViews ? state.views.get(key) : undefined
      if (view !== undefined) {
        state.views.delete(key)
      } else {
        const content = renderGroup(group, draft.links)
        if (content === null) continue
        const element = document.createElement('div')
        element.className = BLOCK_CLASS
        element.append(content)
        view = { element, height: null }
        viewsByElement.set(element, view)
        sizes.add(element)
      }
      views.set(key, view)
      const anchor = `--dsh-claude-live-${state.id}-${placed.length}`
      view.element.style.setProperty('position-anchor', anchor)
      const hiddenItems: string[] = []
      const hiddenBreaks: string[] = []
      segments.forEach((line, index) => {
        if (index > 0) for (const item of line.items) hiddenItems.push(childSelector(state.id, line.paragraph, item))
        if (index < segments.length - 1 && line.terminator !== null) hiddenBreaks.push(childSelector(state.id, line.paragraph, line.terminator))
      })
      placed.push({ view, anchor, first: childSelector(state.id, head.paragraph, head.items[0]!), hiddenItems, hiddenBreaks })
    }
    const hadPlaced = state.placed.length > 0
    for (const view of state.views.values()) dropView(view)
    state.views = views
    state.draft = draft
    state.placed = placed
    const order = placed.map(block => block.view.element)
    if (order.some((element, index) => state.layer.children[index] !== element) || state.layer.children.length !== order.length) state.layer.replaceChildren(...order)
    return hadPlaced || placed.length > 0
  }

  const schedule = (card: HTMLElement) => {
    if (stopped) return
    pending.add(card)
    if (cancelFrame !== null) return
    cancelFrame = requestFrame({
      read() {
        for (const card of pending) {
          const input = findComposerInput(card)
          const state = states.get(card)
          const hasPlaced = state !== undefined && (state.placed.length > 0 || state.views.size > 0)
          reads.set(card, input === null ? null : readDraft(input, hasPlaced))
        }
      },
      write() {
        cancelFrame = null
        const batch = [...pending]
        pending.clear()
        const deferred: HTMLElement[] = []
        const scrolls: DraftScroll[] = []
        let sheetDirty = false
        for (const card of batch) {
          if (!reads.has(card)) {
            // Card was queued after this frame's read phase; measure it in the next frame.
            deferred.push(card)
            continue
          }
          const read = reads.get(card)!
          if (read === null) {
            if (states.has(card)) {
              remove(card)
              sheetDirty = true
            }
          } else {
            const scroll = draftScroll(read.input)
            if (scroll !== null) scrolls.push(scroll)
            if (render(card, read)) sheetDirty = true
          }
        }
        reads.clear()
        if (sheetDirty) {
          writeSheet()
          // A generated rule resizes the source before the rendered view is measured, and the browser clamps scrollTop while that shorter layout exists. Restore the position the reader had; a reader following the draft's end stays there.
          for (const scroll of scrolls) {
            if (!scroll.element.isConnected) continue
            scroll.element.scrollTop = scroll.atEnd ? scroll.element.scrollHeight : scroll.top
          }
        }
        for (const card of deferred) schedule(card)
      },
    })
  }

  const cardWatchStops = new WeakMap<HTMLElement, () => void>()
  let watchedCards: HTMLElement[] = []
  const syncCardWatches = () => {
    const current = cards.all().filter(isLiveCard)
    const nextWatched: HTMLElement[] = []
    for (const card of watchedCards) {
      if (current.includes(card) && card.isConnected) {
        nextWatched.push(card)
        continue
      }
      cardWatchStops.get(card)?.()
      cardWatchStops.delete(card)
    }
    for (const card of current) {
      if (cardWatchStops.has(card)) continue
      const stop = subscribeMutations(card, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: [COMPOSER_PHASE_ATTRIBUTE], skipQuiet: true }, records => {
        for (const record of records) {
          const target = record.target instanceof Element ? record.target : record.target.parentElement
          if (target === null || target.closest(LAYER_SELECTOR) !== null) continue
          schedule(card)
          return
        }
      })
      cardWatchStops.set(card, stop)
      nextWatched.push(card)
    }
    watchedCards = nextWatched
  }

  const scheduleAll = () => {
    syncCardWatches()
    for (const card of watchedCards) schedule(card)
    for (const card of states.keys()) schedule(card)
  }

  const cards = observeComposerCards(scheduleAll)
  const onEdit = (event: Event) => {
    if (!(event.target instanceof Element)) return
    const card = event.target.closest(COMPOSER_INPUT_SELECTOR)?.closest(COMPOSER_CARD_SELECTOR)
    if (card instanceof HTMLElement && isLiveCard(card)) schedule(card)
  }
  // The caret moving between blocks and focus leaving the input change which
  // blocks show their source without any edit to the draft; selections outside
  // every composer card never wake a frame.
  const onSelectionChange = () => {
    const activeEl = document.activeElement
    const focusedCard = activeEl instanceof Element ? activeEl.closest(COMPOSER_CARD_SELECTOR) : null
    if (focusedCard instanceof HTMLElement && isLiveCard(focusedCard)) schedule(focusedCard)
    for (const [card, state] of states) {
      if (card !== focusedCard && state.hadActive) schedule(card)
    }
  }
  document.addEventListener('selectionchange', onSelectionChange)
  document.addEventListener('focusin', onEdit, true)
  document.addEventListener('focusout', onEdit, true)
  document.addEventListener('input', onEdit, true)
  document.addEventListener('compositionend', onEdit, true)
  scheduleAll()

  return () => {
    stopped = true
    if (cancelFrame !== null) cancelFrame()
    if (cancelSheetFrame !== null) cancelSheetFrame()
    for (const card of watchedCards) {
      cardWatchStops.get(card)?.()
      cardWatchStops.delete(card)
    }
    watchedCards = []
    cards.release()
    document.removeEventListener('selectionchange', onSelectionChange)
    document.removeEventListener('focusin', onEdit, true)
    document.removeEventListener('focusout', onEdit, true)
    document.removeEventListener('input', onEdit, true)
    document.removeEventListener('compositionend', onEdit, true)
    for (const card of [...states.keys()]) remove(card)
    sizes.stop()
    inputSizes.stop()
    stopSheet()
    pending.clear()
    reads.clear()
  }
}
