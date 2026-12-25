/**
 * The host's floating layer in a page drawn at a scale (D43, D81): a card the host
 * positioned from a measurement is drawn where its own numbers put it, in a space
 * one pixel to one pixel with the window, and the teardown hands every card back.
 *
 * @capability page-scale
 * @features engine
 * @risk At a page scale other than 100% every card the host draws lands off the row it belongs to by the factor of the scale, and a menu placed from its own height overlaps the control it opens over by that height's share of the scale.
 */
import { afterEach, expect, test, vi } from 'vitest'
import { MENU_ANCHOR_NAME_PROPERTY, MENU_POSITION_ANCHOR_PROPERTY, SLOT_ITEM_ATTRIBUTE, TOAST_HOLD_PROPERTY, TOOLTIP_ROLE_SELECTOR } from '@dsh-claude-style/contracts/dom'
import { observeMatches } from '@dsh-claude-style/engine/bus'
import { counterScale, installScaledLayer } from '@dsh-claude-style/engine/scaled-layer'
import type { PageScaleVocabulary } from '@dsh-claude-style/engine/scaled-layer'
import { after, drawnAt, drawnScale, resetPage, settle } from './drawn-page'

const vocabulary: PageScaleVocabulary = {
  isOwn: node => node.classList.contains('own'),
  scale: drawnScale,
}

afterEach(resetPage)

/** A card the host measured a row for: a body-level floating box with its own `left` and `top`. */
function hostCard(left: number, top: number, position = 'fixed') {
  const card = document.createElement('div')
  card.style.cssText = `position:${position};left:${left}px;top:${top}px;width:60px;height:40px`
  document.body.append(card)
  return card
}

/** Install the mechanism and register its teardown. */
function installed() {
  const layer = installScaledLayer(vocabulary)
  after(layer.stop)
  return layer
}

/** Where the box is drawn, and what the mechanism has written for it. */
const drawn = (card: HTMLElement) => ({
  left: Math.round(card.getBoundingClientRect().left),
  top: Math.round(card.getBoundingClientRect().top),
  height: Math.round(card.getBoundingClientRect().height),
  zoom: card.style.zoom,
})

test('the scale a card is given is the page\'s, taken out again', () => {
  expect(counterScale(1)).toBe(1)
  expect(counterScale(1.25)).toBe(0.8)
  expect(counterScale(0.8)).toBe(1.25)
  expect(counterScale(1.5)).toBeCloseTo(0.666667, 6)
  // No scale to take out: a page that is not scaled, and a factor that never arrives.
  expect(counterScale(0)).toBe(1)
  expect(counterScale(Number.NaN)).toBe(1)
})

test('a card the host positioned is drawn where its own numbers put it', async () => {
  drawnAt(1.25)
  const card = hostCard(100, 200)
  // Before the mechanism: the box the host wrote is drawn at the square of the scale.
  expect(drawn(card)).toEqual({ left: 125, top: 250, height: 50, zoom: '' })
  installed()
  await settle()
  expect(drawn(card)).toEqual({ left: 100, top: 200, height: 40, zoom: '0.8' })
})

test('a card the host sized is measured the way it is drawn, so a placement from its own height holds', async () => {
  drawnAt(1.25)
  const card = hostCard(100, 200)
  installed()
  await settle()
  // The host places a menu over its trigger as `top = triggerTop - offsetHeight - gap`,
  // in the window's pixels, and the card's own height must fit that space.
  const triggerTop = 400
  const offsetHeight = card.offsetHeight
  const wanted = triggerTop - offsetHeight - 4
  card.style.top = `${wanted}px`
  await settle()
  expect(Math.round(card.getBoundingClientRect().bottom)).toBe(triggerTop - 4)
})

test('the host moving its own card is followed, and the card is written once per move', async () => {
  drawnAt(1.25)
  const card = hostCard(100, 200)
  installed()
  await settle()
  card.style.left = '300px'
  card.style.top = '120px'
  await settle()
  expect(drawn(card)).toEqual({ left: 300, top: 120, height: 40, zoom: '0.8' })
  // The mechanism's own write hears itself: the scale must not be written twice.
  await settle()
  expect(card.style.zoom).toBe('0.8')
})

