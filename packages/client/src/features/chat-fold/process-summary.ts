import { QUIET_ATTR } from '../../constants'
import { batchAdditions, observeSizeGroup, subscribeMutations } from '@dsh-claude-style/engine/bus'
import { requestFrame } from '@dsh-claude-style/engine/frame'
import { copy } from './copy'
import type { CopyKey } from './copy'
import { collectFoldRows } from './fold-scheduler'
import { motionReduced } from '../../core/prefs'
import { buildElement, rendered } from '@dsh-claude-style/engine/dom'
import { motionMs } from '../../shared/motion'
import { pageZoomFactor } from '../../shared/page-zoom'
import { SWEEP_BAND_CLASS, buildSweepBand } from '../../shared/sweep-band'
import { ASSISTANT_STEP_KIND, CHAT_GROUP_PART_ATTRIBUTE, CHAT_GROUP_PART_REASONING, FLOW_KIND_ATTRIBUTE, PROCESS_ACTIVITY_SELECTOR, PROCESS_CONTENT_SELECTOR, PROCESS_GROUP_SELECTOR, PROCESS_HEADER_LABEL_SELECTOR, SHIMMER_ATTRIBUTE, SHIMMER_SELECTOR, TOOL_CALL_KIND } from '@dsh-claude-style/contracts/dom'

/* The visible summary is aria-hidden and quiet; the header carries the full sentence as its
   accessible name. Narrow headers use compact figures. */

/** The four figures, in the order the summary reads them. */
export type ProcessFigure = 'thinking' | 'output' | 'tool' | 'record'
export type ProcessCounts = Record<ProcessFigure, number>
/** The two wordings: the sentence, and the compact one a narrow header falls back to. */
export type SummaryForm = 'full' | 'compact'

const FIGURES: readonly ProcessFigure[] = ['thinking', 'output', 'tool', 'record']

type CopyText = CopyKey

/** English singular/plural keys mirror the host's message.turnProcess dictionaries. */
const FIGURE_COPY: Record<ProcessFigure, { full: { one: CopyText, other: CopyText }, compact: CopyText }> = {
  thinking: {
    full: {
      one: 'processSummaryFullThoughtOne',
      other: 'processSummaryFullThoughtOther',
    },
    compact: 'processSummaryThinking',
  },
  output: {
    full: {
      one: 'processSummaryFullOutputOne',
      other: 'processSummaryFullOutputOther',
    },
    compact: 'processSummaryOutput',
  },
  tool: {
    full: {
      one: 'processSummaryFullToolOne',
      other: 'processSummaryFullToolOther',
    },
    compact: 'processSummaryTool',
  },
  record: {
    full: {
      one: 'processSummaryFullRecordOne',
      other: 'processSummaryFullRecordOther',
    },
    compact: 'processSummaryRecord',
  },
}

/** The sentence's separator; the compact figures keep the host's own (message.turnProcess.separator). */
const FULL_SEPARATOR = () => copy('processSummaryFullSeparator')
const COMPACT_SEPARATOR = ' · '
/** On a group root while its header shows the summary; the stylesheet hides the host's words under it. */
export const PROCESS_SUMMARY_ATTR = 'data-dsh-claude-summary'
/** On host header copy the summary stands in for; the stylesheet hides every marked element. */
export const PROCESS_SUMMARY_REPLACED_ATTR = 'data-dsh-claude-summary-replaced'
/** On the summary while the group's section still runs, which is while its band stands (syncBand). */
export const PROCESS_SUMMARY_RUNNING_ATTR = 'data-dsh-claude-summary-running'
/** On the summary: the wording it stands in. */
export const PROCESS_SUMMARY_FORM_ATTR = 'data-dsh-claude-summary-form'
/** On a rolling digit: `enter` rises into place, `exit` leaves upward, `settled` stands. */
const ROLL_ATTR = 'data-dsh-claude-roll'
/** How long a digit takes to roll, as the stylesheet's animations run it (D9). */
const ROLL_MS = motionMs('--dsh-claude-duration-roll')
export const PROCESS_SUMMARY_CLASS = 'dsh-claude-process-summary'
/** The hidden span holding the sentence, whose natural width tells whether the header has room for it. */
const FIT_CLASS = 'dsh-claude-process-summary-fit'
/** On the band's copy of the figures, which lays them out the way the summary does (fold.css). */
const GLYPHS_CLASS = 'dsh-claude-process-summary-glyphs'

