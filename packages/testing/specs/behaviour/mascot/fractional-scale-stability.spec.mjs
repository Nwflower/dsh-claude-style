/**
 * At fractional effective scales (125% / 200% DPI combined with 120% or 115%
 * page zoom), the mascot canvas renders static idle frames with zero pixel
 * jitter, keeps the crab's body stationary across blinks, and updates ink tint
 * on dark theme toggles without mutating the DOM.
 *
 * @capability mascot
 * @features mascot, shared
 * @risk At fractional pageZoom × devicePixelRatio, sprite cells jitter by 1px at 12.5 Hz while idle or twitch vertically when blinking.
 */
import { DARK_THEME_ATTRIBUTE } from '@dsh-claude-style/contracts/dom'
import { CONVERSATION_PARTS } from '@dsh-claude-style/engine/parts-table'
import { spec, host } from '../../fixtures/behaviour.mjs'

const CONV_ID = 'mascot-scale-stability-conv'
const STACK_STEM = Object.keys(CONVERSATION_PARTS).find(stem => CONVERSATION_PARTS[stem] === 'composer-stack')

async function mountConversationCrab(t) {
  await t.page.evaluate(([id, phase, scroller, sessionAttr, seatAttr, stackClass]) => {
    const existing = document.getElementById(id)
    if (existing !== null) existing.remove()
    const conv = document.createElement('div')
    conv.id = id
    conv.setAttribute(phase, 'active')
    conv.setAttribute(scroller, '')
    conv.style.paddingTop = '120px'
    const content = document.createElement('div')
    content.setAttribute(sessionAttr, 'smoke-deepy')
    const seat = document.createElement('div')
    seat.setAttribute(seatAttr, '')
    const stack = document.createElement('div')
    stack.className = stackClass
    stack.style.cssText = 'width:720px;height:90px;margin:0 auto;border:1px solid #ccc;border-radius:16px;background:#fff;'
    stack.textContent = 'input'
    seat.append(stack)
    content.append(seat)
    conv.append(content)
    document.body.append(conv)
  }, [CONV_ID, host('shell.phase'), host.attribute('chat.scroller'), host('conversation.session-attribute'),
    host.attribute('composer.seat'), `_${STACK_STEM}_x_1`])
  await t.page.waitForSelector(`${t.surface('mascot.crab')}[${t.surface.attribute('mascot.animation')}="idle"]`, { timeout: 5000 })
}

async function decodeRgba(t, shot) {
  return t.page.evaluate(async (uri) => {
    const img = new Image()
    img.src = uri
    await img.decode()
    const cv = document.createElement('canvas')
    cv.width = img.naturalWidth
    cv.height = img.naturalHeight
    const g = cv.getContext('2d')
    g.drawImage(img, 0, 0)
    return { width: cv.width, height: cv.height, data: Array.from(g.getImageData(0, 0, cv.width, cv.height).data) }
  }, `data:image/png;base64,${shot.toString('base64')}`)
}

function diffPixels(a, b, skipBand = null) {
  let changed = 0
  for (let y = 0; y < a.height; y++) {
    if (skipBand !== null && y >= skipBand[0] && y <= skipBand[1]) continue
    for (let x = 0; x < a.width; x++) {
      const i = (y * a.width + x) * 4
      if (a.data[i] !== b.data[i] || a.data[i + 1] !== b.data[i + 1] || a.data[i + 2] !== b.data[i + 2]) changed++
    }
  }
  return changed
}

/** Only compare resting screenshots bracketed by the same canvas frame (D92). */
async function captureRestFrame(t, clip, stripSel) {
  for (let attempt = 0; attempt < 6; attempt++) {
    const before = await t.page.evaluate(sel => document.querySelector(sel).toDataURL(), stripSel)
    const shot = await t.page.screenshot({ clip, scale: 'device' })
    const after = await t.page.evaluate(sel => document.querySelector(sel).toDataURL(), stripSel)
    if (before === after) return { fp: before, rgba: await decodeRgba(t, shot) }
  }
  return null
}

const ZOOMS = [
  { pref: '120', factor: '1.2' },
  { pref: '115', factor: '1.15' },
]

