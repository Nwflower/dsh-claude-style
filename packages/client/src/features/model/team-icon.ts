/**
 * Official `conversation.input.model.teamIcon` on the skin's self-drawn model
 * seat. The host's own model trigger renders that session-scoped single slot
 * when teamwork is enabled; the skin's picker replaces the trigger, so it probes
 * the slot through `slots.inject` and draws the slot's winning component (the
 * official team glyph from ui-agent-team, or another contributor's icon) into
 * the skin trigger through the shared slot bridge. A host that does not declare
 * the slot, or registers no icon entry, keeps the seat exactly as it was.
 */
import { buildElement } from '@dsh-claude-style/engine/dom'
import { currentSessionId, watchSlotDeclared } from '@dsh-claude-style/engine/host'
import type { HostContext, HostFiber } from '@dsh-claude-style/engine/host'
import type { HostAgentTeamProjection, HostSlotRegistration, HostSlotsService, HostSnapshotSource } from '@dsh-claude-style/contracts/services'
import { activeLocale } from '../../core/i18n'
import { sessionProjectionFaces } from '../../shared/session-projections'
import { acquireSlotBridge } from './slot-bridge'

export const TEAM_ICON_SLOT_KEY = 'conversation.input.model.teamIcon'
const TEAM_PROJECTION_KEY = 'agentTeam'

/** Whether the self-drawn seat shows the official team icon: slot declared, teamwork on and an entry present. */
export function teamIconSeatVisible(declared: boolean, teamEnabled: boolean, contribution: boolean): boolean {
  return declared && teamEnabled && contribution
}

function teamEnabled(ctx: HostContext, sessionId: string | null): boolean {
  if (sessionId === null) return false
  const face = sessionProjectionFaces(ctx, sessionId, [TEAM_PROJECTION_KEY])?.[TEAM_PROJECTION_KEY]
  if (typeof face?.getSnapshot !== 'function') return false
  const team = face.getSnapshot() as HostAgentTeamProjection | null | undefined
  return team?.enabled === true
}

/** Controller drawing the winning `teamIcon` entry at the end of the skin's model button. */
export function createModelTeamIcon(options: {
  ctx: HostContext
  slots(): HostSlotsService | null
  schedule(): void
}) {
  const bridge = acquireSlotBridge(options.ctx, options.schedule)
  const sinkId = bridge.attach({ key: TEAM_ICON_SLOT_KEY, sessionId: null, locale: activeLocale(), props: {}, cells: [] })
  let declared = false
  let disposed = false
  let node: HTMLElement | null = null
  let nodeSerial = 0
  let followed: string | null = null
  let stopTeam: (() => void) | null = null

  const clearNode = () => {
    if (node !== null) {
      node.remove()
      node = null
    }
  }

  const declaredFiber: HostFiber | null = watchSlotDeclared(options.ctx, TEAM_ICON_SLOT_KEY, 'dsh-claude-style: team icon declaration', next => {
    if (disposed) return
    declared = next
    if (!next) {
      clearNode()
      bridge.publish(sinkId, { sessionId: null, cells: [] })
    }
    options.schedule()
  })

  function follow(sessionId: string | null) {
    if (sessionId === followed) return
    if (stopTeam !== null) {
      stopTeam()
      stopTeam = null
    }
    followed = sessionId
    if (sessionId === null) return
    const face: HostSnapshotSource<unknown> | undefined = sessionProjectionFaces(options.ctx, sessionId, [TEAM_PROJECTION_KEY])?.[TEAM_PROJECTION_KEY]
    if (face !== undefined && typeof face.subscribe === 'function') stopTeam = face.subscribe(() => { if (!disposed) options.schedule() })
  }

  function entry(): HostSlotRegistration | null {
    const slots = options.slots()
    if (slots === null || !declared || typeof slots.entriesOfSlot !== 'function') return null
    const listed = slots.entriesOfSlot(TEAM_ICON_SLOT_KEY)
    for (let i = 0; i < listed.length; i++) if (listed[i].component !== undefined) return listed[i]
    return null
  }

  return {
    /** Paint or withdraw the icon inside `trigger`; returns whether it stands so `aria-label` can name Team. */
    sync(trigger: HTMLButtonElement | null, modelReady: boolean): boolean {
      if (disposed) return false
      const sessionId = currentSessionId(options.ctx)
      follow(sessionId)
      const slotEntry = entry()
      const enabled = teamEnabled(options.ctx, sessionId)
      const show = trigger !== null && sessionId !== null && modelReady && teamIconSeatVisible(declared, enabled, slotEntry !== null)
      if (!show || trigger === null || sessionId === null || slotEntry === null) {
        clearNode()
        // Publishing the same empty cell list is a no-op in the bridge (`sameCells`).
        bridge.publish(sinkId, { sessionId: null, cells: [] })
        return false
      }
      if (node === null) {
        node = buildElement('span', 'dsh-claude-model-team-icon')
        node.setAttribute('aria-hidden', 'true')
        nodeSerial += 1
      }
      const iconNode = node
      // Trailing position after model name and release tag, before the effort control beside the box.
      if (iconNode.parentElement !== trigger || iconNode !== trigger.lastElementChild) trigger.appendChild(iconNode)
      bridge.publish(sinkId, {
        sessionId,
        locale: activeLocale(),
        cells: [{ key: 'team-icon', serial: nodeSerial, entry: slotEntry, node: iconNode, props: { size: 14 } }],
      })
      return true
    },
    dispose() {
      if (disposed) return
      disposed = true
      if (stopTeam !== null) {
        stopTeam()
        stopTeam = null
      }
      if (declaredFiber !== null) declaredFiber.dispose()
      bridge.detach(sinkId)
      clearNode()
    },
  }
}
