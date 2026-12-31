import { hostSessions, hostSnapshot, loadSubagentCatalog, subagentProjection, subagentsOf } from '@dsh-claude-style/engine/host'
import type { HostContext } from '@dsh-claude-style/engine/host'
import type { HostSessionListSnapshot, HostTokenUsageProjection } from '@dsh-claude-style/contracts/services'
import type { SessionCostListener, SessionCostReading } from '../../shared/session-projections'
import { billingQuery } from './billing'
import { createSessionCost, priceGeneration } from './session-cost'

interface Child {
  cost: ReturnType<typeof createSessionCost>
  createdAt?: number
  usage?: HostTokenUsageProjection
  running?: boolean
}

/** Only an open bubble follows descendants. The composer and panel keep their single-session reading (D113). */
export function createSubagentCosts(ctx: HostContext, mainCost: () => SessionCostReading | null, listen: (fn: () => void) => () => void) {
  const listeners = new Set<SessionCostListener>()
  const children = new Map<string, Child>()
  let root = ''
  let rates = ''
  let snapshot: HostSessionListSnapshot | null = null
  let stopList: (() => void) | undefined
  let stopMain: (() => void) | undefined

  function clear() {
    for (const child of children.values()) child.cost.stop()
    children.clear()
    root = ''
    snapshot = null
  }

  function follow(list: HostSessionListSnapshot) {
    const sessions = hostSessions(ctx)
    if (!sessions) return
    const now = Date.now()
    // The catalog is append-only. Walk loaded levels once, including nested teams, and retain completed
    // children across a missing projection or binding. A repeated id or cycle cannot add a second bill.
    const seen = new Set([root])
    for (const parent of seen) {
      for (const entry of subagentsOf(parent, list)) {
        if (entry.mode === 'external' || !entry.id || seen.has(entry.id)) continue
        const id = entry.id
        seen.add(id)
        const usage = subagentProjection(id, list)?.values?.tokenUsage
        const running = list.byId[id]?.running
        const child = children.get(id)
        if (child === undefined) {
          const cost = createSessionCost()
          children.set(id, { cost, createdAt: entry.createdAt, usage, running })
          cost.follow(id)
          cost.onChange(update)
          cost.ask(now)
          loadSubagentCatalog(sessions, id, list)
        } else if (usage !== child.usage || running !== child.running) {
          child.usage = usage
          child.running = running
          // Even a final settlement inside the throttle window must reach the bubble (D80).
          child.cost.ask(now, true)
        }
      }
    }
  }

  function update() {
    const main = mainCost()
    const readings: SessionCostReading[] = []
    if (main === null) clear()
    else {
      const key = `${priceGeneration()}${billingQuery()}`
      const sessions = hostSessions(ctx)
      const list = hostSnapshot(sessions?.list)
      if (root !== main.sessionId || rates !== key) {
        clear()
        root = main.sessionId
        rates = key
        if (sessions) loadSubagentCatalog(sessions, root, list)
      }
      if (list !== null && snapshot !== list) {
        snapshot = list
        follow(list)
      }
      readings.push(main)
      const unit = main.currency === 'CNY' ? 'cny' : 'usd'
      for (const [sessionId, child] of children) {
        const answer = child.cost.value()
        if (answer === null) continue
        const cost = answer[unit] - (answer.inherited?.[unit] ?? 0)
        readings.push({ sessionId, createdAt: child.createdAt, currency: main.currency, cost, pending: false,
          platformCost: answer.platform?.[unit] ?? 0 })
      }
    }
    for (const listener of listeners) listener(readings)
  }

  function stop() {
    stopMain?.()
    stopList?.()
    listeners.clear()
    clear()
  }

  function watch(listener: SessionCostListener) {
    if (listeners.size === 0) {
      stopMain = listen(update)
      stopList = hostSessions(ctx)?.list?.subscribe(update)
    }
    listeners.add(listener)
    update()
    return () => {
      if (listeners.delete(listener) && listeners.size === 0) stop()
    }
  }

  return { watch, stop }
}
