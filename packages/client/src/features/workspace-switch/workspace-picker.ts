import * as React from 'react'
import { SIDEBAR_CHAT_SELECTOR } from '@dsh-claude-style/contracts/dom'
import type { HostSnapshotSource, HostWorkspaceListSnapshot, HostWorkspacePickerOwner } from '@dsh-claude-style/contracts/services'
import { currentSessionId, hostLocale, hostSlots, hostUiSession } from '@dsh-claude-style/engine/host'
import type { HostContext } from '@dsh-claude-style/engine/host'
import { holdWorkspaceComposer, showCommittedWorkspace } from '@dsh-claude-style/engine/workspace-composer'
import { createCopy } from '../../core/i18n'
import COPY from './workspace-switch.copy.json'

const copy = createCopy(COPY)
const HERO_PICKER = 'conversation.hero.workspace'
const PICKER_FACTORY = 'workspace.picker'
const FACTORY_DIRECTORY_FLOW = 'workspace.picker.directoryFlow'

type PickerOwner = HostWorkspacePickerOwner<HTMLButtonElement>

interface WorkspacePickerProps extends PickerOwner {
  useWorkspaces<Result>(select: (snapshot: HostWorkspaceListSnapshot) => Result): Result
  renderFactorySlot(name: typeof PICKER_FACTORY, owner: PickerOwner): React.ReactNode
}

export function installWorkspacePicker(ctx: HostContext, switching: HostSnapshotSource<boolean>) {
  const fiber = ctx.inject?.(['slots', 'uiSession'], scope => {
    const slots = hostSlots(scope)
    const session = hostUiSession(scope)?.current
    if (slots === null || session?.subscribe === undefined) return
    const subscribe = session.subscribe.bind(session)
    const getSession = () => currentSessionId(scope)

    function WorkspacePicker({ open, anchorRef, selectedId, onPick, onClose, useWorkspaces, renderFactorySlot }: WorkspacePickerProps) {
      const opening = React.useSyncExternalStore(switching.subscribe, switching.getSnapshot)
      const sessionId = React.useSyncExternalStore(subscribe, getSession)
      const committed = useWorkspaces(snapshot => snapshot.items.find(item => sessionId !== null && item.sessionIds.includes(sessionId)))
      const [picked, setPicked] = React.useState(false)
      const effectiveId = picked && !opening ? committed?.workspaceId : selectedId

      // The guarded openWorkspace promise is the switch's exact end. Comparing the
      // rendered Session id afterwards can outlive it on a blank Session, leaving
      // the status and the inert composer behind until another navigation.
      React.useLayoutEffect(() => {
        const anchor = anchorRef.current
        if (!opening || anchor === null || anchor.closest(SIDEBAR_CHAT_SELECTOR) !== null) return
        return holdWorkspaceComposer(anchor)
      }, [anchorRef, opening, sessionId])

      React.useLayoutEffect(() => {
        const anchor = anchorRef.current
        if (anchor === null || selectedId === effectiveId) return
        const title = committed?.title === 'default-workspace'
          ? hostLocale(scope)?.bind('workspace')('defaultName') ?? committed.title
          : committed?.title ?? anchor.getAttribute('aria-label') ?? ''
        return showCommittedWorkspace(anchor, title)
      }, [anchorRef, selectedId, effectiveId, committed?.title])

      const choose = (workspaceId: string) => {
        const anchor = anchorRef.current
        if (anchor !== null && anchor.closest(SIDEBAR_CHAT_SELECTOR) === null) setPicked(true)
        onPick(workspaceId)
      }

      return React.createElement(React.Fragment, null,
        renderFactorySlot(PICKER_FACTORY, { open, anchorRef, selectedId: effectiveId, onPick: choose, onClose }),
        opening && React.createElement('span', { className: 'dsh-claude-workspace-opening', role: 'status' }, copy('workspaceOpening')),
      )
    }

    // The factory owns this declaration. Waiting for it preserves the native picker on older hosts (D43).
    scope.effect(() => slots.inject(FACTORY_DIRECTORY_FLOW, () => slots.inject(HERO_PICKER, () => (
      slots.register({ name: HERO_PICKER, priority: -1 }, WorkspacePicker)
    ))), 'dsh-claude-style: workspace picker')
  })
  return () => fiber?.dispose()
}
