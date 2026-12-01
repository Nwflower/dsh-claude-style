import * as React from 'react'
import { SIDEBAR_CHAT_SELECTOR } from '@dsh-claude-style/contracts/dom'
import type { HostWorkspaceListSnapshot, HostWorkspacePickerOwner } from '@dsh-claude-style/contracts/services'
import { currentSessionId, hostLocale, hostSlots, hostUiSession, hostUiWorkspace } from '@dsh-claude-style/engine/host'
import type { HostContext } from '@dsh-claude-style/engine/host'
import { observeWorkspaceComposer, showCommittedWorkspace } from '@dsh-claude-style/engine/workspace-composer'
import { closeOtherPopovers } from '../../shared/popover'
import { copy } from './copy'

const HERO_PICKER = 'conversation.hero.workspace'
const PICKER_FACTORY = 'workspace.picker'
const FACTORY_DIRECTORY_FLOW = 'workspace.picker.directoryFlow'

type PickerOwner = HostWorkspacePickerOwner<HTMLButtonElement>

interface WorkspacePickerProps extends PickerOwner {
  useWorkspaces<Result>(select: (snapshot: HostWorkspaceListSnapshot) => Result): Result
  renderFactorySlot(name: typeof PICKER_FACTORY, owner: PickerOwner): React.ReactNode
}

type Pick = { kind: 'opening', workspaceId: string } | { kind: 'settled' }

export function install(ctx: HostContext) {
  const fiber = ctx.inject?.(['slots', 'uiWorkspace', 'uiSession'], scope => {
    const slots = hostSlots(scope)
    const workspace = hostUiWorkspace(scope)
    const session = hostUiSession(scope)?.current
    if (slots === null || workspace?.connectWorkspace === undefined || session?.subscribe === undefined) return
    const connect = workspace.connectWorkspace.bind(workspace)
    const subscribe = session.subscribe.bind(session)
    const getSession = () => currentSessionId(scope)

    function WorkspacePicker({ open, anchorRef, selectedId, onPick, onClose, useWorkspaces, renderFactorySlot }: WorkspacePickerProps) {
      const sessionId = React.useSyncExternalStore(subscribe, getSession)
      const committed = useWorkspaces(snapshot => snapshot.items.find(item => sessionId !== null && item.sessionIds.includes(sessionId)))
      const [pick, setPick] = React.useState<Pick>()
      const [waiting, setWaiting] = React.useState(false)
      const effectiveId = pick?.kind === 'settled' ? committed?.workspaceId : selectedId

      React.useLayoutEffect(() => {
        const anchor = anchorRef.current
        if (anchor === null || pick === undefined) return
        return observeWorkspaceComposer(anchor, sessionId, pick.kind === 'opening', setWaiting)
      }, [anchorRef, pick, sessionId])

      React.useLayoutEffect(() => {
        const anchor = anchorRef.current
        if (anchor === null || pick?.kind !== 'settled' || selectedId === effectiveId) return
        const title = committed?.title === 'default-workspace'
          ? hostLocale(scope)?.bind('workspace')('defaultName') ?? committed.title
          : committed?.title ?? anchor.getAttribute('aria-label') ?? ''
        return showCommittedWorkspace(anchor, title)
      }, [anchorRef, pick, selectedId, effectiveId, committed?.title])

      const choose = (workspaceId: string) => {
        if (anchorRef.current?.closest(SIDEBAR_CHAT_SELECTOR) != null) {
          onPick(workspaceId)
          return
        }
        closeOtherPopovers('hero')
        const opening: Pick = { kind: 'opening', workspaceId }
        setPick(opening)
        onPick(opening.workspaceId)
        const settle = () => setPick(current => current === opening ? { kind: 'settled' } : current)
        // The owner starts the connection synchronously and handles rejection. Join that same attempt (D43).
        void connect(opening.workspaceId).then(settle, settle)
      }

      return React.createElement(React.Fragment, null,
        renderFactorySlot(PICKER_FACTORY, { open, anchorRef, selectedId: effectiveId, onPick: choose, onClose }),
        waiting && React.createElement('span', { className: 'dsh-claude-workspace-opening', role: 'status' }, copy('workspaceOpening')),
      )
    }

    // The factory owns this declaration. Waiting for it also preserves the native entry on hosts without the factory (D43).
    scope.effect(() => slots.inject(FACTORY_DIRECTORY_FLOW, () => slots.inject(HERO_PICKER, () => (
      slots.register({ name: HERO_PICKER, priority: -1 }, WorkspacePicker)
    ))), 'dsh-claude-style: workspace selection')
  })
  return () => fiber?.dispose()
}
