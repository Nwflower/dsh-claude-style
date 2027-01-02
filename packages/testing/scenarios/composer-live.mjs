/**
 * The draft renders in place on the real host's Lexical editor (D115): blocks
 * the caret is not in are drawn over their own source lines, the block under
 * the caret shows its source, formulas are laid out by the host's KaTeX sheet,
 * and the editor's text stays the one the reader typed.
 */
import path from 'node:path'
import { COMPOSER_CARD_SELECTOR, COMPOSER_INPUT_SELECTOR, COMPOSER_LINE_TEXT_SELECTOR, HOST_MATH_SELECTOR } from '@dsh-claude-style/contracts/dom'
import { check } from '../lane.mjs'
import { sanitizePage } from '../../../scripts/shared/privacy.mjs'
import { surface } from '../specs/fixtures/behaviour.mjs'

const BLOCK = surface('composer-markdown.block')
/** The draft, line by line; each line is typed and the lines are joined by Shift+Enter, the host's soft break. */
const DRAFT = ['# Heading', '', '能量 $E=mc^2$ and **bold**', '$$', '\\frac{1}{3}', '$$']

/**
 * Type a draft, letting the page go idle after each line. The host's Menu
 * queues a follow-up render after every keystroke's commit, and React counts
 * commits that leave one pending as nested updates until the page catches up:
 * more than 50 keystrokes with no idle moment between them, which no reader
 * types, throw its update-depth error in the host's store.
 */
async function typeDraft(page, lines) {
  for (const [index, line] of lines.entries()) {
    if (index > 0) await page.keyboard.press('Shift+Enter')
    if (line !== '') await page.keyboard.type(line)
    await page.evaluate(() => new Promise((resolve) => { requestIdleCallback(() => resolve()) }))
  }
}

async function read(page) {
  return page.evaluate(({ card: cardSelector, input: inputSelector, line, block, math }) => {
    const input = [...document.querySelectorAll(inputSelector)].find((element) => element.getClientRects().length > 0)
    if (input === undefined) throw new Error('the composer is missing')
    const card = input.closest(cardSelector) ?? document
    const blocks = [...card.querySelectorAll(block)]
    const spans = [...input.querySelectorAll(line)]
    const first = spans[0]
    const katex = card.querySelector(`${block} ${math}`)
    return {
      focused: input.contains(document.activeElement),
      text: input.textContent,
      blocks: blocks.map((element) => element.textContent.trim().slice(0, 40)),
      heading: blocks[0]?.querySelector('h1')?.textContent ?? null,
      display: card.querySelector(`${block} .katex-display`) !== null,
      mathFace: katex === null ? null : getComputedStyle(katex).fontFamily,
      // The first block's rendering stands on its first source line, which is
      // sized to it and carries no visible text of its own.
      aligned: blocks[0] === undefined || first === undefined ? null : {
        top: Math.round(blocks[0].getBoundingClientRect().top - first.getBoundingClientRect().top),
        height: Math.round(blocks[0].getBoundingClientRect().height - first.getBoundingClientRect().height),
        sourceColour: getComputedStyle(first).color,
      },
    }
  }, { card: COMPOSER_CARD_SELECTOR, input: COMPOSER_INPUT_SELECTOR, line: COMPOSER_LINE_TEXT_SELECTOR, block: BLOCK, math: HOST_MATH_SELECTOR })
}

/** Wait for the deferred feature and its measured line rules to reach the expected block count and alignment. */
async function waitForBlocks(page, count, requireAligned) {
  await page.waitForFunction(({ card: cardSelector, input: inputSelector, line, block, count, requireAligned }) => {
    const input = [...document.querySelectorAll(inputSelector)].find((element) => element.getClientRects().length > 0)
    if (input === undefined) return false
    const card = input.closest(cardSelector) ?? document
    const blocks = [...card.querySelectorAll(block)]
    if (blocks.length !== count) return false
    if (!requireAligned) return true
    const first = input.querySelector(line)
    if (first === null) return false
    const top = Math.abs(Math.round(blocks[0].getBoundingClientRect().top - first.getBoundingClientRect().top))
    const height = Math.abs(Math.round(blocks[0].getBoundingClientRect().height - first.getBoundingClientRect().height))
    return top <= 1 && height <= 1 && getComputedStyle(first).color === 'rgba(0, 0, 0, 0)'
  }, { card: COMPOSER_CARD_SELECTOR, input: COMPOSER_INPUT_SELECTOR, line: COMPOSER_LINE_TEXT_SELECTOR, block: BLOCK, count, requireAligned }, { timeout: 15000 }).catch(() => {
    // Let the assertions below read and report the actual state on timeout (D12).
  })
}

