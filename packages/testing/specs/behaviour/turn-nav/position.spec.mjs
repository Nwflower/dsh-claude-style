/**
 * The conversation navigator's position preference: top left (default), left
 * center, and right center move the rail, flip the card and dashes cleanly on
 * the right edge, and keep pointer steering aligned with the rail's side. Its
 * measurements survive a streamed scroll and are renewed when a layout change
 * moves them.
 *
 * @capability turn-nav
 * @features turn-nav
 * @risk Switching the message navigator position misaligns the rail, leaves stale card edges when flipping left and right, or freezes pointer steering on the wrong side.
 */
import { DARK_THEME_ATTRIBUTE } from '@dsh-claude-style/contracts/dom'
import { CONVERSATION_PARTS } from '@dsh-claude-style/engine/parts-table'
import { host, spec } from '../../fixtures/behaviour.mjs'
import { partClass } from '../../fixtures/parts.mjs'

const PHASE_ATTR = host('shell.phase')
const SESSION_ATTR = host('conversation.session-attribute')
const CONVERSATION_SCROLL_ATTR = host.attribute('chat.scroller')
const CHAT_FLOW_ATTR = host.attribute('chat.flow')
const TURN_ATTR = host('chat.turn-attribute')
const RAIL_FRAME_CLASS = partClass(CONVERSATION_PARTS, 'rail-frame')
const RAIL_SCROLLER_CLASS = partClass(CONVERSATION_PARTS, 'rail-scroller')

async function mountConversation(t, { sessionId, count, current }) {
  const railSelector = t.surface('turn-nav.rail')
  await t.page.evaluate(({
    sessionId, count, current, phaseAttr, sessionAttr, scrollAttr, flowAttr, turnAttr, frameClass, scrollerClass,
  }) => {
    document.querySelector('[data-test-turn-nav]')?.remove()
    const phase = document.createElement('div')
    phase.setAttribute('data-test-turn-nav', '')
    phase.setAttribute(phaseAttr, 'active')
    phase.style.cssText = '--dsh-conversation-viewport-height: 600px; --dsh-composer-height: 120px;'

    const session = document.createElement('div')
    session.setAttribute(sessionAttr, sessionId)
    const scroller = document.createElement('div')
    scroller.setAttribute(scrollAttr, '')
    scroller.style.cssText = 'height:600px;overflow:auto'

    // The chat frame excludes the docked panel. The sticky slot spans only the left gutter.
    const frame = document.createElement('div')
    frame.setAttribute('data-test-chat-frame', '')
    frame.style.cssText = 'position:relative;display:flex;flex-direction:column;height:600px;margin-right:120px'
    const slot = document.createElement('div')
    slot.setAttribute('data-test-slot', '')
    slot.style.cssText = 'position:sticky;top:0;left:0;height:0;width:96px;container-type:inline-size;pointer-events:none'

    const nav = document.createElement('nav')
    nav.className = frameClass
    nav.style.cssText = 'position:absolute;left:12px;top:100px;width:28px'
    const railScroller = document.createElement('div')
    railScroller.className = scrollerClass
    railScroller.style.cssText = 'position:relative;overflow:auto;max-height:200px'
    const marksWrap = document.createElement('div')
    marksWrap.style.cssText = `position:relative;height:${count * 10 + 2}px`
    for (let index = 0; index < count; index += 1) {
      const mark = document.createElement('button')
      mark.type = 'button'
      mark.dataset.index = String(index)
      if (index === current) mark.setAttribute('aria-current', 'true')
      mark.style.cssText = `position:absolute;left:0;right:0;height:10px;top:${1 + index * 10}px`
      marksWrap.appendChild(mark)
    }
    railScroller.appendChild(marksWrap)
    nav.appendChild(railScroller)
    slot.appendChild(nav)

    const flow = document.createElement('div')
    flow.setAttribute(flowAttr, '')
    flow.style.cssText = 'display:flex;flex-direction:column'
    for (const [turn, label] of [[count - 1, 'penultimate question'], [count, 'last question']]) {
      const row = document.createElement('div')
      row.setAttribute(turnAttr, String(turn))
      row.textContent = label
      flow.appendChild(row)
    }

    frame.append(slot, flow)
    scroller.appendChild(frame)
    session.appendChild(scroller)
    phase.appendChild(session)
    document.body.appendChild(phase)
  }, {
    sessionId,
    count,
    current,
    phaseAttr: PHASE_ATTR,
    sessionAttr: SESSION_ATTR,
    scrollAttr: CONVERSATION_SCROLL_ATTR,
    flowAttr: CHAT_FLOW_ATTR,
    turnAttr: TURN_ATTR,
    frameClass: RAIL_FRAME_CLASS,
    scrollerClass: RAIL_SCROLLER_CLASS,
  })
  await t.page.waitForSelector(railSelector, { timeout: 5000 })
  await t.settle()
}

