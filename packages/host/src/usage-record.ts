/**
 * The usage record: this plugin's own account of usage, at
 * `$DSH_HOME/dsh-claude-style/usage.json`.
 *
 * One entry per session: the fingerprint of the log it was folded from, while
 * that log exists, and the days it settled on. An entry whose log is gone stays
 * as it stands — the days it holds are the only account of them left, and folding
 * cannot bring them back — so deleting a conversation does not take its tokens
 * off the panel. That is also why the file sits in the plugin's own directory
 * rather than under `cache/`, which anything may clear.
 *
 * A stored day carries its tokens per route: the day's own buckets are the sum of
 * its routes, a settlement that named no model rides under the empty key, and the
 * hour histogram keeps its non-zero slots alone.
 *
 * The file is written when the pass changed something, and a version this build
 * does not write is left as it stands. A file that does not parse is moved aside
 * under a stamped name before the pass rebuilds it. Every instance under one
 * harness home writes the whole document, so a write first lays the pass over what
 * the file holds by then.
 */
import { PACKAGE_NAME } from '@dsh-claude-style/contracts/package'
import { isIsoDate } from '@dsh-claude-style/contracts/peakrate'
import { existsSync, renameSync } from 'node:fs'
import type { DshContext } from '@dsh-claude-style/engine/node/dsh'
import { pluginPath, readJsonDocument, writeJsonDocument } from './paths.js'
import { BUCKET_KEYS, addBuckets, emptyBuckets } from './usage-ledger.js'
import type { Buckets, DayBuckets } from './usage-ledger.js'

/** The version of the document this build writes. */
const RECORD_VERSION = 1
const RECORD_FILE = 'usage.json'
/** The route of the settlements that named no model, which count toward their day alone. */
const NO_ROUTE = ''
/**
 * A route cell's fields in the order it carries them. Fixed rather than written
 * out by name: a cell repeats the same five names for every route of every day,
 * and it is the session id and the model names that have to stay readable.
 */
const CELL_KEYS: (keyof Buckets)[] = [...BUCKET_KEYS, 'calls']

/** One session in the record: the log it was folded from, and the days it settled on. */
export interface RecordSession {
  /** Absent for a session whose log is gone: it is never folded again, so there is nothing to compare. */
  fingerprint?: { size: number, mtimeMs: number }
  days: Map<string, DayBuckets>
}

/** What reading the document produced: the entries it holds, and what may be written back. */
export interface RecordRead {
  sessions: Map<string, RecordSession>
  /** Whether the pass must write even when nothing changed: the file is absent or unreadable. */
  mustWrite: boolean
  /** Whether the file may be written at all: a version this build does not read is left as it stands. */
  writable: boolean
}

/** The buckets one stored route cell carries, or null when the value is not a cell. */
function bucketsFromCell(cell: unknown): Buckets | null {
  if (!Array.isArray(cell)) return null
  const buckets = emptyBuckets()
  for (let at = 0; at < CELL_KEYS.length; at += 1) {
    const raw = cell[at]
    if (typeof raw === 'number' && Number.isFinite(raw) && raw >= 0) buckets[CELL_KEYS[at]] = raw
  }
  return buckets
}

/** One route cell as stored: the four buckets and the settled calls, in `CELL_KEYS` order. */
function cellFromBuckets(buckets: Buckets): number[] {
  return CELL_KEYS.map((key) => buckets[key])
}

/** A stored day's hour histogram, of which only the settled hours are written. */
function hoursFromSlots(raw: unknown): number[] | null {
  if (raw === null || typeof raw !== 'object') return null
  const hours = new Array(24).fill(0) as number[]
  let settled = false
  for (const [slot, count] of Object.entries(raw as Record<string, unknown>)) {
    const hour = Number(slot)
    // A slot that is not an hour of the day is not one of ours and is left out.
    if (!Number.isInteger(hour) || hour < 0 || hour > 23 || typeof count !== 'number' || !Number.isFinite(count) || count <= 0) continue
    hours[hour] += count
    settled = true
  }
  return settled ? hours : null
}

/** An hour histogram as stored, or null when the day holds no settled hour. */
function slotsFromHours(hours: number[] | undefined): Record<string, number> | null {
  if (!Array.isArray(hours)) return null
  const slots: Record<string, number> = {}
  let settled = false
  for (let hour = 0; hour < 24; hour += 1) {
    const count = Number(hours[hour]) || 0
    if (count === 0) continue
    slots[String(hour)] = count
    settled = true
  }
  return settled ? slots : null
}

