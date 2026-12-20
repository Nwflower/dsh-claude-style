/** The composer remains reachable and keeps its draft through a visible-height change. */
import path from 'node:path'
import { COMPOSER_ATTACHMENT_ITEM_SELECTOR, COMPOSER_ATTACHMENT_RAIL_SELECTOR, COMPOSER_CARD_SELECTOR, COMPOSER_FILE_INPUT_SELECTOR, COMPOSER_INPUT_SELECTOR, CONVERSATION_MAIN_SLOT_SELECTOR, PHASE_ATTRIBUTE } from '@dsh-claude-style/contracts/dom'
import { check } from '../lane.mjs'
import { surfaceAttribute } from '../surface.mjs'
import { sanitizePage } from '../../../scripts/shared/privacy.mjs'

const FRAME = surfaceAttribute('composer.frame')
const ATTACHED = surfaceAttribute('composer.has-attachments')
const STAND_IN = surfaceAttribute('composer.hint-standin')

async function read(page) {
  return page.evaluate((host) => {
    const card = [...document.querySelectorAll(host.card)].find((element) => element.getClientRects().length > 0)
    const input = [...document.querySelectorAll(host.input)].find((element) => element.getClientRects().length > 0)
    if (card === null || input === null) throw new Error('the composer is missing')
    const viewport = window.visualViewport
    const frame = card.closest(`${host.main} > [${host.phase}]`)
    return {
      bottom: card.getBoundingClientRect().bottom,
      visibleBottom: viewport === null ? window.innerHeight : viewport.height + viewport.offsetTop,
      draft: input.textContent ?? '',
      overflow: document.documentElement.scrollWidth > window.innerWidth,
      frame: frame === null ? null : {
        owned: frame.hasAttribute(host.frameMark),
        containsCard: frame.contains(card),
        overflowX: getComputedStyle(frame).overflowX,
        overflowY: getComputedStyle(frame).overflowY,
      },
    }
  }, { card: COMPOSER_CARD_SELECTOR, input: COMPOSER_INPUT_SELECTOR, main: CONVERSATION_MAIN_SLOT_SELECTOR, phase: PHASE_ATTRIBUTE, frameMark: FRAME })
}

function composerViewportScenario() {
  return {
    script: 'greeting',
    prompt: 'hello there',
    viewport: { width: 390, height: 844 },
    async assert({ page, session, out }) {
      const picker = page.locator(COMPOSER_FILE_INPUT_SELECTOR).first()
      await picker.setInputFiles({ name: 'plain.txt', mimeType: 'text/plain', buffer: Buffer.from('ordinary file attachment') })
      await page.waitForFunction((selectors) => {
        const card = [...document.querySelectorAll(selectors.card)].find(element => element.getClientRects().length > 0)
        return card?.getAttribute(selectors.attached) === 'true' && card.querySelector(selectors.item) !== null
      }, { card: COMPOSER_CARD_SELECTOR, attached: ATTACHED, item: COMPOSER_ATTACHMENT_ITEM_SELECTOR })
      const attachment = await page.evaluate((selectors) => {
        const card = [...document.querySelectorAll(selectors.card)].find(element => element.getClientRects().length > 0)
        return {
          attached: card.getAttribute(selectors.attached),
          rail: card.querySelector(selectors.rail) !== null,
          items: card.querySelectorAll(selectors.item).length,
          images: card.querySelectorAll('img').length,
          hint: card.querySelector(`[${selectors.standIn}]`)?.textContent ?? '',
        }
      }, { card: COMPOSER_CARD_SELECTOR, attached: ATTACHED, rail: COMPOSER_ATTACHMENT_RAIL_SELECTOR, item: COMPOSER_ATTACHMENT_ITEM_SELECTOR, standIn: STAND_IN })
      await page.locator(COMPOSER_INPUT_SELECTOR).filter({ visible: true }).last().focus()
      await page.keyboard.type('draft kept')
      const before = await read(page)
      await sanitizePage((expression) => page.evaluate(expression))
      await page.screenshot({ path: path.join(out, 'composer-viewport-before.png') })
      await page.setViewportSize({ width: 390, height: 500 })
      await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))))
      const resized = await read(page)
      await sanitizePage((expression) => page.evaluate(expression))
      await page.screenshot({ path: path.join(out, 'composer-viewport-resized.png') })
      await page.setViewportSize({ width: 390, height: 844 })
      const restored = await read(page)
      return [
        check('普通文件经原生上传取得附件部件、卡片状态和空草稿提示', attachment.attached === 'true' && attachment.rail && attachment.items > 0 && attachment.images === 0 && attachment.hint.length > 0, JSON.stringify(attachment)),
        check('主输入区按主插槽下的阶段根取得框架归属', [before, resized, restored].every(state => state.frame?.owned === true && state.frame.containsCard), JSON.stringify([before.frame, resized.frame, restored.frame])),
        check('活动会话的外层框架裁剪双向滚动', [before, resized, restored].every(state => state.frame?.overflowX === 'clip' && state.frame.overflowY === 'clip'), JSON.stringify([before.frame, resized.frame, restored.frame])),
        check('可视高度变化后输入区仍完整位于可视区内', resized.bottom <= resized.visibleBottom + 1 && resized.overflow === false, JSON.stringify(resized)),
        check('视口变化与恢复都保留草稿', before.draft === 'draft kept' && resized.draft === before.draft && restored.draft === before.draft, JSON.stringify({ before: before.draft, resized: resized.draft, restored: restored.draft })),
        check('控制台没有异常', session.problems.length === 0, session.problems.slice(0, 3).join(' | ')),
      ]
    },
  }
}

export { composerViewportScenario }