function composerLiveScenario() {
  return {
    script: 'greeting',
    prompt: 'hello there',
    async assert({ page, session, out }) {
      const input = page.locator(`${COMPOSER_INPUT_SELECTOR}[contenteditable]`).filter({ visible: true }).last()
      await input.focus()
      await typeDraft(page, DRAFT)
      await waitForBlocks(page, 2, false)
      const typing = await read(page)
      // Give focus to the next control. With blur() alone the host can restore
      // the editor's selection before the preview reads the resting draft (D115).
      await page.keyboard.press('Tab')
      await waitForBlocks(page, 3, true)
      const resting = await read(page)
      await sanitizePage((expression) => page.evaluate(expression))
      await page.screenshot({ path: path.join(out, 'composer-live.png') })
      const checks = [
        check('按 Tab 后输入框失去焦点', typing.focused && !resting.focused, `${typing.focused} → ${resting.focused}`),
        check('光标所在的公式块显示源码，其余块显示渲染结果', typing.blocks.length === 2 && typing.heading === 'Heading' && typing.display === false, JSON.stringify(typing.blocks)),
        check('失去焦点后三个块都显示渲染结果', resting.blocks.length === 3 && resting.display === true, JSON.stringify(resting.blocks)),
        check('公式由宿主加载的 KaTeX 样式排版', resting.mathFace !== null && resting.mathFace.includes('KaTeX_Main'), String(resting.mathFace)),
        check('渲染块与源码首行同高、同位置，源码文字透明', resting.aligned !== null && Math.abs(resting.aligned.top) <= 1 && Math.abs(resting.aligned.height) <= 1 && resting.aligned.sourceColour === 'rgba(0, 0, 0, 0)', JSON.stringify(resting.aligned)),
        check('编辑器里的文字仍是输入的原文', resting.text === DRAFT.join(''), JSON.stringify(resting.text)),
      ]

      // A caret leaving a multi-line paragraph must hand its reserved height to
      // the returning rendering in the same frame: a block rendered without a
      // measured height contracts the field until the ResizeObserver reports one
      // (composer-markdown.ts's measureNewViews).
      // Start this measurement with an empty Lexical editor. After Tab, a
      // page-level select-all can race the editor restoring its selection.
      await input.fill('')
      await input.filter({ hasText: /^$/ }).waitFor()
      await input.focus()
      await typeDraft(page, ['1', '2', ''])
      await input.filter({ hasText: /^1\s*2$/ }).waitFor()
      await waitForBlocks(page, 1, false)
      await page.keyboard.press('ArrowUp')
      await waitForBlocks(page, 0, false)
      const baseline = await page.evaluate((selector) => {
        const input = [...document.querySelectorAll(selector)].find((element) => element.getClientRects().length > 0)
        return input === null ? null : Math.round(input.getBoundingClientRect().height)
      }, COMPOSER_INPUT_SELECTOR)
      await page.evaluate(({ card: cardSelector, input: inputSelector, line: lineSelector, block }) => {
        const input = [...document.querySelectorAll(inputSelector)].find((element) => element.getClientRects().length > 0)
        if (input === undefined) throw new Error('the composer is missing')
        const card = input.closest(cardSelector) ?? document
        const trace = []
        window.__caretTrace = trace
        const sample = () => {
          const rendered = [...card.querySelectorAll(block)].find((element) => element.textContent.trim() === '12') ?? null
          const first = input.querySelector(lineSelector)
          const source = first === null ? null : getComputedStyle(first)
          const sourceBox = first?.getBoundingClientRect() ?? null
          const renderedBox = rendered?.getBoundingClientRect() ?? null
          trace.push({
            inputHeight: Math.round(input.getBoundingClientRect().height),
            lineHeight: Math.round(Number.parseFloat(getComputedStyle(input).lineHeight)),
            sourceSized: source !== null && source.display === 'inline-block' && source.color === 'rgba(0, 0, 0, 0)',
            sourceHeight: sourceBox === null ? null : Math.round(sourceBox.height),
            renderedHeight: renderedBox === null ? null : Math.round(renderedBox.height),
          })
          if (trace.length < 60) requestAnimationFrame(sample)
        }
        requestAnimationFrame(sample)
      }, { card: COMPOSER_CARD_SELECTOR, input: COMPOSER_INPUT_SELECTOR, line: COMPOSER_LINE_TEXT_SELECTOR, block: BLOCK })
      // Lexical puts an Up press from the blank line on the paragraph's first
      // line, so reaching the blank line again takes two Down presses.
      await page.keyboard.press('ArrowDown')
      await page.waitForTimeout(120)
      await page.keyboard.press('ArrowDown')
      await page.waitForTimeout(400)
      const caretTrace = await page.evaluate(() => window.__caretTrace)
      const heights = caretTrace.map((frame) => frame.inputHeight)
      const returned = caretTrace.filter((frame) => frame.sourceSized && frame.renderedHeight !== null)
      const tallest = returned.reduce((height, frame) => Math.max(height, frame.renderedHeight), 0)
      const lineHeight = returned[0]?.lineHeight ?? 0
      const mismatched = caretTrace.filter((frame) => frame.sourceSized && frame.renderedHeight !== null &&
        (frame.sourceHeight === null || Math.abs(frame.sourceHeight - frame.renderedHeight) > 1))
      checks.push(
        check('多行段落从源码切回渲染，渲染高度超过一行', returned.length > 0 && tallest >= lineHeight * 2 - 1, `returned=${returned.length} frames, tallest=${tallest}px, line=${lineHeight}px`),
        check('光标离开多行段落时输入区高度不收缩', baseline !== null && caretTrace.length >= 10 && heights.every((height) => Math.abs(height - baseline) <= 1), `baseline=${baseline}, heights=${[...new Set(heights)].join(',')}`),
        check('多行段落的源码首行与渲染块同高', caretTrace.length >= 10 && mismatched.length === 0, `${mismatched.length} of ${caretTrace.length} frames: ${JSON.stringify(mismatched.slice(0, 3))}`),
        check('控制台没有异常', session.problems.length === 0, session.problems.slice(0, 3).join(' | ')),
      )
      return checks
    },
  }
}

export { composerLiveScenario }
