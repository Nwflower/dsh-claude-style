/**
 * Algebraic, caching and formatting invariants for pricing and custom billing rows (D73, D103).
 *
 * @capability session-cost
 * @features context-stats, contracts
 * @risk Rounding regressions emit scientific notation, prototype keys match aliases, overnight peak windows fail, or cached billing indexes diverge from linear scans.
 */
import { expect, test } from 'vitest'
import fc from 'fast-check'
import { billingModelKey, billingRowFor, parseBillingRow, splitBillingRow, billingRowEntry } from '@dsh-claude-style/contracts/billing-table'
import { CURRENCY_CNY, CURRENCY_USD, costMicro, formatMoneyMicro, isPeak, priceFor, priceTierAt } from '@dsh-claude-style/contracts/prices'
import type { PriceDocument, PriceSchedule, PriceTier } from '@dsh-claude-style/contracts/prices'

const tierArb = fc.record<PriceTier>({
  cacheHit: fc.double({ min: 0, max: 100, noNaN: true, noDefaultInfinity: true }),
  cacheMiss: fc.double({ min: 0, max: 100, noNaN: true, noDefaultInfinity: true }),
  output: fc.double({ min: 0, max: 200, noNaN: true, noDefaultInfinity: true }),
})

const bucketsArb = fc.record({
  input: fc.integer({ min: 0, max: 5_000_000 }),
  output: fc.integer({ min: 0, max: 5_000_000 }),
  cacheRead: fc.integer({ min: 0, max: 5_000_000 }),
  cacheWrite: fc.integer({ min: 0, max: 5_000_000 }),
})

test('costMicro is non-negative, finite, monotone in every bucket and homogeneous under positive scaling', () => {
  fc.assert(fc.property(
    bucketsArb,
    bucketsArb,
    tierArb,
    fc.integer({ min: 1, max: 16 }),
    (left, extra, tier, factor) => {
      const base = costMicro(left, tier)
      expect(Number.isFinite(base)).toBe(true)
      expect(base).toBeGreaterThanOrEqual(0)

      const grown = costMicro({
        input: left.input + extra.input,
        output: left.output + extra.output,
        cacheRead: left.cacheRead + extra.cacheRead,
        cacheWrite: left.cacheWrite + extra.cacheWrite,
      }, tier)
      expect(grown).toBeGreaterThanOrEqual(base)

      const scaled = costMicro({
        input: left.input * factor,
        output: left.output * factor,
        cacheRead: left.cacheRead * factor,
        cacheWrite: left.cacheWrite * factor,
      }, tier)
      expect(scaled).toBeCloseTo(base * factor, 4)
    },
  ))
})

test('formatMoneyMicro never emits scientific notation and always prefixes the currency symbol', () => {
  const microArb = fc.oneof(
    fc.constant(0),
    fc.double({ min: 1e-12, max: 10, noNaN: true, noDefaultInfinity: true }),
    fc.double({ min: 0, max: 1e12, noNaN: true, noDefaultInfinity: true }),
  )
  fc.assert(fc.property(
    microArb,
    fc.constantFrom(CURRENCY_USD, CURRENCY_CNY),
    (micro, currency) => {
      const text = formatMoneyMicro(micro, currency)
      expect(text.startsWith(currency === CURRENCY_USD ? '$' : '¥')).toBe(true)
      expect(/[eE]/.test(text)).toBe(false)
      expect(text).not.toContain('NaN')
      expect(text).not.toContain('Infinity')
    },
  ))
  expect(formatMoneyMicro(0.5, CURRENCY_USD)).toBe('$0.0000')
})

test('overnight peak windows cover before and after midnight and repeat reads match fresh schedules', () => {
  const overnight: PriceSchedule = {
    timeZone: 'UTC',
    peakDays: [1, 2, 3, 4, 5],
    peakWindows: [{ start: '22:00', end: '02:00' }],
    holidays: ['2026-07-01'],
    holidayZone: 'UTC',
  }
  const dayMs = Date.UTC(2026, 6, 2, 0, 0, 0) // Thursday, not a holiday
  fc.assert(fc.property(
    fc.integer({ min: 0, max: 23 }),
    fc.integer({ min: 0, max: 59 }),
    fc.integer({ min: 0, max: 59 }),
    (hour, minute, second) => {
      const at = dayMs + ((hour * 60 + minute) * 60 + second) * 1000
      const expected = hour >= 22 || hour < 2
      expect(isPeak(at, overnight)).toBe(expected)
      expect(isPeak(at, overnight)).toBe(expected)
      const fresh: PriceSchedule = { ...overnight, peakWindows: [...overnight.peakWindows] }
      expect(isPeak(at, fresh)).toBe(expected)
    },
  ))
  expect(isPeak(Date.UTC(2026, 6, 1, 23, 0, 0), overnight)).toBe(false)
})