/** Count direct body rows only; calls nested inside a tool row are not separate group items. */
export function countProcessItems(content: Element): ProcessCounts {
  const counts: ProcessCounts = { thinking: 0, output: 0, tool: 0, record: 0 }
  for (const row of content.children) {
    const kind = row.getAttribute(FLOW_KIND_ATTRIBUTE)
    if (kind === null) continue
    if (kind === ASSISTANT_STEP_KIND) {
      if (row.getAttribute(CHAT_GROUP_PART_ATTRIBUTE) === CHAT_GROUP_PART_REASONING) counts.thinking += 1
      else counts.output += 1
    } else if (kind === TOOL_CALL_KIND) counts.tool += 1
    else counts.record += 1
  }
  return counts
}

export function figureWords(figure: ProcessFigure, form: SummaryForm, count: number) {
  const words = FIGURE_COPY[figure]
  if (form === 'compact') return copy(words.compact)
  return copy(count === 1 ? words.full.one : words.full.other)
}

export function summarySeparator(form: SummaryForm) {
  return form === 'full' ? FULL_SEPARATOR() : COMPACT_SEPARATOR
}

/**
 * Which wording fits: the sentence while its natural width is within what the
 * header has for it, the compact figures otherwise.
 */
export function summaryForm(naturalWidth: number, availableWidth: number): SummaryForm {
  return naturalWidth <= availableWidth ? 'full' : 'compact'
}

export interface SummaryPart {
  figure: ProcessFigure
  before: string
  count: number
  after: string
}

/** The figures a group shows, the empty ones left out; none for a group with nothing counted. */
export function summaryParts(counts: ProcessCounts, form: SummaryForm): SummaryPart[] {
  const parts: SummaryPart[] = []
  for (const figure of FIGURES) {
    if (counts[figure] === 0) continue
    const template = figureWords(figure, form, counts[figure])
    const at = template.indexOf('{count}')
    parts.push(at < 0
      ? { figure, before: template, count: counts[figure], after: '' }
      : { figure, before: template.slice(0, at), count: counts[figure], after: template.slice(at + '{count}'.length) })
  }
  return parts
}

export function summaryText(parts: readonly SummaryPart[], form: SummaryForm) {
  const separator = summarySeparator(form)
  let text = ''
  parts.forEach((part, at) => {
    text += `${at === 0 ? '' : separator}${part.before}${part.count}${part.after}`
  })
  return text
}

/** What one group says: the figures in both wordings, and the sentence for the name. */
interface SummaryReading {
  full: SummaryPart[]
  compact: SummaryPart[]
  name: string
}


function directChildByClass(parent: Element, className: string): HTMLElement | null {
  for (let child = parent.firstElementChild; child !== null; child = child.nextElementSibling) {
    if (child.classList.contains(className)) return child as HTMLElement
  }
  return null
}

