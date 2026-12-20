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
import { PACKAGE_NAME } from '@dsh-claude-style/contracts/package'
import { costMicro, isPeak, priceFor } from '@dsh-claude-style/contracts/prices'
import { overlayBilling, parseBillingTable } from '@dsh-claude-style/contracts/billing-table'
import type { BillingRow } from '@dsh-claude-style/contracts/billing-table'
import type { PriceDocument, PriceUsage, SessionCostAnswer } from '@dsh-claude-style/contracts/prices'
import type { DshContext } from '@dsh-claude-style/engine/node/dsh'
import { readEvents } from '@dsh-claude-style/engine/node/session-events'
import { liveSessionOf } from './host-services.js'
import { modelOf, usageOf } from './usage-fold.js'
import type { UsageEvent } from './usage-fold.js'
import type { PriceStore } from './prices.js'

/** The sessions whose totals are kept before the oldest is forgotten. */
const KEPT_SESSIONS = 128

/**
 * The reader's own rows, and the currency they are written in: `currency` null
 * while no row is stored, so a settlement is priced off the tables alone.
 */
export interface BillingRows {
  rows: readonly BillingRow[]
  currency: 'CNY' | 'USD' | null
}

export const NO_BILLING: BillingRows = { rows: [], currency: null }

export function billingKeyOf(billing: BillingRows): string {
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
}