test('a card the host floats without a fixed position is carried the same way', async () => {
  drawnAt(1.25)
  const card = hostCard(100, 200, 'absolute')
  installed()
  await settle()
  expect(drawn(card)).toEqual({ left: 100, top: 200, height: 40, zoom: '0.8' })
})

test('a node the skin placed itself is left where the skin put it', async () => {
  drawnAt(1.25)
  const card = hostCard(100, 200)
  card.classList.add('own')
  installed()
  await settle()
  expect(drawn(card)).toEqual({ left: 125, top: 250, height: 50, zoom: '' })
})

test('a node the host positions from its own stylesheet needs nothing', async () => {
  drawnAt(1.25)
  // A box the stylesheet places is read at the page's scale once, the way every
  // other length on the page is: with no inline `left` and `top` nothing was
  // measured and written back, so nothing doubles.
  const node = document.createElement('div')
  node.style.cssText = 'position:fixed;top:200px;width:60px;height:40px'
  document.body.append(node)
  installed()
  await settle()
  expect(drawn(node)).toEqual({ left: 0, top: 250, height: 50, zoom: '' })
})

test('the teardown hands every carried card back', async () => {
  drawnAt(1.25)
  const card = hostCard(100, 200)
  const layer = installScaledLayer(vocabulary)
  await settle()
  expect(card.style.zoom).toBe('0.8')
  layer.stop()
  await settle()
  expect(drawn(card)).toEqual({ left: 125, top: 250, height: 50, zoom: '' })
})

test('a card the reader leaves at 100% is handed back with the scale', async () => {
  drawnAt(1.25)
  const card = hostCard(100, 200)
  const layer = installed()
  await settle()
  drawnAt(1)
  layer.settle()
  await settle()
  expect(drawn(card)).toEqual({ left: 100, top: 200, height: 40, zoom: '' })
})

test('a card the host mounts is heard, and the skin is told the page changed', async () => {
  drawnAt(1.25)
  const told: number[] = []
  const layer = installScaledLayer({ ...vocabulary, onChange: () => told.push(told.length) })
  after(layer.stop)
  await settle()
  const card = hostCard(300, 400)
  await settle()
  expect(drawn(card)).toEqual({ left: 300, top: 400, height: 40, zoom: '0.8' })
  expect(told.length).toBeGreaterThan(0)
})

test('the teardown asks the skin for the readings of the page it hands back', async () => {
  drawnAt(1.25)
  let released = 0
  const layer = installScaledLayer({ ...vocabulary, onRelease: () => (released += 1) })
  await settle()
  layer.stop()
  expect(released).toBe(1)
})

test('at 100% scale body cards skip style reads and wake once the scale moves away from 1', async () => {
  drawnAt(1)
  const told: number[] = []
  // cost: D81 — at 100% scale body portals need no counter-scaling and must not trigger computed-style reads.
  const styleReads = vi.spyOn(window, 'getComputedStyle')
  const layer = installScaledLayer({ ...vocabulary, onChange: () => told.push(told.length) })
  after(() => styleReads.mockRestore())
  after(layer.stop)
  const card = hostCard(100, 200)
  await settle()
  expect(styleReads).not.toHaveBeenCalled()
  expect(card.style.zoom).toBe('')
  expect(told.length).toBeGreaterThan(0)

  drawnAt(1.25)
  layer.settle()
  await settle()
  expect(drawn(card)).toEqual({ left: 100, top: 200, height: 40, zoom: '0.8' })
  card.style.left = '240px'
  await settle()
  expect(drawn(card)).toEqual({ left: 240, top: 200, height: 40, zoom: '0.8' })
})

test('a carried card claimed by the skin releases its zoom immediately without leaking', async () => {
  drawnAt(1.25)
  const card = hostCard(100, 200)
  const layer = installed()
  await settle()
  expect(card.style.zoom).toBe('0.8')
  // The skin marks the card as its own without touching its inline style; the
  // next body sync must hand zoom back rather than dropping the tracking entry.
  card.classList.add('own')
  layer.settle()
  await settle()
  expect(card.style.zoom).toBe('')
  expect(drawn(card)).toEqual({ left: 125, top: 250, height: 50, zoom: '' })
})

