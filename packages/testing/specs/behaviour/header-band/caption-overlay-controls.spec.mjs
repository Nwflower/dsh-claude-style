/**
 * Controls another plugin contributes to the public shell overlay stand in the
 * Windows caption row, where this skin lifts the title and the header's control
 * clusters. The pass keeps its pieces clear of such a control, follows one that
 * grows, hides or leaves, and leaves the items of an open menu alone — at the
 * page's own zoom as well.
 *
 * @capability header-band
 * @features header-band
 * @risk A control another plugin contributes to the caption row is drawn over by the lifted clusters, the title or the tabs, at any page zoom; a control that grows, hides or leaves is followed late or not at all; or an open menu's own items push the title and tools out of place.
 */
import { host, spec, surface } from '../../fixtures/behaviour.mjs'
import { CLASSES, HEADER, mountCaptionHeader, samePlacement } from '../../fixtures/caption-header.mjs'

/** The public slot other plugins contribute their overlay controls to. */
const OVERLAY = host.attributes('shell.overlay-slot')
/** The root slot the shell's overlay stands in, as the host mounts it. */
const ROOT = host('shell.root-slot')
/** The page's own zoom, which a box the reader sees is measured through. */
const ZOOM = surface.attribute('skin.page-zoom')
const OVERLAY_ID = 'specShellOverlay'
const CONTROL_ID = 'specOverlayControl'

/**
 * Stand a control of the public shell overlay on `box`, the way its own owner
 * places it; `inMenu` puts it inside an open menu instead.
 */
async function stand(t, box, inMenu = false) {
  await t.page.evaluate(([overlayAttrs, overlayId, controlId, box, inMenu, zoomAttr, rootSelector]) => {
    let overlay = document.getElementById(overlayId)
    if (overlay === null) {
      overlay = document.createElement('div')
      overlay.id = overlayId
      for (const [name, value] of overlayAttrs) overlay.setAttribute(name, value)
      // The seat stands in the shell's own root, so the page's zoom draws it as it draws the header.
      overlay.style.cssText = 'position:fixed;inset:0 auto auto 0;width:0;height:0'
      document.querySelector(rootSelector).append(overlay)
    }
    document.getElementById(controlId)?.remove()
    const control = document.createElement('button')
    control.id = controlId
    control.textContent = 'Restart'
    // The box is where the reader sees the place; the styles are written in the page's own pixels.
    const zoom = Number(document.body.getAttribute(zoomAttr) ?? '1')
    control.style.cssText = `position:absolute;left:${box.left / zoom}px;top:${box.top / zoom}px;width:${box.width / zoom}px;height:${box.height / zoom}px;padding:0`
    if (inMenu) {
      const card = document.createElement('div')
      card.setAttribute('role', 'menu')
      card.style.cssText = 'position:absolute;left:0;top:0;width:0;height:0'
      card.append(control)
      overlay.append(card)
    } else {
      overlay.append(control)
    }
  }, [OVERLAY, OVERLAY_ID, CONTROL_ID, box, inMenu, ZOOM, ROOT])
  await t.settle()
}

/** Where every piece stands, as the reader sees it. */
const boxes = (t) => t.page.evaluate(([id, classes, controlId, zoomAttr]) => {
  const header = document.getElementById(id)
  const box = (element) => {
    const rect = element.getBoundingClientRect()
    return { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom, width: rect.width, height: rect.height }
  }
  const control = document.getElementById(controlId)
  return {
    zoom: Number(document.body.getAttribute(zoomAttr) ?? '1'),
    control: control === null ? null : box(control),
    corner: box(header.querySelector('.' + classes.corner)),
    utilities: box(header.querySelector('.' + classes.utilities)),
    tabs: box(header.querySelector('.' + classes.tablist)),
    trail: box(header.querySelector('.' + classes.trail)),
    title: box(header.querySelector('.' + classes.title)),
  }
}, [HEADER, CLASSES, CONTROL_ID, ZOOM])

/**
 * Stand a control on the place where the corner cluster stands, and read that
 * every lifted piece keeps clear of it with the row's own air.
 */
async function standClear(t) {
  const before = await boxes(t)
  await stand(t, before.corner)
  const arrived = await boxes(t)
  // The air the row keeps between its own clusters, which it keeps from a control too.
  const air = before.corner.left - before.utilities.right
  t.expectThat.boxesApart(arrived.control, arrived.corner, 'the corner cluster stands clear of the control')
  t.expectThat.boxesApart(arrived.control, arrived.utilities, 'the utilities stand clear of the control')
  t.expectThat.boxesApart(arrived.control, arrived.tabs, 'the tabs stand clear of the control')
  t.expectThat.boxesApart(arrived.control, arrived.trail, 'the cluster beside the title stands clear of the control')
  t.expectThat.boxesApart(arrived.control, arrived.title, 'the title stands clear of the control')
  // The pass writes whole page pixels, so the air may come out half a page pixel short.
  t.expectThat.equal(arrived.control.left - arrived.corner.right >= air - 0.5 * arrived.zoom, true, 'the corner keeps the row\'s own air from the control')
  t.expectThat.equal(arrived.corner.right < before.corner.right, true, 'the corner moved off the place the control took')
  return { before, arrived, air }
}

export default spec({ page: 'desktop', bands: ['wide', 'compact'] }, ({ test }) => {
  test('the lifted pieces keep clear of a control another plugin stands in the caption row', async (t) => {
    await mountCaptionHeader(t)
    // A control arrives on the place where the corner cluster stands.
    const { before, arrived, air } = await standClear(t)
    t.expectThat.equal(Math.abs(arrived.corner.left - arrived.utilities.right - air) <= 0.5, true, 'the two clusters keep the air between them')

    // Its own owner widens the control toward the row's middle, and the pieces follow without being asked.
    await t.page.evaluate(([controlId, width]) => {
      const control = document.getElementById(controlId)
      const box = control.getBoundingClientRect()
      control.style.left = (box.left - width) + 'px'
      control.style.width = (box.width + width) + 'px'
    }, [CONTROL_ID, before.corner.width])
    await t.settle()
    const grown = await boxes(t)
    t.expectThat.boxesApart(grown.control, grown.corner, 'the corner follows a control that grew')
    t.expectThat.boxesApart(grown.control, grown.utilities, 'the utilities follow a control that grew')
    t.expectThat.equal(grown.corner.right < arrived.corner.right, true, 'a wider control moves the corner further')

    // The control hides: its place is free again.
    await t.page.evaluate((controlId) => {
      document.getElementById(controlId).style.display = 'none'
    }, CONTROL_ID)
    await t.settle()
    const hidden = await boxes(t)
    t.expectThat.equal(samePlacement(hidden.corner, before.corner), true, 'a hidden control leaves the corner where it stood')

    // An open menu's own item on the same place is not a control of the caption row.
    await stand(t, before.corner, true)
    const menu = await boxes(t)
    t.expectThat.equal(samePlacement(menu.corner, before.corner), true, 'an open menu\'s item leaves the corner where it stood')

    // The contribution leaves the page altogether.
    await t.page.evaluate((overlayId) => document.getElementById(overlayId).remove(), OVERLAY_ID)
    await t.settle()
    const left = await boxes(t)
    t.expectThat.equal(samePlacement(left, before), true, 'the pieces stand where they did before the contribution arrived')
  })

  test('the lifted pieces keep clear of a control another plugin stands in the caption row at a page zoom', async (t) => {
    await t.prefs({ pageZoom: '125' })
    await mountCaptionHeader(t)
    await standClear(t)
  })
})