export function createProcessSummary() {
  /** Each summarised header: the name written there, and the summary element it carries. */
  const named = new Map<HTMLElement, { name: string, summary: HTMLElement }>()
  const summaryWidths = new WeakMap<HTMLElement, number>()
  const renderedStates = new WeakMap<HTMLElement, { epoch: number, name: string, form: SummaryForm, running: boolean, children: number }>()
  let readings = new WeakMap<Element, SummaryReading | null>()
  /** The digits still leaving, so a teardown or a quick second change can finish them. */
  const leaving = new Map<HTMLElement, number>()
  const pending = new Set<Element>()
  let queued = false
  /** Set by the teardown: nothing more is queued, and the frame in flight is cancelled. */
  let stopped = false
  /** Cancels the frame the pending groups wait on. */
  let cancelFrame: (() => void) | null = null

  /** Cache natural widths by wording and font face to avoid repeated layout (D9). */
  const fitWidths = new Map<string, number>()
  /** Bound cached count-specific wordings; clearing only forces fresh measurements. */
  const FIT_WIDTH_LIMIT = 512
  /** Cache font signatures until fonts load or zoom changes to avoid recalculation per group. */
  const faceSignatures = new WeakMap<HTMLElement, { epoch: number, signature: string }>()
  /** Moves when a face arrives, so every kept signature is read again. */
  let faceEpoch = 0
  let copyEpoch = 0
  /** What each running summary's band copy says, so a pass that changes nothing writes nothing. */
  const bandSentences = new WeakMap<HTMLElement, string>()
  /**
   * Headers a pass left unmeasured because the page does not render them: a
   * folded turn's, or one in a row content-visibility skips. A style or layout
   * read inside such a subtree lays that subtree out on its own, every time it
   * is read, and a folded transcript holds dozens of them. Their size observer
   * hears them show and measures them in that report, before the frame paints.
   * Per row: a header leaves when it is measured, released, or found detached.
   */
  const unseen = new Set<HTMLElement>()
  const summarySizeGroup = observeSizeGroup(entries => {
    for (const entry of entries) {
      const target = entry.target
      if (!(target instanceof HTMLElement)) continue
      const size = entry.borderBoxSize
      const inline = size !== undefined && size.length > 0 ? size[0].inlineSize : entry.contentRect.width
      const previous = summaryWidths.get(target)
      summaryWidths.set(target, inline)
      if (previous === undefined || Math.abs(inline - previous) < 0.5) continue
      const group = target.closest(PROCESS_GROUP_SELECTOR)
      if (group !== null) queue(group)
    }
  })
  const unseenSizeGroup = observeSizeGroup(entries => {
    const shown: Element[] = []
    for (const entry of entries) {
      const header = entry.target as HTMLElement
      if (!unseen.has(header) || !rendered(header)) continue
      const group = header.closest(PROCESS_GROUP_SELECTOR)
      if (group !== null) shown.push(group)
    }
    if (shown.length === 0) return
    // The report comes once the frame has laid the header out: measured and
    // written here, the summary is drawn with the frame that shows it.
    const pass = createPass()
    readForms(shown, pass)
    for (const candidate of writeForms(pass)) queue(candidate)
  })

  function setCount(roll: HTMLElement, count: number) {
    const text = String(count)
    let current: HTMLElement | null = null
    for (let child = roll.firstElementChild; child !== null; child = child.nextElementSibling) {
      const state = child.getAttribute(ROLL_ATTR)
      if (state !== null && state !== 'exit') {
        current = child as HTMLElement
        break
      }
    }
    if (current !== null && current.textContent === text) return
    const sizer = roll.firstElementChild as HTMLElement
    sizer.textContent = text
    const animate = current !== null && !motionReduced()
    if (current !== null) {
      if (animate) {
        current.setAttribute(ROLL_ATTR, 'exit')
        leaving.set(current, window.setTimeout(() => {
          leaving.delete(current)
          current.remove()
        }, ROLL_MS))
      } else current.remove()
    }
    const digit = buildElement('span', 'dsh-claude-process-summary-digit', text)
    digit.setAttribute(ROLL_ATTR, animate ? 'enter' : 'settled')
    roll.appendChild(digit)
  }

  function summaryOf(header: HTMLElement, initialFit?: string) {
    const existing = directChildByClass(header, PROCESS_SUMMARY_CLASS)
    if (existing !== null) {
      if (directChildByClass(existing, FIT_CLASS) === null) existing.prepend(buildElement('span', FIT_CLASS, initialFit))
      return existing
    }
    const summary = buildElement('span', PROCESS_SUMMARY_CLASS)
    summary.setAttribute(QUIET_ATTR, '')
    summary.setAttribute('aria-hidden', 'true')
    summary.appendChild(buildElement('span', FIT_CLASS, initialFit))
    header.appendChild(summary)
    return summary
  }

  /** The hidden span holding the sentence, laid out without taking room. */
  function fitOf(summary: HTMLElement) {
    return directChildByClass(summary, FIT_CLASS) ?? summary.firstElementChild as HTMLElement
  }

  /** Measure against the containing block: the content-sized header would otherwise validate its current wording. */
  function availableWidth(header: HTMLElement, summary: HTMLElement, zoom: number, parentLimits: WeakMap<HTMLElement, number>) {
    const style = getComputedStyle(header)
    const parent = header.parentElement
    let limit: number
    if (parent === null) {
      limit = header.clientWidth
    } else {
      const cached = parentLimits.get(parent)
      if (cached !== undefined) {
        limit = cached
      } else {
        const parentStyle = getComputedStyle(parent)
        limit = parent.clientWidth - (parseFloat(parentStyle.paddingLeft) || 0) - (parseFloat(parentStyle.paddingRight) || 0)
        parentLimits.set(parent, limit)
      }
    }
    const gap = parseFloat(style.columnGap) || 0
    let room = limit
      - (parseFloat(style.paddingLeft) || 0) - (parseFloat(style.paddingRight) || 0)
      - (parseFloat(style.borderLeftWidth) || 0) - (parseFloat(style.borderRightWidth) || 0)
    for (const child of header.children) {
      if (child === summary) continue
      // The child's box in the pixels the styles around it are given in
      // (shared/page-zoom.ts).
      const width = child.getBoundingClientRect().width / zoom
      if (width > 0) room -= width + gap
    }
    return Math.max(0, room)
  }

  /** Font signature completes the width cache key and is cached per faceEpoch. */
  function faceSignature(fit: HTMLElement): string {
    const kept = faceSignatures.get(fit)
    if (kept !== undefined && kept.epoch === faceEpoch) return kept.signature
    const style = getComputedStyle(fit)
    const signature = `${style.fontSize}\u0000${style.fontFamily}\u0000${style.fontWeight}\u0000${style.letterSpacing}`
    faceSignatures.set(fit, { epoch: faceEpoch, signature })
    return signature
  }

  /** The key one sentence's measured width is kept under, for the face it is set in. */
  function fitKey(fit: HTMLElement, sentence: string) {
    return `${sentence}\u0000${faceSignature(fit)}`
  }

  /** Reuse measurements for repeated sentences under the same font face. */
  function fitWidthOf(fit: HTMLElement, sentence: string, key: string, zoom: number): number {
    const known = fitWidths.get(key)
    if (known !== undefined) return known
    if (fit.textContent !== sentence) fit.textContent = sentence
    const width = fit.getBoundingClientRect().width / zoom
    if (fitWidths.size >= FIT_WIDTH_LIMIT) fitWidths.clear()
    fitWidths.set(key, width)
    return width
  }

  function readingOf(group: Element): SummaryReading | null {
    const cached = readings.get(group)
    if (cached !== undefined) return cached
    const content = group.querySelector(PROCESS_CONTENT_SELECTOR)
    let reading: SummaryReading | null = null
    if (content !== null) {
      const counts = countProcessItems(content)
      const full = summaryParts(counts, 'full')
      if (full.length > 0) reading = { full, compact: summaryParts(counts, 'compact'), name: summaryText(full, 'full') }
    }
    readings.set(group, reading)
    return reading
  }

  /** Rewrite the sweep copy only when its sentence changes; cloned digits use their settled state. */
  function syncBand(summary: HTMLElement, running: boolean, sentence: string) {
    const standing = directChildByClass(summary, SWEEP_BAND_CLASS)
    if (!running) {
      standing?.remove()
      bandSentences.delete(summary)
      return
    }
    if (standing !== null && bandSentences.get(summary) === sentence) return
    const copies: Node[] = []
    for (let child = summary.firstElementChild; child !== null; child = child.nextElementSibling) {
      if (!child.hasAttribute('data-figure')) continue
      const copy = child.cloneNode(true) as HTMLElement
      const roll = copy.children[1]
      if (roll !== undefined) {
        for (let digit = roll.firstElementChild; digit !== null;) {
          const next = digit.nextElementSibling
          const state = digit.getAttribute(ROLL_ATTR)
          if (state === 'exit') digit.remove()
          else if (state !== null) digit.setAttribute(ROLL_ATTR, 'settled')
          digit = next
        }
      }
      copies.push(copy)
    }
    const existingTarget = standing === null ? null : standing.firstElementChild
    if (existingTarget === null) {
      const built = buildSweepBand(null)
      built.glyphs.classList.add(GLYPHS_CLASS)
      built.glyphs.replaceChildren(...copies)
      summary.appendChild(built.band)
    } else {
      existingTarget.replaceChildren(...copies)
    }
    bandSentences.set(summary, sentence)
  }

  function createPartElement(part: SummaryPart, lead: string): HTMLElement {
    const element = buildElement('span', 'dsh-claude-process-summary-part')
    element.dataset.figure = part.figure
    const before = buildElement('span', 'dsh-claude-process-summary-words', lead)
    const roll = buildElement('span', 'dsh-claude-process-summary-roll')
    roll.appendChild(buildElement('span', 'dsh-claude-process-summary-sizer'))
    setCount(roll, part.count)
    const after = buildElement('span', 'dsh-claude-process-summary-words', part.after)
    element.append(before, roll, after)
    return element
  }

  /** Draw one header's summary part by part, so each count rolls in place. */
  function render(summary: HTMLElement, parts: readonly SummaryPart[], form: SummaryForm, running: boolean) {
    summary.setAttribute(PROCESS_SUMMARY_FORM_ATTR, form)
    summary.toggleAttribute(PROCESS_SUMMARY_RUNNING_ATTR, running)
    const separator = summarySeparator(form)
    const kept = new Set(parts.map(part => part.figure))
    const fit = fitOf(summary)
    const existing: Partial<Record<ProcessFigure, HTMLElement>> = {}
    let existingCount = 0
    for (let child = summary.firstElementChild; child !== null;) {
      const next = child.nextElementSibling
      if (child !== fit && !child.classList.contains(SWEEP_BAND_CLASS)) {
        const figure = (child as HTMLElement).dataset.figure as ProcessFigure
        if (!kept.has(figure)) child.remove()
        else {
          existing[figure] = child as HTMLElement
          existingCount += 1
        }
      }
      child = next
    }
    if (existingCount === 0) {
      if (parts.length > 0) {
        const fragment = document.createDocumentFragment()
        for (let i = 0; i < parts.length; i += 1) {
          const part = parts[i]
          fragment.appendChild(createPartElement(part, i === 0 ? part.before : separator + part.before))
        }
        summary.insertBefore(fragment, fit.nextElementSibling)
      }
    } else {
      let previous: Element | null = null
      for (const part of parts) {
        const lead = previous === null ? part.before : separator + part.before
        const place: Element | null = previous === null ? fit.nextElementSibling : previous.nextElementSibling
        let element = existing[part.figure] ?? null
        if (element === null) {
          element = createPartElement(part, lead)
          summary.insertBefore(element, place)
        } else {
          if (place !== element) summary.insertBefore(element, place)
          const [before, roll, after] = element.children as HTMLCollectionOf<HTMLElement>
          if (before.textContent !== lead) before.textContent = lead
          if (after.textContent !== part.after) after.textContent = part.after
          setCount(roll, part.count)
        }
        previous = element
      }
    }
    syncBand(summary, running, summaryText(parts, form))
  }

  function clearUnseen(header: HTMLElement) {
    if (!unseen.delete(header)) return
    unseenSizeGroup.delete(header)
  }

  /** Take one header's summary down and give the host's words back. */
  function release(header: HTMLElement) {
    const kept = named.get(header)
    if (kept !== undefined) {
      summarySizeGroup.delete(kept.summary)
      summaryWidths.delete(kept.summary)
      renderedStates.delete(kept.summary)
    }
    const summary = directChildByClass(header, PROCESS_SUMMARY_CLASS)
    if (summary !== null) {
      summarySizeGroup.delete(summary)
      summaryWidths.delete(summary)
      renderedStates.delete(summary)
      summary.remove()
    }
    for (let child = header.firstElementChild; child !== null; child = child.nextElementSibling) {
      if (child.hasAttribute(PROCESS_SUMMARY_REPLACED_ATTR)) child.removeAttribute(PROCESS_SUMMARY_REPLACED_ATTR)
    }
    if (kept !== undefined && header.getAttribute('aria-label') === kept.name) header.removeAttribute('aria-label')
    named.delete(header)
    clearUnseen(header)
    header.closest(PROCESS_GROUP_SELECTOR)?.removeAttribute(PROCESS_SUMMARY_ATTR)
  }

  /** Keep the unseen size group synced incrementally without re-observing existing headers (D40). */
  function watchUnseen() {
    for (const header of unseen) {
      if (!header.isConnected) clearUnseen(header)
      else if (!unseenSizeGroup.has(header)) unseenSizeGroup.add(header)
    }
  }

  /** Keep the accessible name as the full sentence even when the visible wording is compact. */
  function flush({ forms, empty }: ReturnType<typeof createPass>) {
    for (const header of empty) {
      if (named.has(header)) release(header)
      else clearUnseen(header)
    }
    for (const [header, { group, summary, form, reading }] of forms) {
      if (!group.isConnected || !header.isConnected) continue
      const running = header.querySelector(SHIMMER_SELECTOR) !== null
      const previous = renderedStates.get(summary)
      const stale = previous === undefined || previous.epoch !== copyEpoch || previous.name !== reading.name
        || previous.form !== form || previous.running !== running || summary.childElementCount !== previous.children
        || summary.getAttribute(PROCESS_SUMMARY_FORM_ATTR) !== form || summary.hasAttribute(PROCESS_SUMMARY_RUNNING_ATTR) !== running
      if (stale) {
        render(summary, form === 'full' ? reading.full : reading.compact, form, running)
        renderedStates.set(summary, { epoch: copyEpoch, name: reading.name, form, running, children: summary.childElementCount })
      }
      if (header.getAttribute('aria-label') !== reading.name) header.setAttribute('aria-label', reading.name)
      const known = named.get(header)
      if (known === undefined) {
        // A header only ever shrinks with its row, so its own size is what to watch.
        named.set(header, { name: reading.name, summary })
        summarySizeGroup.add(summary)
      } else {
        if (known.summary !== summary) {
          summarySizeGroup.delete(known.summary)
          summaryWidths.delete(known.summary)
          renderedStates.delete(known.summary)
          summarySizeGroup.add(summary)
        }
        known.name = reading.name
        known.summary = summary
      }
      if (!group.hasAttribute(PROCESS_SUMMARY_ATTR)) group.setAttribute(PROCESS_SUMMARY_ATTR, '')
      // The host can place a tool status beside the count sentence. Hide every
      // non-flow header copy; flow rows and extension slots keep their own content visible.
      for (const label of header.querySelectorAll(PROCESS_HEADER_LABEL_SELECTOR)) {
        if (label.hasAttribute(FLOW_KIND_ATTRIBUTE) || label.hasAttribute('data-slot')) {
          if (label.hasAttribute(PROCESS_SUMMARY_REPLACED_ATTR)) label.removeAttribute(PROCESS_SUMMARY_REPLACED_ATTR)
        } else if (!label.hasAttribute(PROCESS_SUMMARY_REPLACED_ATTR)) {
          label.setAttribute(PROCESS_SUMMARY_REPLACED_ATTR, '')
        }
      }
    }
    // A header the host replaced or unmounted takes nothing more from this module.
    for (const header of [...named.keys()]) {
      if (!header.isConnected) release(header)
    }
  }

  /**
   * What one pass carries from its read half to its write half: the wording
   * each measured header takes, the groups whose summary or measuring text
   * it has to write, and headers whose group became empty. Per pass: dropped
   * once the write half has run.
   */
  function createPass() {
    return {
      forms: new Map<HTMLElement, { group: Element, summary: HTMLElement, form: SummaryForm, reading: SummaryReading }>(),
      deferred: new Map<Element, { header: HTMLElement, sentence: string }>(),
      empty: [] as HTMLElement[],
    }
  }

  /**
   * The read half of a pass: the wording each group's header has room for.
   * Missing measuring content is built by the write half and measured by the
   * next pass (D40); a header the page does not render waits in `unseen`.
   */
  function readForms(candidates: Iterable<Element>, { forms, deferred, empty }: ReturnType<typeof createPass>) {
    const zoom = pageZoomFactor()
    const parentLimits = new WeakMap<HTMLElement, number>()
    for (const candidate of candidates) {
      if (!candidate.isConnected) continue
      const header = candidate.querySelector<HTMLElement>(PROCESS_ACTIVITY_SELECTOR)
      if (header === null) continue
      const reading = readingOf(candidate)
      if (reading === null) {
        if (named.has(header) || unseen.has(header)) empty.push(header)
        continue
      }
      const sentence = reading.name
      const summary = directChildByClass(header, PROCESS_SUMMARY_CLASS)
      if (summary === null || directChildByClass(summary, FIT_CLASS) === null) {
        deferred.set(candidate, { header, sentence })
        continue
      }
      if (!rendered(header)) {
        unseen.add(header)
        continue
      }
      clearUnseen(header)
      const fit = fitOf(summary)
      const key = fitKey(fit, sentence)
      if (!fitWidths.has(key) && fit.textContent !== sentence) {
        deferred.set(candidate, { header, sentence })
        continue
      }
      const form = summaryForm(fitWidthOf(fit, sentence, key, zoom), availableWidth(header, summary, zoom, parentLimits))
      forms.set(header, { group: candidate, summary, form, reading })
    }
  }

  /**
   * The write half of a pass.
   * @returns the groups whose measuring text it wrote, for the next pass to measure.
   */
  function writeForms(pass: ReturnType<typeof createPass>) {
    // Every write first: the next frame's reads then pay one layout for the
    // whole batch, where a write between two reads paid one per group.
    const measureNext: Element[] = []
    for (const [candidate, { header, sentence }] of pass.deferred) {
      if (!candidate.isConnected || !header.isConnected) continue
      const fit = fitOf(summaryOf(header, sentence))
      if (fit.textContent !== sentence) fit.textContent = sentence
      measureNext.push(candidate)
    }
    flush(pass)
    watchUnseen()
    return measureNext
  }

  function queue(group: Element) {
    if (stopped) return
    pending.add(group)
    if (queued) return
    queued = true
    const pass = createPass()
    cancelFrame = requestFrame({
      read() {
        readForms(pending, pass)
      },
      write() {
        cancelFrame = null
        queued = false
        pending.clear()
        for (const candidate of writeForms(pass)) queue(candidate)
      },
    })
  }

  const stopMutations = subscribeMutations(document.body, {
    subtree: true,
    childList: true,
    attributeFilter: [SHIMMER_ATTRIBUTE],
    skipQuiet: true,
  }, records => {
    const hasChildList = records.some(record => record.type === 'childList')
    collectFoldRows(records, PROCESS_GROUP_SELECTOR, group => {
      readings.delete(group)
      queue(group)
    })
    // A header the host unmounted takes its summary and its size subscription
    // with it now: the next transcript may hold no group at all, and the flush
    // that would have swept it never comes.
    if (hasChildList && batchAdditions(records).removed) {
      if (named.size > 0) for (const header of [...named.keys()]) if (!header.isConnected) release(header)
      if (unseen.size > 0) for (const header of [...unseen]) if (!header.isConnected) clearUnseen(header)
    }
  })
  for (const group of document.querySelectorAll(PROCESS_GROUP_SELECTOR)) queue(group)

  // A face arriving changes what a wording measures: nothing measured under the
  // faces of the first frame stands past them.
  const onFacesLoaded = () => {
    faceEpoch += 1
    fitWidths.clear()
  }
  document.fonts.addEventListener('loadingdone', onFacesLoaded)

  return {
    /** The shell language changed: every summary is written again in it. */
    rewrite() {
      copyEpoch += 1
      readings = new WeakMap()
      for (const group of document.querySelectorAll(PROCESS_GROUP_SELECTOR)) queue(group)
    },
    stop() {
      // First: a frame still waiting would otherwise write the summaries again
      // after this teardown and subscribe their sizes with nothing left to
      // unsubscribe them (D12 — the feature stays off for the generation).
      stopped = true
      readings = new WeakMap()
      if (cancelFrame !== null) cancelFrame()
      cancelFrame = null
      queued = false
      pending.clear()
      stopMutations()
      document.fonts.removeEventListener('loadingdone', onFacesLoaded)
      fitWidths.clear()
      for (const [digit, timer] of leaving) {
        window.clearTimeout(timer)
        digit.remove()
      }
      leaving.clear()
      for (const header of [...named.keys()]) release(header)
      // A summary written this frame whose measuring pass never ran is the
      // module's too: it stands in the header before the pass that would name
      // it, so teardown sweeps every span it wrote, not only the named ones
      // (D12 — teardown is the one cleanup point).
      for (const summary of document.querySelectorAll(`.${PROCESS_SUMMARY_CLASS}`)) {
        const header = summary.parentElement
        if (header !== null) release(header)
      }
      summarySizeGroup.stop()
      unseenSizeGroup.stop()
      unseen.clear()
      for (const group of document.querySelectorAll(`[${PROCESS_SUMMARY_ATTR}]`)) group.removeAttribute(PROCESS_SUMMARY_ATTR)
    },
  }
}
