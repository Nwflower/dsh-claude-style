/**
 * @capability mascot
 * @features mascot
 * @risk Imported characters ignore model selection, scene fallbacks, clip timing or equal action rotation.
 */
import { expect, test } from 'vitest'
// @ts-expect-error -- Vite exposes binary fixtures as URLs in browser specs.
import falseSizeUrl from '../../fixtures/mascot/false-size.zip?url'
import { createRotation, frameOrder, freshStage, makeMotion, measurePackBand, packPlacement, PACK_BASE_HEIGHT, PACK_SIDE, unzip } from '@dsh-claude-style/client/pure'
import { clipFor, defaultOptions, editScene, normalizeOptions, poolFor, resolvePack } from '@dsh-claude-style/contracts/mascot-packs'
import type { Pack, PackAction } from '@dsh-claude-style/contracts/mascot-packs'
function action(id: string): PackAction {
  return { id, name: id, category: '', mode: 'loop', width: 160, height: 200, frames: 4, columns: 4, still: 0, fps: 12, audio: false }
}
const pack: Pack = {
  id: 'alpha', name: 'Alpha', rev: 'test', count: 3, models: ['alpha'],
  actions: ['rest', 'ponder', 'type'].map(action),
  defaults: { idle: ['rest'], thinking: ['ponder', 'type'] },
}
test('model routes prefer the longest explicit keyword and unmatched models yield to the theme', () => {
  const options = normalizeOptions({ routes: { alpha: 'missing', 'alpha-2': 'alpha' }, size: 400 })
  expect(resolvePack(options, [pack], 'Alpha-2')?.id).toBe('alpha')
  expect(resolvePack(options, [pack], 'alpha-1')).toBeUndefined()
  expect(resolvePack(defaultOptions(), [pack], 'other')).toBeUndefined()
  expect(options.size).toBe(160)
})
test('saved empty scenes survive normalization and invalid action names are removed', () => {
  const options = normalizeOptions({ pools: { alpha: { thinking: { actions: [] }, idle: { actions: ['rest', 'missing', 'rest'] } } } })
  expect(options.pools.alpha.thinking?.actions).toEqual([])
  expect(poolFor(pack, options, 'idle').actions).toEqual(['rest'])
  expect(normalizeOptions(JSON.parse(JSON.stringify(options)))).toEqual(options)
})
test('the workshop distinguishes a full-length override from a pack trim across scenes', () => {
  const source: Pack = { ...pack, defaultClips: { rest: [1, 3] } }
  const target = { id: pack.id, rev: pack.rev, state: 'idle', action: 'rest', op: 'trim' } as const
  const full = editScene(source, defaultOptions(), target)!
  expect(clipFor(source, full, pack.actions[0])).toBeUndefined()
  const inherited = editScene(source, full, { ...target, state: 'thinking', clip: [1, 3] })!
  expect(inherited.clips.alpha?.rest).toBeUndefined()
  expect(clipFor(source, inherited, pack.actions[0])).toEqual([1, 3])
  expect(clipFor(source, full, pack.actions[0])).toBeUndefined()
})
test('the workshop rejects unknown actions and preserves other scene defaults', () => {
  const target = { id: pack.id, rev: pack.rev, state: 'idle', op: 'select', checked: true } as const
  const options = defaultOptions()
  expect(editScene(pack, options, { ...target, action: 'unknown' })).toBeNull()
  const next = editScene(pack, options, { ...target, action: 'type' })!
  expect(poolFor(pack, next, 'idle').actions).toEqual(['rest', 'type'])
  expect(next.pools.alpha.thinking).toBeUndefined()
  expect(options.pools).toEqual({})
})
test('every shuffle round is a permutation and does not repeat across its boundary', () => {
  for (const count of [2, 3, 13]) {
    const choices = Array.from({ length: count }, (_, index) => String(index))
    const rotation = createRotation(() => 0)
    let previous: string | undefined
    for (let round = 0; round < 4; round++) {
      const played = new Set<string>()
      for (let index = 0; index < count; index++) {
        const id = rotation.peek('idle', choices)!
        expect(id === previous).toBe(false)
        played.add(id)
        previous = id
        rotation.played('idle')
      }
      expect(played).toEqual(new Set(choices))
    }
  }
})
test('ping-pong order and clips exclude duplicate endpoint cells', () => {
  const pingpong = { ...action('rest'), mode: 'pingpong' as const }
  expect(frameOrder(pingpong)).toEqual([0, 1, 2, 3, 2, 1])
  expect(frameOrder(pingpong, undefined, [2, 5])).toEqual([2, 3, 2])
})
test('actual ZIP output is bounded even when the declared uncompressed size is false', async () => {
  const response = await fetch(falseSizeUrl)
  if (!response.ok) throw new Error(`fixture: HTTP ${response.status}`)
  const archive = new Uint8Array(await response.arrayBuffer())
  await expect(unzip(new File([archive], 'false-size.zip'))).rejects.toThrow('Archive limit')
})
test('an absent scene uses idle, an explicitly empty scene holds the neutral pose', () => {
  const motion = makeMotion(pack, defaultOptions(), createRotation(() => 0.99))
  const stage = freshStage(0)
  const pick = { key: 'error', mode: 'loop' as const, priority: 8 }
  const thinking = { key: 'thinking', mode: 'loop' as const, priority: 2 }
  expect(motion.select(thinking, stage, 0, () => true, false)?.action.id).toBe('ponder')
  stage.current = { ...thinking, start: 0 }
  stage.level = { state: 'error', animation: 'error', priority: 8 }
  expect(motion.select(pick, stage, 1, () => true, false)?.action.id).toBe('rest')
  const cleared = makeMotion({ ...pack, defaults: { ...pack.defaults, error: [] } }, defaultOptions())
  expect(cleared.select(pick, freshStage(0), 0, () => true, false)?.sheet.frozen).toBe(true)
})
test('a multi-action scene advances only after its full duration and preloads the successor', () => {
  const motion = makeMotion(pack, defaultOptions(), createRotation(() => 0.99))
  const stage = freshStage(0)
  const pick = { key: 'thinking', mode: 'loop' as const, priority: 2 }
  const first = motion.select(pick, stage, 0, () => true, false)!
  expect(first.sheet.advance).toBe(true)
  expect(first.preload).not.toBe(first.index)
  stage.current = { ...pick, start: 0 }
  expect(motion.select(pick, stage, 100, () => true, false)).toBeUndefined()
  const second = motion.select(pick, stage, 4000 / 12, () => true, false)!
  expect(second.action.id).not.toBe(first.action.id)
})
test('a pack clip preserves frame timing and its corresponding audio interval', () => {
  const source: Pack = { ...pack, defaults: { ...pack.defaults, thinking: ['ponder'] }, defaultClips: { ponder: [1, 3] } }
  const motion = makeMotion(source, defaultOptions())
  const selected = motion.select({ key: 'thinking', mode: 'loop', priority: 2 }, freshStage(0), 0, () => true, false)!
  expect(selected.sheet.order).toEqual([1, 2])
  expect(selected.sheet.durs).toEqual([1000 / 12, 1000 / 12])
  expect(selected.audioClip).toBe('#t=0.08333333333333333,0.25')
})
test('silhouette measurement keeps the first anchor and reference height across sheet rows', () => {
  const pixels = new Uint8ClampedArray(3 * 8 * 10 * 4)
  const set = (x: number, y: number, alpha = 255) => { pixels[(y * 24 + x) * 4 + 3] = alpha }
  set(3, 5, 10); set(9, 1); set(14, 8); set(16, 2); set(23, 7)
  const bounds = measurePackBand(pixels, 8, 10, 3)!
  expect(bounds).toEqual({ opening: 8, minimum: 6, center: 4, foot: 9 })
  const placement = packPlacement(bounds, PACK_SIDE)
  expect(bounds.opening * placement.scale).toBeCloseTo(PACK_BASE_HEIGHT)
  expect(placement.x + placement.scale * bounds.center).toBeCloseTo(PACK_SIDE / 2)
})