/** Whether a day carries anything at all: a day of nothing belongs to no session. */
function isEmptyDay(buckets: DayBuckets, hours: number[] | null): boolean {
  if (hours !== null) return false
  return BUCKET_KEYS.every((key) => buckets[key] === 0) && buckets.calls === 0
}

/** One stored day's value read as the shape the caller wants, or null when the value is not a day of ours. */
function storedDay<T>(raw: unknown): (T & Record<string, unknown>) | null {
  return raw !== null && typeof raw === 'object' ? raw as T & Record<string, unknown> : null
}

/** The days one stored value carries: its route cells summed into the day, its hours as 24 slots. */
function daysFromStored(raw: unknown): Map<string, DayBuckets> {
  const days = new Map<string, DayBuckets>()
  if (raw === null || typeof raw !== 'object') return days
  for (const [day, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!isIsoDate(day)) continue
    const stored = storedDay<{ m?: unknown, h?: unknown }>(value)
    if (stored === null) continue
    const buckets: DayBuckets = emptyBuckets()
    const models = new Map<string, Buckets>()
    if (stored.m !== null && typeof stored.m === 'object') {
      for (const [route, cell] of Object.entries(stored.m as Record<string, unknown>)) {
        const counts = bucketsFromCell(cell)
        if (counts === null) continue
        // Every route counts toward its day; the one that named no model is the
        // day's own remainder and belongs in no model's row.
        addBuckets(buckets, counts, 1)
        if (route !== NO_ROUTE) models.set(route, counts)
      }
    }
    const hours = hoursFromSlots(stored.h)
    if (isEmptyDay(buckets, hours)) continue
    if (models.size > 0) buckets.models = models
    if (hours !== null) buckets.hours = hours
    days.set(day, buckets)
  }
  return days
}

/** One day as stored: the route cells whose sum is the day, and its settled hours. */
function dayToStored(buckets: DayBuckets): Record<string, unknown> {
  // The day's own buckets are the sum of its routes, so only the routes are
  // written: what no model claimed rides under the empty key, which is what
  // keeps the sum the day's own figure.
  const rest = emptyBuckets()
  addBuckets(rest, buckets, 1)
  const routes: Record<string, number[]> = Object.create(null) as Record<string, number[]>
  if (buckets.models !== undefined) {
    for (const [model, cell] of buckets.models) {
      routes[model] = cellFromBuckets(cell)
      addBuckets(rest, cell, -1)
    }
  }
  if (CELL_KEYS.some((key) => rest[key] !== 0)) routes[NO_ROUTE] = cellFromBuckets(rest)
  const stored: Record<string, unknown> = { m: routes }
  const hours = slotsFromHours(buckets.hours)
  if (hours !== null) stored.h = hours
  return stored
}

/** One session as stored: the fingerprint of its log while that log exists, and its days. */
function sessionToStored(entry: RecordSession): Record<string, unknown> {
  const stored: Record<string, unknown> = {}
  if (entry.fingerprint !== undefined) {
    stored.size = entry.fingerprint.size
    stored.mtimeMs = entry.fingerprint.mtimeMs
  }
  if (entry.days.size === 0) return stored
  const days: Record<string, unknown> = Object.create(null) as Record<string, unknown>
  for (const [day, buckets] of entry.days) days[day] = dayToStored(buckets)
  stored.days = days
  return stored
}

/** One session out of the stored value, or null when it carries no day and no fingerprint to skip a log with. */
function sessionFromStored(value: unknown): RecordSession | null {
  if (value === null || typeof value !== 'object') return null
  const stored = value as { size?: unknown, mtimeMs?: unknown, days?: unknown }
  const days = daysFromStored(stored.days)
  if (!Number.isFinite(stored.size) || !Number.isFinite(stored.mtimeMs)) {
    return days.size === 0 ? null : { days }
  }
  return { fingerprint: { size: Number(stored.size), mtimeMs: Number(stored.mtimeMs) }, days }
}

/** What the record file holds right now: nothing yet, a version this build does not read, or entries. */
type StoredRecord =
  | { kind: 'absent' }
  | { kind: 'foreign' }
  | { kind: 'ours', sessions: Map<string, RecordSession> }