async function readGeometry(t) {
  return t.page.evaluate(({
    railSelector, markSelector, cardSelector, rowSelector, dashSelector, textSelector, currentAttr, openAttr,
  }) => {
    const frame = document.querySelector('[data-test-chat-frame]')
    const rail = document.querySelector(railSelector)
    const mark = rail?.querySelector(`${markSelector}[${currentAttr}]`) ?? null
    const card = document.querySelector(cardSelector)
    const row = card?.querySelector(`${rowSelector}[${currentAttr}]`) ?? null
    const dash = row?.querySelector(dashSelector) ?? null
    const text = row?.querySelector(textSelector) ?? null
    if (frame === null || rail === null) return null
    const frameBox = frame.getBoundingClientRect()
    const railBox = rail.getBoundingClientRect()
    const markBox = mark?.getBoundingClientRect() ?? null
    const cardBox = card?.getBoundingClientRect() ?? null
    const rowBox = row?.getBoundingClientRect() ?? null
    const dashBox = dash?.getBoundingClientRect() ?? null
    const textBox = text?.getBoundingClientRect() ?? null
    return {
      leftOffset: Math.round(railBox.left - frameBox.left),
      rightOffset: Math.round(frameBox.right - railBox.right),
      topOffset: Math.round(railBox.top - frameBox.top),
      centerOffset: Math.round((railBox.top + railBox.bottom) / 2 - frameBox.top),
      cardInsideChat: cardBox !== null && cardBox.left >= frameBox.left && cardBox.right <= frameBox.right,
      cardOpen: card?.getAttribute(openAttr) ?? null,
      cardLeftInline: card instanceof HTMLElement ? card.style.left : null,
      cardRightInline: card instanceof HTMLElement ? card.style.right : null,
      rowGap: rowBox === null || markBox === null ? null : Math.round(rowBox.top - markBox.top),
      leftDashGap: dashBox === null ? null : Math.round(dashBox.left - railBox.left),
      rightDashGap: dashBox === null ? null : Math.round(dashBox.right - railBox.right),
      dashBeforeText: dashBox !== null && textBox !== null ? dashBox.right <= textBox.left : null,
      textBeforeDash: dashBox !== null && textBox !== null ? textBox.right <= dashBox.left : null,
      cardRightOfRail: cardBox !== null ? cardBox.right > railBox.right : null,
      cardLeftOfRail: cardBox !== null ? cardBox.left < railBox.left : null,
    }
  }, {
    railSelector: t.surface('turn-nav.rail'),
    markSelector: t.surface('turn-nav.rail-mark'),
    cardSelector: t.surface('turn-nav.card'),
    rowSelector: t.surface('turn-nav.row'),
    dashSelector: t.surface('turn-nav.dash'),
    textSelector: t.surface('turn-nav.text'),
    currentAttr: t.surface.attribute('turn-nav.current'),
    openAttr: t.surface.attribute('popover.open'),
  })
}

