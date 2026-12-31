/**
 * Shared official price snapshot and arithmetic (D73); currency tables remain distinct.
 * `costMicro` returns millionths of the currency, so `tokens × rate per million` needs no division.
 */
import { ACCOUNT_MODEL_GROUP, OFFICIAL_MODEL_GROUP } from '@dsh-claude-style/contracts/services'

/** A route with no directory yet may be official; a known external provider never spends the wallet. */
export function platformBilledProvider(provider: string | null): boolean {
  return provider === null || provider === OFFICIAL_MODEL_GROUP || provider === ACCOUNT_MODEL_GROUP
}

/** The two currencies the snapshot carries, in the settings' order. */
export const CURRENCY_CNY = 'CNY'
export const CURRENCY_USD = 'USD'
export const CURRENCIES = [CURRENCY_CNY, CURRENCY_USD] as const
export type Currency = typeof CURRENCIES[number]

/** The symbol each currency writes before its amount. */
export const CURRENCY_SYMBOL: Record<Currency, string> = {
  [CURRENCY_CNY]: '¥',
  [CURRENCY_USD]: '$',
}

/** The document version this reader understands. */
export const PRICE_SCHEMA_VERSION = 1

/** One tier's three rates, per million tokens. The official page lists no separate write price, so a cache write bills at the input (miss) rate: a write is never cheaper than uncached input. */
export interface PriceTier {
  cacheHit: number
  cacheMiss: number
  output: number
}

/** One model's two tiers. */
export interface ModelPrice {
  offPeak: PriceTier
  peak: PriceTier
}

/** One peak window, `HH:mm` in the schedule's own zone. */
export interface PriceWindow {
  start: string
  end: string
}

/** Peak weekdays/windows in `timeZone`; dates in `holidayZone` are fully off-peak. */
export interface PriceSchedule {
  timeZone: string
  peakDays: number[]
  peakWindows: PriceWindow[]
  holidays: string[]
  holidayZone: string
}

/** The price snapshot. */
export interface PriceDocument {
  schemaVersion: number
  /** The day the document was captured, `YYYY-MM-DD`. */
  updatedAt: string
  /** The instant of the capture. */
  capturedAt?: string
  source?: { zh?: string, en?: string }
  schedule: PriceSchedule
  /** Model id → currency → its two tiers. */
  models: Record<string, Record<Currency, ModelPrice>>
  /** Retired or provider-prefixed ids that bill as another model. */
  aliases: Record<string, string>
  /** Fallback `"input cacheRead output"` USD rates per million tokens for models absent from the official table. */
  catalog?: Record<string, string>
  /** Published CNY fallback rates; models without one convert `catalog` at `usdToCny`. */
  catalogCny?: Record<string, string>
  /** The rate the USD catalogue converts at when the reader chose CNY. */
  usdToCny?: number
}

/** One usage sample's four disjoint buckets. */
export interface PriceUsage {
  input: number
  output: number
  cacheRead: number
  cacheWrite: number
}

export interface CostAmounts {
  cny: number
  usd: number
}

/** The full transcript stays available to the statistics; a parent only adds the child's own work. */
export interface SessionCostAnswer extends CostAmounts {
  inherited?: CostAmounts
  /** Platform-billed settlements after the inherited cut, excluding third-party providers. */
  platform?: CostAmounts
  /** Whether every settlement could be priced: a settlement with no route is left out. */
  partial: boolean
  /** The route the latest settlement named; a streaming estimate is priced at it. */
  model: string | null
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

const formatters = new Map<string, Intl.DateTimeFormat>()

function formatter(timeZone: string) {
  let held = formatters.get(timeZone)
  if (held === undefined) {
    held = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      weekday: 'short',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    })
    formatters.set(timeZone, held)
  }
  return held
}

