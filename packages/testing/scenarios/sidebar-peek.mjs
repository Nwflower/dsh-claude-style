#!/usr/bin/env node
/**
 * sidebar-peek.mjs — the collapsed sidebar opened over the page from a hover (D92).
 *
 * Registered in the lane's scenario table (packages/testing/scenarios.mjs).
 *
 * The skin opens the host's own sidebar while the pointer rests on the rail's
 * toggle or the window's left edge, and keeps the page from making room for it
 * (packages/client/src/features/sidebar-peek/). The scenario collapses the
 * rail on the real host, then reads what a reader sees, judged on the host's
 * own collapse marker and the boxes of the first two columns: the centre keeps
 * its box while the sidebar stands over it at its open width; leaving closes
 * it with the centre standing still; a click on the toggle keeps it open and
 * the centre then makes room; picking a session in it closes it behind the
 * switch. A second turn puts the turn rail in the conversation's top-left
 * corner: resting the pointer on the rail opens the rail's card and leaves the
 * sidebar collapsed. On the web the collapsed column keeps its width, so the
 * rail stands past the edge strip here; the desktop's hidden column puts it
 * inside, and that case is specs/mechanism/sidebar-peek/edge-claim.spec.ts.
 */
import { surfaceAttribute } from '../surface.mjs'
import { sendPrompt, waitForTurn } from '../prompt.mjs'
import { collapseRail } from './sidebar-rail.mjs'

/** The skin's part mark, read off the surface table rather than spelled here (D92). */
const PART = surfaceAttribute('skin.part')
const part = (name) => `[${PART}~="${name}"]`

const PEEK = {
  frame: part('layout-frame'),
  column: `${part('layout-frame')} > ${part('sidebar-column')}`,
  center: `${part('layout-frame')} > ${part('center-column')}`,
  toggle: `${part('logo-row')} > ${part('sidebar-toggle')}`,
  sessionRow: part('session-row'),
  rail: '.dsh-claude-turn-rail',
  card: '.dsh-claude-turn-nav[data-open="true"]',
}

/** The edge strip's width in sidebar-peek.ts: the rail is read against it. */
const EDGE_PX = 32

/** The narrowest column that reads as the open sidebar rather than the rail. */
const OPEN_WIDTH_PX = 200

/** The host's collapse marker and the boxes of the first two columns. */
const readFrame = (page) => page.evaluate((peek) => {
  const frame = document.querySelector(peek.frame)
  const box = (selector) => {
    const element = document.querySelector(selector)
    if (element === null) return null
    const rect = element.getBoundingClientRect()
    return { left: Math.round(rect.left), width: Math.round(rect.width) }
  }
  return {
    collapsed: frame !== null && frame.hasAttribute('data-sidebar-collapsed'),
    column: box(peek.column),
    center: box(peek.center),
  }
}, PEEK)

/**
 * Read the frame once its boxes have stopped moving.
 *
 * The host eases the column's width and the frame's track back to the
 * collapsed width, and the collapse marker arrives with the first frame of
 * that move: a read taken then reads the column at its open width and the
 * centre pushed aside, which is the move and not the state. So the frame is
 * read again until two readings agree.
 */
async function settledFrame(page) {
  let previous = await readFrame(page)
  for (let tries = 0; tries < 40; tries += 1) {
    await page.waitForTimeout(100)
    const now = await readFrame(page)
    if (JSON.stringify(now) === JSON.stringify(previous)) return now
    previous = now
  }
  return previous
}

/** Wait until the host has the sidebar collapsed, or open with the column at its open width. */
const waitForSidebar = (page, collapsed) => page.waitForFunction(([peek, folded, wide]) => {
  const frame = document.querySelector(peek.frame)
  const column = document.querySelector(peek.column)
  if (frame === null || column === null) return false
  if (folded) return frame.hasAttribute('data-sidebar-collapsed')
  return !frame.hasAttribute('data-sidebar-collapsed') && column.getBoundingClientRect().width >= wide
}, [PEEK, collapsed, OPEN_WIDTH_PX], { timeout: 5000 }).then(() => true, () => false)

