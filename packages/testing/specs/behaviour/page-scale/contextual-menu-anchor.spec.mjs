/**
 * Under page zoom, a contextual host menu anchors its portaled surface to a
 * 0x0 fixed `anchorPoint` span inside the page tree (ui-primitives Menu.tsx),
 * which the real parts walk marks with `part="host-root"`. The skin excludes
 * bare `host-root` from skin ownership so only the hidden 0x0 anchor is
 * counter-scaled while the portaled menu keeps full page zoom at the exact
 * pointer coordinates, and skin-recognized shell/overlay parts (`overlay`,
 * `conversation-header`, etc.) stay untouched at page zoom (D81).
 *
 * @capability page-scale
 * @features core
 * @risk Under page zoom a right-click or row-action context menu opens shifted away from the pointer by the page zoom factor, or a skin-recognized host overlay part gets counter-scaled out of page zoom.
 */
import { MENU_ANCHOR_NAME_PROPERTY, MENU_POSITION_ANCHOR_PROPERTY } from '@dsh-claude-style/contracts/dom'
import { PAGE_PARTS } from '@dsh-claude-style/engine/parts-table'
import { host, spec, surface } from '../../fixtures/behaviour.mjs'
import { partClass } from '../../fixtures/parts.mjs'

const ZOOM = surface.attribute('skin.page-zoom')
const PART = surface.attribute('skin.part')
const DARK_ATTR = host('shell.dark-theme')
const HOST_ROOT_CLASS = partClass(PAGE_PARTS, 'host-root')
const OVERLAY_CLASS = partClass(PAGE_PARTS, 'overlay')

export default spec({ page: 'desktop' }, ({ test }) => {
  for (const zoom of ['1.15', '1.25']) {
    test(`at a page zoom of ${zoom} a contextual menu opens at its pointer coordinates with real host-root part while named overlay parts stay at page zoom`, async (t) => {
      await t.prefs({ pageZoom: String(Math.round(Number(zoom) * 100)) })
      t.expectThat.equal(await t.read.attribute('body', ZOOM), zoom, `the page is drawn at ${zoom}`)
      try {
        for (const dark of [false, true]) {
          const themeLabel = dark ? 'dark' : 'light'
          await t.page.evaluate(([attr, on]) => document.body.toggleAttribute(attr, on), [DARK_ATTR, dark])
          const result = await t.page.evaluate(async ([anchorProp, posProp, partAttr, hostRootClass, overlayClass]) => {
            const wait = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
            const style = document.createElement('style')
            style.textContent = `
              .test-ctx-menu {
                position: fixed;
                position-area: none;
                margin: 0;
                left: max(12px, anchor(left));
                top: max(12px, calc(anchor(bottom) + 4px));
                width: 180px;
                height: 120px;
              }
            `
            document.head.append(style)

            const hostRoot = document.createElement('div')
            const anchor = document.createElement('span')
            // Real hashed host-root class so parts.ts organically stamps and retains
            // data-dsh-claude-part="host-root" rather than wiping a manual attribute.
            anchor.className = hostRootClass
            anchor.style.cssText = `position:fixed;left:120px;top:220px;width:0;height:0;${anchorProp}:--test-ctx-anchor`
            hostRoot.append(anchor)
            document.body.append(hostRoot)

            const menu = document.createElement('div')
            menu.className = 'test-ctx-menu'
            menu.setAttribute('role', 'menu')
            menu.style.setProperty(posProp, '--test-ctx-anchor')

            // A named skin-recognized overlay part on body keeps page zoom rather
            // than being counter-scaled as a generic host floating card.
            const overlayCard = document.createElement('div')
            overlayCard.className = overlayClass
            overlayCard.style.cssText = 'position:fixed;left:160px;top:180px;width:120px;height:60px'

            document.body.append(menu, overlayCard)
            try {
              await wait()
              const aBox = anchor.getBoundingClientRect()
              const mBox = menu.getBoundingClientRect()
              const openState = {
                anchorPart: anchor.getAttribute(partAttr),
                anchorZoom: anchor.style.zoom,
                menuZoom: menu.style.zoom,
                anchorX: Math.round(aBox.left),
                anchorY: Math.round(aBox.top),
                menuX: Math.round(mBox.left),
                menuY: +mBox.top.toFixed(1),
                overlayPart: overlayCard.getAttribute(partAttr),
                overlayZoom: overlayCard.style.zoom,
              }
              menu.remove()
              await wait()
              return { openState, closedAnchorZoom: anchor.style.zoom }
            } finally {
              menu.remove()
              overlayCard.remove()
              hostRoot.remove()
              style.remove()
            }
          }, [MENU_ANCHOR_NAME_PROPERTY, MENU_POSITION_ANCHOR_PROPERTY, PART, HOST_ROOT_CLASS, OVERLAY_CLASS])

          const z = Number(zoom)
          t.expectThat.equal(result.openState.anchorPart, 'host-root', `parts walk stamped host-root on anchor (${themeLabel})`)
          t.expectThat.equal(Math.abs(result.openState.anchorX - 120) <= 1, true, `anchor lands at click X (${themeLabel}: ${JSON.stringify(result)})`)
          t.expectThat.equal(Math.abs(result.openState.anchorY - 220) <= 1, true, `anchor lands at click Y (${themeLabel}: ${JSON.stringify(result)})`)
          t.expectThat.equal(Math.abs(result.openState.menuX - 120) <= 1, true, `menu aligns with click X (${themeLabel}: ${JSON.stringify(result)})`)
          t.expectThat.equal(Math.abs((result.openState.menuY - 220) - 4 * z) <= 1, true, `menu opens 4px*zoom below click Y (${themeLabel}: ${JSON.stringify(result)})`)
          t.expectThat.equal(result.openState.menuZoom, '', `menu surface keeps full page zoom (${themeLabel})`)
          t.expectThat.equal(result.closedAnchorZoom, '', `anchor zoom is removed after menu closes (${themeLabel})`)
          t.expectThat.equal(result.openState.overlayPart, 'overlay', `parts walk stamped overlay on named host overlay (${themeLabel})`)
          t.expectThat.equal(result.openState.overlayZoom, '', `named host overlay part stays at full page zoom (${themeLabel})`)
        }
      } finally {
        await t.page.evaluate((attr) => document.body.removeAttribute(attr), DARK_ATTR)
      }
    })
  }
})
