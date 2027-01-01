import * as React from 'react'
import type { Pack, WorkshopEdit } from '@dsh-claude-style/contracts/mascot-packs'
import { editScene } from '@dsh-claude-style/contracts/mascot-packs'
import type { HostRightPageControl, HostRightPageProps, HostUseSidebarRightTabInfo } from '@dsh-claude-style/contracts/sidebar-right'
import { copy } from './copy'
import { getCatalogue, getPack, packChange, publish, saveEdit, saveOptions } from './pack-store'
import type { Catalogue } from './pack-store'
import { PackEditor } from './pack-editor'
import { Studio } from './studio'
import { WORKSHOP_LAUNCH_EVENT } from './workshop-channel'
import type { StudioTab } from './workshop-channel'
import { createEditSync } from './edit-sync'
import type { EditSync } from './edit-sync'
import { evaluateWorkshopGuard, shouldInterceptWorkshopClose } from './workshop-guard'
import type { WorkshopActivityState, WorkshopClosePrompt } from './workshop-guard'

let initial: StudioTab = 'discover'

export function connectWorkshop(open: () => boolean) {
  function handle(e: Event) {
    initial = (e as CustomEvent<StudioTab>).detail
    if (open()) e.preventDefault()
  }
  window.addEventListener(WORKSHOP_LAUNCH_EVENT, handle)
  return () => window.removeEventListener(WORKSHOP_LAUNCH_EVENT, handle)
}

const h = React.createElement

interface BridgeProps {
  readonly useTabInfo: HostUseSidebarRightTabInfo
  readonly rightPage: HostRightPageControl
  readonly activity: WorkshopActivityState
  readonly confirmedRef: React.MutableRefObject<boolean>
  readonly onPrompt: (kind: WorkshopClosePrompt, tabId: string) => void
  readonly onTabId: (tabId: string) => void
}

function RightPageBridge({ useTabInfo, rightPage, activity, confirmedRef, onPrompt, onTabId }: BridgeProps) {
  const info = useTabInfo()
  const tabId = info.tab.id
  const activityRef = React.useRef(activity)
  activityRef.current = activity
  const guard = evaluateWorkshopGuard(activity)

  React.useEffect(() => { onTabId(tabId) }, [tabId, onTabId])
  React.useEffect(() => {
    if (!guard.shouldRetain) return
    return rightPage.retain(tabId)
  }, [rightPage, tabId, guard.shouldRetain])
  React.useEffect(() => {
    if (!guard.isDirty) return
    return rightPage.markDirty(tabId)
  }, [rightPage, tabId, guard.isDirty])
  React.useEffect(() => {
    return rightPage.onCloseRequest(tabId, () => {
      const prompt = shouldInterceptWorkshopClose(activityRef.current, confirmedRef.current)
      if (prompt === null) return undefined
      rightPage.reveal(tabId)
      onPrompt(prompt, tabId)
      return false
    })
  }, [rightPage, tabId, confirmedRef, onPrompt])
  return null
}

export function Workshop({ start, useTabInfo, rightPage }: { start?: StudioTab } & HostRightPageProps) {
  const [tab, setTab] = React.useState(start ?? initial)
  const [transferring, setTransferring] = React.useState(false)
  const [saving, setSaving] = React.useState(false)
  const [draftDirty, setDraftDirty] = React.useState(false)
  const [previewOpen, setPreviewOpen] = React.useState(false)
  const [prompt, setPrompt] = React.useState<WorkshopClosePrompt>(null)
  const tabIdRef = React.useRef('')
  const confirmedRef = React.useRef(false)
  const abortTransferRef = React.useRef<() => void>(() => {})
  const flushDraftRef = React.useRef<() => void>(() => {})
  const discardDraftRef = React.useRef<() => void>(() => {})

  React.useEffect(() => {
    function move(event: Event) { setTab((event as CustomEvent<StudioTab>).detail) }
    window.addEventListener(WORKSHOP_LAUNCH_EVENT, move)
    return () => window.removeEventListener(WORKSHOP_LAUNCH_EVENT, move)
  }, [])

  const activity = React.useMemo<WorkshopActivityState>(
    () => ({ transferring, saving, draftDirty, previewOpen }),
    [transferring, saving, draftDirty, previewOpen],
  )
  const onPrompt = React.useCallback((kind: WorkshopClosePrompt, tabId: string) => {
    tabIdRef.current = tabId
    setPrompt(kind)
  }, [])
  const onTabId = React.useCallback((tabId: string) => { tabIdRef.current = tabId }, [])
  const finishAndClose = React.useCallback(() => {
    confirmedRef.current = true
    setPrompt(null)
    if (rightPage && tabIdRef.current) rightPage.close(tabIdRef.current)
  }, [rightPage])

  React.useEffect(() => {
    if (prompt !== null && evaluateWorkshopGuard(activity).closePromptKind === null) {
      setPrompt(null)
    }
  }, [prompt, activity])

  const banner = prompt !== null && h('div', { className: 'dsh-claude-workshop-close-guard', role: 'alertdialog' },
    h('span', null, copy(prompt === 'transfer' ? 'workshopCloseTransfer' : 'workshopCloseUnsaved')),
    h('div', { className: 'dsh-claude-workshop-row' },
      prompt === 'transfer' && h('button', {
        type: 'button',
        onClick: () => {
          abortTransferRef.current()
          finishAndClose()
        },
      }, copy('workshopStopAndClose')),
      prompt === 'unsaved' && draftDirty && h('button', {
        type: 'button',
        onClick: () => {
          flushDraftRef.current()
          finishAndClose()
        },
      }, copy('workshopSaveAndClose')),
      prompt === 'unsaved' && h('button', {
        type: 'button',
        onClick: () => {
          discardDraftRef.current()
          finishAndClose()
        },
      }, copy('workshopDiscardAndClose')),
      h('button', { type: 'button', onClick: () => setPrompt(null) }, copy('studioCancel')),
    ),
  )

  return h(React.Fragment, null,
    useTabInfo && rightPage && h(RightPageBridge, {
      useTabInfo,
      rightPage,
      activity,
      confirmedRef,
      onPrompt,
      onTabId,
    }),
    banner,
    h(Studio, {
      tab,
      setTab,
      onBusyChange: setTransferring,
      abortRef: abortTransferRef,
      editor: h(ActionWorkshop, {
        onSavingChange: setSaving,
        onDraftDirtyChange: setDraftDirty,
        onPreviewOpenChange: setPreviewOpen,
        flushDraftRef,
        discardDraftRef,
      }),
    }),
  )
}