test('a card inside an inline or stylesheet display:contents body portal is carried and restored on teardown', async () => {
  drawnAt(1.25)
  const sheet = document.createElement('style')
  sheet.textContent = '.test-contents-portal { display: contents; }'
  document.head.append(sheet)
  after(() => sheet.remove())

  const inlinePortal = document.createElement('div')
  inlinePortal.style.display = 'contents'
  const cssPortal = document.createElement('span')
  cssPortal.className = 'test-contents-portal'
  document.body.append(inlinePortal, cssPortal)
  const layer = installed()
  await settle()

  const card = document.createElement('div')
  card.style.cssText = 'position:fixed;left:100px;top:200px;width:60px;height:40px'
  inlinePortal.append(card)
  const hoverCard = document.createElement('div')
  hoverCard.style.cssText = 'position:fixed;left:140px;top:180px;width:80px;height:40px'
  cssPortal.append(hoverCard)
  const ownCard = document.createElement('div')
  ownCard.classList.add('own')
  ownCard.style.cssText = 'position:fixed;left:100px;top:200px;width:60px;height:40px'
  inlinePortal.append(ownCard)
  await settle()

  expect(drawn(card)).toEqual({ left: 100, top: 200, height: 40, zoom: '0.8' })
  expect(drawn(hoverCard)).toEqual({ left: 140, top: 180, height: 40, zoom: '0.8' })
  expect(drawn(ownCard)).toEqual({ left: 125, top: 250, height: 50, zoom: '' })
  layer.stop()
  await settle()
  expect(card.style.zoom).toBe('')
  expect(hoverCard.style.zoom).toBe('')
})

test('a portaled host menu counter-scales only its 0x0 fixed anchorPoint span while keeping the menu at page zoom and button anchors untouched', async () => {
  drawnAt(1.25)
  const sheet = document.createElement('style')
  sheet.textContent = '.test-anchored-menu { position: fixed; left: anchor(left); top: calc(anchor(bottom) + 4px); width: 120px; height: 80px; }'
  document.head.append(sheet)
  after(() => sheet.remove())

  const hostRoot = document.createElement('div')
  const anchor = document.createElement('span')
  anchor.style.cssText = `position:fixed;left:120px;top:240px;width:0;height:0;${MENU_ANCHOR_NAME_PROPERTY}:--test-menu-anchor`
  const buttonAnchor = document.createElement('button')
  buttonAnchor.style.cssText = `position:fixed;left:40px;top:40px;width:80px;height:28px;${MENU_ANCHOR_NAME_PROPERTY}:--test-btn-anchor`
  hostRoot.append(anchor, buttonAnchor)
  document.body.append(hostRoot)
  const layer = installed()
  await settle()
  // While no portaled menu references the anchor, nothing touches it.
  expect(anchor.style.zoom).toBe('')

  const menu = document.createElement('div')
  menu.className = 'test-anchored-menu'
  menu.setAttribute('role', 'menu')
  menu.style.setProperty(MENU_POSITION_ANCHOR_PROPERTY, '--test-menu-anchor')
  const btnMenu = document.createElement('div')
  btnMenu.className = 'test-anchored-menu'
  btnMenu.setAttribute('role', 'menu')
  btnMenu.style.setProperty(MENU_POSITION_ANCHOR_PROPERTY, '--test-btn-anchor')
  document.body.append(menu, btnMenu)
  await settle()

  expect(anchor.style.zoom).toBe('0.8')
  expect(Math.round(anchor.getBoundingClientRect().left)).toBe(120)
  expect(Math.round(anchor.getBoundingClientRect().top)).toBe(240)
  // The menu surface itself carries no inline left/top, so it keeps full page zoom
  // while CSS anchor positioning places it right below the pointer coordinates.
  expect(menu.style.zoom).toBe('')
  expect(Math.round(menu.getBoundingClientRect().left)).toBe(120)
  expect(Math.round(menu.getBoundingClientRect().top)).toBe(245)
  // Non-0x0 button anchors must stay untouched at page zoom.
  expect(buttonAnchor.style.zoom).toBe('')

  // Moving the anchor and changing page zoom while the menu stays open tracks cleanly.
  anchor.style.left = '200px'
  anchor.style.top = '300px'
  await settle()
  expect(Math.round(menu.getBoundingClientRect().left)).toBe(200)
  expect(Math.round(menu.getBoundingClientRect().top)).toBe(305)

  drawnAt(1.5)
  layer.settle()
  await settle()
  expect(anchor.style.zoom).toBe('0.666667')
  expect(Math.round(menu.getBoundingClientRect().left)).toBe(200)

  drawnAt(1)
  layer.settle()
  await settle()
  expect(anchor.style.zoom).toBe('')

  // Restoring zoom and closing the portaled menu hands the anchor span back.
  drawnAt(1.25)
  layer.settle()
  await settle()
  expect(anchor.style.zoom).toBe('0.8')
  menu.remove()
  await settle()
  expect(anchor.style.zoom).toBe('')
})

