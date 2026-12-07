import { SESSION_ONGOING_SELECTOR, SESSION_PHASE_ATTRIBUTE, SESSION_ROW_KEY_ATTRIBUTE, SESSION_ROW_SELECTOR } from '@dsh-claude-style/contracts/dom'
import { observeMatches, subscribeMutations } from '@dsh-claude-style/engine/bus'
import { requestFrame } from '@dsh-claude-style/engine/frame'
import { findConversationScroller, hostSnapshot, hostWorkspaceView, hostWorkspaces } from '@dsh-claude-style/engine/host'
import type { HostContext } from '@dsh-claude-style/engine/host'
import type { HostWorkspaceListSnapshot } from '@dsh-claude-style/contracts/services'
import { PART_ATTR } from '../../constants'
import { sessionSeatSegments } from '../../shared/element-order'
import { createSourceFollow } from '../../shared/source-follow'

const GROUP = '[' + PART_ATTR + '~="group-section"]'
const LIST = '[' + PART_ATTR + '~="list"], ' + GROUP
const DATE_MODE = 'data-dsh-claude-date-groups'
const ACTIVE_LIST = 'data-dsh-claude-active-first'
const ORDER = '--dsh-claude-active-first-order'
const SEAT = 'data-dsh-claude-active-first-seat'

function isList(el: Element): boolean {
  const part = el.getAttribute(PART_ATTR)
  if (part === null) return false
  if (part === 'list' || part === 'group-section') return true
  return part.split(/[ \t\n\r\f]+/).some(token => token === 'list' || token === 'group-section')
}

function inSessionRow(el: Element): boolean {
  for (let cur: Element | null = el; cur !== null; cur = cur.parentElement) {
    if (cur.getAttribute(SESSION_ROW_KEY_ATTRIBUTE)?.startsWith('session:')) return true
  }
  return false
}

/** The host owns every seat. Only a shown workspace list supports this layout (D3, D43). */
function visualOrder(list: HTMLElement, seats: Map<Element, HTMLElement>, pins: ReadonlySet<string>) {
  const children = Array.from(list.children)
  if (!children.every((child): child is HTMLElement => child instanceof HTMLElement)) return null
  // 按行：成员只在这次分段计算期间有效。
  const facts = new Map<Element, { box: HTMLElement, running: boolean, rank: number }>()
  for (const box of children) {
    const row = seats.get(box)
    if (!row) continue
    const running = box.matches(SESSION_ONGOING_SELECTOR) || box.querySelector(SESSION_ONGOING_SELECTOR) !== null
    const pinned = pins.has(row.getAttribute(SESSION_ROW_KEY_ATTRIBUTE)!)
    facts.set(box, { box, running, rank: pinned ? 0 : running ? 1 : 2 })
  }
  const ordered = children.slice()
  for (const segment of sessionSeatSegments(list, facts)) {
    // The host puts the current blank before pins when no session is running.
    if (!segment.some(seat => seat.running)) continue
    const at = children.indexOf(segment[0]!.box)
    segment.sort((a, b) => a.rank - b.rank)
    ordered.splice(at, segment.length, ...segment.map(seat => seat.box))
  }
  return ordered.some((child, index) => child !== children[index]) ? ordered : null
}

/** The pinned sessions as row keys, archived ones left out; null while the list cannot say. */
function pinnedKeys(snapshot: HostWorkspaceListSnapshot | null): ReadonlySet<string> | null {
  if (snapshot === null || snapshot.phase === 'pending') return null
  if (!Array.isArray(snapshot.pinnedSessionIds) || !Array.isArray(snapshot.archivedSessionIds)) return null
  const archived = new Set(snapshot.archivedSessionIds)
  return new Set(snapshot.pinnedSessionIds.filter(id => !archived.has(id)).map(id => 'session:' + id))
}

