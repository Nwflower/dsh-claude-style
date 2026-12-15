import { MASCOT_PACK_PATH } from '@dsh-claude-style/contracts/routes'
import { normalizeOptions } from '@dsh-claude-style/contracts/mascot-packs'
import type { Pack, PackOptions, PackSummary } from '@dsh-claude-style/contracts/mascot-packs'
export interface Catalogue {
  packs: PackSummary[]
  options: PackOptions
  problems: string[]
  added?: string
}
export const packChange = 'dsh-claude-style:mascots'
export const packUrl = (pack: PackSummary) => `${MASCOT_PACK_PATH}?id=${encodeURIComponent(pack.id)}&rev=${pack.rev}`
export const assetUrl = (pack: PackSummary, index: number | 'avatar') => `${packUrl(pack)}&file=${index}`
async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, init)
  const body = await response.json()
  if (!response.ok || !body.ok) throw new Error(body.error || 'Mascot request failed')
  if (body.options?.behavior) body.options = normalizeOptions(body.options)
  return body as T
}
export const getCatalogue = (upload?: FormData | 'refresh') =>
  request<Catalogue>(MASCOT_PACK_PATH + (upload === 'refresh' ? '?refresh=1' : ''), upload && upload !== 'refresh' ? { method: 'POST', body: upload } : undefined)
let latest: { url: string, pack: Promise<Pack> } | undefined
export function getPack(summary: PackSummary) {
  const url = packUrl(summary)
  if (latest?.url === url) return latest.pack
  const pack = request<{ pack: Pack }>(url).then(result => result.pack)
  latest = { url, pack }
  void pack.catch(() => { if (latest?.pack === pack) latest = undefined })
  return pack
}
export function publish(catalogue: Catalogue) {
  window.dispatchEvent(new CustomEvent(packChange, { detail: catalogue }))
}
let pending: Promise<unknown> = Promise.resolve()
export function saveOptions(value: PackOptions) {
  const { id, size, sound, routes } = value
  const write = () => request<{ options: PackOptions }>(MASCOT_PACK_PATH, {
    method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id, size, sound, routes }),
  })
  const operation = pending.then(write, write)
  pending = operation
  return operation
}