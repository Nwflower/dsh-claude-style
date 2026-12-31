import * as React from 'react'
import { PHASE_ATTRIBUTE } from '@dsh-claude-style/contracts/dom'
import { withSlots } from '@dsh-claude-style/engine/host'
import type { HostContext, HostFiber } from '@dsh-claude-style/engine/host'

const HERO_FRAME_SLOT = 'conversation.hero.frame'

interface HeroFrameProps {
  readonly hero?: boolean
  readonly children?: React.ReactNode
}

/**
 * Bind `home-ripple` to the official `conversation.hero.frame` HOC slot without
 * altering layout wrappers, falling back to DOM lookup on older hosts.
 */
export function installHeroFrameSlot(
  ctx: HostContext,
  callbacks: {
    onDeclaredChange(declared: boolean): void
    onHeroRootChange(root: HTMLElement | null): void
  },
): () => void {
  function HeroFrameProbe({ hero }: { readonly hero: boolean }) {
    const markerRef = React.useRef<HTMLSpanElement | null>(null)
    React.useLayoutEffect(() => {
      // Embedded conversations share this slot; only the home that claimed the root may clear it (D43).
      if (!hero) return
      const root = markerRef.current?.closest<HTMLElement>(`[${PHASE_ATTRIBUTE}="hero"]`) ?? null
      callbacks.onHeroRootChange(root)
      return () => { callbacks.onHeroRootChange(null) }
    }, [hero])
    return React.createElement('span', { ref: markerRef, hidden: true, 'aria-hidden': 'true' })
  }

  function HeroFrameWrapper(props: HeroFrameProps) {
    return React.createElement(
      React.Fragment,
      null,
      props.children,
      React.createElement(HeroFrameProbe, { hero: props.hero === true }),
    )
  }

  const fiber: HostFiber | null = withSlots(ctx, (slots, scope) => {
    scope.effect(() => slots.inject(HERO_FRAME_SLOT, () => {
      const unregister = slots.register({ name: HERO_FRAME_SLOT, id: 'dsh-claude-style:home-ripple' }, HeroFrameWrapper)
      callbacks.onDeclaredChange(true)
      return () => {
        unregister()
        callbacks.onHeroRootChange(null)
        callbacks.onDeclaredChange(false)
      }
    }), 'dsh-claude-style: hero frame slot')
  })

  return () => {
    callbacks.onHeroRootChange(null)
    callbacks.onDeclaredChange(false)
    if (fiber !== null && typeof fiber.dispose === 'function') fiber.dispose()
  }
}
