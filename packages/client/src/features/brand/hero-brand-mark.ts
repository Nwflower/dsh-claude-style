import * as React from 'react'
import { withSlots } from '@dsh-claude-style/engine/host'
import type { HostContext, HostFiber } from '@dsh-claude-style/engine/host'
import { BRAND_ATTR, BRAND_CLAUDE, CUSTOM_MARK_ATTR } from '../../constants'

const HERO_BRAND_MARK_SLOT = 'conversation.hero.brand.mark'

function HeroBrandMarkPlaceholder(): React.ReactElement {
  return React.createElement('span', { className: 'dsh-claude-hero-brand-slot', 'aria-hidden': 'true' })
}

/**
 * Register into `conversation.hero.brand.mark` only while the skin overrides
 * the default fish, so switching back to DeepSeek restores the host fallback.
 */
export function installHeroBrandMark(
  ctx: HostContext,
  onSlotActiveChange: (active: boolean) => void,
): { sync(): void; dispose(): void } {
  let slotDeclared = false
  let registerSlot: ((component: unknown) => () => void) | null = null
  let unregister: (() => void) | null = null
  let active = false

  function emit(next: boolean) {
    if (active === next) return
    active = next
    onSlotActiveChange(next)
  }

  function wantsOverride() {
    return document.body.hasAttribute(CUSTOM_MARK_ATTR) || document.body.getAttribute(BRAND_ATTR) === BRAND_CLAUDE
  }

  function sync() {
    if (!slotDeclared || registerSlot === null) {
      if (unregister !== null) {
        unregister()
        unregister = null
      }
      emit(false)
      return
    }
    const shouldRegister = wantsOverride()
    if (shouldRegister && unregister === null) {
      unregister = registerSlot(HeroBrandMarkPlaceholder)
      emit(true)
    } else if (!shouldRegister && unregister !== null) {
      unregister()
      unregister = null
      emit(false)
    }
  }

  const fiber: HostFiber | null = withSlots(ctx, (slots, scope) => {
    scope.effect(() => slots.inject(HERO_BRAND_MARK_SLOT, () => {
      slotDeclared = true
      registerSlot = (component) => slots.register({ name: HERO_BRAND_MARK_SLOT }, component)
      sync()
      return () => {
        if (unregister !== null) {
          unregister()
          unregister = null
        }
        slotDeclared = false
        registerSlot = null
        emit(false)
      }
    }), 'dsh-claude-style: hero brand mark slot')
  })

  return {
    sync,
    dispose() {
      if (unregister !== null) {
        unregister()
        unregister = null
      }
      slotDeclared = false
      registerSlot = null
      emit(false)
      if (fiber !== null && typeof fiber.dispose === 'function') fiber.dispose()
    },
  }
}
