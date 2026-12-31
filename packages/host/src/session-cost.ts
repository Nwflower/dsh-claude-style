/**
 * What one session has cost so far, from the durable settlement records.
 *
 * The fold is the one `usage-fold.ts` makes for days, carried one step further:
 * every `assistant/message` or `assistant/attempt` that reports usage is priced
 * at its own `time` and its own route, and a retry replaces the sample it
 * re-reports. The price table supplies both currencies, so one fold answers
 * either setting.
 *
 * The totals are kept per session in memory and advanced from `session/event` as
 * the host commits, which is what makes the route O(1) after the first read. A
 * session first asked about is folded from its stored log; a host restart loses
 * the memory and refolds on the next ask. A replaced price table clears every
 * total, so the next ask re-prices the log against the table in force.
 */
import { costMicro, isPeak, platformBilledProvider, priceFor, priceModelId } from '@dsh-claude-style/contracts/prices'
import { overlayBilling, parseBillingTable } from '@dsh-claude-style/contracts/billing-table'
import type { BillingRow } from '@dsh-claude-style/contracts/billing-table'
import type { CostAmounts, PriceDocument, PriceUsage, SessionCostAnswer } from '@dsh-claude-style/contracts/prices'
import type { DshContext } from '@dsh-claude-style/engine/node/dsh'
import { liveTail, nextSequence, sequenceOf, sessionEventWatch } from '@dsh-claude-style/engine/node/session-events'
import { CLOSED_SESSION_TTL_MS, readSessionLog, remember } from './session-log.js'
import { liveSessionOf } from './host-services.js'
import { inheritedCut, modelOf, usageOf } from './usage-fold.js'
import type { UsageEvent } from './usage-fold.js'
import type { PriceStore } from './prices.js'

/** The sessions whose totals are kept before the oldest is forgotten. */
const KEPT_SESSIONS = 128

/**
 * The reader's own rows, and the currency they are written in: `currency` null
 * while no row is stored, so a settlement is priced off the tables alone.
 */
interface BillingRows {
  rows: readonly BillingRow[]
  currency: 'CNY' | 'USD' | null
}

const NO_BILLING: BillingRows = { rows: [], currency: null }

function billingKeyOf(billing: BillingRows): string {
  return billing.currency === null ? '' : JSON.stringify([billing.currency, billing.rows])
}

/** The rows one request carries, read from the stored text entries. */
export function billingRowsOf(entries: readonly string[], currency: 'CNY' | 'USD' | null): BillingRows {
  const rows = parseBillingTable(entries)
  return rows.length === 0 ? NO_BILLING : { rows, currency }
}

/** One priced settlement, kept so a retry can take it back out. */
interface Settlement {
  turn?: number
  step?: number
  input: number
  output: number
  cacheRead: number
  cacheWrite: number
  cny: number
  usd: number
  platform: boolean
}

interface CostState extends SessionCostAnswer {
  provider: string | null
  platform: CostAmounts
  /** The settlement a re-report on the same turn/step replaces. */
  last: Settlement | null
}

function count(value: unknown) {
  const number = Number(value)
  return Number.isFinite(number) && number > 0 ? number : 0
}

function usageOfSample(event: UsageEvent): PriceUsage | null {
  const sample = usageOf(event)
  if (sample === undefined) return null
  return {
    input: count(sample.inputTokens),
    output: count(sample.outputTokens),
    cacheRead: count(sample.cacheReadTokens),
    cacheWrite: count(sample.cacheWriteTokens),
  }
}

function sameUsage(settlement: Settlement, usage: PriceUsage) {
  return settlement.input === usage.input && settlement.output === usage.output
    && settlement.cacheRead === usage.cacheRead && settlement.cacheWrite === usage.cacheWrite
}

/**
 * One committed event folded into a session's totals.
 *
 * @returns a new state, or the same reference when the event moves no figure.
 */
