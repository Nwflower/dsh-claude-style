/**
 * Archived-session deletion dispatch: native confirmation is preferred on hosts
 * publishing capabilities.sessionDelete, explicit unsupported stops early, and
 * older hosts stay on the plugin route.
 *
 * @capability workspace-archive
 * @features workspace
 * @risk Calling the private route on an unsupported backend or skipping native confirmation on a capable host breaks expected deletion behavior.
 */
import { expect, test } from 'vitest'
import { resolveArchivedDeleteMode } from '@dsh-claude-style/client/pure'

test('prefers native deletion only when the host publishes true and exposes requestSessionDelete', () => {
  expect(resolveArchivedDeleteMode({ capabilities: { sessionDelete: true }, hasNativeRequest: true })).toBe('native')
  expect(resolveArchivedDeleteMode({ capabilities: { sessionDelete: true }, hasNativeRequest: false })).toBe('legacy')
})

test('stops early when the host explicitly reports sessionDelete as false', () => {
  expect(resolveArchivedDeleteMode({ capabilities: { sessionDelete: false }, hasNativeRequest: true })).toBe('unsupported')
  expect(resolveArchivedDeleteMode({ capabilities: { sessionDelete: false }, hasNativeRequest: false })).toBe('unsupported')
})

test('falls back to the plugin route when capabilities are absent on older hosts', () => {
  expect(resolveArchivedDeleteMode({ capabilities: undefined, hasNativeRequest: false })).toBe('legacy')
  expect(resolveArchivedDeleteMode({ capabilities: undefined, hasNativeRequest: true })).toBe('legacy')
})
