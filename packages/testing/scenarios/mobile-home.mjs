/** The real studio home's panel geometry before any conversation is sent. */
import path from 'node:path'
import { COMPOSER_CARD_SELECTOR, COMPOSER_STACK_SELECTOR, DARK_THEME_ATTRIBUTE } from '@dsh-claude-style/contracts/dom'
import { check } from '../lane.mjs'
import { dismissOverlays } from '../dsh-web.mjs'
import { surfaceAttribute, surfaceSelector } from '../surface.mjs'
import { sanitizePage } from '../../../scripts/shared/privacy.mjs'

const RIPPLE = surfaceSelector('home-ripple.canvas')

async function readLayout(page, viewport, narrow) {
  await page.setViewportSize(viewport)
  // The resize handler projects the scaled width onto the body before layout (D81, D92).
  const mark = `[${surfaceAttribute('skin.page-under-768')}]`
  const body = narrow ? `body${mark}` : `body:not(${mark})`
  await page.waitForSelector(`${body} section[aria-busy="false"] [aria-label]`, { timeout: 30000 })
  await page.waitForFunction((selector) => {
    const canvas = document.querySelector(selector)
    const root = canvas?.parentElement
    return root && root.clientWidth > 0 && root.clientHeight > 0 &&
      canvas.clientWidth >= root.clientWidth && canvas.clientHeight >= root.clientHeight
  }, RIPPLE)
  return page.evaluate((host) => {
    const panel = document.querySelector('section[aria-busy="false"]')
    const card = document.querySelector(host.card)
    const stack = panel?.closest(host.stack)
    if (panel === null || card === null || stack === null || stack === undefined) throw new Error('the studio home has no settled panel, stack and composer')
    const panelBox = panel.getBoundingClientRect()
    const cardBox = card.getBoundingClientRect()
    const stackBox = stack.getBoundingClientRect()
    const cells = [...panel.querySelectorAll('[aria-label]')].filter((cell) => cell.getBoundingClientRect().width > 0).map((cell) => cell.getBoundingClientRect())
    return {
      viewport: window.innerWidth,
      ripple: getComputedStyle(document.querySelector(host.ripple)).pointerEvents === 'none',
      left: panelBox.left,
      right: panelBox.right,
      cardLeft: cardBox.left,
      stackLeft: stackBox.left,
      stackRight: stackBox.right,
      heatLeft: cells.length === 0 ? null : Math.min(...cells.map((cell) => cell.left)),
      heatRight: cells.length === 0 ? null : Math.max(...cells.map((cell) => cell.right)),
      overflow: document.documentElement.scrollWidth > window.innerWidth,
      margin: [getComputedStyle(panel).marginLeft, getComputedStyle(panel).marginRight],
      panelWidth: [getComputedStyle(panel).width, getComputedStyle(panel).maxWidth],
      clearance: getComputedStyle(panel).getPropertyValue('--dsh-composer-side-clearance'),
      parent: panel.parentElement === null ? null : {
        width: getComputedStyle(panel.parentElement).width,
        margin: [getComputedStyle(panel.parentElement).marginLeft, getComputedStyle(panel.parentElement).marginRight],
      },
    }
  }, { card: COMPOSER_CARD_SELECTOR, stack: COMPOSER_STACK_SELECTOR, ripple: RIPPLE })
}

function mobileHomeScenario() {
  return {
    script: 'greeting',
    prompt: 'hello there',
    patch: ['- id: ui-skin-claude-style', '  config:', '    homeLayout: studio', '    homeRipple: true'],
    async beforeSend({ page, notes, out }) {
      notes.phone = await readLayout(page, { width: 390, height: 844 }, true)
      // First-run dialogs can arrive with the dashboard, after the shell's initial overlay pass (D92).
      if (!await dismissOverlays(page)) throw new Error('the first-run overlay hides the home background')
      for (const scheme of ['light', 'dark']) {
        await page.evaluate(([name, attribute]) => document.body.toggleAttribute(attribute, name === 'dark'), [scheme, DARK_THEME_ATTRIBUTE])
        await sanitizePage((expression) => page.evaluate(expression))
        await page.screenshot({ path: path.join(out, `mobile-home-${scheme}.png`) })
      }
      notes.desktop = await readLayout(page, { width: 1280, height: 900 }, false)
    },
    async afterTurn({ page, notes }) {
      notes.rippleGone = await page.locator(RIPPLE).count() === 0
    },
    async assert({ session, notes }) {
      const phone = notes.phone ?? {}
      const desktop = notes.desktop ?? {}
      const left = (phone.left ?? 0) - (phone.stackLeft ?? 0)
      const right = (phone.stackRight ?? 0) - (phone.right ?? 0)
      return [
        check('水波纹覆盖手机与宽屏首页且不拦截点击，进入会话后移除',
          phone.ripple && desktop.ripple && notes.rippleGone, JSON.stringify({ phone: phone.ripple, desktop: desktop.ripple, gone: notes.rippleGone })),
        check('手机首页的面板左右余量相等', Math.abs(left - right) <= 1, `left=${left}px right=${right}px`),
        check('热力格留在面板内且页面没有横向滚动', phone.heatLeft !== null && phone.heatLeft >= phone.left && phone.heatRight <= phone.right && phone.overflow === false, JSON.stringify(phone)),
        check('宽屏下面板继续与输入卡左缘对齐', Math.abs((desktop.left ?? 0) - (desktop.cardLeft ?? 0)) <= 1, JSON.stringify(desktop)),
        check('控制台没有异常', session.problems.length === 0, session.problems.slice(0, 3).join(' | ')),
      ]
    },
  }
}

export { mobileHomeScenario }
