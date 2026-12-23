/**
 * The home headline's `conversation.hero.headline` hoc layer on hosts that
 * declare it (DSH 0.4.0-alpha). A layer that omits `children` replaces the
 * default headline text while inheriting the title group's type, leaving the
 * preview badge and fish mark to the host (ui-conversation contract). `order: -10`
 * sorts before official `order: 0` layers such as `account-greeting` because the
 * host orders hoc layers ascending with the lowest outermost (`scoped-slots.tsx`),
 * so this layer always wraps and replaces them regardless of registration order.
 * Where the slot is undeclared or later withdrawn, `home-layout.ts` keeps its
 * legacy DOM greeting pass, and `homeLayout: 'off'` renders `children` unchanged.
 */
import * as React from 'react'
import { withSlots } from '@dsh-claude-style/engine/host'
import type { HostContext, HostFiber } from '@dsh-claude-style/engine/host'
import { HOME_LAYOUT_CLASSIC, HOME_LAYOUT_STUDIO } from '../../constants'
import { readPrefs, subscribePrefs } from '../../core/prefs'
import { getUsername, subscribeIdentity } from '../../shared/identity'
import { homeGreetingText } from './greetings'

export const HERO_HEADLINE_SLOT = 'conversation.hero.headline'

/** Presentational layer body: custom greeting span while a Claude home layout is active, else host children. */
export function ClaudeHeroHeadline(props: { layout: string, username: string, draw: number, children?: React.ReactNode }): React.ReactNode {
  if (props.layout !== HOME_LAYOUT_CLASSIC && props.layout !== HOME_LAYOUT_STUDIO) return props.children ?? null
  return React.createElement('span', { className: 'dsh-claude-hero-greeting' }, homeGreetingText(props.layout, props.username, props.draw))
}

/** Stateful slot layer: redraws on preference, OS-username or account-identity changes, one draw per mount. */
export function HeroHeadlineLayer(props: { children?: React.ReactNode }): React.ReactNode {
  const [, bump] = React.useState(0)
  React.useEffect(() => {
    const offPrefs = subscribePrefs(() => bump(count => count + 1))
    const offIdentity = subscribeIdentity(() => bump(count => count + 1))
    return () => {
      offPrefs()
      offIdentity()
    }
  }, [])
  const [draw] = React.useState(() => Math.random())
  return React.createElement(ClaudeHeroHeadline, {
    layout: readPrefs().homeLayout,
    username: getUsername(),
    draw,
  }, props.children)
}

/**
 * Probe and register the headline layer through `slots.inject` so its lifetime
 * follows the host's declaration. `onNativeChange` fires on each transition so
 * the owner can restore or resume its legacy DOM greeting. Teardown is
 * idempotent and never fires `onNativeChange` after disposal.
 */
export function createHeroHeadline(ctx: HostContext, onNativeChange: (active: boolean) => void): { native(): boolean, dispose(): void } {
  let active = false
  let stopped = false
  let fiber: HostFiber | null = null
  fiber = withSlots(ctx, (slots, scope) => {
    scope.effect(() => slots.inject(HERO_HEADLINE_SLOT, () => {
      if (stopped) return undefined
      active = true
      onNativeChange(true)
      const unregister = slots.register({
        name: HERO_HEADLINE_SLOT,
        id: 'claude-style-greeting',
        order: -10,
      }, HeroHeadlineLayer)
      return () => {
        unregister()
        active = false
        if (!stopped) onNativeChange(false)
      }
    }), 'dsh-claude-style: hero headline layer')
  })
  return {
    native() { return active },
    dispose() {
      if (stopped) return
      stopped = true
      if (fiber !== null) {
        fiber.dispose()
        fiber = null
      }
      active = false
    },
  }
}
