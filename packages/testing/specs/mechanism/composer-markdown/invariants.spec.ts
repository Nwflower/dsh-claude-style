/**
 * Bounds, sanitization and DOM-offset invariants for inline composer Markdown rendering (D115).
 *
 * @capability composer-markdown
 * @features composer-markdown
 * @risk Block line spans overrun the draft, user-authored raw HTML invokes KaTeX directly, trailing spaces break display math fences, or comment nodes skew caret line lookup.
 */
import { afterEach, expect, test } from 'vitest'
import fc from 'fast-check'
import { COMPOSER_MATH_ATTRIBUTE, composerLineAt, readComposerLines, renderComposerBlock, splitComposerBlocks } from '@dsh-claude-style/client/mechanisms'

afterEach(() => {
  document.body.replaceChildren()
})

test('selection reads reuse the last draft until its text or reference definitions change', () => {
  const lines = ['[site][ref]', '', '[ref]: https://one.example']
  const first = splitComposerBlocks(lines)
  expect(splitComposerBlocks([...lines], first)).toBe(first)
  lines[2] = '[ref]: https://two.example'
  const edited = splitComposerBlocks(lines, first)
  expect(edited).not.toBe(first)
  expect(renderComposerBlock(edited.blocks[0]!.token, edited.links)?.querySelector('a')?.href).toBe('https://two.example/')
  expect(splitComposerBlocks([''], edited).blocks).toEqual([])
})

test('splitComposerBlocks always yields in-range non-overlapping line intervals', () => {
  const lineArb = fc.oneof(
    fc.constant(''),
    fc.constant('$$'),
    fc.constant('$$   '),
    fc.constant('```'),
    fc.constant('- item'),
    fc.constant('# heading'),
    fc.stringMatching(/^[A-Za-z0-9 $*_`[\]():.-]{0,32}$/),
  )
  fc.assert(fc.property(
    fc.array(lineArb, { minLength: 1, maxLength: 16 }),
    (lines) => {
      const { blocks } = splitComposerBlocks(lines)
      let prevEnd = -1
      for (const block of blocks) {
        expect(block.first).toBeGreaterThanOrEqual(0)
        expect(block.last).toBeGreaterThanOrEqual(block.first)
        expect(block.last).toBeLessThan(lines.length)
        expect(block.first).toBeGreaterThan(prevEnd)
        prevEnd = block.last
      }
    },
  ))
})

test('user-authored HTML carrying the math placeholder attribute does not invoke KaTeX while genuine math renders', () => {
  const spoofed = splitComposerBlocks([`<div ${COMPOSER_MATH_ATTRIBUTE}="display">x^2</div>`])
  expect(spoofed.blocks).toHaveLength(1)
  const spoofedDom = renderComposerBlock(spoofed.blocks[0].token, spoofed.links)
  expect(spoofedDom?.querySelector('.katex')).toBeNull()
  expect(spoofedDom?.querySelector(`[${COMPOSER_MATH_ATTRIBUTE}]`)).toBeNull()

  const real = splitComposerBlocks(['before', '$$', 'x^2', '$$'])
  expect(real.blocks.length).toBeGreaterThanOrEqual(2)
  const mathBlock = real.blocks.find(block => block.token.type === 'blockKatex')
  expect(mathBlock).toBeDefined()
  const realDom = renderComposerBlock(mathBlock!.token, real.links)
  expect(realDom?.querySelector('.katex')).not.toBeNull()
})

test('composerLineAt maps childNodes offsets past comments and whitespace text nodes to element paragraphs', () => {
  const input = document.createElement('div')
  const p1 = document.createElement('p')
  const s1 = document.createElement('span')
  s1.textContent = 'first'
  p1.append(s1)
  const p2 = document.createElement('p')
  const s2 = document.createElement('span')
  s2.textContent = 'second'
  p2.append(s2)
  input.append(document.createComment('marker'), document.createTextNode(' '), p1, document.createComment('gap'), p2)
  document.body.append(input)

  const lines = readComposerLines(input)
  expect(lines.map(line => line.text)).toEqual(['first', 'second'])
  expect(composerLineAt(input, lines, input, 0)).toBe(0)
  expect(composerLineAt(input, lines, input, 2)).toBe(0)
  expect(composerLineAt(input, lines, input, 3)).toBe(1)
  expect(composerLineAt(input, lines, input, 4)).toBe(1)
})
