import { PACKAGE_NAME } from '@dsh-claude-style/contracts/package'
import { registerExtension } from './extensions'
import type { ExtensionPoint, Renderer, ModelPoint } from './extensions'
import { subscribeAppearance } from './external-appearance'
import type { Ui } from './scheduler'

/** Controls add their mount option shapes here through declaration merging. */
export interface ClaudeControlMountMap {}

export type ClaudeControlId = Extract<keyof ClaudeControlMountMap, string>
export type ClaudeControlMounters = {
  readonly [Id in ClaudeControlId]: (options: ClaudeControlMountMap[Id]) => () => void
}

export interface ClaudeControlsApi {
  readonly apiVersion: 1
  has(id: string): id is ClaudeControlId
  mount<Id extends ClaudeControlId>(id: Id, options: ClaudeControlMountMap[Id]): () => void
  register<P extends ExtensionPoint>(point: P, render: Renderer<P>): () => void
  subscribe: typeof subscribeAppearance
}

export function installExternalControls(controls: ClaudeControlMounters, refreshModel: (point: ModelPoint) => void, ui: Pick<Ui, 'chatWait'>): () => void {
  const previous = window.__DSH_CLAUDE_STYLE_CONTROLS__
  const active = new Set<() => void>()
  let disposed = false
  function track(start: () => () => void) {
    if (disposed) throw new Error(`${PACKAGE_NAME}: controls have been disposed`)
    let stop: (() => void) | undefined = start()
    const teardown = () => {
      if (!stop) return
      const release = stop
      stop = undefined
      active.delete(teardown)
      release()
    }
    active.add(teardown)
    if (disposed) teardown()
    return teardown
  }
  const has = (id: string): id is ClaudeControlId => Object.prototype.hasOwnProperty.call(controls, id)
  const api: ClaudeControlsApi = {
    apiVersion: 1,
    has,
    register(point, render) {
      return track(() => registerExtension(point, render, refreshModel, ui))
    },
    subscribe(topic, listener) {
      return track(() => subscribeAppearance(topic, listener))
    },
    mount(id, options) {
      if (!has(id)) throw new Error(`${PACKAGE_NAME}: unknown external control "${id}"`)
      const mount = controls[id] as (options: ClaudeControlMountMap[ClaudeControlId]) => () => void
      return track(() => mount(options))
    },
  }
  window.__DSH_CLAUDE_STYLE_CONTROLS__ = api
  return () => {
    disposed = true
    // One external control must not prevent the remaining releases (D12).
    for (const teardown of [...active]) {
      try { teardown() } catch (error) { reportError(error) }
    }
    if (window.__DSH_CLAUDE_STYLE_CONTROLS__ !== api) return
    if (previous === undefined) delete window.__DSH_CLAUDE_STYLE_CONTROLS__
    else window.__DSH_CLAUDE_STYLE_CONTROLS__ = previous
  }
}