/**
 * The record file as it stands, read as far as this build can.
 *
 * A file that does not parse is renamed to `usage.json.corrupt-<stamp>` and then
 * reads as absent: the pass rebuilds the record from the logs, and the days of
 * deleted sessions that only that file held stay on disk for recovery. The rename
 * is not caught; a record that can be neither read nor moved fails the pass (D12).
 */
function readStored(ctx: DshContext): StoredRecord {
  const path = pluginPath(ctx, RECORD_FILE)
  const parsed = readJsonDocument(ctx, path, 'usage record')
  if (parsed === null || typeof parsed !== 'object') {
    if (existsSync(path)) {
      const aside = `${path}.corrupt-${Date.now()}`
      renameSync(path, aside)
      ctx.logger?.warn?.(`${PACKAGE_NAME}: usage record moved aside to ${aside}; it is rebuilt from the session logs`)
    }
    return { kind: 'absent' }
  }
  const document = parsed as { version?: unknown, sessions?: unknown }
  if (document.version !== RECORD_VERSION) {
    ctx.logger?.warn?.(`${PACKAGE_NAME}: usage record version ${String(document.version)} is not one this build reads; it is left as it stands`)
    return { kind: 'foreign' }
  }
  const sessions = new Map<string, RecordSession>()
  if (document.sessions === null || typeof document.sessions !== 'object') return { kind: 'ours', sessions }
  for (const [id, value] of Object.entries(document.sessions as Record<string, unknown>)) {
    const entry = sessionFromStored(value)
    if (entry !== null) sessions.set(id, entry)
  }
  return { kind: 'ours', sessions }
}

/**
 * The record's entries, and what this pass may write back.
 *
 * An absent or unreadable document is written out again whatever the pass found.
 * A version this build does not write is left as it stands: overwriting it would
 * drop the days of the sessions deleted in between, which nothing can fold again
 * (D12).
 *
 * @param ctx - host plugin context, for the record's path and the warning a
 *   failure leaves.
 */
export function readRecord(ctx: DshContext): RecordRead {
  const stored = readStored(ctx)
  if (stored.kind === 'foreign') return { sessions: new Map(), mustWrite: false, writable: false }
  const sessions = stored.kind === 'ours' ? stored.sessions : new Map<string, RecordSession>()
  return { sessions, mustWrite: stored.kind === 'absent', writable: true }
}

/**
 * This pass's sessions laid over the record as another instance may have written
 * it since this pass read it. What a later write would lose is only what its pass
 * never held: a session another instance folded whose log is gone by now, or that
 * instance's newer fold of one whose log went away. A session this pass compared
 * against its log keeps this pass's entry.
 */
function overStored(stored: ReadonlyMap<string, RecordSession>, sessions: ReadonlyMap<string, RecordSession>, live: ReadonlySet<string>): Map<string, RecordSession> {
  const merged = new Map(sessions)
  for (const [id, held] of stored) {
    if (sessions.get(id)?.fingerprint !== undefined) continue
    // A live log this pass holds no entry for is one it could not read: the
    // stored entry stands, fingerprint included, for the next pass to compare.
    if (live.has(id)) merged.set(id, held)
    else if (held.days.size > 0) merged.set(id, { days: held.days })
  }
  return merged
}

/**
 * Write down the sessions this pass ended up with, over whatever the record holds
 * by now.
 *
 * @param ctx - host plugin context, for the record's path and the warning a
 *   failed write leaves.
 * @param sessions - each session's fingerprint and days, keyed by session id.
 * @param live - the ids of the session logs this pass listed.
 * @returns the sessions the record holds after the write: this pass's merged
 *   with the stored ones, or this pass's own when the file was left alone.
 */
export function writeRecord(ctx: DshContext, sessions: ReadonlyMap<string, RecordSession>, live: ReadonlySet<string>): ReadonlyMap<string, RecordSession> {
  const stored = readStored(ctx)
  if (stored.kind === 'foreign') return sessions
  const merged = stored.kind === 'ours' ? overStored(stored.sessions, sessions, live) : sessions
  const document: { version: number, computedAt: number, sessions: Record<string, unknown> } = {
    version: RECORD_VERSION,
    computedAt: Date.now(),
    sessions: Object.create(null) as Record<string, unknown>,
  }
  for (const [id, entry] of merged) document.sessions[id] = sessionToStored(entry)
  if (!writeJsonDocument(ctx, pluginPath(ctx, RECORD_FILE), 'usage record', document)) return merged
  return merged
}