interface ActionWorkshopProps {
  readonly onSavingChange: (saving: boolean) => void
  readonly onDraftDirtyChange: (dirty: boolean) => void
  readonly onPreviewOpenChange: (open: boolean) => void
  readonly flushDraftRef: React.MutableRefObject<() => void>
  readonly discardDraftRef: React.MutableRefObject<() => void>
}

function ActionWorkshop({ onSavingChange, onDraftDirtyChange, onPreviewOpenChange, flushDraftRef, discardDraftRef }: ActionWorkshopProps) {
  const [data, setData] = React.useState<Catalogue>()
  const [pack, setPack] = React.useState<Pack>()
  const [message, tell] = React.useState('')
  const [failed, fail] = React.useState(false)
  const edits = React.useRef<EditSync | null>(null)
  const inFlight = React.useRef(0)
  React.useEffect(() => {
    let live = true
    let received = false
    function changed(event: Event) {
      received = true
      setData((event as CustomEvent<Catalogue>).detail)
    }
    window.addEventListener(packChange, changed)
    void getCatalogue().then(value => { if (live && !received) setData(value) }, () => { if (live && !received) fail(true) })
    return () => {
      live = false
      window.removeEventListener(packChange, changed)
    }
  }, [])
  const current = data?.packs.find(p => p.id === data.options.id) ?? data?.packs[0]
  React.useEffect(() => {
    if (!current) return
    let live = true
    fail(false)
    void getPack(current).then(result => { if (live) setPack(result) }, () => { if (live) fail(true) })
    return () => { live = false }
  }, [current])
  if (failed || (data && !current)) return h('p', { role: 'alert' }, copy('packFail'))
  if (!data || !pack || current?.id !== pack.id || current.rev !== pack.rev) return h('p', null, copy('packLoading'))
  if (!data.singlePool) return h('p', { role: 'alert' }, copy('packRestart'))
  const source = data
  const loaded = pack

  // The controller outlives the tab long enough to notify the player on the last response.
  function commit(request: ReturnType<typeof saveEdit>) {
    const tracker = edits.current ??= createEditSync()
    const ticket = tracker.begin()
    inFlight.current += 1
    onSavingChange(true)
    tell(copy('packSaving'))
    void request.then(({ options }) => {
      const outcome = tracker.settled(ticket)
      if (outcome === 'stale') return
      publish({ ...source, options })
      tell(copy(outcome === 'saved' ? 'packApply' : 'packSaveError'))
    }, async () => {
      if (!tracker.rejected(ticket)) return
      const saved = await getCatalogue().catch(() => undefined)
      if (!tracker.recovered(ticket)) return
      if (saved) publish(saved)
      else fail(true)
      tell(copy('packSaveError'))
    }).finally(() => {
      inFlight.current = Math.max(0, inFlight.current - 1)
      if (inFlight.current === 0) onSavingChange(false)
    })
  }
  function change(edit: WorkshopEdit) {
    const next = editScene(loaded, source.options, edit)
    if (!next) return
    setData({ ...source, options: next })
    commit(saveEdit(edit))
  }
  return h(PackEditor, {
    key: pack.id + pack.rev,
    pack,
    options: data.options,
    change,
    message,
    onDraftDirtyChange,
    onPreviewOpenChange,
    flushDraftRef,
    discardDraftRef,
    bind: (routes: Record<string, string>) => commit(saveOptions({ ...source.options, routes })),
  })
}
