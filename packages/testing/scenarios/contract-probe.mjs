/**
 * contract-probe.mjs — the host contract table (packages/contracts/src/table.ts)
 * checked entry by entry on the lane's real page, for the `contract` scenario
 * (D3, D92).
 */
import snapshot from '../data/host-snapshot.json' with { type: 'json' }
import { loadModule } from '../../../scripts/shared/ts-module.mjs'

/** The value the host snapshot records under one dotted key. */
function recorded(key) {
  const value = key.split('.').reduce((held, part) => (held === undefined || held === null ? undefined : held[part]), snapshot)
  if (value === undefined) throw new Error(`contract: the host snapshot holds no "${key}"`)
  return value
}

/** Every entry declared in packages/contracts/src/table.ts. */
function contractTable() {
  return loadModule('packages/contracts/src/table.ts').HOST_DOM
}

/**
 * Run the probes of the given states and keep the results under
 * `context.notes.contract`, where the report and the scenario's checks read them.
 */
async function recordProbes(context, states, windowMs = 0) {
  const list = Array.isArray(states) ? states : [states]
  const results = await probeContract(context.page, list, windowMs)
  for (const result of results) context.notes.contract.push(result)
}

/** Record every entry of `states` as unexecuted failures when their page state could not be reached. */
function recordMissingProbes(context, states, reason) {
  const list = Array.isArray(states) ? states : [states]
  for (const entry of contractTable()) {
    if (!list.includes(entry.probe.state)) continue
    context.notes.contract.push({
      id: entry.id,
      state: entry.probe.state,
      ok: false,
      unexecuted: true,
      observed: `not executed: ${reason}`,
    })
  }
}

/**
 * Reconcile recorded probe results against the full contract table so missing
 * states or entries fail explicitly instead of passing by omission.
 */
function reconcileContractResults(recorded, table = contractTable()) {
  const byId = new Map(recorded.map((result) => [result.id, result]))
  const results = []
  const missing = []
  for (const entry of table) {
    const found = byId.get(entry.id)
    if (found === undefined) {
      const gap = {
        id: entry.id,
        state: entry.probe.state,
        ok: false,
        unexecuted: true,
        observed: 'not executed: probe state was never recorded',
      }
      results.push(gap)
      missing.push(gap)
    } else {
      results.push(found)
      if (found.unexecuted === true) missing.push(found)
    }
  }
  const states = [...new Set(table.map((entry) => entry.probe.state))]
  return { results, missing, states }
}

/**
 * Check the entries of the host contract table that belong to the given page
 * states (D3) — the same lists the build holds the skin to, read through the
 * same loader, so a selector cannot pass the build and go unchecked here.
 *
 * The momentary states (`sending`, `streaming`) are read in one window: the
 * checks repeat until every entry has passed once or the window closes, and a
 * pass from an earlier tick is kept, because those states come and go.
 *
 * @returns one result per entry: `{ id, state, ok, observed }`.
 */
async function probeContract(page, states, windowMs = 0) {
  const { HOST_DOM } = loadModule('packages/contracts/src/table.ts')
  // A computed reading compares the host's own output with the snapshot the
  // stand-in mounts its structure from, so the two records cannot drift apart
  // in silence (D3, D92).
  const entries = HOST_DOM.filter((entry) => states.includes(entry.probe.state))
    .map((entry) => (entry.probe.kind === 'computed' ? { ...entry, expected: recorded(entry.probe.record) } : entry))
  const frames = windowMs === 0 ? 0 : Math.round(windowMs / 16)
  const deadline = Date.now() + windowMs
  let results = await page.evaluate(runProbes, { table: HOST_DOM, entries, frames })
  while (frames > 0 && results.some((result) => !result.ok) && Date.now() < deadline) {
    await page.waitForTimeout(200)
    const watch = await page.evaluate(() => ({ results: window.__contractWatch.results, done: window.__contractWatch.done }))
    results = watch.results
    if (watch.done) break
  }
  return results
}

/**
 * The probe checks, in the page. `kind` is the table's own vocabulary; an
 * unknown kind throws so a new one cannot pass unnoticed.
 *
 * `frames` arms a per-frame watcher instead of checking once: a state that
 * lasts a moment (the submission echo is on the page for about three frames)
 * is only visible to a `requestAnimationFrame` loop. The watcher keeps the first
 * passing observation of each entry and stops when every entry has one or the
 * frames run out; `probeContract` reads it back.
 */