async function openCard(t) {
  await t.page.evaluate((railSelector) => {
    document.querySelector(railSelector)?.dispatchEvent(new PointerEvent('pointerenter'))
  }, t.surface('turn-nav.rail'))
  await t.settle()
}

async function waitFrames(t, frames = 3) {
  await t.page.evaluate((count) => new Promise((resolve) => {
    let left = count
    const step = () => {
      left -= 1
      if (left <= 0) resolve()
      else requestAnimationFrame(step)
    }
    requestAnimationFrame(step)
  }), frames)
}

/** Count the rail-height and host-count reads the skin makes; a scroll must add none. */
async function installReadCounters(t, railSelector) {
  await t.page.evaluate((rail) => {
    const originalStyle = window.getComputedStyle.bind(window)
    const scrollHeight = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollHeight')
    const reads = { style: 0, scrollHeight: 0 }
    window.__turnNavReads = reads
    window.getComputedStyle = (element, pseudo) => {
      if (element instanceof Element && element.closest(rail) !== null) reads.style += 1
      return originalStyle(element, pseudo)
    }
    Object.defineProperty(Element.prototype, 'scrollHeight', {
      configurable: true,
      get() {
        if (this instanceof Element && this.closest('nav') !== null) reads.scrollHeight += 1
        return scrollHeight.get.call(this)
      },
    })
    window.__turnNavRestoreReads = () => {
      window.getComputedStyle = originalStyle
      Object.defineProperty(Element.prototype, 'scrollHeight', scrollHeight)
      delete window.__turnNavReads
      delete window.__turnNavRestoreReads
    }
  }, railSelector)
}

async function restoreReadCounters(t) {
  await t.page.evaluate(() => { window.__turnNavRestoreReads() })
}

