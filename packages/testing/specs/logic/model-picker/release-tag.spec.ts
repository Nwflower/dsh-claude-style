/**
 * The model picker's tag reads the host catalog's own `model.badge` field:
 * literal strings stay verbatim after trimming, localized maps resolve through
 * the host locale service with a local fallback, and models without a badge
 * carry no tag at all.
 *
 * @capability model-picker
 * @features model
 * @risk A stale hardcoded release tag lingers beside DeepSeek Flash after the host updates or removes its catalog badge, or a localized badge fails to resolve into the active shell language.
 */
import { expect, test } from 'vitest'
import { releaseTag } from '@dsh-claude-style/client/pure'
import type { HostContext } from '@dsh-claude-style/engine/host'
import type { HostLocaleService, HostModelEntry } from '@dsh-claude-style/contracts/services'

function model(badge?: HostModelEntry['badge'], id = 'deepseek-flash'): HostModelEntry {
  return badge === undefined ? { id, name: 'V4.1 Flash' } : { id, name: 'V4.1 Flash', badge }
}

function localeContext(active: string, resolveText?: (value: unknown) => unknown): HostContext {
  const locale: HostLocaleService = {
    getSnapshot: () => ({ active }),
    bind: () => (key: string) => key,
    ...(resolveText === undefined ? {} : { resolveText }),
  }
  return {
    get(name: string) {
      return name === 'locale' ? locale : undefined
    },
    effect() {},
  }
}

test('returns null when the host catalog declares no badge, even for official flash ids', () => {
  expect(releaseTag(model())).toBeNull()
  expect(releaseTag(model({ text: '   ', tone: 'neutral' }))).toBeNull()
})

test('reads literal catalog badges verbatim after trimming', () => {
  expect(releaseTag(model({ text: '1214', tone: 'info' }))).toBe('1214')
  expect(releaseTag(model({ text: '  New  ', tone: 'success' }, 'custom-model'))).toBe('New')
})

test('resolves localized catalog badges through host locale.resolveText first', () => {
  const ctx = localeContext('zh-CN', (value: unknown) => {
    const record = value as Record<string, string>
    return record.zh ?? record.en
  })
  expect(releaseTag(model({ text: { en: 'New', zh: '新版' }, tone: 'info' }), ctx)).toBe('新版')
})

test('falls back to the active locale prefix and English when resolveText is unavailable', () => {
  const zhCtx = localeContext('zh-CN')
  const frCtx = localeContext('fr-FR')
  const entry = model({ text: { en: 'Preview', zh: '预览' }, tone: 'warning' })
  expect(releaseTag(entry, zhCtx)).toBe('预览')
  expect(releaseTag(entry, frCtx)).toBe('Preview')
})
