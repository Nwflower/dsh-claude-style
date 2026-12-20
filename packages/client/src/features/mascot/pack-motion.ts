import { clipFor, poolFor, sceneCleared } from '@dsh-claude-style/contracts/mascot-packs'
import type { Pack, PackAction, PackClip, PackOptions, PackState, Pool } from '@dsh-claude-style/contracts/mascot-packs'
import type { MascotSheet } from './mascot-player'
import type { MascotPick, MascotStage } from './mascot-stage'
/** One shuffle bag per scene. Decoding only peeks; a choice counts when its first frame can be shown. */
export function createRotation(random = Math.random) {
  type Round = { choices: string[], pending: string[], last?: string }
  const rounds = new Map<PackState, Round>()
  let visible: string | undefined
  function peek(key: PackState, actions: string[]) {
    if (!actions.length) return undefined
    let round = rounds.get(key)
    if (!round || actions.length !== round.choices.length || actions.some((action, index) => action !== round!.choices[index])) {
      round = { choices: actions.slice(), pending: [], last: round?.last }
      rounds.set(key, round)
    }
    const queue = round.pending
    if (!queue.length) {
      queue.push(...actions)
      for (let i = queue.length - 1; i > 0; i--) {
        const j = Math.floor(random() * (i + 1))
        ;[queue[i], queue[j]] = [queue[j], queue[i]]
      }
      if (queue.length > 1 && queue[0] === round.last) {
        const j = 1 + Math.floor(random() * (queue.length - 1))
        ;[queue[0], queue[j]] = [queue[j], queue[0]]
      }
    }
    if (queue[0] === visible && queue.length > 1) {
      const j = queue.findIndex(action => action !== visible && action !== round!.last)
      if (j > 0) [queue[0], queue[j]] = [queue[j], queue[0]]
    }
    return queue[0]
  }
  function played(key: PackState) {
    const round = rounds.get(key)
    if (round?.pending.length) visible = round.last = round.pending.shift()
  }
  return { peek, played }
}
export function frameOrder(action: PackAction, pose?: string, clip?: PackClip) {
  const frames = Array.from({ length: action.frames }, (_, index) => index)
  if (action.mode === 'pingpong') for (let i = action.frames - 2; i > 0; i--) frames.push(i)
  if (clip) return frames.slice(...clip)
  if (!action.poses || !pose || action.mode === 'once') return frames
  let best = Infinity
  let start = 0
  for (let i = 0; i < action.poses.length; i++) {
    const next = action.poses[i]
    let distance = 0
    for (let k = 0; k < pose.length; k++) distance += Math.abs(parseInt(next[k], 16) - parseInt(pose[k], 16))
    if (distance < best) { best = distance; start = i }
  }
  return frames.slice(start).concat(frames.slice(0, start))
}
export function playbackTimes(action: PackAction) {
  const times = [0]
  for (const index of frameOrder(action)) times.push(times[times.length - 1] + (action.durs?.[index] ?? 1000 / action.fps))
  return times
}
export function makeMotion(pack: Pack, options: PackOptions, rotation = createRotation()) {
  const ids = new Map(pack.actions.map((action, index) => [action.id, index]))
  const pools = new Map<PackState, Pool>()
  const get = (key: PackState): Pool => {
    const cached = pools.get(key)
    if (cached) return cached
    const pool = poolFor(pack, options, key)
    pools.set(key, pool)
    return pool
  }
  const neutral = ids.get(pack.neutralId ?? pack.defaults.idle![0])!
  const idle = ids.get(get('idle').actions[0]) ?? neutral
  const cleared = (key: PackState) => sceneCleared(pack, options, key)
  const mapped = (key: PackState) => get(key).actions.length || cleared(key)
  let current: PackState | undefined
  let desired = idle
  let pending = false
  let reaction: MascotStage['reaction'] = null
  let wasReduced = false
  let displayed = -1
  let displayedStill = false
  let displayedAdvance = false
  let displayedClip: PackClip | undefined
  let rotateAt = Infinity
  let lastSession: string | null | undefined
  let order: number[] = []
  let durations: number[] = []
  function poseOf(stage: MascotStage) {
    const poses = pack.actions[displayed]?.poses
    if (!poses || !stage.animation) return undefined
    const total = durations.reduce((sum, duration) => sum + duration, 0)
    let ms = Number(stage.animation.currentTime ?? 0)
    if (stage.current?.mode === 'loop') ms %= total
    for (let i = 0; i < order.length; i++) {
      ms -= durations[i]
      if (ms < 0) return poses[order[i]]
    }
    return poses[order[order.length - 1]]
  }
  function reset() {
    current = undefined
    pending = false
    reaction = null
    displayed = -1
    rotateAt = Infinity
  }
  function select(next: MascotPick, stage: MascotStage, now: number, ready: (index: number) => boolean, reduced: boolean, isFailed?: (index: number) => boolean) {
    if (stage.sessionId !== lastSession) { reset(); lastSession = stage.sessionId }
    const state = next.key as PackState
    const key = mapped(state) ? state : 'idle'
    const pool = get(key)
    const fresh = stage.reaction !== reaction && !!stage.reaction?.fresh
    const changed = current !== state || fresh
    const rotate = !reduced && now >= rotateAt
    const resumed = wasReduced && !reduced
    wasReduced = reduced
    reaction = stage.reaction
    if (changed || rotate || isFailed?.(desired)) pending = true
    if (pending) rotateAt = Infinity
    const choices = isFailed ? pool.actions.filter(name => !isFailed(ids.get(name)!)) : pool.actions
    const frozen = choices.length === 0
    if (pending) {
      const name = rotation.peek(key, choices)
      desired = name === undefined ? neutral : ids.get(name)!
    }
    current = state
    const index = desired
    if (!ready(index)) return null
    const advance = choices.length > 1 && next.mode === 'loop'
    const startCycle = pending && advance
    if (pending && !frozen) rotation.played(key)
    pending = false
    const action = pack.actions[index]
    const clip = frozen ? undefined : clipFor(pack, options, action)
    if (index === displayed && frozen === displayedStill && clip === displayedClip && !stage.reaction?.fresh &&
        stage.current && stage.current.key === next.key && stage.current.mode === next.mode && !startCycle &&
        displayedAdvance === advance && !resumed) return undefined
    order = frozen ? [action.still] : frameOrder(action, stage.reaction ? undefined : poseOf(stage), clip)
    durations = order.map(frame => action.durs?.[frame] ?? 1000 / action.fps)
    displayed = index
    displayedStill = frozen
    displayedAdvance = advance
    displayedClip = clip
    const duration = durations.reduce((sum, value) => sum + value, 0)
    rotateAt = advance && !reduced ? now + duration : Infinity
    const upcoming = advance && !reduced ? rotation.peek(key, choices) : undefined
    const sheet: MascotSheet = {
      advance, frozen, frames: action.frames, columns: action.columns,
      box: [0, 0, action.width / 2, action.height / 2],
      still: clip ? order[0] : action.still, order, durs: durations,
    }
    const times = clip && playbackTimes(action)
    const audioClip = clip && times ? `#t=${times[clip[0]] / 1000},${times[clip[1]] / 1000}` : ''
    return { sheet, index, action, audioClip, preload: upcoming ? ids.get(upcoming) : undefined }
  }
  return {
    select, reset, idle, neutral, get, cleared,
    deadline(_now: number, reduced: boolean) { return reduced ? Infinity : rotateAt },
  }
}