test('an anchor-centered host toast writing only inline left is carried while stylesheet toasts stay untouched', async () => {
  drawnAt(1.25)
  const anchored = document.createElement('div')
  anchored.setAttribute('role', 'alert')
  anchored.style.cssText = `position:fixed;left:400px;width:120px;height:32px;${TOAST_HOLD_PROPERTY}:4000ms`
  document.body.append(anchored)
  const centered = document.createElement('div')
  centered.setAttribute('role', 'alert')
  centered.style.cssText = `position:fixed;top:40px;width:120px;height:32px;${TOAST_HOLD_PROPERTY}:4000ms`
  document.body.append(centered)
  installed()
  await settle()
  expect(anchored.style.zoom).toBe('0.8')
  expect(Math.round(anchored.getBoundingClientRect().left)).toBe(400)
  expect(centered.style.zoom).toBe('')
})

test('fixed non-portaled tooltips handle dynamic mount, delayed placement, and ancestor carry transitions without double-scaling', async () => {
  drawnAt(1.25)
  const hostRoot = document.createElement('div')
  document.body.append(hostRoot)
  const layer = installed()
  await settle()

  // Dynamic arrival with visibility:hidden before left/top are written (Tooltip.tsx two-phase mount).
  const fixedTip = document.createElement('span')
  fixedTip.setAttribute('role', 'tooltip')
  fixedTip.style.cssText = 'position:fixed;visibility:hidden;width:100px;height:24px'
  const absTip = document.createElement('span')
  absTip.setAttribute('role', 'tooltip')
  absTip.style.cssText = 'position:absolute;left:10px;top:20px;width:100px;height:24px'
  hostRoot.append(fixedTip, absTip)
  await settle()
  expect(fixedTip.style.zoom).toBe('')

  fixedTip.style.left = '280px'
  fixedTip.style.top = '40px'
  fixedTip.style.visibility = 'visible'
  await settle()
  expect(drawn(fixedTip)).toEqual({ left: 280, top: 40, height: 24, zoom: '0.8' })
  expect(absTip.style.zoom).toBe('')

  // Ancestor style transition: parent starts uncarried with nested carried tooltip,
  // then gains inline left/top (nested tooltip must drop zoom to avoid 0.8 * 0.8),
  // then clears left/top (nested tooltip must regain zoom).
  const parentCard = document.createElement('div')
  parentCard.style.cssText = 'position:fixed;width:200px;height:120px'
  const nestedTip = document.createElement('span')
  nestedTip.setAttribute('role', 'tooltip')
  nestedTip.style.cssText = 'position:fixed;left:120px;top:220px;width:80px;height:24px'
  parentCard.append(nestedTip)
  document.body.append(parentCard)
  await settle()
  expect(parentCard.style.zoom).toBe('')
  expect(nestedTip.style.zoom).toBe('0.8')

  parentCard.style.left = '100px'
  parentCard.style.top = '200px'
  await settle()
  expect(parentCard.style.zoom).toBe('0.8')
  expect(nestedTip.style.zoom).toBe('')
  expect(Math.round(nestedTip.getBoundingClientRect().left)).toBe(120)

  // Parent becoming skin-owned releases parent zoom AND restores nested tooltip zoom in one pass.
  parentCard.classList.add('own')
  layer.settle()
  await settle()
  expect(parentCard.style.zoom).toBe('')
  expect(nestedTip.style.zoom).toBe('0.8')
  expect(Math.round(nestedTip.getBoundingClientRect().left)).toBe(120)

  // Unowning then clearing inline left/top via style mutation also restores nested tooltip zoom.
  parentCard.classList.remove('own')
  layer.settle()
  await settle()
  expect(parentCard.style.zoom).toBe('0.8')
  expect(nestedTip.style.zoom).toBe('')

  parentCard.style.removeProperty('left')
  parentCard.style.removeProperty('top')
  await settle()
  expect(parentCard.style.zoom).toBe('')
  expect(nestedTip.style.zoom).toBe('0.8')
})

