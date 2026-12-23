import { reportFeatureFailure } from '@dsh-claude-style/engine/scheduler'
import type { AttentionChange } from '../../shared/attention'
import { copy } from './copy'

export function notificationPermission(browser: { Notification?: typeof Notification } = window): NotificationPermission | 'unsupported' {
  const api = browser.Notification
  if (typeof api !== 'function' || typeof api.requestPermission !== 'function') return 'unsupported'
  return api.permission
}

/** Windows silently drops page notifications whose tag reaches 40 characters. */
export function notificationTag(sessionId: string): string {
  let first = 0x811c9dc5
  let second = 0x9e3779b9
  for (let index = 0; index < sessionId.length; index += 1) {
    const code = sessionId.charCodeAt(index)
    first = Math.imul(first ^ code, 16777619) >>> 0
    second = Math.imul(second ^ code, 0x85ebca6b) >>> 0
  }
  const hash = first.toString(16).padStart(8, '0') + second.toString(16).padStart(8, '0')
  return `dsh-claude-style:${hash}`
}

/** Each page owns the notifications it opened, including the ones still in the system tray. */
export function createNotificationDisplay() {
  const open = new Set<Notification>()
  function release(note: Notification) {
    note.onclick = null
    note.onclose = null
    note.onerror = null
    open.delete(note)
  }
  function close(note: Notification) {
    release(note)
    note.close()
  }
  return {
    show(change: AttentionChange) {
      const permission = notificationPermission()
      if (permission !== 'granted') {
        reportFeatureFailure('systemNotifications', new Error(`Notification permission: ${permission}`))
        return null
      }
      try {
        const note = new Notification(copy('notificationTitle'), {
          body: copy(change.event), tag: notificationTag(change.sessionId), silent: true,
        })
        open.add(note)
        note.onclick = () => { close(note); window.focus() }
        note.onclose = () => { release(note) }
        note.onerror = () => {
          release(note)
          reportFeatureFailure('systemNotifications', new Error('The browser could not display the notification'))
        }
        return note
      } catch (error) {
        // Some platforms expose Notification but reject page-created notifications (D12).
        reportFeatureFailure('systemNotifications', error)
        return null
      }
    },
    clear() { for (const note of open) close(note) },
  }
}
