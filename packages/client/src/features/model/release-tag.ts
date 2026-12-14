import type { HostModelEntry } from '@dsh-claude-style/contracts/services'

/**
 * The release marker a model row wears beside its name.
 *
 * The host publishes the marker itself: the vendor's `/models` listing carries
 * it in `client_metadata`, the host copies it into the catalog entry as
 * `badge`, and the host's own picker renders it. So the host's value is the
 * one to read — it moves with the vendor's catalog, and the model id stays
 * stable while the dated snapshot behind it does not.
 *
 * The id-based fallback covers a host that sends no badge: the official Flash
 * model has worn the `1017` marker since the marker was introduced, so a host
 * without the field keeps the label it used to draw rather than losing it.
 */
export function releaseTag(provider: string, model: HostModelEntry, locale = 'en'): string | null {
  // The host's marker belongs to the model, not to the route: its own picker
  // renders whatever badge the entry carries, whichever provider listed it.
  const hosted = hostedBadge(model, locale)
  if (hosted !== null) return hosted
  if (provider !== 'deepseek-official' && provider !== 'deepseek-account') return null
  return model.id === 'deepseek-flash' ? '1017' : null
}

/**
 * The host's own marker, in the requested language, or null when the host
 * sends none.
 *
 * The host publishes the text either as one literal string or as one
 * translation per language; a translation set is resolved against the
 * requested locale, its language prefix, and then English.
 */
export function hostedBadge(model: HostModelEntry, locale = 'en'): string | null {
  const badge = model.badge
  if (!badge) return null
  const text = badge.text
  if (typeof text === 'string') {
    const trimmed = text.trim()
    return trimmed === '' ? null : trimmed
  }
  if (text === null || typeof text !== 'object') return null
  const variants = text as Record<string, unknown>
  const pick = (key: string): string | null => {
    const value = variants[key]
    if (typeof value !== 'string') return null
    const trimmed = value.trim()
    return trimmed === '' ? null : trimmed
  }
  const exact = pick(locale)
  if (exact !== null) return exact
  const separator = locale.includes('-') ? '-' : locale.includes('_') ? '_' : ''
  if (separator) {
    const prefix = pick(locale.split(separator)[0]!)
    if (prefix !== null) return prefix
  }
  return pick('en')
}
