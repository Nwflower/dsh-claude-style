import type { Pack, PackOptions, PackState } from '@dsh-claude-style/contracts/mascot-packs'
import { assetUrl } from './pack-store'
import { makeMotion } from './pack-motion'
import type { createRotation } from './pack-motion'
import { loadPackSheet } from './pack-sheet'
import { PACK_SIDE } from './pack-geometry'
import type { MascotCharacter } from './mascot-player'
/** The decoded-image budget belongs to the active character, not the catalogue. */
export function packCharacter(pack: Pack, options: PackOptions, unavailable: () => void, rotation: ReturnType<typeof createRotation>): MascotCharacter {
  const motion = makeMotion(pack, options, rotation)
  const images = new Map<number, Awaited<ReturnType<typeof loadPackSheet>>>()
  const failed = new Set<number>()
  const pending = new Set<number>()
  let audio: HTMLAudioElement | undefined
  let disposed = false
  let bytes = 0
  let playing = -1
  let step: () => void
  const warmStates: PackState[] = ['idle', 'thinking', 'typing', 'music', 'building', 'conducting', 'error', 'notification']
  const warm = warmStates.map(state => pack.actions.findIndex(action => action.id === motion.get(state).actions[0]))
  const pinned = new Set([motion.idle])
  const size = (index: number) => {
    const action = pack.actions[index]
    return action.width * action.columns * action.height * Math.ceil(action.frames / action.columns) * 4
  }
  let reserved = size(motion.idle)
  for (const index of warm) {
    if (index >= 0 && !pinned.has(index) && reserved + size(index) <= 96 * 1024 * 1024) {
      pinned.add(index)
      reserved += size(index)
    }
  }
  function ready(index: number) {
    if (images.has(index)) return true
    if (disposed || pending.has(index) || failed.has(index) || pending.size >= 3 || (pending.size && size(index) > 64 * 1024 * 1024)) return false
    pending.add(index)
    loadPackSheet(pack.actions[index], assetUrl(pack, index), PACK_SIDE).then(sheet => {
      if (disposed) return
      images.set(index, sheet)
      bytes += size(index)
      for (const key of images.keys()) {
        if (bytes <= 128 * 1024 * 1024 && images.size <= 10) break
        if (pinned.has(key) || key === playing || key === index) continue
        images.delete(key)
        bytes -= size(key)
      }
    }).catch(() => {
      // One damaged action leaves the rest available; losing the neutral pose retires the pack.
      if (!disposed) {
        failed.add(index)
        if (index === motion.neutral) unavailable()
      }
    }).finally(() => {
      pending.delete(index)
      if (disposed) return
      step()
      for (const key of pinned) ready(key)
    })
    return false
  }
  function silence() {
    if (audio) {
      audio.pause()
      audio.removeAttribute('src')
      audio = undefined
    }
  }
  return {
    name: 'pack', frameMs: 1000 / 12, sourceScale: 2, pixelated: false, sheets: {},
    extras: motion.get('extra').actions.length ? ['extra'] : [],
    custom: {
      motion, ready, failed: index => failed.has(index), image: index => images.get(index)?.image ?? null, size: options.size, id: pack.id, silence,
      display(index, root, sound, audioClip) {
        playing = index
        root.style.setProperty('--dsh-claude-pack-fit', images.get(index)!.transform)
        root.style.setProperty('--dsh-claude-mascot-sheet', `url("${assetUrl(pack, index)}")`)
        root.setAttribute('data-animation', pack.actions[index].id)
        silence()
        if (options.sound && sound && !document.hidden && pack.actions[index].audio) {
          const track = new Audio(assetUrl(pack, index) + '&sound=1' + audioClip)
          audio = track
          track.volume = 0.35
          void track.play().catch(() => {
            // Autoplay refusal leaves the visual action playing; a later display can start audio.
            if (audio === track) silence()
          })
        }
      },
    },
    createSheets(onReady) {
      step = onReady
      for (const index of pinned) ready(index)
      return {
        ready: () => true, failed: () => false, images: () => null, paint: () => {},
        dispose() { disposed = true; silence(); images.clear() },
      }
    },
  }
}