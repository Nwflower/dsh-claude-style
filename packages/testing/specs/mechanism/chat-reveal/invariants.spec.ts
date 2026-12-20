/**
 * StaticRange validity and UTF-16 surrogate-pair boundaries for streamed text reveal (D107).
 *
 * @capability chat-reveal
 * @features chat-reveal
 * @risk Multi-node highlight spans invert start/end offsets or emoji rewrites split surrogate pairs into lone surrogates.
 */
import { afterEach, expect, test } from 'vitest'
import { STREAMING_ATTRIBUTE } from '@dsh-claude-style/contracts/dom'
import { createChatRevealEngine } from '@dsh-claude-style/client/mechanisms'

const cleanups: (() => void)[] = []

afterEach(() => {
  for (const stop of cleanups.splice(0).reverse()) stop()
  document.body.replaceChildren()
})

function isHighSurrogate(code: number) {
  return code >= 0xd800 && code <= 0xdbff
}

function isLowSurrogate(code: number) {
  return code >= 0xdc00 && code <= 0xdfff
}

function assertHighlightsWellFormed() {
  for (const highlight of CSS.highlights.values()) {
    for (const range of highlight) {
      expect(range.startContainer.nodeType).toBe(Node.TEXT_NODE)
      expect(range.endContainer.nodeType).toBe(Node.TEXT_NODE)
      const startText = (range.startContainer as Text).data
      const endText = (range.endContainer as Text).data
      expect(range.startOffset).toBeGreaterThanOrEqual(0)
      expect(range.startOffset).toBeLessThanOrEqual(startText.length)
      expect(range.endOffset).toBeGreaterThanOrEqual(0)
      expect(range.endOffset).toBeLessThanOrEqual(endText.length)
      if (range.startContainer === range.endContainer) {
        expect(range.startOffset).toBeLessThanOrEqual(range.endOffset)
      }
      if (range.startOffset > 0 && range.startOffset < startText.length) {
        expect(isHighSurrogate(startText.charCodeAt(range.startOffset - 1)) && isLowSurrogate(startText.charCodeAt(range.startOffset))).toBe(false)
      }
      if (range.endOffset > 0 && range.endOffset < endText.length) {
        expect(isHighSurrogate(endText.charCodeAt(range.endOffset - 1)) && isLowSurrogate(endText.charCodeAt(range.endOffset))).toBe(false)
      }
    }
  }
}

test('emoji rewrites and multi-node appends produce valid non-splitting StaticRanges', async () => {
  const stop = createChatRevealEngine()
  expect(stop).not.toBeNull()
  cleanups.push(stop!)

  const stream = document.createElement('div')
  stream.setAttribute(STREAMING_ATTRIBUTE, '')
  const first = document.createTextNode('hello 😀')
  stream.append(first)
  document.body.append(stream)
  await Promise.resolve()
  await Promise.resolve()
  assertHighlightsWellFormed()

  // Replace emoji sharing the same high surrogate (0xD83D).
  first.data = 'hello 😁'
  await Promise.resolve()
  await Promise.resolve()
  assertHighlightsWellFormed()

  // Append across two distinct text nodes in one batch.
  first.data = 'hello 😁 tail-one '
  stream.append(document.createTextNode('tail-two'))
  await Promise.resolve()
  await Promise.resolve()
  assertHighlightsWellFormed()
})
