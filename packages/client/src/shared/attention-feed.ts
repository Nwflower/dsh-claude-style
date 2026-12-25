import { hostSessionStatus, hostSessions } from '@dsh-claude-style/engine/host'
import { attentionChanges, attentionReading } from './attention'
import type { AttentionEvent, AttentionReading } from './attention'
import type { HostContext } from '@dsh-claude-style/engine/host'
import type { HostSessionListSnapshot, HostSessionStatusSnapshot, HostSnapshotSource } from '@dsh-claude-style/contracts/services'

/**
 * Watch the two host snapshots the cues read and answer each publication with
 * the events since the last one. The first reading is the baseline.
 *
 * The services can mount after this feature (the page boots it before the
 * shell finishes), so `ctx.inject` waits for both where the host offers it; a
 * host without the wait reads what stands now. The wait names `uiSession`,
 * not the dotted `uiSession.sessionStatus`: the desktop host publishes the
 * status table as a property of `uiSession`, and a dotted wait for a service
 * it never offers waits forever, which is why system notifications stayed
 * silent off a background task. `hostSessionStatus` resolves whichever form
 * the host answers.
 */
export function createAttentionFeed(ctx: HostContext, onEvent: (event: AttentionEvent, sessionId: string) => void) {
  let previous: Map<string, AttentionReading> | null = null
  let statusSource: HostSnapshotSource<HostSessionStatusSnapshot> | undefined
  let listSource: HostSnapshotSource<HostSessionListSnapshot> | undefined
  /** Ends what the current scope attached; null while nothing is attached. */
  let detachCurrent: (() => void) | null = null
  let disposed = false

  function read() {
    if (disposed) return
    const status = typeof statusSource?.getSnapshot === 'function' ? statusSource.getSnapshot() : null
    const list = typeof listSource?.getSnapshot === 'function' ? listSource.getSnapshot() : null
    const next = attentionReading(status, list)
    if (previous !== null) {
      const changes = attentionChanges(previous, next)
      for (let i = 0; i < changes.length; i++) onEvent(changes[i]!.event, changes[i]!.sessionId)
    }
    previous = next
  }

  /** Drop the previous attachment so a replacement scope never stacks a second subscription. */
  function detach() {
    if (detachCurrent === null) return
    const stop = detachCurrent
    detachCurrent = null
    stop()
  }

  /**
   * Subscribe to the sources this scope hands out. The scope owns the
   * subscriptions: a dependency leaving unloads the scope and drops them, and
   * the next scope binds the replacement. A newly attached source starts with
   * its own baseline, so a change while no scope stood reports no cue.
   */
  function bind(scope: HostContext, owned: boolean) {
    if (disposed) return
    detach()
    const status = hostSessionStatus(scope) ?? undefined
    const list = hostSessions(scope)?.list
    statusSource = status
    listSource = list
    const stops: (() => void)[] = []
    if (typeof status?.subscribe === 'function') stops.push(status.subscribe(read))
    if (typeof list?.subscribe === 'function') stops.push(list.subscribe(read))
    let active = true
    const stop = () => {
      if (!active) return
      active = false
      if (detachCurrent === stop) detachCurrent = null
      statusSource = undefined
      listSource = undefined
      previous = null
      for (let index = stops.length - 1; index >= 0; index--) stops[index]!()
    }
    detachCurrent = stop
    if (owned && typeof scope.effect === 'function') scope.effect(() => stop, 'dsh-claude-style: attention feed')
    read()
  }

  const statusFiber = typeof ctx.inject === 'function'
    ? ctx.inject(['uiSession', 'sessions'], scope => bind(scope, true))
    : null
  if (statusFiber === null) bind(ctx, false)

  return {
    dispose() {
      disposed = true
      detach()
      statusFiber?.dispose()
    },
  }
}
