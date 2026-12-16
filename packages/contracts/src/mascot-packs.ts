/** Data-only extension of the built-in animation vocabulary. */
export const PACK_STATES = [
  'idle', 'extra', 'waiting', 'thinking', 'writing', 'preparing', 'read', 'write', 'edit',
  'terminal', 'search', 'web', 'tool', 'typing', 'music', 'building', 'assisting', 'conducting',
  'compacting', 'notification', 'happy', 'error', 'sleeping', 'waking', 'poke-left', 'poke-right',
  'tickle', 'drag', 'landing', 'input',
] as const
export type PackState = (typeof PACK_STATES)[number]
type LegacyBehavior = 'quiet' | 'active'
/** Positions in one playback cycle, including the reverse leg; the end is exclusive. */
export type PackClip = [number, number]
export type PackClips = Record<string, PackClip>
export interface Pool { actions: string[] }

export interface PackOptions {
  clips: Record<string, PackClips>
  size: number
  sound: boolean
  routes: Record<string, string>
  pools: Record<string, Partial<Record<PackState, Pool>>>
  id: string
}
export interface PackSummary {
  id: string
  sourceVersion?: string
  name: string
  models: string[]
  count: number
  rev: string
}
export interface PackAction {
  id: string
  name: string
  category: string
  mode: 'once' | 'loop' | 'pingpong'
  frames: number
  columns: number
  width: number
  height: number
  fps: number
  still: number
  durs?: number[]
  poses?: string[]
  audio: boolean
}
export interface Pack extends PackSummary {
  actions: PackAction[]
  defaults: Partial<Record<PackState, string[]>>
  /** A neutral standing pose, independent of the actions selected for idle. */
  neutralId?: string
  defaultClips?: PackClips
}

export const packId = (value: unknown): value is string =>
  typeof value === 'string' && /^[a-z0-9][a-z0-9_-]{0,47}$/.test(value) && !Object.hasOwn(Object.prototype, value)
export const defaultOptions = (): PackOptions => ({ id: '', size: 100, sound: false, routes: {}, pools: {}, clips: {} })
const validAction = (value: unknown): value is string => typeof value === 'string' && value.length > 0 && value.length <= 150

function validClip(value: unknown, length: number): value is PackClip {
  return Array.isArray(value) && value.length === 2 && value.every(Number.isInteger) &&
    value[0] >= 0 && value[0] < value[1] && value[1] <= length
}
export function cycleLength(action: PackAction) {
  return action.mode === 'pingpong' ? Math.max(action.frames, 2 * action.frames - 2) : action.frames
}

function readClips(raw: unknown, preferred: LegacyBehavior): PackClips {
  const clips = new Map<string, PackClip>()
  function collect(entries: unknown) {
    if (!entries || typeof entries !== 'object' || Array.isArray(entries)) return
    for (const [name, value] of Object.entries(entries)) {
      if (clips.size >= 512) break
      if (validAction(name) && validClip(value, 958) && !clips.has(name)) clips.set(name, value)
    }
  }
  collect(raw)
  const legacy = raw as Partial<Record<LegacyBehavior, Partial<Record<PackState, PackClips>>>>
  for (const mode of [preferred, preferred === 'quiet' ? 'active' : 'quiet'] as const) {
    const states = legacy?.[mode]
    if (!states || typeof states !== 'object' || Array.isArray(states)) continue
    for (const state of PACK_STATES) collect(states[state])
  }
  return Object.fromEntries(clips)
}

