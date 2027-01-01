/**
 * Right-pane tab lifecycle bridge: keep-alive holds, dirty indicators and close
 * interception isolate sessions, and older hosts lacking occurrence.markDirty
 * allow closes without showing a stuck prompt.
 *
 * @capability host-lookup
 * @features engine, mascot
 * @risk Closing the workshop during a download or unsaved edit loses work, or intercepting on an older host shows a prompt after the tab is already gone.
 */
import { expect, test } from 'vitest'
import { registerRightPage } from '@dsh-claude-style/engine/host'
import type { HostContext } from '@dsh-claude-style/engine/host'
import type { HostRightPageControl, HostSidebarRightCloseHandler, HostSidebarRightTabRecord } from '@dsh-claude-style/contracts/sidebar-right'

function createFakeHost(options: { withOccurrenceMethods: boolean }) {
  const registeredTabs: Record<string, unknown>[] = []
  let slotInject: ((sessionId?: string) => Record<string, unknown>) | undefined
  let closeHandler: HostSidebarRightCloseHandler | undefined
  let retains = 0
  let dirties = 0
  let mountedSession: string | undefined = 's1'
  const focuses: Array<{ tabId: string; reveal?: boolean }> = []
  const closes: Array<{ sessionId: string; tabId: string }> = []
  const opened: string[] = []
  const cleanups: Array<() => void> = []

  const occurrence = {
    id: 'occ-1',
    sessionId: 's1',
    tabId: 't1',
    signal: new AbortController().signal,
    ...(options.withOccurrenceMethods ? {
      retain() {
        retains += 1
        let released = false
        return () => {
          if (released) return
          released = true
          retains -= 1
        }
      },
      markDirty() {
        dirties += 1
        let released = false
        return () => {
          if (released) return
          released = true
          dirties -= 1
        }
      },
    } : {}),
  }

  const services: Record<string, unknown> = {
    slots: {
      inject(_name: string, callback: () => (() => void) | void) {
        const undo = callback()
        if (typeof undo === 'function') cleanups.push(undo)
        return () => { undo?.() }
      },
      register(opts: { inject?: (sessionId?: string) => Record<string, unknown> }) {
        slotInject = opts.inject
        return () => { slotInject = undefined }
      },
    },
    sidebarRightTabs: {
      register(def: Record<string, unknown>) {
        registeredTabs.push(def)
        return () => {}
      },
    },
    sidebarRight: {
      mounted: { getSnapshot: () => mountedSession, subscribe: () => () => {} },
      openTab(kind: string) { opened.push(kind) },
      focus(tabId: string, opts?: { readonly reveal?: boolean }) { focuses.push({ tabId, reveal: opts?.reveal }) },
      closeIn(sessionId: string, tabId: string) { closes.push({ sessionId, tabId }) },
      registerCloseHandler(_kind: string, handler: HostSidebarRightCloseHandler) {
        closeHandler = handler
        return () => { closeHandler = undefined }
      },
      tabDomain: {
        occurrence(sessionId: string, tab: { readonly id: string }) {
          if (tab.id === 'missing') throw new Error('uncommitted')
          return { ...occurrence, sessionId, tabId: tab.id }
        },
      },
    },
  }

  const scope = {
    get: (name: string) => services[name],
    effect(fn: () => (() => void) | void) {
      const undo = fn()
      if (typeof undo === 'function') cleanups.push(undo)
    },
  }
  const ctx = {
    inject(_deps: string[], fn: (s: typeof scope) => void) {
      fn(scope)
      return null
    },
  } as unknown as HostContext

  let triggerOpen: (() => boolean) | undefined
  registerRightPage(
    ctx,
    'test-page',
    () => 'Test',
    () => null,
    open => {
      triggerOpen = open
      return () => { triggerOpen = undefined }
    },
    { keepMounted: true },
  )

  return {
    registeredTabs,
    opened,
    focuses,
    closes,
    get retains() { return retains },
    get dirties() { return dirties },
    get closeHandler() { return closeHandler },
    controlFor: (sessionId: string) => slotInject?.(sessionId).rightPage as HostRightPageControl,
    setMounted: (sessionId: string | undefined) => { mountedSession = sessionId },
    open: () => triggerOpen?.(),
    dispose() {
      for (const cleanup of cleanups.splice(0).reverse()) cleanup()
    },
  }
}

test('registerRightPage forwards retain, markDirty, session-isolated close guards, reveal and close', () => {
  const host = createFakeHost({ withOccurrenceMethods: true })
  expect(host.registeredTabs[0]?.keepMounted).toBe(true)
  expect(host.open()).toBe(true)
  expect(host.opened).toEqual(['test-page'])

  const c1 = host.controlFor('s1')
  const c2 = host.controlFor('s2')
  const releaseRetain = c1.retain('t1')
  const releaseDirty = c1.markDirty('t1')
  expect(host.retains).toBe(1)
  expect(host.dirties).toBe(1)
  releaseRetain()
  releaseRetain()
  releaseDirty()
  releaseDirty()
  expect(host.retains).toBe(0)
  expect(host.dirties).toBe(0)
  expect(c1.canInterceptClose('t1')).toBe(true)
  expect(c1.canInterceptClose('missing')).toBe(false)

  const tab: HostSidebarRightTabRecord = { id: 't1', kind: 'test-page', contentId: 'c', title: 'Test' }
  const off = c1.onCloseRequest('t1', () => false)
  expect(host.closeHandler?.('s1', tab)).toBe(false)
  expect(host.closeHandler?.('s2', tab)).toBeUndefined()
  off()
  expect(host.closeHandler?.('s1', tab)).toBeUndefined()

  host.setMounted('s2')
  c1.reveal('t1')
  expect(host.focuses).toEqual([])
  host.setMounted('s1')
  c1.reveal('t1')
  expect(host.focuses).toEqual([{ tabId: 't1', reveal: true }])
  c2.close('t9')
  expect(host.closes).toEqual([{ sessionId: 's2', tabId: 't9' }])

  host.dispose()
  expect(host.closeHandler).toBeUndefined()
})

test('registerRightPage never intercepts close when the host lacks occurrence.markDirty', () => {
  const host = createFakeHost({ withOccurrenceMethods: false })
  const c1 = host.controlFor('s1')
  const tab: HostSidebarRightTabRecord = { id: 't1', kind: 'test-page', contentId: 'c', title: 'Test' }
  expect(c1.canInterceptClose('t1')).toBe(false)
  c1.retain('t1')()
  c1.markDirty('t1')()
  let called = false
  c1.onCloseRequest('t1', () => { called = true; return false })
  expect(host.closeHandler?.('s1', tab)).toBeUndefined()
  expect(called).toBe(false)
})