export default spec({ page: 'crab-states', densities: [1.25, 2] }, ({ test }) => {
  for (const { pref, factor } of ZOOMS) {
    test(`at ${pref}% page zoom, the resting crab shows zero idle jitter and zero body shift across blinks`, async t => {
      await t.prefs({ motion: 'full', pageZoom: pref })
      await mountConversationCrab(t)
      await t.page.waitForTimeout(120)

      const appliedZoom = await t.page.evaluate(() => getComputedStyle(document.body).zoom)
      t.expectThat.equal(appliedZoom, factor, `page zoom preference "${pref}" resolved onto body as ${factor}`)

      const stripSel = t.surface('mascot.crab-strip')
      const clip = await t.page.locator(t.surface('mascot.crab-window')).boundingBox()
      t.expectThat.equal(clip !== null && clip.width > 0 && clip.height > 0, true, 'crab window has non-zero bounds')

      await t.page.evaluate((selector) => {
        window.__crabIdleMuts = 0
        const target = document.querySelector(selector)
        window.__crabObs = new MutationObserver(recs => { window.__crabIdleMuts += recs.length })
        window.__crabObs.observe(target, { subtree: true, childList: true, attributes: true })
      }, t.surface('mascot.crab'))

      // Capture 4 bracketed resting frames spaced across the open-eyed hold.
      const captured = []
      for (let i = 0; i < 4; i++) {
        const snap = await captureRestFrame(t, clip, stripSel)
        if (snap !== null) captured.push(snap)
        if (i < 3) await t.page.waitForTimeout(120)
      }

      const openSnap = captured.find(item => captured.filter(other => other.fp === item.fp).length >= 2)
      t.expectThat.equal(openSnap !== undefined, true, 'multiple stable samples share the resting open-eyed frame')
      let maxRestDiff = 0
      for (const item of captured) {
        if (item.fp === openSnap.fp) {
          maxRestDiff = Math.max(maxRestDiff, diffPixels(openSnap.rgba, item.rgba))
        }
      }
      t.expectThat.equal(maxRestDiff, 0, `resting crab frames stay pixel-identical at ${pref}% zoom`)

      // The compositor can take longer than a blink to capture device pixels.
      // Hold the page clock only after the real canvas changes on its own (D92).
      const eyeBand = [Math.floor(openSnap.rgba.height * 0.08), Math.ceil(openSnap.rgba.height * 0.45)]
      const waitForEyes = open => t.page.waitForFunction(
        ([selector, resting, expected]) => (document.querySelector(selector).toDataURL() === resting) === expected,
        [stripSel, openSnap.fp, open], { timeout: 5000 })
      const session = await t.page.context().newCDPSession(t.page)
      let shot
      try {
        await waitForEyes(true)
        await waitForEyes(false)
        await session.send('Emulation.setVirtualTimePolicy', { policy: 'pause' })
        shot = await t.page.screenshot({ clip, scale: 'device' })
      } finally {
        await session.detach()
      }
      const blink = await decodeRgba(t, shot)
      t.expectThat.equal(diffPixels(openSnap.rgba, blink) > 0, true, 'the device screenshot shows the eyes change')
      t.expectThat.equal(diffPixels(openSnap.rgba, blink, eyeBand), 0, 'body and legs stay pixel-identical during blink')

      const crabMuts = await t.page.evaluate(() => {
        window.__crabObs?.disconnect()
        return window.__crabIdleMuts
      })
      t.expectThat.equal(crabMuts, 0, 'idle canvas playback mutates zero DOM nodes or attributes on the crab')
    }, { frames: true })
  }

  test('at 120% page zoom, switching dark theme repaints the crab ink layer immediately', async t => {
    await t.prefs({ motion: 'reduced', pageZoom: '120' })
    await mountConversationCrab(t)
    const appliedZoom = await t.page.evaluate(() => getComputedStyle(document.body).zoom)
    t.expectThat.equal(appliedZoom, '1.2', '120% page zoom applied before dark theme toggle')
    await t.page.evaluate(() => {
      window.__deepy.setStatus('smoke-deepy', { running: true })
      window.__deepy.setTurn('reasoning')
    })
    await t.page.waitForSelector(`${t.surface('mascot.crab')}[${t.surface.attribute('mascot.animation')}="thinking"]`)
    await t.page.waitForTimeout(150)

    const lightData = await t.page.evaluate(sel => document.querySelector(sel).toDataURL(), t.surface('mascot.crab-strip'))
    await t.page.evaluate((attr) => { document.body.setAttribute(attr, '') }, DARK_THEME_ATTRIBUTE)
    await t.page.waitForTimeout(120)
    const darkData = await t.page.evaluate(sel => document.querySelector(sel).toDataURL(), t.surface('mascot.crab-strip'))
    await t.page.evaluate((attr) => { document.body.removeAttribute(attr) }, DARK_THEME_ATTRIBUTE)

    t.expectThat.equal(lightData !== darkData, true, 'toggling dark theme repaints the crab thinking ink layer with the dark tertiary colour')
  })
})