interface CostState {
  cny: number
  usd: number
  partial: boolean
  /** The settlement a re-report on the same turn/step replaces. */
  last: Settlement | null
  /** The route the session last named, for a settlement that names none. */
  model: string | null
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
export function applyCostEvent(state: CostState, event: UsageEvent, document: PriceDocument, billing: BillingRows = NO_BILLING): CostState {
  const type = event?.type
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
  const nextModel = modelOf(event) ?? state.model
  if (replacing && previous !== null && sameUsage(previous, usage) && previous.cny === cny && previous.usd === usd && nextModel === state.model) {
    return state
  }
  const takeBack = replacing && previous !== null ? previous : null
  return {
    cny: Math.max(0, state.cny - (takeBack?.cny ?? 0) + cny),
    usd: Math.max(0, state.usd - (takeBack?.usd ?? 0) + usd),
    partial,
    last: hasPosition
      ? { turn, step, ...usage, cny, usd }
      : null,
    model: nextModel,
  }
}

/** A whole log's totals, for a session first asked about after a restart. */
export function foldSessionCost(events: readonly UsageEvent[], document: PriceDocument, billing: BillingRows = NO_BILLING): CostState {
  let state: CostState = { cny: 0, usd: 0, partial: false, last: null, model: null }
  for (let i = 0; i < events.length; i++) state = applyCostEvent(state, events[i], document, billing)
  return state
}

/** What the store answers for one session, or null while the log cannot be read. */
export interface SessionCostStore {
  ensure(): void
  get(sessionId: string, billing?: BillingRows): Promise<SessionCostAnswer | null>
  dispose(): void
}

/** How long a total is trusted without a live session or event subscription before refolding. */
const STALE_MS = 10_000
/** Closed sessions cannot mutate without reopening live or emitting session/event. */
const CLOSED_STALE_MS = 5 * 60_000

function nextSeqOf(events: readonly UsageEvent[]): number | null {
  if (events.length === 0) return 0
  const last = events[events.length - 1]?.seq
  return typeof last === 'number' && Number.isFinite(last) ? last + 1 : null
}

export function createSessionCost(ctx: DshContext, prices: PriceStore): SessionCostStore {
  const states = new Map<string, CostState>()
  /** Next expected event sequence number per folded session, or null when events carry no seq. */
  const nextSeqs = new Map<string, number | null>()
  /**
   * The rows the live subscription prices with, and the signature of the last
   * ask: a reader who edits the table gets every total folded again.
   */
  let liveBilling: BillingRows = NO_BILLING
  let billingSignature = ''
  /** When each total was last advanced, by a live event or by a fold. */
  const touchedAt = new Map<string, number>()
  /** In-flight folds, keyed by session and the billing rows they price with. */
  const pending = new Map<string, { billing: BillingRows, work: Promise<SessionCostAnswer | null> }>()
  let stopEvents: (() => void) | null = null
  const offPriceChange = prices.onChange(() => {
    // The next ask re-prices the log against the table now in force.
    states.clear()
    nextSeqs.clear()
    touchedAt.clear()
    pending.clear()
  })

  function touchState(sessionId: string, state: CostState) {
    states.delete(sessionId)
    states.set(sessionId, state)
  }

  function trim() {
    while (states.size > KEPT_SESSIONS) {
      const oldest = states.keys().next().value
      if (oldest === undefined || oldest === '') break
      states.delete(oldest)
      nextSeqs.delete(oldest)
      touchedAt.delete(oldest)
    }
  }

  function answer(state: CostState): SessionCostAnswer {
    return { cny: state.cny, usd: state.usd, partial: state.partial, model: state.model }
  }

  /** Price one committed event into a session already folded. */
  function observe(sessionId: string, event: UsageEvent) {
    const state = states.get(sessionId)
    if (state === undefined) return
    const document = prices.document()
    if (document === null) return
    const seq = typeof event?.seq === 'number' && Number.isFinite(event.seq) ? event.seq : null
    const expected = nextSeqs.get(sessionId) ?? null
    if (seq !== null && expected !== null && seq < expected) return
    const next = applyCostEvent(state, event, document, liveBilling)
    touchState(sessionId, next)
    nextSeqs.set(sessionId, seq !== null ? seq + 1 : null)
    touchedAt.set(sessionId, Date.now())
  }

  function ensure() {
    if (stopEvents !== null || typeof ctx.on !== 'function') return
    const off = ctx.on('session/event', (session: { id?: unknown } | null, event: UsageEvent) => {
      const id = typeof session?.id === 'string' ? session.id : ''
      if (id !== '') observe(id, event)
    })
    stopEvents = typeof off === 'function' ? off as () => void : () => {}
  }

  async function get(sessionId: string, billing: BillingRows = NO_BILLING): Promise<SessionCostAnswer | null> {
    prices.ensure()
    const signature = billing === liveBilling ? billingSignature : billingKeyOf(billing)
    if (signature !== billingSignature) {
      billingSignature = signature
      liveBilling = billing
      states.clear()
      nextSeqs.clear()
      touchedAt.clear()
      // Drop in-flight folds from the previous billing rows so they cannot write stale totals into the new table.
      pending.clear()
    }
    const document = prices.document()
    const held = states.get(sessionId)
    const touched = touchedAt.get(sessionId)
    const live = liveSessionOf<UsageEvent>(ctx, sessionId)
    if (held !== undefined) {
      const liveSeq = typeof live?.seq === 'number' && Number.isFinite(live.seq) ? live.seq : null
      const expected = nextSeqs.get(sessionId) ?? null
      if (live !== null && liveSeq !== null && expected !== null) {
        if (liveSeq === expected) {
          touchState(sessionId, held)
          touchedAt.set(sessionId, Date.now())
          return answer(held)
        }
        if (liveSeq > expected && typeof live.snapshotEvents === 'function' && document !== null) {
          let state = held
          for (const event of live.snapshotEvents(expected)) {
            state = applyCostEvent(state, event, document, liveBilling)
          }
          touchState(sessionId, state)
          nextSeqs.set(sessionId, liveSeq)
          touchedAt.set(sessionId, Date.now())
          return answer(state)
        }
      } else if (touched !== undefined) {
        const ttl = stopEvents !== null && live === null ? CLOSED_STALE_MS : STALE_MS
        if (Date.now() - touched < ttl) {
          touchState(sessionId, held)
          return answer(held)
        }
      }
    }
    const running = pending.get(sessionId)
    if (running !== undefined && billingKeyOf(running.billing) === signature) return running.work
    if (document === null) return null
    const work = readEvents<UsageEvent>(ctx, PACKAGE_NAME, sessionId, 'the session cost')
      .then((events) => {
        if (events === null) return null
        const state = foldSessionCost(events, document, billing)
        // An ask priced with other rows displaced this fold; its answer still
        // reaches its own caller and leaves the cache to the newer rows.
        if (pending.get(sessionId)?.work !== work) return answer(state)
        touchState(sessionId, state)
        nextSeqs.set(sessionId, nextSeqOf(events))
        touchedAt.set(sessionId, Date.now())
        trim()
        return answer(state)
      }).finally(() => {
        if (pending.get(sessionId)?.work === work) pending.delete(sessionId)
      })
    pending.set(sessionId, { billing, work })
    return work
  }

  return {
    ensure,
    get,
    dispose() {
      offPriceChange()
      if (stopEvents !== null) stopEvents()
      stopEvents = null
      states.clear()
      nextSeqs.clear()
      touchedAt.clear()
      pending.clear()
    },
  }
}