test('at 100% scale portals, anchored menus, tooltips and dynamic mounts incur zero computed-style reads', async () => {
  drawnAt(1)
  const portal = document.createElement('div')
  portal.style.display = 'contents'
  const portalCard = document.createElement('div')
  portalCard.style.cssText = 'position:fixed;left:100px;top:200px;width:60px;height:40px'
  portal.append(portalCard)
  const anchor = document.createElement('span')
  anchor.style.cssText = `position:fixed;left:120px;top:240px;width:0;height:0;${MENU_ANCHOR_NAME_PROPERTY}:--test-100-anchor`
  const menu = document.createElement('div')
  menu.setAttribute('role', 'menu')
  menu.style.cssText = `position:fixed;${MENU_POSITION_ANCHOR_PROPERTY}:--test-100-anchor;width:120px;height:80px`
  const tip = document.createElement('span')
  tip.setAttribute('role', 'tooltip')
  tip.style.cssText = 'position:fixed;left:280px;top:40px;width:100px;height:24px'
  document.body.append(portal, anchor, menu, tip)

  // cost: D81 — at 100% scale no portal, menu anchor or tooltip observer may probe computed styles.
  const styleReads = vi.spyOn(window, 'getComputedStyle')
  const layer = installScaledLayer(vocabulary)
  after(() => styleReads.mockRestore())
  after(layer.stop)
  await settle()

  // Post-install dynamic mount at 100% scale must also stay free of style reads.
  const lateTip = document.createElement('span')
  lateTip.setAttribute('role', 'tooltip')
  lateTip.style.cssText = 'position:fixed;left:300px;top:60px;width:100px;height:24px'
  document.body.append(lateTip)
  await settle()

  expect(styleReads).not.toHaveBeenCalled()
  expect(portalCard.style.zoom).toBe('')
  expect(anchor.style.zoom).toBe('')
  expect(tip.style.zoom).toBe('')
  expect(lateTip.style.zoom).toBe('')
})

test('inline anchor() / anchor-size() insets, full-window inset layers, slot wrappers and non-toast single-axis cards stay untouched', async () => {
  drawnAt(1.25)
  const anchorCard = document.createElement('div')
  anchorCard.style.cssText = 'position:fixed;left:anchor(left);top:anchor(bottom);width:80px;height:40px'
  const anchorSizeCard = document.createElement('div')
  anchorSizeCard.style.cssText = 'position:fixed;left:anchor-size(width);top:20px;width:80px;height:40px'
  const fullWindowLayer = document.createElement('div')
  fullWindowLayer.style.cssText = 'position:fixed;inset:0'
  const slotWrapper = document.createElement('div')
  slotWrapper.setAttribute(SLOT_ITEM_ATTRIBUTE, '')
  slotWrapper.style.display = 'contents'
  const slotChild = document.createElement('div')
  slotChild.style.cssText = 'position:fixed;left:100px;top:160px;width:60px;height:40px'
  slotWrapper.append(slotChild)
  const anchorToast = document.createElement('div')
  anchorToast.setAttribute('role', 'alert')
  anchorToast.style.cssText = `position:fixed;left:anchor(center);width:120px;height:32px;${TOAST_HOLD_PROPERTY}:4000ms`
  const nonAlertLeft = document.createElement('div')
  nonAlertLeft.style.cssText = `position:fixed;left:400px;width:120px;height:32px;${TOAST_HOLD_PROPERTY}:4000ms`
  const alertWithoutHold = document.createElement('div')
  alertWithoutHold.setAttribute('role', 'alert')
  alertWithoutHold.style.cssText = 'position:fixed;left:400px;width:120px;height:32px'
  document.body.append(anchorCard, anchorSizeCard, fullWindowLayer, slotWrapper, anchorToast, nonAlertLeft, alertWithoutHold)
  installed()
  await settle()

  expect(anchorCard.style.zoom).toBe('')
  expect(anchorSizeCard.style.zoom).toBe('')
  expect(fullWindowLayer.style.zoom).toBe('')
  expect(slotChild.style.zoom).toBe('')
  expect(anchorToast.style.zoom).toBe('')
  expect(nonAlertLeft.style.zoom).toBe('')
  expect(alertWithoutHold.style.zoom).toBe('')
})

