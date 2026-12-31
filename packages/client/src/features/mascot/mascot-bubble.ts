import { CURRENCY_SYMBOL, formatMoneyMicro, platformBilledProvider } from '@dsh-claude-style/contracts/prices'
import { buildElement } from '@dsh-claude-style/engine/dom'
import { readAccountBalance, remainingBalance } from '../../shared/account-balance'
import { copy } from './copy'
import type { AccountBalance } from '../../shared/account-balance'
import type { SessionCostReading } from '../../shared/session-projections'
import type { HostContext } from '@dsh-claude-style/engine/host'
import type { FeatureUi } from '../../core/feature'
import type manifest from './mascot.manifest'

/** The figure a row prints while its amount is unknown: formatMoneyMicro's own dash. */
const DASH = '—'

/** How long the pointer rests on the mascot before the bubble opens. */
const HOVER_DELAY_MS = 250

/**
 * The pixel bubble over the mascot: the account balance on top, and the
 * shown conversation's cost under it, quieter.
 *
 * The balance is the host's account read, gifted wallets included
 * (shared/account-balance.ts); a reader with no signed-in account gets no
 * balance row, and neither does one whose route is billed by another provider:
 * that money never moves the platform's wallet. The session row combines
 * the visible transcript with its local subagents while the pointer rests
 * here. With neither row there is no bubble. It opens only
 * for a resting mouse or pen; a press on the mascot closes it, since the
 * press plays a reaction there.
 *
 * @returns `{ element, enter, leave, dispose }`: `element` is put inside the
 *     mascot's pointer window, the rest are the player's pointer hooks.
 */
export function createMascotBubble(ctx: HostContext, ui: FeatureUi<typeof manifest>) {
  const root = buildElement('span', 'dsh-claude-mascot-bubble')
  let timer: ReturnType<typeof setTimeout> | null = null
  let open = false
  let balance: AccountBalance | null = null
  let offCost: (() => void) | null = null
  let costs: readonly SessionCostReading[] = []

  /** One row: its label, then one figure per amount. */
  function row(kind: 'balance' | 'session', label: string, figures: string[]) {
    const line = buildElement('span', 'dsh-claude-mascot-bubble-row')
    line.setAttribute('data-row', kind)
    line.appendChild(buildElement('span', 'dsh-claude-mascot-bubble-label', label))
    for (const figure of figures) line.appendChild(buildElement('span', 'dsh-claude-mascot-bubble-figure', figure))
    return line
  }

  /**
   * The balance row's figures: one per currency, a dash for a miss, none
   * without an account. Each is the platform's figure less what the sessions
   * have cost in that currency since it was read, so it falls as the cost
   * grows until the next read replaces it; a currency billing does not price
   * in stays as read. They carry as many places as the cost under them, so
   * the two figures line up on the point; four with no cost to follow.
   */
  function balanceFigures(session: string | null): string[] {
    if (balance === null || balance.status === 'none') return []
    if (balance.status === 'failed') return [DASH]
    const point = session?.indexOf('.') ?? -1
    const places = session === null || point === -1 ? 4 : session.length - point - 1
    return balance.totals.map(total => `${CURRENCY_SYMBOL[total.currency]}${(remainingBalance(total, costs) / 1_000_000).toFixed(places)}`)
  }

  /** The session row's figure, or null when it has none to print. */
  function sessionFigure(): string | null {
    const main = costs[0]
    if (!main) return null
    if (main.pending) return `${CURRENCY_SYMBOL[main.currency]}${DASH}`
    let sum = main.cost
    for (let i = 1; i < costs.length; i++) {
      const { cost } = costs[i]
      if (cost !== null) sum = (sum ?? 0) + cost
    }
    return sum === null ? null : formatMoneyMicro(sum, main.currency)
  }

  /** Write the rows the bubble owes now; it shows only while it has one. */
  function render() {
    if (!open) return
    const rows: HTMLElement[] = []
    const session = sessionFigure()
    // The platform's wallet stands only while the route in force is the
    // platform's: a provider that settles its own bill leaves this figure with
    // nothing to do with the conversation (features/model/model-picker.ts names it).
    const provider = ui.model?.provider?.() ?? null
    const balances = platformBilledProvider(provider) ? balanceFigures(session) : []
    if (balances.length > 0) rows.push(row('balance', copy('mascotBalanceLabel'), balances))
    if (session !== null) {
      const label = costs.length > 1 ? copy('mascotSessionWithAgents', { count: costs.length - 1 }) : copy('mascotSessionLabel')
      rows.push(row('session', label, [session]))
    }
    const same = rows.length === root.children.length &&
      rows.every((line, i) => line.isEqualNode(root.children[i]))
    if (!same) root.replaceChildren(...rows)
    if (rows.length > 0) root.setAttribute('data-open', '')
    else root.removeAttribute('data-open')
  }

  function show() {
    timer = null
    open = true
    // The cost moves the balance's places with it, so a new cost redraws both rows.
    offCost = ui.contextStats?.watchSessionCosts(readings => {
      costs = readings
      render()
    }) ?? null
    void readAccountBalance(ctx).then(answer => {
      if (!open) return
      balance = answer
      render()
    })
  }

  function enter(event: PointerEvent) {
    if (event.pointerType !== 'mouse' && event.pointerType !== 'pen') return
    if (open || timer !== null) return
    timer = setTimeout(show, HOVER_DELAY_MS)
  }

  function leave() {
    if (timer !== null) clearTimeout(timer)
    timer = null
    open = false
    if (offCost !== null) offCost()
    offCost = null
    costs = []
    balance = null
    root.removeAttribute('data-open')
  }

  return {
    element: root,
    enter,
    leave,
    dispose() {
      leave()
      root.remove()
    },
  }
}