export function normalizeOptions(input: unknown): PackOptions {
  const clean = defaultOptions()
  if (!input || typeof input !== 'object') return clean
  const data = input as PackOptions & { behavior?: LegacyBehavior, quiet?: Record<string, Partial<Record<PackState, string | null>>> }
  for (const [id, raw] of Object.entries(data.clips ?? {})) {
    if (!packId(id)) continue
    const clips = readClips(raw, data.behavior === 'quiet' ? 'quiet' : 'active')
    if (Object.keys(clips).length) clean.clips[id] = clips
  }
  if (packId(data.id)) clean.id = data.id
  if (Number.isFinite(data.size)) clean.size = Math.round(Math.min(160, Math.max(60, data.size)))
  clean.sound = data.sound === true
  for (const [model, id] of Object.entries(data.routes ?? {})) {
    if (model.trim() && model.length <= 150 && model !== '__proto__' && packId(id)) clean.routes[model.trim().toLowerCase()] = id
  }
  const ids = new Set([...Object.keys(data.pools ?? {}), ...Object.keys(data.quiet ?? {})])
  for (const id of ids) {
    if (!packId(id)) continue
    const dest: PackOptions['pools'][string] = {}
    for (const state of PACK_STATES) {
      const legacy = data.quiet?.[id]?.[state]
      const pool: Pool | undefined = data.pools?.[id]?.[state] ??
        (legacy === null ? { actions: [] } : validAction(legacy) ? { actions: [legacy] } : undefined)
      if (!pool || !Array.isArray(pool.actions)) continue
      const actions = [...new Set(pool.actions.filter(validAction))].slice(0, 512)
      if (actions.length || !pool.actions.length) dest[state] = { actions }
    }
    clean.pools[id] = dest
  }
  return clean
}

export function resolvePack(options: PackOptions, packs: PackSummary[], model: string) {
  const key = model.toLowerCase()
  const explicit = Object.entries(options.routes).sort(([a], [b]) => b.length - a.length).find(([part]) => key.includes(part))
  if (explicit) return packs.find(pack => pack.id === explicit[1])
  return packs.find(pack => pack.models.some(part => key.includes(part.toLowerCase())))
}
export function sceneCleared(pack: Pack, options: PackOptions, state: PackState) {
  return (options.pools[pack.id]?.[state]?.actions ?? pack.defaults[state])?.length === 0
}
export function poolFor(pack: Pack, options: PackOptions, state: PackState): Pool {
  const choice = options.pools[pack.id]?.[state]
  const defaults = pack.defaults[state] ?? []
  if (!choice) return { actions: defaults }
  if (!choice.actions.length) return { actions: [] }
  const available = new Set(pack.actions.map(action => action.id))
  const actions = choice.actions.filter(id => available.has(id))
  return { actions: actions.length ? actions : defaults }
}
export function clipFor(pack: Pack, options: PackOptions, action: PackAction): PackClip | undefined {
  const clip = options.clips[pack.id]?.[action.id] ?? pack.defaultClips?.[action.id]
  const length = cycleLength(action)
  return validClip(clip, length) && (clip[0] > 0 || clip[1] < length) ? clip : undefined
}

export type SceneEdit =
  | { op: 'reset' }
  | { op: 'select'; action: string; checked: boolean }
  | { op: 'trim'; action: string; clip?: PackClip }

export type WorkshopEdit = SceneEdit & { state: PackState; id: string; rev: string }

/** Apply a single intent to the current file, never replace an unrelated scene from an old tab. */
export function editScene(pack: Pack, options: PackOptions, edit: WorkshopEdit): PackOptions | null {
  const { state, id, rev } = edit
  if (pack.id !== id || rev !== pack.rev || !PACK_STATES.includes(state)) return null
  const next = normalizeOptions(options)
  const pool = poolFor(pack, next, state)
  if (edit.op === 'reset') {
    delete next.pools[id]?.[state]
  } else {
    const action = pack.actions.find(a => a.id === edit.action)
    if (!action) return null
    if (edit.op === 'select' && typeof edit.checked === 'boolean') {
      const actions = new Set(pool.actions)
      if (edit.checked) actions.add(action.id)
      else actions.delete(action.id)
      const own = next.pools[id] ??= {}
      own[state] = { actions: [...actions] }
    } else if (edit.op === 'trim') {
      const length = cycleLength(action)
      const clip = edit.clip
      if (clip !== undefined && !validClip(clip, length)) return null
      // Full playback must remain distinguishable from inheriting a pack's trim.
      const base = pack.defaultClips?.[action.id] ?? [0, length]
      const range: PackClip = clip ?? [0, length]
      if (range[0] === base[0] && range[1] === base[1]) delete next.clips[id]?.[action.id]
      else next.clips[id] = { ...next.clips[id], [action.id]: range }
    } else return null
  }
  return normalizeOptions(next)
}