/** Calendar fields in `timeZone`, or null for an invalid instant or unresolvable zone. */
export function clockAt(atMs: number, timeZone: string): { weekday: number, date: string, minutes: number } | null {
  if (!Number.isFinite(atMs)) return null
  let parts: Intl.DateTimeFormatPart[]
  try {
    parts = formatter(timeZone).formatToParts(new Date(atMs))
  } catch {
    return null
  }
  let weekdayText = ''
  let yearText = ''
  let monthText = ''
  let dayText = ''
  let hourText = ''
  let minuteText = ''
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i]
    switch (part.type) {
      case 'weekday': weekdayText = part.value; break
      case 'year': yearText = part.value; break
      case 'month': monthText = part.value; break
      case 'day': dayText = part.value; break
      case 'hour': hourText = part.value; break
      case 'minute': minuteText = part.value; break
    }
  }
  const weekday = WEEKDAYS.indexOf(weekdayText)
  const year = Number(yearText)
  const month = Number(monthText)
  const day = Number(dayText)
  const hour = Number(hourText)
  const minute = Number(minuteText)
  if (weekday < 0 || !Number.isFinite(year) || !Number.isFinite(month) || !Number.isFinite(day)
    || !Number.isFinite(hour) || !Number.isFinite(minute)) return null
  const pad = (value: number) => (value < 10 ? `0${value}` : String(value))
  return { weekday, date: `${year}-${pad(month)}-${pad(day)}`, minutes: hour * 60 + minute }
}

/** `HH:mm` in minutes, or NaN. */
function clockMinutes(value: string) {
  const match = /^(\d{1,2}):(\d{2})$/.exec(value)
  if (match === null) return Number.NaN
  return Number(match[1]) * 60 + Number(match[2])
}

interface CompiledSchedule {
  timeZone: string
  holidayZone: string
  peakDaysRef: number[]
  peakDaysLen: number
  peakDaysMask: number
  holidaysRef: string[]
  holidaysLen: number
  holidays: Set<string>
  windowsRef: PriceWindow[]
  windowsLen: number
  windows: Array<{ start: number, end: number }>
  minuteCache: Map<number, boolean>
}

const MINUTE_CACHE_LIMIT = 4096
const compiledSchedules = new WeakMap<PriceSchedule, CompiledSchedule>()

function compileSchedule(schedule: PriceSchedule): CompiledSchedule {
  const cached = compiledSchedules.get(schedule)
  if (cached !== undefined
    && cached.timeZone === schedule.timeZone
    && cached.holidayZone === schedule.holidayZone
    && cached.peakDaysRef === schedule.peakDays
    && cached.peakDaysLen === schedule.peakDays.length
    && cached.holidaysRef === schedule.holidays
    && cached.holidaysLen === schedule.holidays.length
    && cached.windowsRef === schedule.peakWindows
    && cached.windowsLen === schedule.peakWindows.length) {
    return cached
  }
  let peakDaysMask = 0
  for (let i = 0; i < schedule.peakDays.length; i++) {
    const day = schedule.peakDays[i]
    if (Number.isInteger(day) && day >= 0 && day <= 6) peakDaysMask |= 1 << day
  }
  const windows: Array<{ start: number, end: number }> = []
  for (let i = 0; i < schedule.peakWindows.length; i++) {
    const window = schedule.peakWindows[i]
    const start = clockMinutes(window.start)
    const end = clockMinutes(window.end)
    if (Number.isFinite(start) && Number.isFinite(end)) windows.push({ start, end })
  }
  const next: CompiledSchedule = {
    timeZone: schedule.timeZone,
    holidayZone: schedule.holidayZone,
    peakDaysRef: schedule.peakDays,
    peakDaysLen: schedule.peakDays.length,
    peakDaysMask,
    holidaysRef: schedule.holidays,
    holidaysLen: schedule.holidays.length,
    holidays: new Set(schedule.holidays),
    windowsRef: schedule.peakWindows,
    windowsLen: schedule.peakWindows.length,
    windows,
    minuteCache: new Map(),
  }
  compiledSchedules.set(schedule, next)
  return next
}

/** Peak requires a listed weekday/window and no holiday; unresolved zones stay off-peak. */
export function isPeak(atMs: number, schedule: PriceSchedule): boolean {
  if (!Number.isFinite(atMs)) return false
  const compiled = compileSchedule(schedule)
  if (compiled.peakDaysMask === 0 || compiled.windows.length === 0) return false
  const bucket = Math.floor(atMs / 60_000)
  const known = compiled.minuteCache.get(bucket)
  if (known !== undefined) return known
  const result = computePeak(bucket * 60_000, compiled)
  if (compiled.minuteCache.size >= MINUTE_CACHE_LIMIT) {
    const oldest = compiled.minuteCache.keys().next().value
    if (oldest !== undefined) compiled.minuteCache.delete(oldest)
  }
  compiled.minuteCache.set(bucket, result)
  return result
}