test('priceTierAt matches isPeak and priceFor handles prototype names and catalogCny-only models', () => {
  const schedule: PriceSchedule = {
    timeZone: 'UTC',
    peakDays: [1, 2, 3, 4, 5],
    peakWindows: [{ start: '09:00', end: '17:00' }],
    holidays: [],
    holidayZone: 'UTC',
  }
  const doc: PriceDocument = {
    schemaVersion: 1,
    updatedAt: '2026-10-20',
    schedule,
    models: {},
    aliases: { 'local-alias': 'cny-only-model' },
    catalog: { 'usd-model': '1 0.5 2' },
    catalogCny: { 'cny-only-model': '2 0.25 8' },
  }
  for (const protoKey of ['toString', 'constructor', '__proto__', 'valueOf', 'hasOwnProperty']) {
    expect(priceFor(doc, protoKey, CURRENCY_USD)).toBeUndefined()
    expect(priceFor(doc, protoKey, CURRENCY_CNY)).toBeUndefined()
  }
  expect(priceFor(doc, 'cny-only-model', CURRENCY_CNY)?.offPeak).toEqual({ cacheMiss: 2, cacheHit: 0.25, output: 8 })
  expect(priceFor(doc, 'vendor/LOCAL-ALIAS', CURRENCY_CNY)?.offPeak).toEqual({ cacheMiss: 2, cacheHit: 0.25, output: 8 })

  fc.assert(fc.property(
    tierArb,
    tierArb,
    fc.integer({ min: Date.UTC(2026, 0, 1), max: Date.UTC(2026, 11, 31) }),
    (offPeak, peak, at) => {
      const chosen = priceTierAt({ offPeak, peak }, at, schedule)
      expect(chosen).toEqual(isPeak(at, schedule) ? peak : offPeak)
    },
  ))
})

test('billingRowFor cached lookup agrees with linear scan and row serialization splits cleanly', () => {
  const tokenArb = fc.stringMatching(/^[a-zA-Z0-9._-]{1,12}$/)
  const rowArb = fc.record({
    model: fc.oneof(tokenArb, fc.tuple(tokenArb, tokenArb).map(([p, m]) => `${p}/${m}`)),
    cacheMiss: fc.option(fc.double({ min: 0, max: 50, noNaN: true, noDefaultInfinity: true }), { nil: null }),
    cacheHit: fc.option(fc.double({ min: 0, max: 50, noNaN: true, noDefaultInfinity: true }), { nil: null }),
    output: fc.option(fc.double({ min: 0, max: 100, noNaN: true, noDefaultInfinity: true }), { nil: null }),
  })
  fc.assert(fc.property(
    fc.array(rowArb, { minLength: 0, maxLength: 30 }),
    fc.array(fc.oneof(tokenArb, fc.tuple(tokenArb, tokenArb).map(([p, m]) => `${p}/${m}`), fc.constant('')), { minLength: 1, maxLength: 20 }),
    (rows, queries) => {
      for (const query of queries) {
        const key = billingModelKey(query)
        const linear = key === null ? null : (rows.find(row => billingModelKey(row.model) === key) ?? null)
        expect(billingRowFor(rows, query)).toBe(linear)
        expect(billingRowFor(rows, query)).toBe(linear)
      }
    },
  ))
  fc.assert(fc.property(
    tokenArb,
    fc.constantFrom('', '0', '1.5', '12.25'),
    fc.constantFrom('', '0.2', '3'),
    fc.constantFrom('', '4.5', '20'),
    (model, input, cacheRead, output) => {
      const entry = billingRowEntry(model, input, cacheRead, output)
      expect(splitBillingRow(entry)).toEqual([model, input, cacheRead, output])
      expect(parseBillingRow(entry)?.model).toBe(model)
    },
  ))
})