test('two-level display:contents portals follow dynamic display transitions and release cards on removal', async () => {
  drawnAt(1.25)
  const sheet = document.createElement('style')
  sheet.textContent = '.test-dyn-portal { display: contents; }'
  document.head.append(sheet)
  after(() => sheet.remove())

  const outer = document.createElement('div')
  outer.className = 'test-dyn-portal'
  const inner = document.createElement('div')
  inner.style.display = 'contents'
  const card = document.createElement('div')
  card.style.cssText = 'position:fixed;left:100px;top:160px;width:60px;height:40px'
  inner.append(card)
  outer.append(inner)
  document.body.append(outer)
  installed()
  await settle()
  expect(drawn(card)).toEqual({ left: 100, top: 160, height: 40, zoom: '0.8' })

  // Switching outer wrapper from display:contents to display:none drops portal unwrapping and restores card zoom.
  outer.style.display = 'none'
  await settle()
  expect(card.style.zoom).toBe('')

  // Clearing inline display restores stylesheet display:contents without any body childList mutation.
  outer.style.display = ''
  await settle()
  expect(drawn(card)).toEqual({ left: 100, top: 160, height: 40, zoom: '0.8' })

  // Removing the portal wrapper releases carried children.
  outer.remove()
  await settle()
  expect(card.style.zoom).toBe('')
})

test('menu anchor lookup recovers from late mount, follows live position-anchor/anchor-name changes, and handles stylesheet 0x0 anchors', async () => {
  drawnAt(1.25)
  const sheet = document.createElement('style')
  sheet.textContent = '.test-zero-anchor { position: fixed; width: 0; height: 0; }'
  document.head.append(sheet)
  after(() => sheet.remove())

  const hostRoot = document.createElement('div')
  const menu = document.createElement('div')
  menu.setAttribute('role', 'menu')
  menu.style.cssText = `position:fixed;${MENU_POSITION_ANCHOR_PROPERTY}:--late-a;width:120px;height:80px`
  document.body.append(hostRoot, menu)
  const layer = installed()
  await settle()

  // Anchor mounts after the menu is already open: must not be stuck behind a negative cache entry.
  const anchorA = document.createElement('span')
  anchorA.style.cssText = `position:fixed;left:90px;top:150px;width:0;height:0;${MENU_ANCHOR_NAME_PROPERTY}:--late-a`
  const anchorB = document.createElement('span')
  anchorB.className = 'test-zero-anchor'
  anchorB.style.cssText = `left:140px;top:210px;${MENU_ANCHOR_NAME_PROPERTY}:--late-b`
  hostRoot.append(anchorA, anchorB)
  layer.settle()
  await settle()
  expect(anchorA.style.zoom).toBe('0.8')
  expect(anchorB.style.zoom).toBe('')

  // Re-pointing position-anchor on an open menu hands back the old anchor and carries the new CSS-class 0x0 anchor.
  menu.style.setProperty(MENU_POSITION_ANCHOR_PROPERTY, '--late-b')
  await settle()
  expect(anchorA.style.zoom).toBe('')
  expect(anchorB.style.zoom).toBe('0.8')

  // Growing the anchor away from 0x0 releases zoom immediately.
  anchorB.style.width = '64px'
  anchorB.style.height = '24px'
  await settle()
  expect(anchorB.style.zoom).toBe('')

  // Restoring 0x0 re-carries it; clearing anchor-name on the anchor itself releases zoom.
  anchorB.style.removeProperty('width')
  anchorB.style.removeProperty('height')
  await settle()
  expect(anchorB.style.zoom).toBe('0.8')
  anchorB.style.removeProperty(MENU_ANCHOR_NAME_PROPERTY)
  await settle()
  expect(anchorB.style.zoom).toBe('')

  // Re-attaching anchor-name and removing position-anchor from the menu hands the anchor back.
  anchorB.style.setProperty(MENU_ANCHOR_NAME_PROPERTY, '--late-b')
  layer.settle()
  await settle()
  expect(anchorB.style.zoom).toBe('0.8')
  menu.style.removeProperty(MENU_POSITION_ANCHOR_PROPERTY)
  await settle()
  expect(anchorB.style.zoom).toBe('')
})

