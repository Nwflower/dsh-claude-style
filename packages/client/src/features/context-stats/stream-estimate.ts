import { CHAT_CALL_ID_ATTRIBUTE, CHAT_CALL_SELECTOR, CHAT_CALL_TOOL_ATTRIBUTE, CHAT_CALL_TOOL_SELECTOR, CONVERSATION_SCROLL_SELECTOR, CURRENT_SUBCALL_SELECTOR, PROGRAM_CALL_ATTRIBUTE, PROGRAM_CALL_SELECTOR, STREAMING_SELECTOR } from '@dsh-claude-style/contracts/dom'
import { textTokens } from '@dsh-claude-style/contracts/tokens'
import { addedGroupsOf, batchAdditions, forEachAddedMatch, subscribeMutations } from '@dsh-claude-style/engine/bus'
import type { BatchAdditions } from '@dsh-claude-style/engine/bus'
import { findConversationScroller } from '@dsh-claude-style/engine/host'
import { callTokens } from './call-tokens'
import { estimateScale, recordSettlement, STREAM_UNDERESTIMATE } from './estimate-scale'

/**
 * The tokens a streaming answer has added so far, as an estimate.
 *
 * The host settles its usage a step at a time (`tokenUsage` moves on
 * `assistant/message`), so the written-back figure would stand still through the
 * answer and jump once the step ends. Pricing the text the streaming containers
 * have grown by lets it move, and the settlement replaces the estimate with the
 * provider's own number.
 *
 * The page's text is thinner than what the provider bills: a tool call's
 * arguments are not on the page at all, and the renderer drops the markers it
 * parses. Each call row therefore counts its tool's own price beside the text
 * (@dsh-claude-style/contracts/tokens, call-tokens.ts), read off the structure
 * bus rather than per frame. Both prices were fitted to one provider's tokenizer, so each model's
 * settlements carry a multiplier between 0.9 and 1.1 that the figure is written
 * at; the grown tokens stay unscaled, so a settlement compares the fitted
 * estimate with the host's number (estimate-scale.ts).
 */
/**
 * How old the last reading may be before the streamed text is read again: a full
 * reading walks every streaming container's text, and the figure is a meter, not
 * a ticker. The first reading, a settlement and a session switch stay
 * immediate.
 */
const SCAN_MS = 800

/**
 * The estimate's reader. A batch is heard as the page's changes settle, so the
 * page it meets is not the page it leaves: every row's column is asked at the
 * reading, after the batch has been handed on.
 *
 * @returns { settle, tokens, watch, reset, stop }, where `watch` puts the
 *   structure bus behind the call rows, `reset` is a session switch and `stop`
 *   takes the bus away with the rest of the teardown.
 */
