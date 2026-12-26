/**
 * @capability turn-nav
 * @features turn-nav, search
 * @risk A delayed jump presses or highlights the same turn number in another conversation.
 */
import { expect, test } from 'vitest'
import { CHAT_TURN_ATTRIBUTE, CONVERSATION_SCROLL_SELECTOR, CONVERSATION_SESSION_ATTRIBUTE, PHASE_ATTRIBUTE, TURN_RAIL_MARK_SELECTOR, TURN_RAIL_SELECTOR } from '@dsh-claude-style/contracts/dom'
import { createTurnNavHost, createTurnNavJump, TURN_NAV_LANDED_ATTR } from '@dsh-claude-style/client/mechanisms'
import { attach } from '../../fixtures/host-markup'
import { cleanupWith, frames } from '../../fixtures/teardown'

function navigatorFixture() {
  const phase = attach(document.body, `[${PHASE_ATTRIBUTE}]`, 'active')
  const session = attach(phase, `[${CONVERSATION_SESSION_ATTRIBUTE}]`, 'first')
  const scroller = attach(session, CONVERSATION_SCROLL_SELECTOR)
  const rail = attach(scroller, TURN_RAIL_SELECTOR.slice(CONVERSATION_SCROLL_SELECTOR.length).trim())
  const outline = [{ turn: 1, seq: 1 }, { turn: 2, seq: 2 }]
  const projections = { faceOf: () => ({ getSnapshot: () => outline }) }
  const sessions = { binding: () => ({ session: { projections } }) }
  const host = createTurnNavHost({
    get: name => name === 'sessions' ? sessions : undefined,
    effect: start => cleanupWith(start()),
  })
  const jump = createTurnNavJump({ host, scheduleRefresh() {} })
  cleanupWith(jump.stop)
  cleanupWith(host.stop)
  const clicks: string[] = []
  rail.onclick = () => { clicks.push(session.getAttribute(CONVERSATION_SESSION_ATTRIBUTE)!) }
  attach(rail, TURN_RAIL_MARK_SELECTOR)
  return {
    jump, clicks,
    addMark: () => attach(rail, TURN_RAIL_MARK_SELECTOR),
    addRow: () => attach(scroller, `[${CHAT_TURN_ATTRIBUTE}]`, '2'),
    switchTo: (id: string) => session.setAttribute(CONVERSATION_SESSION_ATTRIBUTE, id),
  }
}

test('a delayed mark is pressed only in the session that requested it', async () => {
  const nav = navigatorFixture()
  nav.jump.jumpTo(2)
  nav.switchTo('second')
  const mark = nav.addMark()
  await frames(2)
  expect(nav.clicks).toEqual([])
  mark.remove()
  nav.jump.jumpTo(2)
  nav.addMark()
  await frames(2)
  expect(nav.clicks).toEqual(['second'])
})

test('a switch cancels a pending landing even before the session broadcast', () => {
  const nav = navigatorFixture()
  nav.addMark()
  nav.jump.jumpTo(2)
  expect(nav.clicks).toEqual(['first'])
  nav.switchTo('second')
  const row = nav.addRow()
  nav.jump.stampLanding()
  expect(row.hasAttribute(TURN_NAV_LANDED_ATTR)).toBe(false)
})

test('a reused row loses its landing line as soon as the session changes', async () => {
  const nav = navigatorFixture()
  nav.addMark()
  const row = nav.addRow()
  nav.jump.jumpTo(2)
  expect(row.hasAttribute(TURN_NAV_LANDED_ATTR)).toBe(true)
  nav.switchTo('second')
  await Promise.resolve()
  expect(row.hasAttribute(TURN_NAV_LANDED_ATTR)).toBe(false)
})

test('a jump already requested in the new session survives its pending broadcast', async () => {
  const nav = navigatorFixture()
  nav.addMark()
  nav.switchTo('second')
  nav.jump.jumpTo(2)
  await Promise.resolve()
  const row = nav.addRow()
  nav.jump.stampLanding()
  expect(row.hasAttribute(TURN_NAV_LANDED_ATTR)).toBe(true)
})