function applyCostEvent(state: CostState, event: UsageEvent, document: PriceDocument, billing: BillingRows = NO_BILLING): CostState {
  const type = event?.type
  if (inheritedCut(event)) {
    // Keep the transcript total for the composer. The wallet and the child contribution both start here (D80).
    return { ...state, inherited: { cny: state.cny, usd: state.usd }, platform: { cny: 0, usd: 0 }, last: null }
  }
  if (type === 'request/header') {
    const provider = event.data?.header?.config?.provider ?? null
    return provider === state.provider ? state : { ...state, provider }
  }
  if (type === 'llm/retry-started') {
    const turn = event.data?.turn
    const step = event.data?.step
    if (state.last !== null && state.last.turn === turn && state.last.step === step) {
      return { ...state, last: null }
    }
    return state
  }
  if (type !== 'assistant/message' && type !== 'assistant/attempt') return state
  const usage = usageOfSample(event)
  if (usage === null) {
    // An attempt that reports no usage may still name the route for a later
    // settlement that does not.
    const named = modelOf(event)
    return named === null || named === state.model ? state : { ...state, model: named }
  }
  const time = event.time
  const model = modelOf(event) ?? state.model
  if (typeof time !== 'number' || !Number.isFinite(time)) return state
  let cny = 0
  let usd = 0
  let partial = state.partial
  let peakMemo: boolean | null = null
  const tierAt = (price: { offPeak: typeof document.models[string]['CNY']['offPeak'], peak: typeof document.models[string]['CNY']['peak'] }) => {
    if (price.offPeak === price.peak) return price.offPeak
    if (peakMemo === null) peakMemo = isPeak(time, document.schedule)
    return peakMemo ? price.peak : price.offPeak
  }
  const priced = (currency: 'CNY' | 'USD') => {
    const price = model === null ? undefined : priceFor(document, model, currency)
    const tier = price === undefined ? undefined : tierAt(price)
    // The reader's own rows answer in the currency they were written in; the
    // other table keeps its own rates (billing-table.ts).
    const overlaid = model === null || (billing.currency !== null && billing.currency !== currency)
      ? tier
      : overlayBilling(billing.rows, model, tier)
    if (overlaid === undefined) return null
    return costMicro(usage, overlaid)
  }
  const cnyCost = priced('CNY')
  const usdCost = priced('USD')
  if (cnyCost === null || usdCost === null) partial = true
  cny = cnyCost ?? 0
  usd = usdCost ?? 0
  const turn = event.data?.turn
  const step = event.data?.step
  const previous = state.last
  const hasPosition = turn !== undefined && step !== undefined
  const replacing = hasPosition && previous !== null && previous.turn === turn && previous.step === step
  const platform = model !== null && platformBilledProvider(state.provider) && priceModelId(document, model) !== null
  if (replacing && previous !== null && sameUsage(previous, usage) && previous.cny === cny && previous.usd === usd && platform === previous.platform && model === state.model) {
    return state
  }
  const takeBack = replacing && previous !== null ? previous : null
  return {
    ...state,
    cny: Math.max(0, state.cny - (takeBack?.cny ?? 0) + cny),
    usd: Math.max(0, state.usd - (takeBack?.usd ?? 0) + usd),
    platform: {
      cny: state.platform.cny - (takeBack?.platform ? takeBack.cny : 0) + (platform ? cny : 0),
      usd: state.platform.usd - (takeBack?.platform ? takeBack.usd : 0) + (platform ? usd : 0),
    },
    partial,
    last: hasPosition
      ? { turn, step, ...usage, cny, usd, platform }
      : null,
    model,
  }
}

/** A whole log's totals, for a session first asked about after a restart. */
export function foldSessionCost(events: readonly UsageEvent[], document: PriceDocument, billing: BillingRows = NO_BILLING): CostState {
  let state: CostState = { cny: 0, usd: 0, partial: false, last: null, model: null, provider: null, platform: { cny: 0, usd: 0 } }
  for (let i = 0; i < events.length; i++) state = applyCostEvent(state, events[i], document, billing)
  return state
}

