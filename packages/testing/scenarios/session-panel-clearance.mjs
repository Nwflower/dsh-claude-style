#!/usr/bin/env node
/**
 * session-panel-clearance.mjs — the host session panel's room beside the
 * composer on the real host (D113, D92). The scenario writes enough outputs to
 * fill the panel, opens it at a page scale where the composer card ends before
 * the panel starts, and reads the panel through the composer seat's height. It
 * then narrows the window until the card reaches into the panel's column and
 * reads the host's own limit again.
 */
import { COMPOSER_CARD_SELECTOR, COMPOSER_SELECTOR, SESSION_PANEL_SELECTOR } from '@dsh-claude-style/contracts/dom'
import { surfaceAttribute } from '../surface.mjs'
import { sanitizePage } from '../../../scripts/shared/privacy.mjs'
import { section, showPanel } from './session-panel-read.mjs'

const CLEAR = surfaceAttribute('session-panel.composer-clear')
if (CLEAR === undefined) throw new Error('session-panel-clearance: session-panel.composer-clear names no attribute')

/** Twelve files, so the Outputs section folds past the host's five rows and fills the panel. */
const FILES = Array.from({ length: 12 }, (_, index) => `clearance-${String(index + 1).padStart(2, '0')}.md`)

/** The panel, the widest composer card and what the page hits inside the composer seat's height. */
const read = (page) => page.evaluate(({ panelSelector, cardSelector, seatSelector, clearAttribute }) => {
  const box = (element) => {
    const rect = element.getBoundingClientRect()
    return { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom, width: rect.width, height: rect.height }
  }
  const panel = document.querySelector(panelSelector)
  const seat = document.querySelector(seatSelector)
  if (panel === null || seat === null) return null
  const cards = [...document.querySelectorAll(cardSelector)]
    .map(box)
    .filter(card => card.width > 0 && card.height > 0)
    .sort((left, right) => right.right - left.right)
  const panelBox = box(panel)
  const seatBox = box(seat)
  const hit = document.elementsFromPoint(panelBox.left + panelBox.width / 2, seatBox.top + 10)[0] ?? null
  return {
    clear: panel.hasAttribute(clearAttribute),
    panel: panelBox,
    seat: seatBox,
    card: cards[0] ?? null,
    hitInPanel: hit !== null && panel.contains(hit),
    scrollable: panel.scrollHeight > panel.clientHeight,
  }
}, { panelSelector: SESSION_PANEL_SELECTOR, cardSelector: COMPOSER_CARD_SELECTOR, seatSelector: COMPOSER_SELECTOR, clearAttribute: CLEAR })

/**
 * The scenario.
 * @param options.check - the lane's check factory.
 * @returns the scenario body the runner drives.
 */
export function sessionPanelClearanceScenario({ check }) {
  return {
    script: {
      conversation: [
        ...FILES.map((name, index) => ({
          thinking: [index === 0 ? 'Fill the panel with outputs.' : `File ${index + 1}.`],
          tool: { name: 'write', input: { file_path: `{{workspace}}/${name}`, content: `# ${name}\n` } },
        })),
        { thinking: ['The files are written.'], text: ['Wrote the clearance files.\n'] },
      ],
      auxiliary: { text: ['Scripted clearance turn'] },
    },
    prompt: 'Write the clearance files.',
    delayMs: 60,
    patch: [
      '- id: ui-skin-claude-style',
      '  config:',
      "    pageZoom: '60'",
    ],
    viewport: { width: 1024, height: 529 },

    async afterTurn(context) {
      const { page, out } = context
      const collapse = page.getByRole('button', { name: /收起侧边栏|Collapse sidebar/ }).first()
      if (await collapse.count() > 0) await collapse.click()
      await showPanel(page)
      await page.waitForFunction((selector) => /clearance-12\.md/.test(document.querySelector(selector)?.textContent ?? ''), section('claude-style-outputs'), { timeout: 30000 })
      await page.locator(`${section('claude-style-outputs')} [data-session-panel-row="fold"] button`).click()
      await page.waitForFunction((selector) => /clearance-01\.md/.test(document.querySelector(selector)?.textContent ?? ''), section('claude-style-outputs'), { timeout: 10000 })
      context.notes.outputTitles = await page.evaluate((selector) => [...document.querySelectorAll(`${selector} .dsh-claude-panel-title`)].map((node) => (node.textContent ?? '').trim()), section('claude-style-outputs'))
      await page.waitForFunction((attribute) => document.querySelector('[data-session-panel]')?.hasAttribute(attribute), CLEAR, { timeout: 10000 })
      context.notes.clear = await read(page)
      if (out !== undefined) {
        for (const theme of ['light', 'dark']) {
          await page.evaluate(value => document.body.toggleAttribute('data-ds-dark-theme', value === 'dark'), theme)
          await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
          await sanitizePage(expression => page.evaluate(expression))
          await page.screenshot({ path: `${out}/session-panel-clearance-${theme}.png` })
        }
      }
      await page.setViewportSize({ width: 600, height: 529 })
      await page.waitForFunction((attribute) => !document.querySelector('[data-session-panel]')?.hasAttribute(attribute), CLEAR, { timeout: 10000 })
      context.notes.overlap = await read(page)
      if (out !== undefined) {
        await sanitizePage(expression => page.evaluate(expression))
        await page.screenshot({ path: `${out}/session-panel-clearance-overlap.png` })
      }
    },

    async assert({ notes, session }) {
      const clear = notes.clear ?? {}
      const overlap = notes.overlap ?? {}
      const titles = (notes.outputTitles ?? []).filter(name => FILES.includes(name))
      return [
        check('a panel clear of the composer card runs through the composer seat and takes the press there',
          clear.clear === true && clear.scrollable === true && clear.panel?.bottom > clear.seat?.top && clear.hitInPanel === true,
          JSON.stringify(clear)),
        check('a composer card reaching into the panel column gives the host its own limit back',
          overlap.clear === false && overlap.card?.right > overlap.panel?.left && overlap.panel?.bottom <= overlap.seat?.top && overlap.hitInPanel === false,
          JSON.stringify(overlap)),
        check('every file the turn wrote stands as its own output row',
          FILES.every(name => titles.includes(name)) && new Set(titles).size === FILES.length,
          JSON.stringify(titles)),
        check('控制台没有异常', session.problems.length === 0, session.problems.slice(0, 3).join(' | ')),
      ]
    },
  }
}
