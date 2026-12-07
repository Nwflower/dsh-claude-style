import assert from 'node:assert/strict'
import path from 'node:path'
import { test } from 'node:test'
import { readManifests } from '../shared/read-manifests.mjs'
import { loadModule, ROOT } from '../shared/ts-module.mjs'
import { checkOverlayContracts, checkRetiredSelector } from './overlay-contracts.mjs'

const { HOST_DOM, RETIRED_OVERLAY_DEPENDENCIES } = loadModule('packages/contracts/src/table.ts')
const { CONVERSATION_TABS_SELECTOR, HEADER_BOTTOM_TOGGLE_SELECTOR, HEADER_UTILITIES_SELECTOR } = loadModule('packages/contracts/src/dom.ts')
const manifests = readManifests()
const client = path.join(ROOT, 'packages', 'client', 'src')
const verify = (claimed = manifests, literals = new Map()) =>
  checkOverlayContracts(claimed, HOST_DOM, RETIRED_OVERLAY_DEPENDENCIES, client, literals)

test('the active feature claims, host markers and DOM measurement are allowed', () => {
  verify(manifests, new Map([['packages/client/src/features/view-tabs/view-tabs.ts', new Set(['getBoundingClientRect', CONVERSATION_TABS_SELECTOR])]]))
  checkRetiredSelector(RETIRED_OVERLAY_DEPENDENCIES, 'css', `${HEADER_UTILITIES_SELECTOR} ${HEADER_BOTTOM_TOGGLE_SELECTOR}`)
})

test('retired CSS selectors are refused even when nested or restated', () => {
  assert.throws(() => checkRetiredSelector(RETIRED_OVERLAY_DEPENDENCIES, 'css', `${HEADER_UTILITIES_SELECTOR} :is([class*='_toggleButton'])`), /headerBand\/header\.bottom-toggle-class/)
  assert.throws(() => checkRetiredSelector(RETIRED_OVERLAY_DEPENDENCIES, 'css', `[data-dsh-claude-part='view-tabs-list']`), /viewTabs\/header\.view-tabs-list/)
})

test('restoring a retired contract claim or the old script locator is refused', () => {
  const claimed = manifests.map((manifest) => manifest.id === 'viewTabs'
    ? { ...manifest, contracts: [...manifest.contracts, 'header.view-tabs-list'] }
    : manifest)
  assert.throws(() => verify(claimed), /viewTabs\/header\.view-tabs-list/)
  assert.throws(() => verify(manifests, new Map([['packages/client/src/features/view-tabs/view-tabs.ts', new Set(['[data-dsh-claude-part~="view-tabs-list"]'])]])), /viewTabs\/header\.view-tabs-list/)
})