function computePeak(atMs: number, compiled: CompiledSchedule): boolean {
  const clock = clockAt(atMs, compiled.timeZone)
  if (clock === null || (compiled.peakDaysMask & (1 << clock.weekday)) === 0) return false
  if (compiled.holidays.size > 0) {
    // The holiday list is the calendar's own (Asia/Shanghai for DeepSeek), which
    // is not always the clock's zone: the catalog states the windows in UTC.
    const holiday = compiled.holidayZone === compiled.timeZone ? clock : clockAt(atMs, compiled.holidayZone)
    if (holiday !== null && compiled.holidays.has(holiday.date)) return false
  }
  for (let i = 0; i < compiled.windows.length; i++) {
    const { start, end } = compiled.windows[i]
    if (start < end ? (clock.minutes >= start && clock.minutes < end) : start > end && (clock.minutes >= start || clock.minutes < end)) {
      return true
    }
  }
  return false
}

/** One model id's bare form: lowercase, without a provider prefix, or null. */
export function bareModelId(modelId: string): string | null {
  const raw = modelId.trim().toLowerCase()
  if (raw === '') return null
  return raw.includes('/') ? raw.slice(raw.lastIndexOf('/') + 1) : raw
}

/** The suffixes a session may add to a model id that the catalogue does not carry. */
const CATALOG_SUFFIXES = ['-high', '-low', '-fast', '-sg', '-256k', '-128k', '-1m', '-32k', '-200k', '-flex']

interface DocumentPriceCache {
  modelsRef: PriceDocument['models']
  aliasesRef: PriceDocument['aliases']
  catalogRef: PriceDocument['catalog']
  catalogCnyRef: PriceDocument['catalogCny']
  usdToCny: number | undefined
  cny: Map<string, ModelPrice | undefined>
  usd: Map<string, ModelPrice | undefined>
}

const documentPriceCaches = new WeakMap<PriceDocument, DocumentPriceCache>()

function priceCacheFor(document: PriceDocument): DocumentPriceCache {
  const cached = documentPriceCaches.get(document)
  if (cached !== undefined
    && cached.modelsRef === document.models
    && cached.aliasesRef === document.aliases
    && cached.catalogRef === document.catalog
    && cached.catalogCnyRef === document.catalogCny
    && cached.usdToCny === document.usdToCny) {
    return cached
  }
  const next: DocumentPriceCache = {
    modelsRef: document.models,
    aliasesRef: document.aliases,
    catalogRef: document.catalog,
    catalogCnyRef: document.catalogCny,
    usdToCny: document.usdToCny,
    cny: new Map(),
    usd: new Map(),
  }
  documentPriceCaches.set(document, next)
  return next
}

function hasCatalogEntry(document: PriceDocument, id: string, currency: Currency): boolean {
  if (currency === 'CNY' && document.catalogCny !== undefined && Object.hasOwn(document.catalogCny, id)) return true
  return document.catalog !== undefined && Object.hasOwn(document.catalog, id)
}

/** Resolve by alias, bare id, then known variant-suffix removal. */
function catalogIdFor(document: PriceDocument, bare: string, currency: Currency): string | null {
  if (document.catalog === undefined && (currency !== 'CNY' || document.catalogCny === undefined)) return null
  if (Object.hasOwn(document.aliases, bare)) {
    const alias = document.aliases[bare]
    if (hasCatalogEntry(document, alias, currency)) return alias
  }
  if (hasCatalogEntry(document, bare, currency)) return bare
  for (let i = 0; i < CATALOG_SUFFIXES.length; i++) {
    const suffix = CATALOG_SUFFIXES[i]
    if (bare.endsWith(suffix) && bare.length > suffix.length) {
      const stripped = bare.slice(0, -suffix.length)
      if (hasCatalogEntry(document, stripped, currency)) return stripped
    }
  }
  return null
}

/** The model id the document prices, following the aliases the snapshot carries. */
export function priceModelId(document: PriceDocument, modelId: string): string | null {
  const bare = bareModelId(modelId)
  if (bare === null) return null
  if (Object.hasOwn(document.models, bare)) return bare
  if (!Object.hasOwn(document.aliases, bare)) return null
  const alias = document.aliases[bare]
  return Object.hasOwn(document.models, alias) ? alias : null
}