/** Rest the pointer on the rail's toggle until the sidebar stands open, its entrance played out. */
async function openPeek(page) {
  await page.locator(PEEK.toggle).first().hover()
  const opened = await waitForSidebar(page, false)
  await page.waitForTimeout(400)
  return opened
}

/** Approach the window's left edge away from the toggle: the whole edge is the peek's trigger. */
async function openEdgePeek(page) {
  const viewport = page.viewportSize()
  await page.mouse.move(16, Math.round(viewport.height * 0.65))
  const opened = await waitForSidebar(page, false)
  await page.waitForTimeout(400)
  return opened
}

/** A page wide enough for the conversation to keep its turn rail: turn-nav.css hides it in a conversation 900px wide or narrower. */
const RAIL_PAGE_WIDTH_PX = 1600

/**
 * Rest the pointer on the turn rail, as far into the edge strip as the rail
 * reaches, and read what stands after the peek's delay and the card's.
 */
async function restOnRail(page) {
  await page.setViewportSize({ width: RAIL_PAGE_WIDTH_PX, height: page.viewportSize().height })
  const rail = await page.waitForFunction((peek) => {
    const element = document.querySelector(peek.rail)
    const frame = document.querySelector(peek.frame)
    if (element === null || frame === null) return null
    const box = element.getBoundingClientRect()
    if (box.height <= 0) return null
    return { left: box.left, right: box.right, top: box.top, bottom: box.bottom, frameLeft: frame.getBoundingClientRect().left }
  }, PEEK, { timeout: 10000 }).then((handle) => handle.jsonValue(), () => null)
  if (rail === null) {
    const detail = await page.evaluate((peek) => {
      const conversation = document.querySelector('[data-conversation-scroll]')
      const rail = document.querySelector(peek.rail)
      const style = rail === null ? null : getComputedStyle(rail)
      return {
        userRows: document.querySelectorAll('[data-chat-flow-kind="user"]').length,
        hostRail: conversation === null ? 0 : conversation.querySelectorAll('nav').length,
        skinRail: document.querySelectorAll(peek.rail).length,
        centerWidth: document.querySelector(peek.center)?.getBoundingClientRect().width ?? null,
        navs: [...(conversation?.querySelectorAll('nav') ?? [])].slice(0, 3).map(nav => ({ label: nav.getAttribute('aria-label'), className: nav.className, box: nav.getBoundingClientRect().toJSON(), marks: nav.querySelectorAll('button').length })),
        railBox: rail?.getBoundingClientRect().toJSON() ?? null,
        railStyle: style === null ? null : {
          height: style.height,
          maxHeight: style.maxHeight,
          display: style.display,
          viewport: style.getPropertyValue('--dsh-conversation-viewport-height'),
          composer: style.getPropertyValue('--dsh-composer-height'),
        },
      }
    }, PEEK)
    return { missing: 'rail', ...detail }
  }
  const x = Math.min(rail.right - 2, Math.max(rail.left + 2, rail.frameLeft + EDGE_PX - 2))
  await page.mouse.move(x, Math.round((rail.top + rail.bottom) / 2), { steps: 4 })
  await page.waitForTimeout(600)
  const state = await page.evaluate((peek) => ({
    collapsed: document.querySelector(peek.frame)?.hasAttribute('data-sidebar-collapsed') ?? false,
    card: document.querySelector(peek.card) !== null,
  }), PEEK)
  return { ...state, x, inStrip: x <= rail.frameLeft + EDGE_PX }
}

/** Somewhere in the centre, well clear of the sidebar's open width. */
async function leave(page) {
  const viewport = page.viewportSize()
  await page.mouse.move(Math.round(viewport.width * 0.75), Math.round(viewport.height / 2))
}

/**
 * Watch the centre while the pointer leaves the peek.
 *
 * The peek keeps the page standing where it was, so its close is the column
 * sliding away and nothing else: a centre that moves here is the host folding
 * its track a second time under the page.
 */
