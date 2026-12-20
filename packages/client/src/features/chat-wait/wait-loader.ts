import { buildElement } from '@dsh-claude-style/engine/dom'
import { motionReduced } from '../../core/prefs'
import { motionMs } from '../../shared/motion'
import { CornerDotsPlayer } from './corner-dots-player'
import type { CornerDotsPlayerOptions } from './corner-dots-player'
import type { DotState } from './corner-dots'

/**
 * The waiting loader follows the activity in the turn: search, write, read,
 * code, think, or default for an unknown tool. Its six formula-driven motions
 * run as Web Animations on the compositor; JavaScript acts only at a seam or
 * at a phase boundary. Visibility pauses the animations, and the Reduced choice
 * mounts the selected state's phase-zero pose without an animation (D9, D40).
 */

export type WaitLoaderMotion = DotState

const STILL_MOTION: WaitLoaderMotion = 'default'

const PERIOD_TOKENS = {
  default: '--dsh-claude-period-dot-default',
  search: '--dsh-claude-period-dot-search',
  write: '--dsh-claude-period-dot-write',
  read: '--dsh-claude-period-dot-read',
  code: '--dsh-claude-period-dot-code',
  think: '--dsh-claude-period-dot-think',
} as const satisfies Record<WaitLoaderMotion, string>

type LoaderState = {
  player: CornerDotsPlayer
  activity: WaitLoaderMotion
  visible: boolean
}

const loaders = new WeakMap<HTMLElement, LoaderState>()

function cornerOptions(state: WaitLoaderMotion, animated: boolean): CornerDotsPlayerOptions {
  return {
    state,
    animated,
    periods: Object.fromEntries(Object.entries(PERIOD_TOKENS).map(([motion, token]) => [motion, motionMs(token) / 1000])) as Record<WaitLoaderMotion, number>,
    outDuration: motionMs('--dsh-claude-duration-dot-hub-out') / 1000,
    inDuration: motionMs('--dsh-claude-duration-dot-hub-in') / 1000,
  }
}

function mountDots(loader: HTMLElement, state: WaitLoaderMotion, animated: boolean): CornerDotsPlayer {
  const player = new CornerDotsPlayer(loader, {
    ...cornerOptions(state, animated),
    onStateChange(next) {
      loader.setAttribute('aria-label', `Loading: ${next}`)
    },
    onPhaseChange(phase) {
      loader.setAttribute('data-dsh-claude-wait-phase', phase)
    },
  })
  loader.setAttribute('aria-label', `Loading: ${player.getState()}`)
  loader.setAttribute('data-dsh-claude-wait-phase', player.getTransitionPhase())
  return player
}

/** Visibility gating is local to this feature (D40); hidden rows pause their animations. */
const visibility = new IntersectionObserver((entries) => {
  for (const entry of entries) {
    const state = loaders.get(entry.target as HTMLElement)
    if (state === undefined) continue
    state.visible = entry.isIntersecting
    state.player.setVisible(state.visible)
  }
})

/** The decorative dots are mounted by startWaitLoader; the host owns the live region. */
export function buildWaitLoader(): HTMLElement {
  const loader = buildElement('span', 'dsh-claude-chat-wait-loader')
  loader.setAttribute('aria-hidden', 'true')
  return loader
}

/** Start on default phase zero; the first activity pass selects the matching state. */
export function startWaitLoader(loader: HTMLElement) {
  if (loaders.has(loader)) return
  const state: LoaderState = {
    player: mountDots(loader, STILL_MOTION, !motionReduced()),
    activity: STILL_MOTION,
    visible: false,
  }
  loaders.set(loader, state)
  visibility.observe(loader)
}

/** Let the animation follow the turn's activity; repeated passes do not restart it. */
export function setWaitLoaderActivity(loader: HTMLElement, activity: WaitLoaderMotion) {
  const state = loaders.get(loader)
  if (state === undefined || state.activity === activity) return
  state.activity = activity
  state.player.setState(activity)
}

/** Apply a flipped animation choice to the activity in force without carrying a transition over. */
export function resyncWaitLoader(loader: HTMLElement) {
  const state = loaders.get(loader)
  if (state === undefined) return
  state.player.destroy()
  state.player = mountDots(loader, state.activity, !motionReduced())
  state.player.setVisible(state.visible)
}

export function releaseWaitLoader(loader: HTMLElement) {
  const state = loaders.get(loader)
  if (state === undefined) return
  visibility.unobserve(loader)
  state.player.destroy()
  loaders.delete(loader)
}