export default spec({ page: 'turn-nav' }, ({ test }) => {
  test('all three positions place the rail, align dashes and flip the card cleanly while switching live', async (t) => {
    const positionAttr = t.surface.attribute('turn-nav.position')
    // Band = 600px viewport - 120px composer = 480px; vertical centre = 240px.
    const expectedCenter = 240

    await mountConversation(t, { sessionId: 'smoke-nav', count: 5, current: 4 })
    t.expectThat.equal(await t.read.attribute('body', positionAttr), 'left-top', 'default position is top left')

    await openCard(t)
    const leftTop = await readGeometry(t)
    t.expectThat.equal(leftTop.leftOffset, 12, 'top-left rail stands 12px from the left edge')
    t.expectThat.equal(leftTop.topOffset, 16, 'top-left rail stands 16px from the top edge')
    t.expectThat.equal(leftTop.cardOpen, 'true', 'top-left card opens')
    t.expectThat.equal(leftTop.rowGap, 0, 'top-left current row aligns with its mark')
    t.expectThat.equal(leftTop.leftDashGap, 0, 'top-left dash aligns with the rail left edge')
    t.expectThat.equal(leftTop.dashBeforeText, true, 'top-left row places dash before text')
    t.expectThat.equal(leftTop.cardRightOfRail, true, 'top-left card extends to the right')
    t.expectThat.equal(leftTop.cardRightInline, '', 'top-left card carries no inline right offset')

    await t.prefs({ turnNavPosition: 'left-center' })
    await t.settle()
    t.expectThat.equal(await t.read.attribute('body', positionAttr), 'left-center', 'body mirrors left-center')
    const leftCenter = await readGeometry(t)
    t.expectThat.equal(leftCenter.leftOffset, 12, 'left-center rail stays 12px from the left edge')
    t.expectThat.equal(Math.abs(leftCenter.centerOffset - expectedCenter) <= 1, true, 'left-center rail is vertically centred in the band above the composer')
    t.expectThat.equal(leftCenter.rowGap, 0, 'left-center card follows the rail live without vertical drift')
    t.expectThat.equal(leftCenter.leftDashGap, 0, 'left-center dash stays aligned with the rail left edge')
    t.expectThat.equal(leftCenter.dashBeforeText, true, 'left-center row keeps dash before text')
    t.expectThat.equal(leftCenter.cardRightInline, '', 'left-center card carries no inline right offset')

    await t.prefs({ turnNavPosition: 'right-center' })
    await t.settle()
    t.expectThat.equal(await t.read.attribute('body', positionAttr), 'right-center', 'body mirrors right-center')
    const rightCenter = await readGeometry(t)
    t.expectThat.equal(rightCenter.rightOffset, 12, 'right-center rail stands 12px from the right edge')
    t.expectThat.equal(Math.abs(rightCenter.centerOffset - expectedCenter) <= 1, true, 'right-center rail is vertically centred in the band above the composer')
    t.expectThat.equal(rightCenter.rowGap, 0, 'right-center current row aligns with its mark')
    t.expectThat.equal(rightCenter.rightDashGap, 0, 'right-center dash aligns with the rail right edge')
    t.expectThat.equal(rightCenter.textBeforeDash, true, 'right-center row places text before dash')
    t.expectThat.equal(rightCenter.cardLeftOfRail, true, 'right-center card extends to the left')
    t.expectThat.equal(rightCenter.cardInsideChat, true, 'the whole right-center card fits inside the chat frame')
    t.expectThat.equal(rightCenter.cardLeftInline, '', 'right-center card clears stale inline left offset')

    await t.prefs({ turnNavPosition: 'left-top' })
    await t.settle()
    const restored = await readGeometry(t)
    t.expectThat.equal(restored.leftOffset, 12, 'restored top-left rail returns to left edge')
    t.expectThat.equal(restored.topOffset, 16, 'restored top-left rail returns to top edge')
    t.expectThat.equal(restored.rowGap, 0, 'restored top-left card realigns vertically')
    t.expectThat.equal(restored.leftDashGap, 0, 'restored top-left dash realigns horizontally')
    t.expectThat.equal(restored.cardRightInline, '', 'restored top-left card clears stale inline right offset')
  })

  test('right-center stays reachable with no gutter in a narrow dark chat', async (t) => {
    await mountConversation(t, { sessionId: 'smoke-nav', count: 5, current: 4 })
    await t.page.evaluate((attribute) => {
      document.body.setAttribute(attribute, '')
      document.querySelector('[data-test-chat-frame]').style.width = '600px'
      document.querySelector('[data-test-slot]').style.width = '0px'
    }, DARK_THEME_ATTRIBUTE)
    await t.prefs({ turnNavPosition: 'right-center' })
    await t.settle()
    const rail = await t.page.locator(t.surface('turn-nav.rail')).boundingBox()
    await t.page.mouse.move(rail.x + rail.width / 2, rail.y + rail.height / 2)
    await t.settle()
    const right = await readGeometry(t)
    t.expectThat.equal(right.rightOffset, 1, 'the narrow rail sits one pixel inside the right chat edge')
    t.expectThat.equal(right.cardOpen, 'true', 'hovering the right rail opens the card')
    t.expectThat.equal(right.cardInsideChat, true, 'the card opens inside the narrow chat')
  })

  test('a touch selection in a collapsed gutter reaches the matching native mark in all three positions', async (t) => {
    await mountConversation(t, { sessionId: 'smoke-nav', count: 5, current: 4 })
    await t.page.evaluate(() => {
      const slot = document.querySelector('[data-test-slot]')
      // The main Chat frame hides its native navigator below the gutter needed by the width handle.
      const style = document.createElement('style')
      style.textContent = '@container (width < 74px) { [data-test-slot] > nav { display: none } }'
      slot.appendChild(style)
      slot.style.width = '0px'
      document.querySelector('[data-test-chat-frame]').style.width = '390px'
    })
    const rail = t.surface('turn-nav.rail')
    const mark = t.surface('turn-nav.rail-mark')
    for (const position of ['left-top', 'left-center', 'right-center']) {
      await t.prefs({ turnNavPosition: position })
      await t.settle()
      const side = position === 'right-center' ? 'right' : 'left'
      const geometry = await readGeometry(t)
      t.expectThat.equal(geometry[`${side}Offset`], 1, `${position} keeps the rail at the edge`)
      t.expectThat.equal(await t.read.computed(rail, 'width'), '28px', `${position} keeps the full touch target`)
      t.expectThat.equal(await t.read.computed(mark, 'width', '::before'), '6px', `${position} bounds the dash width`)
      t.expectThat.equal(await t.read.computed(mark, side, '::before'), '2px', `${position} insets the dash from the outer edge`)
      const native = await t.page.evaluate((selector) => {
        const nav = document.querySelector('[data-test-slot] > nav')
        document.querySelector(selector).dispatchEvent(new PointerEvent('pointerdown', { pointerType: 'touch', bubbles: true }))
        return { height: nav.firstElementChild.scrollHeight, visibility: getComputedStyle(nav).visibility }
      }, rail)
      t.expectThat.equal(native.height > 0, true, 'the native mark scroller remains measurable')
      t.expectThat.equal(native.visibility, 'hidden', 'only the skin rail is visible')
      await t.settle()
      const opened = await readGeometry(t)
      t.expectThat.equal(opened.cardOpen, 'true', 'touch opens the card')
      t.expectThat.equal(opened.cardInsideChat, true, 'the card stays inside the chat')
      const pressed = await t.page.evaluate((selector) => {
        const nav = document.querySelector('[data-test-slot] > nav')
        const indexes = []
        const record = event => indexes.push(event.target.dataset.index)
        nav.addEventListener('click', record)
        const row = document.querySelectorAll(selector)[3]
        row.dispatchEvent(new PointerEvent('pointerdown', { pointerType: 'touch', bubbles: true }))
        row.dispatchEvent(new PointerEvent('click', { bubbles: true, detail: 1, pointerType: 'touch' }))
        nav.removeEventListener('click', record)
        return indexes
      }, t.surface('turn-nav.row'))
      t.expectThat.equal(pressed.length, 1, 'one selection presses exactly one native mark')
      t.expectThat.equal(pressed[0], '3', 'selecting turn four presses its native mark')
      t.expectThat.equal((await readGeometry(t)).cardOpen, 'false', 'the card closes after touch selection')
    }

    await t.page.evaluate((selector) => {
      document.querySelector(selector).dispatchEvent(new PointerEvent('pointerdown', { pointerType: 'touch', bubbles: true }))
    }, rail)
    await t.settle()
    const row = t.page.locator(t.surface('turn-nav.row')).nth(3)
    await row.focus()
    await t.page.keyboard.press('Enter')
    await t.settle()
    t.expectThat.equal((await readGeometry(t)).cardOpen, 'true', 'keyboard activation after a touch selection stays a keyboard selection')
  })

  test('a scroll reuses the rail measurements and still follows the host current mark', async (t) => {
    await installReadCounters(t, t.surface('turn-nav.rail'))
    try {
      await mountConversation(t, { sessionId: 'smoke-nav', count: 5, current: 4 })
      const measured = await t.page.evaluate(() => ({ ...window.__turnNavReads }))
      t.expectThat.equal(measured.style > 0, true, 'mount measured the rail height')
      t.expectThat.equal(measured.scrollHeight > 0, true, 'mount measured the host rail count')

      const moved = await t.page.evaluate(async ({ scrollAttr, railSelector, markSelector, currentAttr }) => {
        const phase = document.querySelector('[data-test-turn-nav]')
        const scroller = phase.querySelector(`[${scrollAttr}]`)
        const marks = phase.querySelectorAll('nav button')
        marks[4].removeAttribute('aria-current')
        marks[2].setAttribute('aria-current', 'true')
        scroller.dispatchEvent(new Event('scroll', { bubbles: true }))
        await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(resolve))))
        const skin = phase.querySelector(railSelector)
        const skinMarks = [...skin.querySelectorAll(markSelector)]
        const current = skin.querySelector(`${markSelector}[${currentAttr}]`)
        return { index: skinMarks.indexOf(current), reads: { ...window.__turnNavReads } }
      }, {
        scrollAttr: CONVERSATION_SCROLL_ATTR,
        railSelector: t.surface('turn-nav.rail'),
        markSelector: t.surface('turn-nav.rail-mark'),
        currentAttr: t.surface.attribute('turn-nav.current'),
      })

      t.expectThat.equal(moved.index, 2, 'a scroll still follows the host current mark')
      t.expectThat.equal(moved.reads.style, measured.style, 'a scroll does not read the rail height again')
      t.expectThat.equal(moved.reads.scrollHeight, measured.scrollHeight, 'a scroll does not read the host rail count again')
    } finally {
      await restoreReadCounters(t)
    }
  })

  test('a resize remeasures a rail clipped by the composer', async (t) => {
    await mountConversation(t, { sessionId: 'smoke-nav', count: 5, current: 4 })
    await t.page.evaluate(() => {
      document.querySelector('[data-test-turn-nav]').style.setProperty('--dsh-composer-height', '500px')
      window.dispatchEvent(new Event('resize'))
    })
    await waitFrames(t)
    await t.settle()
    const clipped = await t.page.evaluate((railSelector) => {
      const rail = document.querySelector(railSelector)
      return {
        height: Math.round(rail.getBoundingClientRect().height),
        transform: rail.firstElementChild.style.transform,
      }
    }, t.surface('turn-nav.rail'))
    t.expectThat.equal(clipped.height, 36, 'the rail takes the height the new band gives it')
    t.expectThat.equal(clipped.transform, 'translateY(-84px)', 'the current mark is brought into the clipped rail')
  })

  test('pointer steering freezes over the text side on both left-center and right-center', async (t) => {
    await mountConversation(t, { sessionId: 'smoke-nav-long', count: 20, current: 9 })

    const steer = async (side) => {
      await t.prefs({ turnNavPosition: side })
      await t.settle()
      await openCard(t)
      return t.page.evaluate(async ({ railSelector, cardSelector, listSelector, onRight }) => {
        const rail = document.querySelector(railSelector)
        const card = document.querySelector(cardSelector)
        const list = document.querySelector(listSelector)
        const box = rail.getBoundingClientRect()
        const span = box.height - 16
        const lineX = onRight ? box.right - 4 : box.left + 4
        const textX = onRight ? box.left - 120 : box.right + 120
        const move = async (x, y) => {
          card.dispatchEvent(new PointerEvent('pointermove', { clientX: x, clientY: y, bubbles: true }))
          await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
          return list.scrollTop
        }
        const atTop = await move(lineX, box.top)
        const quarter = await move(lineX, box.top + 8 + span * 0.25)
        const frozen = await move(textX, box.bottom)
        const atBottom = await move(lineX, box.bottom)
        return { atTop, quarter, frozen, atBottom, most: list.scrollHeight - list.clientHeight }
      }, {
        railSelector: t.surface('turn-nav.rail'),
        cardSelector: t.surface('turn-nav.card'),
        listSelector: t.surface('turn-nav.list'),
        onRight: side === 'right-center',
      })
    }

    const left = await steer('left-center')
    t.expectThat.equal(left.atTop, 0, 'left-center steers to top over rail lines')
    t.expectThat.equal(left.frozen, left.quarter, 'left-center holds list still over text to the right')
    t.expectThat.equal(left.atBottom, left.most, 'left-center steers to bottom over rail lines')

    const right = await steer('right-center')
    t.expectThat.equal(right.atTop, 0, 'right-center steers to top over rail lines')
    t.expectThat.equal(right.frozen, right.quarter, 'right-center holds list still over text to the left')
    t.expectThat.equal(right.atBottom, right.most, 'right-center steers to bottom over rail lines')
  })
})