const centerHeldWhileLeaving = (page, center) => page.evaluate(({ peek, held, ms }) => new Promise((resolve) => {
  const element = document.querySelector(peek.center)
  const box = () => {
    const rect = element.getBoundingClientRect()
    return { left: Math.round(rect.left), width: Math.round(rect.width) }
  }
  const startedAt = performance.now()
  const moved = []
  const tick = () => {
    const now = box()
    if (now.left !== held.left || now.width !== held.width) moved.push(now)
    if (performance.now() - startedAt < ms) requestAnimationFrame(tick)
    else resolve(moved)
  }
  requestAnimationFrame(tick)
}), { peek: PEEK, held: center, ms: 900 })

function sidebarPeekScenario({ check }) {
  return {
    script: 'greeting',
    prompt: 'hello there',
    async beforeSend({ page }) {
      await collapseRail(page)
    },
    async assert({ page, session }) {
      await leave(page)
      await waitForSidebar(page, true)
      const before = await settledFrame(page)

      const edgeOpened = await openEdgePeek(page)
      const edgeOpen = await settledFrame(page)
      await leave(page)
      const edgeClosed = await waitForSidebar(page, true)
      const edgeAfter = await settledFrame(page)

      const opened = await openPeek(page)
      const open = await settledFrame(page)

      await leave(page)
      const held = centerHeldWhileLeaving(page, before.center)
      const closed = await waitForSidebar(page, true)
      const after = await settledFrame(page)
      const moved = await held

      await openPeek(page)
      await page.locator(PEEK.toggle).first().click()
      await leave(page)
      await page.waitForTimeout(800)
      const pinned = await settledFrame(page)
      await collapseRail(page)

      await openPeek(page)
      await page.locator(`${PEEK.column} ${PEEK.sessionRow}`).first().click()
      const picked = await waitForSidebar(page, true)

      await leave(page)
      await sendPrompt(page, 'and once more')
      await waitForTurn(page)
      const onRail = await restOnRail(page)
      await leave(page)

      const same = (a, b) => a !== null && b !== null && a.left === b.left && a.width === b.width
      return [
        check('侧栏已收起',
          before.collapsed && before.center !== null,
          JSON.stringify(before)),
        check('鼠标靠近窗口左缘的任意高度即可唤出侧栏，主区保持原来的盒子',
          edgeOpened && edgeClosed && edgeOpen.column !== null && edgeOpen.column.width >= OPEN_WIDTH_PX &&
            edgeAfter.center !== null && before.center !== null &&
            edgeOpen.center !== null && edgeOpen.center.left === before.center.left && edgeOpen.center.width === before.center.width &&
            edgeAfter.center.left === before.center.left && edgeAfter.center.width === before.center.width,
          JSON.stringify({ before: before.center, open: edgeOpen.center, after: edgeAfter.center })),
        check('鼠标停在收起按钮上，宿主打开侧栏，侧栏以展开宽度浮在页面上方',
          opened && !open.collapsed && open.column !== null && open.column.left === 0 && open.column.width >= OPEN_WIDTH_PX,
          JSON.stringify(open)),
        check('侧栏浮在上方时主区的位置与宽度和收起时一样',
          same(before.center, open.center),
          JSON.stringify({ before: before.center, open: open.center })),
        check('鼠标移开后侧栏收起，主区回到原来的盒子',
          closed && same(before.center, after.center),
          JSON.stringify(after)),
        check('收起期间主区不跟着动',
          moved.length === 0,
          JSON.stringify(moved.slice(0, 2))),
        check('展开时点击按钮让侧栏固定展开，鼠标移开也不收起，主区让出侧栏的宽度',
          !pinned.collapsed && pinned.column !== null && pinned.center !== null &&
            pinned.center.left >= pinned.column.width - 1,
          JSON.stringify(pinned)),
        check('在浮起的侧栏里选中会话后侧栏自动收起', picked, ''),
        check('鼠标停在左上方的消息导航栏上，导航卡片展开，侧栏保持收起',
          onRail !== null && onRail.collapsed && onRail.card,
          JSON.stringify(onRail)),
        check('控制台没有异常', session.problems.length === 0, session.problems.slice(0, 3).join(' | ')),
      ]
    },
  }
}

export { sidebarPeekScenario }