/** What the store answers for one session, or null while the log cannot be read. */
interface SessionCostStore {
  ensure(): void
  get(sessionId: string, billing?: BillingRows): Promise<SessionCostAnswer | null>
  evict(sessionId: string): void
  dispose(): void
}

/** How long a total is trusted without a live session or event subscription before refolding. */
const STALE_MS = 10_000

export function createSessionCost(ctx: DshContext, prices: PriceStore): SessionCostStore {
  const states = new Map<string, { state: CostState, next: number | null, at: number }>()
  /**
   * The rows the live subscription prices with, and the signature of the last
   * ask: a reader who edits the table gets every total folded again.
   */
  let liveBilling: BillingRows = NO_BILLING
  let billingSignature = ''
  const pending = new Map<string, Promise<SessionCostAnswer | null>>()
  const watch = sessionEventWatch(ctx, observe)
  const offPriceChange = prices.onChange(clear)

  function clear() {
    states.clear()
    pending.clear()
  }

  function keep(id: string, state: CostState, next: number | null) {
    remember(states, id, { state, next, at: Date.now() }, KEPT_SESSIONS)
  }

  function answer(state: CostState): SessionCostAnswer {
    const { cny, usd, partial, model, inherited, platform } = state
    return { cny, usd, partial, model, inherited, platform }
  }

  /** Price one committed event into a session already folded. */
  function observe(sessionId: string, event: UsageEvent) {
    const held = states.get(sessionId)
    if (held === undefined) return
    const document = prices.document()
    if (document === null) return
    const seq = sequenceOf(event)
    if (seq !== null && held.next !== null && seq < held.next) return
    keep(sessionId, applyCostEvent(held.state, event, document, liveBilling), seq === null ? null : seq + 1)
  }

  async function get(sessionId: string, billing: BillingRows = NO_BILLING): Promise<SessionCostAnswer | null> {
    prices.ensure()
    const signature = billing === liveBilling ? billingSignature : billingKeyOf(billing)
    if (signature !== billingSignature) {
      billingSignature = signature
      liveBilling = billing
      clear()
    }
    const document = prices.document()
    const held = states.get(sessionId)
    const live = liveSessionOf<UsageEvent>(ctx, sessionId)
    const liveSeq = sequenceOf(live)
    if (held !== undefined) {
      if (liveSeq !== null && held.next !== null) {
        const tail = liveTail(live, held.next)
        if (tail && (document !== null || tail.next === held.next)) {
          let state = held.state
          if (document) for (const event of tail.events) state = applyCostEvent(state, event, document, liveBilling)
          keep(sessionId, state, tail.next)
          return answer(state)
        }
      } else {
        const ttl = watch.active && live === null ? CLOSED_SESSION_TTL_MS : STALE_MS
        if (Date.now() - held.at < ttl) return answer(remember(states, sessionId, held).state)
      }
    }
    const running = pending.get(sessionId)
    if (running !== undefined) return running
    if (document === null) return null
    const work = readSessionLog<UsageEvent>(ctx, sessionId, liveSeq, 'the session cost')
      .then((events) => {
        if (events === null) return null
        const state = foldSessionCost(events, document, billing)
        // An ask priced with other rows displaced this fold; its answer still
        // reaches its own caller and leaves the cache to the newer rows.
        if (pending.get(sessionId) === work) keep(sessionId, state, nextSequence(events))
        return answer(state)
      }).finally(() => {
        if (pending.get(sessionId) === work) pending.delete(sessionId)
      })
    pending.set(sessionId, work)
    return work
  }

  return {
    ensure: watch.ensure,
    get,
    evict(sessionId: string) {
      states.delete(sessionId)
      pending.delete(sessionId)
    },
    dispose() {
      offPriceChange()
      watch.dispose()
      clear()
    },
  }
}