/**
 * Prefer official rates; catalog-only models use published CNY or converted USD fallback rates.
 * Catalog fallback tiers are identical because the catalog has no schedule.
 */
export function priceFor(document: PriceDocument, modelId: string, currency: Currency): ModelPrice | undefined {
  const cache = priceCacheFor(document)
  const table = currency === 'CNY' ? cache.cny : cache.usd
  if (table.has(modelId)) return table.get(modelId)
  let resolved: ModelPrice | undefined
  const bare = bareModelId(modelId)
  if (bare !== null) {
    const officialId = Object.hasOwn(document.models, bare)
      ? bare
      : Object.hasOwn(document.aliases, bare) && Object.hasOwn(document.models, document.aliases[bare])
        ? document.aliases[bare]
        : null
    if (officialId !== null) {
      resolved = document.models[officialId]?.[currency]
    } else {
      const catalogId = catalogIdFor(document, bare, currency)
      if (catalogId !== null) {
        const published = currency === 'CNY' && document.catalogCny !== undefined && Object.hasOwn(document.catalogCny, catalogId)
          ? document.catalogCny[catalogId]
          : undefined
        const raw = published ?? (document.catalog !== undefined && Object.hasOwn(document.catalog, catalogId) ? document.catalog[catalogId] : '')
        const parts = raw.split(' ').map(Number)
        if (parts.length === 3 && parts.every(value => Number.isFinite(value) && value >= 0) && (parts[0] !== 0 || parts[2] !== 0)) {
          // A published CNY line is already in the reader's currency; a USD line is
          // converted only when the reader chose CNY.
          const rate = published !== undefined ? 1 : currency === 'CNY' ? (document.usdToCny ?? 7.2) : 1
          const tier: PriceTier = { cacheHit: parts[1] * rate, cacheMiss: parts[0] * rate, output: parts[2] * rate }
          resolved = { offPeak: tier, peak: tier }
        }
      }
    }
  }
  if (table.size < MINUTE_CACHE_LIMIT) table.set(modelId, resolved)
  return resolved
}

/** The tier in force at one instant; identical tiers skip calendar evaluation. */
export function priceTierAt(price: ModelPrice, atMs: number, schedule: PriceSchedule): PriceTier {
  if (price.offPeak === price.peak) return price.offPeak
  return isPeak(atMs, schedule) ? price.peak : price.offPeak
}

/** Cache writes bill at the input (miss) rate, never cheaper than uncached input; reasoning tokens are already included in `output`. */
export function costMicro(usage: PriceUsage, tier: PriceTier): number {
  const count = (value: number) => (Number.isFinite(value) && value > 0 ? value : 0)
  const cost = count(usage.input) * tier.cacheMiss
    + count(usage.cacheRead) * tier.cacheHit
    + count(usage.cacheWrite) * tier.cacheMiss
    + count(usage.output) * tier.output
  return Number.isFinite(cost) && cost > 0 ? cost : 0
}

/** Four significant digits of `amount`, written without an exponent. */
function significantFigure(amount: number) {
  const text = amount.toPrecision(4)
  if (!text.includes('e')) return text
  const exp = Math.floor(Math.log10(amount))
  if (exp < 0) {
    const places = 3 - exp
    return places <= 100 ? amount.toFixed(places) : `0.${'0'.repeat(Math.min(100, -exp))}`
  }
  const [mantissa] = text.split('e')
  const digits = mantissa.replace('.', '')
  const zeros = exp - (digits.length - 1)
  return zeros >= 0 ? `${digits}${'0'.repeat(zeros)}` : `${digits.slice(0, exp + 1)}.${digits.slice(exp + 1)}`
}

/** Use the shorter of four-significant-digit and four-decimal formatting, always decimal. */
export function formatMoneyMicro(micro: number, currency: Currency): string {
  const amount = Number.isFinite(micro) && micro > 0 ? micro / 1_000_000 : 0
  const significant = significantFigure(amount)
  if (amount >= 1e21) return `${CURRENCY_SYMBOL[currency]}${significant}`
  const decimals = amount.toFixed(4)
  return `${CURRENCY_SYMBOL[currency]}${significant.length < decimals.length ? significant : decimals}`
}
