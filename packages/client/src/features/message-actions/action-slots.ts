import * as React from 'react'
import { FLOW_KIND_ATTRIBUTE, MESSAGE_ACTION_ROW_ATTRIBUTE, USER_ROW_KIND } from '@dsh-claude-style/contracts/dom'
import { withSlots } from '@dsh-claude-style/engine/host'
import type { HostContext, HostFiber } from '@dsh-claude-style/engine/host'
import { BUTTONS_SEAT_ATTRIBUTE, BUTTONS_SEAT_CLASS, MessageActionButtons } from './message-action-buttons'
import type { MessageActionHandlers, MessageActionLabels } from './message-action-buttons'
import { answerRowOf } from './message-cut'

const USER_ACTIONS_SLOT = 'conversation.chat.user-actions'
const ASSISTANT_ACTIONS_SLOT = 'conversation.chat.assistant-actions'
const USER_ROW_SELECTOR = `[${FLOW_KIND_ATTRIBUTE}="${USER_ROW_KIND}"]`

export interface MessageActionSlotBridge {
  getLabels(): MessageActionLabels
  getHandlers(row: HTMLElement, line: HTMLElement): MessageActionHandlers
  subscribe(listener: () => void): () => void
  onActiveChange(active: boolean): void
}

/**
 * Contribute action buttons through the official message action list slots when
 * both are declared by the host; older hosts keep DOM decoration in `message-actions.ts`.
 */
export function installMessageActionSlots(
  ctx: HostContext,
  bridge: MessageActionSlotBridge,
): () => void {
  const declared = new Set<string>()
  let active = false

  function updateActive() {
    const next = declared.has(USER_ACTIONS_SLOT) && declared.has(ASSISTANT_ACTIONS_SLOT)
    if (next === active) return
    active = next
    bridge.onActiveChange(next)
  }

  function ActionSlotItem() {
    const seatRef = React.useRef<HTMLSpanElement | null>(null)
    const [tick, setTick] = React.useState(0)
    const [handlers, setHandlers] = React.useState<MessageActionHandlers | null>(null)

    React.useEffect(() => bridge.subscribe(() => { setTick(value => value + 1) }), [])

    React.useLayoutEffect(() => {
      const seat = seatRef.current
      const line = seat?.closest<HTMLElement>(`[${MESSAGE_ACTION_ROW_ATTRIBUTE}]`) ?? null
      const answer = line === null ? null : answerRowOf(line)
      const row = line?.closest<HTMLElement>(USER_ROW_SELECTOR) ?? answer
      if (line === null || row === null) {
        setHandlers(null)
        return
      }
      setHandlers(bridge.getHandlers(row, line))
    }, [tick])

    return React.createElement(
      'span',
      { ref: seatRef, className: BUTTONS_SEAT_CLASS, [BUTTONS_SEAT_ATTRIBUTE]: '' },
      handlers === null
        ? null
        : React.createElement(MessageActionButtons, { labels: bridge.getLabels(), handlers }),
    )
  }

  const fiber: HostFiber | null = withSlots(ctx, (slots, scope) => {
    for (const slotName of [USER_ACTIONS_SLOT, ASSISTANT_ACTIONS_SLOT]) {
      scope.effect(() => slots.inject(slotName, () => {
        declared.add(slotName)
        updateActive()
        const unregister = slots.register({ name: slotName, id: 'dsh-claude-style:message-actions' }, ActionSlotItem)
        return () => {
          unregister()
          declared.delete(slotName)
          updateActive()
        }
      }), `dsh-claude-style: ${slotName}`)
    }
  })

  return () => {
    declared.clear()
    updateActive()
    if (fiber !== null && typeof fiber.dispose === 'function') fiber.dispose()
  }
}
