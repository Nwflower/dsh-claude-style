import * as React from 'react'
import * as reactDom from 'react-dom/client'
import { Modal } from '@deepseek-ai/dsh-client-ui-primitives'
import type { HostPermissionModeConfirmation } from '@dsh-claude-style/contracts/permission-modes'
import { copy } from './copy'

/** Presets skipped for the remainder of the page lifetime when the reader opts out. */
const skippedPresets = new Set<string>()
const openDialogs = new Set<() => void>()

export function closePermissionConfirmations(): void {
  for (const close of [...openDialogs]) close()
}

export function resetSkippedPermissionConfirmations(): void {
  skippedPresets.clear()
}

function PermissionConfirmDialog(props: {
  preset: string
  confirmation: HostPermissionModeConfirmation
  close(confirmed: boolean): void
}) {
  const [acknowledged, setAcknowledged] = React.useState(false)
  const [remember, setRemember] = React.useState(false)
  const allowSkip = props.confirmation.allowSkip !== false
  const footer = React.createElement(React.Fragment, null,
    React.createElement('button', {
      type: 'button',
      className: 'dsh-claude-perm-confirm-btn',
      onClick: () => props.close(false),
      'data-modal-autofocus': true,
    }, props.confirmation.cancelLabel ?? copy('confirmCancel')),
    React.createElement('button', {
      type: 'button',
      className: 'dsh-claude-perm-confirm-btn dsh-claude-perm-confirm-primary',
      disabled: !acknowledged,
      onClick: () => {
        if (remember && allowSkip) skippedPresets.add(props.preset)
        props.close(true)
      },
    }, props.confirmation.confirmLabel),
  )
  return React.createElement(Modal, {
    open: true,
    title: props.confirmation.title,
    closeLabel: copy('confirmClose'),
    description: props.confirmation.description,
    onClose: () => props.close(false),
    className: 'dsh-claude-perm-confirm-modal',
    footer,
  },
    React.createElement('label', { className: 'dsh-claude-perm-confirm-check' },
      React.createElement('input', {
        type: 'checkbox',
        checked: acknowledged,
        onChange: (event: React.ChangeEvent<HTMLInputElement>) => { setAcknowledged(event.currentTarget.checked) },
      }),
      React.createElement('span', null, props.confirmation.acknowledgeLabel ?? copy('confirmAcknowledge')),
    ),
    !allowSkip ? null : React.createElement('label', { className: 'dsh-claude-perm-confirm-check' },
      React.createElement('input', {
        type: 'checkbox',
        checked: remember,
        onChange: (event: React.ChangeEvent<HTMLInputElement>) => { setRemember(event.currentTarget.checked) },
      }),
      React.createElement('span', null, copy('confirmDontRemind')),
    ),
  )
}

/** Prompt the reader before switching into a gated permission mode; returns true when allowed. */
export function confirmPermissionMode(preset: string, confirmation: HostPermissionModeConfirmation): Promise<boolean> {
  if (confirmation.allowSkip !== false && skippedPresets.has(preset)) return Promise.resolve(true)
  return new Promise<boolean>((resolve) => {
    const host = document.createElement('div')
    host.className = 'dsh-claude-perm-confirm-host'
    document.body.append(host)
    const root = reactDom.createRoot(host)
    let settled = false
    const finish = (confirmed: boolean) => {
      if (settled) return
      settled = true
      openDialogs.delete(cancel)
      queueMicrotask(() => {
        root.unmount()
        host.remove()
      })
      resolve(confirmed)
    }
    const cancel = () => finish(false)
    openDialogs.add(cancel)
    root.render(React.createElement(PermissionConfirmDialog, { preset, confirmation, close: finish }))
  })
}
