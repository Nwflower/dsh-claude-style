import { hostCtx } from '../../core/host-context'
import { localized } from '../../core/i18n'
import { hostLocale } from '@dsh-claude-style/engine/host'
import type { HostContext } from '@dsh-claude-style/engine/host'
import type { HostModelEntry } from '@dsh-claude-style/contracts/services'

/** Resolve the host catalog's own selector badge in the active locale, or null when absent. */
export function releaseTag(model: HostModelEntry, ctx?: HostContext | null): string | null {
  const text = model.badge?.text
  if (typeof text === 'string') {
    const trimmed = text.trim()
    return trimmed === '' ? null : trimmed
  }
  if (text === undefined || text === null || typeof text !== 'object') return null
  const locale = hostLocale(ctx || hostCtx)
  const resolved = typeof locale?.resolveText === 'function' ? locale.resolveText(text) : undefined
  if (typeof resolved === 'string') {
    const trimmed = resolved.trim()
    if (trimmed !== '') return trimmed
  }
  const fallback = localized(text as Record<string, unknown>, ctx).trim()
  if (fallback !== '') return fallback
  for (const value of Object.values(text)) {
    if (typeof value === 'string') {
      const trimmed = value.trim()
      if (trimmed !== '') return trimmed
    }
  }
  return null
}