test('three-level nested propagation respects document order regardless of watch order, and non-scaling ancestor zoom is ignored', async () => {
  drawnAt(1.25)
  const outerCard = document.createElement('div')
  outerCard.style.cssText = 'position:fixed;width:220px;height:140px'
  const deepTip = document.createElement('span')
  deepTip.setAttribute('role', 'tooltip')
  deepTip.style.cssText = 'position:fixed;left:160px;top:240px;width:80px;height:24px'
  outerCard.append(deepTip)
  document.body.append(outerCard)
  installed()
  await settle()
  // deepTip is watched BEFORE midTip is inserted above it.
  expect(deepTip.style.zoom).toBe('0.8')

  const midTip = document.createElement('span')
  midTip.setAttribute('role', 'tooltip')
  midTip.style.cssText = 'position:fixed;left:120px;top:200px;width:120px;height:60px'
  outerCard.append(midTip)
  midTip.append(deepTip)
  await settle()
  expect(midTip.style.zoom).toBe('0.8')
  expect(deepTip.style.zoom).toBe('')

  // outerCard becomes carried -> both midTip and deepTip release zoom.
  outerCard.style.left = '80px'
  outerCard.style.top = '100px'
  await settle()
  expect(outerCard.style.zoom).toBe('0.8')
  expect(midTip.style.zoom).toBe('')
  expect(deepTip.style.zoom).toBe('')

  // outerCard releases zoom -> propagation must visit midTip BEFORE deepTip so deepTip is not double-scaled.
  outerCard.style.removeProperty('left')
  outerCard.style.removeProperty('top')
  await settle()
  expect(outerCard.style.zoom).toBe('')
  expect(midTip.style.zoom).toBe('0.8')
  expect(deepTip.style.zoom).toBe('')

  // Non-scaling inline zoom keywords on an ancestor must not suppress counter-scaling, while real zoom does.
  const neutralHost = document.createElement('div')
  neutralHost.style.zoom = '100%'
  const neutralTip = document.createElement('span')
  neutralTip.setAttribute('role', 'tooltip')
  neutralTip.style.cssText = 'position:fixed;left:220px;top:80px;width:90px;height:24px'
  neutralHost.append(neutralTip)
  const scaledHost = document.createElement('div')
  scaledHost.style.zoom = '0.8'
  const scaledTip = document.createElement('span')
  scaledTip.setAttribute('role', 'tooltip')
  scaledTip.style.cssText = 'position:fixed;left:220px;top:120px;width:90px;height:24px'
  scaledHost.append(scaledTip)
  document.body.append(neutralHost, scaledHost)
  await settle()
  expect(neutralTip.style.zoom).toBe('0.8')
  expect(scaledTip.style.zoom).toBe('')
})