function runProbes({ table, entries, frames = 0 }) {
  // Attribute values are read once per tick rather than once per entry: the
  // momentary states arrive while the watcher runs, so the set has to be fresh.
  let values = new Set()
  const collectValues = () => {
    const found = new Set()
    for (const element of document.querySelectorAll('*')) {
      for (const attribute of element.attributes) found.add(attribute.value)
    }
    return found
  }
  values = collectValues()
  const byId = new Map(table.map((entry) => [entry.id, entry]))
  const path_ = (expression) => expression.split('.').reduce((value, key) => value === undefined || value === null ? undefined : value[key], window)
  const railGeometry = () => {
    const within = byId.get(entries.find((entry) => entry.probe.kind === 'rail-geometry').probe.within ?? 'turn.rail').value
    const rail = document.querySelector(within)
    const scroller = rail === null ? null : rail.querySelector(byId.get('turn.rail-scroller').value)
    if (scroller === null) return 'no rail scroller'
    const marks = rail.querySelectorAll(byId.get('turn.rail-mark').value).length
    const pitch = Number(byId.get('turn.rail-pitch').value)
    const inset = Number(byId.get('turn.rail-inset').value)
    const expected = marks * pitch + 2 * (inset - pitch / 2)
    return Math.abs(scroller.scrollHeight - expected) <= 1 ? null : `${marks} marks, scroller ${scroller.scrollHeight}px, expected ${expected}px`
  }
  const checkEntry = (entry) => {
    const probe = entry.probe
    const root = probe.within === undefined ? document : document.querySelector(byId.get(probe.within).value)
    if (probe.kind === 'selector') {
      const matches = root === null ? 0 : root.querySelectorAll(entry.value).length
      return { ok: matches >= (probe.min ?? 1), observed: `${matches} match${matches === 1 ? '' : 'es'}` }
    }
    if (probe.kind === 'attribute') {
      // A value-less mark is listed as its bare attribute name; an entry that
      // holds a selector writes that name beside it (`composer.placeholder-
      // attribute`), so the probe wraps the name, never a selector.
      const name = entry.name ?? entry.value
      const matches = document.querySelectorAll(`[${name}]`).length
      return { ok: matches > 0, observed: `${matches} element${matches === 1 ? '' : 's'}` }
    }
    if (probe.kind === 'property') {
      const element = probe.within === undefined ? document.documentElement : document.querySelector(byId.get(probe.within).value)
      const resolved = element === null ? '' : getComputedStyle(element).getPropertyValue(entry.value).trim()
      return { ok: resolved !== '', observed: resolved === '' ? 'not resolved' : `"${resolved}"` }
    }
    if (probe.kind === 'computed') {
      // The host's own exact output: a difference from the snapshot is reported
      // as an observation and blocks nothing (D92).
      const named = probe.within === undefined ? null : document.querySelector(byId.get(probe.within).value)
      const element = probe.parent === true && named !== null ? named.parentElement : named
      const resolved = element === null ? '' : getComputedStyle(element).getPropertyValue(probe.property).trim()
      const same = resolved !== '' && resolved === entry.expected
      return { ok: same, observed: `${resolved === '' ? 'not resolved' : resolved} (recorded ${entry.expected})`, observation: true }
    }
    if (probe.kind === 'global') {
      const resolved = path_(entry.value)
      return { ok: resolved !== undefined, observed: typeof resolved }
    }
    if (probe.kind === 'value') {
      const present = values.has(entry.value)
      return { ok: present, observed: present ? 'present as an attribute value' : 'nowhere in the attributes' }
    }
    if (probe.kind === 'rail-geometry') {
      const failure = railGeometry()
      return { ok: failure === null, observed: failure ?? 'marks and scroller agree' }
    }
    if (probe.kind === 'none') {
      // No page form: the behaviour scenarios and the unit tests hold it.
      return { ok: true, observed: 'reported, not checked here' }
    }
    throw new Error(`contract: unknown probe kind "${probe.kind}" on "${entry.id}" (state ${probe.state})`)
  }
  const results = () => entries.map((entry) => ({ id: entry.id, state: entry.probe.state, ...checkEntry(entry) }))
  if (frames === 0) return results()
  const watch = { results: results(), done: false }
  window.__contractWatch = watch
  let at = 0
  const tick = () => {
    at += 1
    values = collectValues()
    watch.results = watch.results.map((result, index) => (result.ok ? result : { ...result, ...checkEntry(entries[index]) }))
    watch.done = watch.results.every((result) => result.ok) || at >= frames
    if (!watch.done) requestAnimationFrame(tick)
  }
  requestAnimationFrame(tick)
  return watch.results
}

export { contractTable, recordProbes, recordMissingProbes, reconcileContractResults }
