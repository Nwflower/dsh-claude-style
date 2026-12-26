import assert from 'node:assert/strict'
import { test } from 'node:test'
import { contractTable, reconcileContractResults, recordMissingProbes } from './contract-probe.mjs'

test('reconcileContractResults flags all omitted menu entries as unexecuted failures', () => {
  const table = contractTable()
  const menuEntries = table.filter((entry) => entry.probe.state === 'menu')
  assert.ok(menuEntries.length >= 5, 'expected at least 5 menu contract entries')

  const recordedWithoutMenu = table
    .filter((entry) => entry.probe.state !== 'menu')
    .map((entry) => ({ id: entry.id, state: entry.probe.state, ok: true, observed: '1 match' }))

  const reconciled = reconcileContractResults(recordedWithoutMenu, table)
  assert.ok(reconciled.states.includes('menu'))
  assert.equal(reconciled.missing.length, menuEntries.length)
  for (const entry of menuEntries) {
    const result = reconciled.results.find((item) => item.id === entry.id)
    assert.ok(result !== undefined)
    assert.equal(result.ok, false)
    assert.equal(result.unexecuted, true)
    assert.match(result.observed, /^not executed:/)
  }
})

test('recordMissingProbes records explicit unexecuted failures for missing menu triggers', () => {
  const table = contractTable()
  const menuEntries = table.filter((entry) => entry.probe.state === 'menu')
  const context = {
    notes: {
      contract: table
        .filter((entry) => entry.probe.state !== 'menu')
        .map((entry) => ({ id: entry.id, state: entry.probe.state, ok: true, observed: '1 match' })),
    },
  }

  recordMissingProbes(context, 'menu', 'no visible host menu trigger found')
  const reconciled = reconcileContractResults(context.notes.contract, table)
  assert.equal(reconciled.missing.length, menuEntries.length)
  for (const item of reconciled.missing) {
    assert.equal(item.state, 'menu')
    assert.equal(item.ok, false)
    assert.equal(item.observed, 'not executed: no visible host menu trigger found')
  }
})

test('reconcileContractResults reports zero missing entries when every contract entry ran', () => {
  const table = contractTable()
  const recorded = table.map((entry) => ({ id: entry.id, state: entry.probe.state, ok: true, observed: 'ok' }))
  const reconciled = reconcileContractResults(recorded, table)
  assert.equal(reconciled.missing.length, 0)
  assert.equal(reconciled.results.length, table.length)
})
