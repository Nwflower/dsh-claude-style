/**
 * `conversation.hero.workspace.mark` contribution for the home workspace chip
 * on hosts that declare the list slot (DSH 0.4.0-alpha). It names a selected
 * non-local execution machine from `workingDirectoryHost` before the folder
 * icon, and renders nothing on local execution so the chip keeps its exact
 * markup. When `client-ui-exec-host`'s own `exec-host.host` mark is present, this
 * mark yields so the machine is never shown twice. Older hosts without the slot
 * keep the chip's existing DOM and behavior.
 */
import * as React from 'react'
import { withSlots } from '@dsh-claude-style/engine/host'
import type { HostContext, HostFiber } from '@dsh-claude-style/engine/host'
import type { HostSlotsService } from '@dsh-claude-style/contracts/services'
import { executionHostOf, type ExecutionHostInfo } from '../../shared/execution-host'

export const HERO_WORKSPACE_MARK_SLOT = 'conversation.hero.workspace.mark'
export const OFFICIAL_EXEC_MARK_ID = 'exec-host.host'

const HOST_MARK_SVG_PATH = 'M3 4.5h10v7H3zM5.5 13.5h5M8 11.5v2M1.5 7.5h1M13.5 7.5h1'

/** Pure view model for the mark: null when local, invalid, or the official exec-host mark already stands. */
export function workspaceExecutionMarkModel(selection: unknown, officialMarkPresent: boolean): ExecutionHostInfo | null {
  if (officialMarkPresent) return null
  return executionHostOf(selection)
}

/** Pure check for the official `client-ui-exec-host` workspace mark registration. */
export function officialWorkspaceMarkPresent(slots: HostSlotsService | null): boolean {
  if (slots === null || typeof slots.entries !== 'function') return false
  const listed = slots.entries(HERO_WORKSPACE_MARK_SLOT)
  for (const entry of listed) if (entry.options.id === OFFICIAL_EXEC_MARK_ID && entry.component !== undefined) return true
  return false
}

/** No-hook stand-in used only where a caller hands no `useProjection` standard prop. */
function absentProjection(_key: string): unknown {
  return undefined
}

/** Build the slot component bound to one slot registry, following mark registration changes. */
export function createWorkspaceExecutionMark(slots: HostSlotsService): React.ComponentType<{ useProjection?: (key: string) => unknown }> {
  return function WorkspaceExecutionMark(props: { useProjection?: (key: string) => unknown }) {
    const [, bump] = React.useState(0)
    React.useEffect(() => {
      if (typeof slots.subscribe !== 'function') return undefined
      return slots.subscribe(HERO_WORKSPACE_MARK_SLOT, () => bump(count => count + 1))
    }, [])
    const readProjection = props.useProjection ?? absentProjection
    const model = workspaceExecutionMarkModel(readProjection('workingDirectoryHost'), officialWorkspaceMarkPresent(slots))
    if (model === null) return null
    return React.createElement(
      'span',
      { className: 'dsh-claude-hero-host-mark', title: model.cwd },
      React.createElement(
        'svg',
        {
          className: 'dsh-claude-hero-host-glyph',
          width: 14,
          height: 14,
          viewBox: '0 0 16 16',
          fill: 'none',
          stroke: 'currentColor',
          strokeWidth: 1.25,
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
          'aria-hidden': true,
          focusable: false,
        },
        React.createElement('path', { d: HOST_MARK_SVG_PATH }),
      ),
      React.createElement('span', { className: 'dsh-claude-hero-host-name' }, model.id),
      React.createElement('span', { className: 'dsh-claude-hero-host-sep', 'aria-hidden': true }),
    )
  }
}

/**
 * Register the mark through `slots.inject` so it stands only while the host
 * declares `conversation.hero.workspace.mark`. `dispose` withdraws the entry and
 * the registry wait together; hosts without the slot see no change.
 */
export function installWorkspaceExecutionMark(ctx: HostContext): { dispose(): void } {
  let fiber: HostFiber | null = withSlots(ctx, (slots, scope) => {
    const component = createWorkspaceExecutionMark(slots)
    scope.effect(() => slots.inject(HERO_WORKSPACE_MARK_SLOT, () => slots.register({
      name: HERO_WORKSPACE_MARK_SLOT,
      id: 'claude-style-execution-host',
      order: 20,
    }, component)), 'dsh-claude-style: hero workspace mark')
  })
  return {
    dispose() {
      if (fiber !== null) {
        fiber.dispose()
        fiber = null
      }
    },
  }
}
