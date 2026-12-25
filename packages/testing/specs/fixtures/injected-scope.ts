/** A Cordis inject scope for tests: its `effect` collects and its `unload` runs them in reverse. */
import type { HostContext } from '@dsh-claude-style/engine/host'

export function createInjectedScope(get: (name: string) => unknown, fiber?: unknown) {
  const disposers: (() => void)[] = []
  const scope = {
    ...(fiber === undefined ? {} : { fiber }),
    get,
    effect(fn: () => void | (() => void)) {
      const stop = fn()
      if (typeof stop === 'function') disposers.push(stop)
      return () => {}
    },
  } as unknown as HostContext
  return {
    scope,
    /** What Cordis does when the injected services leave: run this scope's effects. */
    unload() {
      for (const stop of disposers.splice(0).reverse()) stop()
    },
  }
}