test('stop is idempotent, blocks late settle calls, and ignores callbacks firing mid-dispatch', async () => {
  drawnAt(1.25)
  let released = 0
  let layer: ReturnType<typeof installScaledLayer> | null = null
  const stopper = observeMatches<HTMLElement>(TOOLTIP_ROLE_SELECTOR, () => layer?.stop())
  after(stopper.release)

  const card = hostCard(100, 200)
  layer = installScaledLayer({ ...vocabulary, onRelease: () => (released += 1) })
  await settle()
  expect(card.style.zoom).toBe('0.8')

  // Mounting a tooltip fires `stopper` before `layer`'s own observeMatches listener in the same batch;
  // `layer.stop()` must release everything and block the second listener from re-carrying.
  const tip = document.createElement('span')
  tip.setAttribute('role', 'tooltip')
  tip.style.cssText = 'position:fixed;left:240px;top:80px;width:90px;height:24px'
  document.body.append(tip)
  await settle()
  expect(released).toBe(1)
  expect(card.style.zoom).toBe('')
  expect(tip.style.zoom).toBe('')

  // Second stop and post-stop settle must stay no-ops.
  layer.stop()
  layer.settle()
  await settle()
  expect(released).toBe(1)
  expect(card.style.zoom).toBe('')
  expect(tip.style.zoom).toBe('')
})

test('tooltips changing role in-place release zoom and late-assigned tooltips are carried without detach', async () => {
  drawnAt(1.25)
  const hostRoot = document.createElement('div')
  const node = document.createElement('span')
  node.setAttribute('role', 'tooltip')
  node.style.cssText = 'position:fixed;left:200px;top:60px;width:90px;height:24px'
  const late = document.createElement('span')
  late.style.cssText = 'position:fixed;left:220px;top:90px;width:90px;height:24px'
  hostRoot.append(node, late)
  document.body.append(hostRoot)
  installed()
  await settle()
  expect(node.style.zoom).toBe('0.8')
  expect(late.style.zoom).toBe('')

  // Removing role in-place (without detaching from DOM) must immediately hand back zoom and stop re-applying it.
  node.removeAttribute('role')
  await settle()
  expect(node.style.zoom).toBe('')
  node.style.left = '260px'
  await settle()
  expect(node.style.zoom).toBe('')

  // Adding role="tooltip" to an already-connected node carries it immediately.
  late.setAttribute('role', 'tooltip')
  await settle()
  expect(late.style.zoom).toBe('0.8')
  // Marking a watched tooltip skin-owned via class clears zoom immediately without explicit settle().
  late.classList.add('own')
  await settle()
  expect(late.style.zoom).toBe('')
  late.classList.remove('own')
  late.setAttribute('role', 'status')
  await settle()
  expect(late.style.zoom).toBe('')
})

test('reused hidden menus release detached anchors immediately and counter-scale newly mounted anchors with the same name', async () => {
  drawnAt(1.25)
  const hostRoot = document.createElement('div')
  const firstAnchor = document.createElement('span')
  firstAnchor.style.cssText = `position:fixed;left:110px;top:170px;width:0;height:0;${MENU_ANCHOR_NAME_PROPERTY}:--reused-anchor`
  hostRoot.append(firstAnchor)
  const menu = document.createElement('div')
  menu.setAttribute('role', 'menu')
  menu.style.cssText = `position:fixed;${MENU_POSITION_ANCHOR_PROPERTY}:--reused-anchor;width:120px;height:80px`
  document.body.append(hostRoot, menu)
  installed()
  await settle()
  expect(firstAnchor.style.zoom).toBe('0.8')

  // Menu stays mounted (hidden/pooled) while old anchor detaches: zoom must be handed back immediately.
  menu.style.display = 'none'
  firstAnchor.remove()
  await settle()
  expect(firstAnchor.style.zoom).toBe('')

  // Re-opening the same menu with a fresh anchor reusing the exact same anchor-name must carry the new anchor.
  const secondAnchor = document.createElement('span')
  secondAnchor.style.cssText = `position:fixed;left:190px;top:250px;width:0;height:0;${MENU_ANCHOR_NAME_PROPERTY}:--reused-anchor`
  hostRoot.append(secondAnchor)
  menu.style.display = ''
  await settle()
  expect(secondAnchor.style.zoom).toBe('0.8')
  expect(Math.round(secondAnchor.getBoundingClientRect().left)).toBe(190)

  // Marking a cached anchor skin-owned must clear zoom and stay unzoomed across subsequent body syncs.
  secondAnchor.classList.add('own')
  await settle()
  expect(secondAnchor.style.zoom).toBe('')
  const sibling = document.createElement('div')
  document.body.append(sibling)
  await settle()
  expect(secondAnchor.style.zoom).toBe('')
  sibling.remove()
})
