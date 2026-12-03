import { MODEL_SLOT_SELECTOR, PERMISSION_SLOT_SELECTOR, SIDEBAR_CHAT_SELECTOR } from '@dsh-claude-style/contracts/dom'
import { hostUiWorkspace } from '@dsh-claude-style/engine/host'
import type { HostContext } from '@dsh-claude-style/engine/host'
import { closeOtherPopovers } from '../../shared/popover'
import { installWorkspacePicker } from './workspace-picker'

/** The body mark the stylesheet dims the model controls under while a switch runs. */
export const WORKSPACE_SWITCH_ATTR = 'data-dsh-claude-workspace-switching'

/**
 * The session-bound controls that belong to the session being left: the model
 * seat and its permission seat. The skin's own picker carries the
 * external-control mark; the native seats are the host slots.
 */
const SESSION_CONTROLS = `${MODEL_SLOT_SELECTOR}, ${PERMISSION_SLOT_SELECTOR}, [data-dsh-claude-external-control="model-picker"]`

/**
 * Hold the model controls while a workspace pick is still creating and binding
 * its session. The host shows the picked workspace's name before that binding
 * lands, and until it does the composer's model directory still belongs to the
 * old session; a pick made in that window would write the old session's model
 * and permissions. The switch's own promise is the exact boundary, so the
 * guard wraps the navigation action rather than guessing from the page, and
 * restores the action when this generation ends.
 */
function guardWorkspaceNavigation(ctx: HostContext) {
  const navigation = hostUiWorkspace(ctx)
  if (navigation === null || navigation.openWorkspace === undefined) return () => {}
  const hadOwn = Object.prototype.hasOwnProperty.call(navigation, 'openWorkspace')
  const own = Object.getOwnPropertyDescriptor(navigation, 'openWorkspace')
  const original = navigation.openWorkspace
  let active: symbol | null = null
  const listeners = new Set<() => void>()
  const publish = (attempt: symbol | null) => {
    active = attempt
    document.body.toggleAttribute(WORKSPACE_SWITCH_ATTR, active !== null)
    for (const listener of listeners) listener()
  }
  /** A press on a control that still belongs to the old session never reaches it. */
  const guard = (event: MouseEvent) => {
    if (active === null) return
    const target = event.target
    if (!(target instanceof Element)) return
    const control = target.closest(SESSION_CONTROLS)
    // A docked sidebar conversation keeps its own session and its own seats.
    if (control === null || control.closest(SIDEBAR_CHAT_SELECTOR) !== null) return
    event.preventDefault()
    event.stopImmediatePropagation()
  }

  const wrapped = function (this: unknown, ...args: Parameters<NonNullable<typeof navigation.openWorkspace>>): Promise<void> {
    const attempt = Symbol()
    closeOtherPopovers('hero')
    publish(attempt)
    const settle = () => {
      if (active === attempt) publish(null)
    }
    let running: Promise<void>
    try {
      running = original.apply(this, args)
    } catch (error) {
      settle()
      throw error
    }
    return Promise.resolve(running).finally(settle)
  }
  navigation.openWorkspace = wrapped
  document.addEventListener('click', guard, true)
  const stopPicker = installWorkspacePicker(ctx, {
    getSnapshot: () => active !== null,
    subscribe(listener) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
  })

  return () => {
    document.removeEventListener('click', guard, true)
    stopPicker()
    publish(null)
    if (navigation.openWorkspace !== wrapped) return
    if (hadOwn && own !== undefined) Object.defineProperty(navigation, 'openWorkspace', own)
    else delete (navigation as { openWorkspace?: unknown }).openWorkspace
  }
}

export function install(ctx: HostContext) {
  if (ctx.inject === undefined) return guardWorkspaceNavigation(ctx)
  const fiber = ctx.inject(['uiWorkspace'], scope => {
    scope.effect(() => guardWorkspaceNavigation(scope), 'dsh-claude-style: workspace navigation')
  })
  return () => fiber.dispose()
}
