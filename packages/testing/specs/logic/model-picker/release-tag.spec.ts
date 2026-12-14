/**
 * The release marker a model row wears beside its name.
 *
 * The host publishes the marker itself (the vendor's `/models` listing carries
 * it in `client_metadata`, and the host copies it into the catalog entry as
 * `badge`), so the skin reads the host's value instead of matching model ids.
 * A dated snapshot behind a stable id then moves with the vendor's catalog
 * rather than staying pinned to the marker the plugin shipped with.
 *
 * @capability model-picker
 * @features model
 * @risk The skin shows a stale marker beside a model the host has re-released, or it drops the marker entirely once the host starts publishing one.
 */
import { expect, test } from 'vitest'
import { releaseTag } from '@dsh-claude-style/client/pure'
import { ACCOUNT_MODEL_GROUP, OFFICIAL_MODEL_GROUP } from '@dsh-claude-style/contracts/services'
import type { HostModelEntry } from '@dsh-claude-style/contracts/services'

function entry(overrides: Partial<HostModelEntry> = {}): HostModelEntry {
  return { id: 'deepseek-flash', name: 'DeepSeek-V4.1-Flash', ...overrides }
}

test("the host's own marker wins over the id the plugin shipped with", () => {
  const model = entry({ badge: { text: '1214', tone: 'neutral' } })
  expect(releaseTag(OFFICIAL_MODEL_GROUP, model)).toBe('1214')
})

test("the host's marker is read on the signed-in account route too", () => {
  const model = entry({ badge: { text: '1214' } })
  expect(releaseTag(ACCOUNT_MODEL_GROUP, model)).toBe('1214')
})

test('a host that sends no badge keeps the marker the plugin shipped with', () => {
  expect(releaseTag(OFFICIAL_MODEL_GROUP, entry())).toBe('1017')
})

test('a host that sends no badge gives a model that never wore one no marker', () => {
  const model = entry({ id: 'deepseek-v4-pro', name: 'DeepSeek-V4-Pro' })
  expect(releaseTag(OFFICIAL_MODEL_GROUP, model)).toBeNull()
})

test("the host's marker belongs to the model, not to the route", () => {
  // The host's own picker renders whatever badge the entry carries, whichever
  // provider listed it, so the skin reads it the same way.
  const model = entry({ id: 'zai-model', badge: { text: '1214' } })
  expect(releaseTag('zai', model)).toBe('1214')
})

test("another provider's model wears no marker when the host sends none", () => {
  const model = entry({ id: 'zai-model' })
  expect(releaseTag('zai', model)).toBeNull()
})

test('a localized host badge resolves to one translation', () => {
  const model = entry({ badge: { text: { en: '1214', 'zh-CN': '1214' } } })
  expect(releaseTag(OFFICIAL_MODEL_GROUP, model)).toBe('1214')
})

test('an empty host badge falls back to the shipped marker', () => {
  const model = entry({ badge: { text: '   ' } })
  expect(releaseTag(OFFICIAL_MODEL_GROUP, model)).toBe('1017')
})