export function install(ctx: HostContext) {
  // Native sequential focus navigation follows this same visual order. Older
  // browsers retain their host's list and its keyboard order together.
  if (!CSS.supports('reading-flow', 'flex-visual')) return () => {}
  // 按行：仅保留下次刷新或拆卸时需要清理的列表与直接子节点。
  let applied = new Map<HTMLElement, HTMLElement[]>()
  let cancelFrame: (() => void) | null = null

  function render(next: Map<HTMLElement, HTMLElement[]>) {
    const children = new Set([...next.values()].flat())
    for (const [list, prior] of applied) {
      if (!next.has(list)) list.removeAttribute(ACTIVE_LIST)
      for (const child of prior) {
        if (children.has(child)) continue
        child.style.removeProperty(ORDER)
        child.removeAttribute(SEAT)
      }
    }
    for (const [list, ordered] of next) {
      // Only the flat list starts with a session. Group headers and their
      // inter-section margins stay in their original positions.
      const shifted = !list.matches(GROUP) && ordered[0] !== list.firstElementChild
      const state = shifted ? 'shifted' : ''
      if (list.getAttribute(ACTIVE_LIST) !== state) list.setAttribute(ACTIVE_LIST, state)
      ordered.forEach((child, index) => {
        if (child.style.getPropertyValue(ORDER) !== String(index)) child.style.setProperty(ORDER, String(index))
        const seat = shifted && index === 0 ? 'leader' : ''
        if (child.getAttribute(SEAT) !== seat) child.setAttribute(SEAT, seat)
      })
    }
    applied = next
  }

  function refresh() {
    const view = hostWorkspaceView(ctx)
    const workspaces = hostWorkspaces(ctx)?.list ?? null
    // The view store and the workspace list move without a page node: the
    // grouping the view menu writes, the pins the list publishes (D40).
    sources.follow([view, workspaces])
    // 按行：本次刷新生成当前需要显示排序的列表。
    const next = new Map<HTMLElement, HTMLElement[]>()
    // Only the rendered instance publishes mode changes, so a store without a
    // subscription cannot say whether this layout applies.
    if (view !== null && typeof view.subscribe === 'function' && view.getSnapshot().orderBy === 'updated' && !document.body.hasAttribute(DATE_MODE)) {
      const pins = pinnedKeys(hostSnapshot(workspaces))
      if (pins !== null) {
        // 按行：本次刷新内按父节点收集宿主当前的座位。
        const lists = new Map<HTMLElement, Map<Element, HTMLElement>>()
        for (const row of rows.all()) {
          const box = row.parentElement
          const list = box?.parentElement
          if (!box || !list?.matches(LIST) || box.firstElementChild !== row) continue
          let seats = lists.get(list)
          if (!seats) lists.set(list, seats = new Map())
          seats.set(box, row)
        }
        for (const [list, seats] of lists) {
          const ordered = visualOrder(list, seats, pins)
          if (ordered) next.set(list, ordered)
        }
      }
    }
    render(next)
  }

  function schedule() {
    if (cancelFrame !== null) return
    cancelFrame = requestFrame({ write() { cancelFrame = null; refresh() } })
  }

  const sources = createSourceFollow(schedule)

  const rows = observeMatches<HTMLElement>(SESSION_ROW_SELECTOR, schedule)
  const stopDate = subscribeMutations(document.body, { attributeFilter: [DATE_MODE] }, schedule)
  const stopRows = subscribeMutations(document.body, {
    childList: true, subtree: true, attributeFilter: [SESSION_PHASE_ATTRIBUTE, SESSION_ROW_KEY_ATTRIBUTE, PART_ATTR],
  }, records => {
    if (cancelFrame !== null) return
    const scroller = findConversationScroller()
    let lastChecked: HTMLElement | null = null
    let lastInRow = false
    for (let i = 0; i < records.length; i += 1) {
      const { target, type, attributeName } = records[i]
      if (!(target instanceof HTMLElement)) continue
      if (scroller !== null && (target === scroller || scroller.contains(target))) continue
      if (attributeName === PART_ATTR) {
        if (applied.has(target) || isList(target)) {
          schedule()
          return
        }
        continue
      }
      if (type === 'childList' && isList(target)) {
        schedule()
        return
      }
      if (target !== lastChecked) {
        lastChecked = target
        lastInRow = inSessionRow(target)
      }
      if (lastInRow) {
        schedule()
        return
      }
    }
  })
  refresh()
  return () => {
    stopRows()
    stopDate()
    rows.release()
    sources.release()
    cancelFrame?.()
    render(new Map())
  }
}