export function createStreamEstimate(onChange: () => void) {
  /** The settled output total the estimate rides on, or null before the first reading. */
  let settled: number | null = null
  /** The tokens the streamed text has grown by since that settlement. */
  let grown = 0
  /** When the page was last read; zero, so the first reading is always due. */
  let readAt = 0
  /** The frame clock the estimate's readings run on; zero before the first reading. */
  let clock = 0
  /** The streaming containers seen, with the tokens their text stood at. */
  const seen = new Map<Element, number>()
  /** The streaming container the page has held since the settlement, or null. */
  let streamingSeen: Element | null = null
  /** The host's call identities this session has accounted for, so none of them counts twice. */
  const holds = new Set<string>()
  /** Whether the next reading takes the rows already on the page as history (a session switch). */
  let rebase = false
  /** The call rows this reading has to count. */
  let batchRows: Element[] = []
  /** How many structure batches have come, so a reading knows when to look again. */
  let batches = 0
  let readBatches = 0
  /** The structure bus, and the token that marks the batches gathered under it. */
  let watching: (() => void) | null = null
  let watchingToken = 0
  /**
   * The ratios each model's settlements have shown, and the multiplier they put
   * the estimate at. The learning outlives a session switch: it is a fact about
   * the route's tokenizer, not about the conversation on screen.
   */
  const ratios = new Map<string, readonly number[]>()
  const scales = new Map<string, number>()

  /** The multiplier this model's estimate is written at (estimate-scale.ts). */
  function scaleOf(model: string | null) {
    return scales.get(model ?? '') ?? 1
  }

  /** Learn from one settlement: the model's ratio list, and the multiplier it writes. */
  function learn(model: string | null, estimated: number, settled: number) {
    const key = model ?? ''
    const previous = ratios.get(key) ?? []
    const samples = recordSettlement(previous, estimated, settled)
    if (samples === previous) return
    ratios.set(key, samples)
    scales.set(key, estimateScale(samples))
  }

  /** The conversation column a node stands in, or null when it stands in none. */
  function conversationOf(node: Element | null): Element | null {
    if (node === null || node.parentElement === null) return null
    return node.parentElement.closest(CONVERSATION_SCROLL_SELECTOR)
  }

  /** The host's stable identity for a call row: a view switch mounts a new node and keeps this value. */
  function callIdentity(row: Element) {
    return row.getAttribute(CHAT_CALL_ID_ATTRIBUTE) ?? ''
  }

  /**
   * Take the call rows already on the page as history after a session switch.
   * The host mounts the new session's settled calls in one batch, and their
   * output is in `settled`; counting their prices would add that output again.
   * A reading with no row yet leaves nothing to hold, so later rows stay new work.
   */
  function takeHistory() {
    const scroller = findConversationScroller()
    if (scroller === null) {
      rebase = false
      return
    }
    const rows = scroller.querySelectorAll(CHAT_CALL_SELECTOR)
    if (rows.length === 0) {
      rebase = false
      return
    }
    for (const row of rows) holds.add(callIdentity(row))
    rebase = false
  }

  /** Note the streaming container the current scan found, if the settlement has met none yet. */
  function markStreaming(containers: readonly Element[]) {
    if (streamingSeen !== null) return
    for (let i = 0; i < containers.length; i += 1) {
      if (!containers[i].matches(CONVERSATION_SCROLL_SELECTOR)) {
        streamingSeen = containers[i]
        return
      }
    }
  }

  function markStreamingBatch(summary: BatchAdditions) {
    if (streamingSeen !== null || summary.topAdded.length === 0) return
    const { wholeParents, remaining } = addedGroupsOf(summary)
    for (let i = 0; i < wholeParents.length; i += 1) {
      const parent = wholeParents[i]
      if (!parent.isConnected) continue
      const found = parent.querySelector(STREAMING_SELECTOR)
      if (found === null) continue
      const scrollHost = found.closest(CONVERSATION_SCROLL_SELECTOR)
      if (scrollHost === null || !summary.addedAt.has(scrollHost)) {
        streamingSeen = found
        return
      }
      for (const candidate of parent.querySelectorAll(STREAMING_SELECTOR)) {
        const host = candidate.closest(CONVERSATION_SCROLL_SELECTOR)
        if (host === null || !summary.addedAt.has(host)) {
          streamingSeen = candidate
          return
        }
      }
    }
    for (let i = 0; i < remaining.length; i += 1) {
      const node = remaining[i]
      if (node.matches(CONVERSATION_SCROLL_SELECTOR)) continue
      const found = node.matches(STREAMING_SELECTOR)
        ? node
        : node.childElementCount > 0 ? node.querySelector(STREAMING_SELECTOR) : null
      if (found !== null) {
        streamingSeen = found
        return
      }
    }
  }

  function noteStructure(summary: BatchAdditions) {
    forEachAddedMatch(summary, CHAT_CALL_SELECTOR, row => batchRows.push(row))
  }

  /** The tokens one container's text is worth, its runs read across the nodes. */
  function countText(container: Element) {
    const texts: string[] = []
    const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT)
    for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) texts.push((node as Text).data)
    return textTokens(texts)
  }

  /**
   * The estimate right now, reading the page again when the last reading is old
   * enough. Between the due ones it answers the structure batches alone: asking
   * costs the streaming mark and the nodes a batch brought, while a full reading
   * walks every container's text. The figure is written at the multiplier the
   * model's settlements have earned; the grown tokens stay unscaled.
   *
   * @param model - the model answering, or null while the page names none.
   * @param now - the frame's time, so the interval rides the pipeline's clock.
   */
  function tokens(model: string | null, now = performance.now()) {
    if (rebase) takeHistory()
    // The learned multiplier calibrates the route's tokenizer; STREAM_UNDERESTIMATE is
    // the separate intentional under-estimate for natural growth (D103). The settlement
    // ratio learns from the unfactored estimate, so this factor stays out of calibration.
    const scale = scaleOf(model) * STREAM_UNDERESTIMATE
    if (clock === 0) clock = now
    // A reading between the due ones answers the structure batches alone, and
    // only when one brought a call row; a batch of streamed text leaves nothing.
    if (now - readAt < SCAN_MS) {
      if (readBatches === batches) return grown * scale
      if (batchRows.length === 0) {
        readBatches = batches
        return grown * scale
      }
      return readCalls(findConversationScroller()) * scale
    }
    readAt = now
    const scroller = findConversationScroller()
    const containers = [...(scroller ?? document.body).querySelectorAll(STREAMING_SELECTOR)]
    markStreaming(containers)
    const live = new Set<Element>()
    for (const container of containers) {
      // A reasoning body inside the answer's own streaming markdown is counted
      // with the outer container alone.
      const parent = container.parentElement
      if (parent !== null && parent.closest(STREAMING_SELECTOR) !== null) continue
      live.add(container)
      const counts = countText(container)
      // A container seen for the first time is a baseline: text already on the
      // page belongs to a settlement, and counting it again would double the figure.
      const before = seen.get(container)
      if (before !== undefined) grown += Math.max(0, counts - before)
      seen.set(container, counts)
    }
    for (const container of seen.keys()) if (!live.has(container)) seen.delete(container)
    return readCalls(scroller) * scale
  }

  /**
   * The tool a call row runs, or null while the page has not named it: a row met
   * before the host's tool view is mounted is priced as an unknown call. A folded
   * program call (`run_code` / `cua_run_code`) names itself on `[data-program-call]`
   * while its nested source view is unmounted, and any `[data-current-subcall]`
   * preview beside it belongs to a child call rather than this row.
   */
  function toolOf(row: Element) {
    const program = row.querySelector(PROGRAM_CALL_SELECTOR)
    if (program !== null && program.closest(CHAT_CALL_SELECTOR) === row) {
      return program.getAttribute(PROGRAM_CALL_ATTRIBUTE)
    }
    for (const view of row.querySelectorAll(CHAT_CALL_TOOL_SELECTOR)) {
      if (view.closest(CURRENT_SUBCALL_SELECTOR) !== null) continue
      if (view.closest(CHAT_CALL_SELECTOR) === row) return view.getAttribute(CHAT_CALL_TOOL_ATTRIBUTE)
    }
    return null
  }

  /**
   * Count the call rows the structure batches brought since the last reading.
   *
   * A step that streams no text (a call inside a call) has no streaming
   * container, so its rows count as they arrive; a step that streams text owns
   * everything the batch brings in that step. A row already accounted for stays
   * so by the host's call identity: a re-render or a view switch that mounts a new
   * node for it is the same call. Each row counts
   * its tool's own price (call-tokens.ts): a step that only calls a tool has no
   * text to price, and a mean over every tool would price a `read` like a
   * `write`. Before this session's first settlement the page's rows are history:
   * they are held without counting.
   *
   * @param scroller - the conversation column, or null outside one.
   */
  function readCalls(scroller: Element | null) {
    if (readBatches === batches) return grown
    readBatches = batches
    const streaming = streamingSeen !== null
    const rows = batchRows.splice(0)
    for (let index = 0; index < rows.length; index += 1) {
      const row = rows[index]
      const key = callIdentity(row)
      if (!row.isConnected || holds.has(key)) continue
      const price = callTokens(toolOf(row))
      if (streaming) {
        // The step that streams owns the rows its column has just taken in.
        if (conversationOf(row) !== scroller) continue
        grown += price
        holds.add(key)
      } else {
        holds.add(key)
        if (settled !== null) grown += price
      }
    }
    return grown
  }

  function forget() {
    settled = null
    grown = 0
    clock = 0
    readAt = 0
    seen.clear()
    streamingSeen = null
    holds.clear()
    batchRows = []
    readBatches = batches
  }

  return {
    /**
     * Take the settled output total. A new one is a step's settlement: the
     * estimate starts over, and the next reading re-baselines the containers still
     * streaming, so text the settled number already covers is not counted again.
     * A settlement also makes the next reading due, and its difference from `grown`
     * is one ratio for the model's multiplier (estimate-scale.ts). A total that
     * fell, and the first after the page opened, are no reading.
     *
     * @param outputTokens - the session's settled output total.
     * @param model - the model that answered the step, or null while the page
     *   names none.
     */
    settle(outputTokens: number, model: string | null) {
      if (settled === outputTokens) return
      if (settled !== null && outputTokens > settled) learn(model, grown, outputTokens - settled)
      settled = outputTokens
      readAt = clock
      grown = 0
      seen.clear()
      streamingSeen = null
      // What arrived before this settlement is the settled step's: the batch
      // still waiting for a reading is dropped with it.
      batchRows = []
    },
    /** The estimate, reading the page again if the last reading is old enough. */
    tokens,
    /**
     * Watch the structure: the call rows, and the streaming container that marks
     * the step now running. It subscribes before any other subscriber, so a record
     * reaching here first finds the page as the change left it.
     */
    watch() {
      watching?.()
      watchingToken += 1
      const token = watchingToken
      watching = subscribeMutations(document.body, { childList: true, characterData: true, subtree: true }, (records) => {
        if (token !== watchingToken) return
        const scroller = findConversationScroller()
        if (scroller === null) return
        let relevant = false
        for (let i = 0; i < records.length; i += 1) {
          const record = records[i]
          if (record.target === scroller || scroller.contains(record.target)) {
            relevant = true
            break
          }
          const addedNodes = record.addedNodes
          for (let j = 0; j < addedNodes.length; j += 1) {
            const node = addedNodes[j]
            if (node === scroller || scroller.contains(node)) {
              relevant = true
              break
            }
          }
          if (relevant) break
        }
        // A caret, mascot or settings edit outside this conversation has no
        // reading to wake. Streaming work coalesces into one numbers frame.
        if (!relevant) return
        onChange()
        batches += 1
        const summary = batchAdditions(records)
        markStreamingBatch(summary)
        noteStructure(summary)
      })
    },
    /** Forget the estimate, every container and every row, and take the new session's rows as history. */
    reset() {
      forget()
      rebase = true
    },
    /** Forget the estimate and let the bus go (the teardown). */
    stop() {
      watching?.()
      watching = null
      watchingToken += 1
      forget()
      rebase = false
    },
  }
}
