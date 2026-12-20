import index from './gemini-index.json'
import { convertSheet } from './gemini-canvas'
import { getCatalogue, publish } from './pack-store'
import { copy } from './copy'

const origin = 'https://github.com/hunmer/aboutme-pets'
const base = 'https://raw.githubusercontent.com/hunmer/aboutme-pets/' + index.revision + '/pets/gemini/'
const cacheName = 'dsh-claude-style:gemini:' + index.revision
export const gemini = {
  version: index.revision.slice(0, 10),
  count: index.actions.length,
  sounds: index.actions.filter(item => item.audio).length,
  bytes: index.actions.reduce((total, item) => total + item.sheet.bytes + (item.audio?.bytes ?? 0), index.avatar.bytes),
  origin, source: origin + '/tree/' + index.revision + '/pets/gemini',
  artwork: 'https://github.com/lokicorvus/crosspet',
  license: 'https://creativecommons.org/licenses/by-nc-sa/4.0/',
  code: 'https://github.com/Tlyer233/dsh-claude-style/blob/21bd1227a4b7a34d4df317f02c04ca720aab5ff2/packages/client/src/features/mascot/',
}
export type Progress = { stage: 'download' | 'convert' | 'install'; bytes: number; count: number }
type Asset = typeof index.avatar

async function verified(blob: Blob, asset: Asset) {
  if (blob.size !== asset.bytes) return false
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', await blob.arrayBuffer()))
  return Array.from(digest, value => value.toString(16).padStart(2, '0')).join('') === asset.sha256
}

// Storage may be disabled or full. Its sole purpose is to resume an interrupted install.
async function optional<T>(op: () => Promise<T>) {
  try { return await op() } catch { return undefined }
}

async function readAsset(asset: Asset, cache: Cache | undefined, signal: AbortSignal) {
  const url = base + asset.path.split('/').map(encodeURIComponent).join('/')
  signal.throwIfAborted()
  const cached = cache && await optional(async () => (await cache.match(url))?.blob())
  if (cached && await verified(cached, asset)) return cached
  for (let attempt = 0; ; attempt++) {
    signal.throwIfAborted()
    try {
      const response = await fetch(url, {
        credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store',
        signal: AbortSignal.any([signal, AbortSignal.timeout(60000)]),
      })
      if (!response.ok) throw new Error('HTTP ' + response.status)
      const blob = await response.blob()
      if (!await verified(blob, asset)) throw new Error(copy('studioIntegrity'))
      if (cache) await optional(() => cache.put(url, new Response(blob)))
      return blob
    } catch (error) {
      signal.throwIfAborted()
      if (attempt >= 2) throw new Error(asset.path + ' · ' + (error instanceof Error ? error.message : copy('packFail')))
      await new Promise(resolve => setTimeout(resolve, 500 * (attempt + 1)))
    }
  }
}

function json(form: FormData, name: string, value: unknown) {
  form.append(name, new Blob([JSON.stringify(value)], { type: 'application/json' }), 'data')
}

export async function installGemini(signal: AbortSignal, report: (progress: Progress) => void, replace?: string) {
  if (!globalThis.crypto?.subtle || !globalThis.OffscreenCanvas || !AbortSignal.any) throw new Error(copy('studioBrowser'))
  const cache = await optional(() => caches.open(cacheName))
  const form = new FormData()
  const animations = []
  const controller = new AbortController()
  const active = AbortSignal.any([signal, controller.signal])
  let bytes = 0
  let count = 0
  const emit = (stage: Progress['stage']) => report({ stage, bytes, count })
  const read = async (asset: Asset) => {
    const file = await readAsset(asset, cache, active)
    active.throwIfAborted()
    bytes += file.size
    emit('download')
    return file
  }
  try {
    emit('download')
    form.append('avatar.webp', await read(index.avatar), 'data')
    for (let at = 0; at < index.actions.length; at += 4) {
      const batch = index.actions.slice(at, at + 4)
      const files = await Promise.all(batch.map(a => Promise.all([read(a.sheet), a.audio ? read(a.audio) : undefined])))
      for (const [i, action] of batch.entries()) {
        active.throwIfAborted()
        emit('convert')
        const [image, sound] = files[i]
        const { sheet, poses, spritesheet } = await convertSheet(image, action, active)
        const { id, name, category, key, mode } = action
        const webp = 'spritesheet/' + key + '.webp'
        const audio = sound ? 'audio/' + key + '.m4a' : undefined
        form.append(webp, sheet, 'data')
        if (sound && audio) form.append(audio, sound, 'data')
        animations.push({ id, name, category, mode, sources: { webp, audio }, poses, spritesheet })
        count++
        emit('convert')
      }
    }
    active.throwIfAborted()
    json(form, 'manifest.json', { schemaVersion: 1, id: 'gemini', name: 'Gemini', version: gemini.version,
      source: origin, models: ['gemini'], idleAnimationId: index.idle })
    json(form, 'actions.json', { schemaVersion: 1, animations })
    json(form, 'mappings.json', index.mappings)
    form.append('LICENSE', new Blob([
      'Gemini artwork: lokicorvus/crosspet ' + gemini.artwork + '\n',
      'Animation and audio: hunmer/aboutme-pets ' + gemini.source + '\n',
      'CC BY-NC-SA 4.0 ' + gemini.license + '\nRescaled, aligned and retimed by the Claude Style mascot workshop.\n',
    ]), 'data')
    // Once the verified bundle is sent, the host owns the atomic install.
    emit('install')
    const data = await getCatalogue(form, replace)
    publish(data)
    await optional(() => caches.delete(cacheName))
    return data
  } finally {
    controller.abort()
  }
}
