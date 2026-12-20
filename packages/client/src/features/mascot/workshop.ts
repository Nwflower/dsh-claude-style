import * as React from 'react'
import type { Pack, WorkshopEdit } from '@dsh-claude-style/contracts/mascot-packs'
import { editScene } from '@dsh-claude-style/contracts/mascot-packs'
import { copy } from './copy'
import { getCatalogue, getPack, packChange, publish, saveEdit, saveOptions } from './pack-store'
import type { Catalogue } from './pack-store'
import { PackEditor } from './pack-editor'
import { Studio } from './studio'
import type { StudioTab } from './studio'
import { createEditSync } from './edit-sync'
import type { EditSync } from './edit-sync'

const launch = 'dsh-claude-style:open-workshop'
let initial: StudioTab = 'discover'
export function openWorkshop(tab: StudioTab) {
  return !window.dispatchEvent(new CustomEvent(launch, { cancelable: true, detail: tab }))
}

export function connectWorkshop(open: () => boolean) {
  function handle(e: Event) {
    initial = (e as CustomEvent<StudioTab>).detail
    if (open()) e.preventDefault()
  }
  window.addEventListener(launch, handle)
  return () => window.removeEventListener(launch, handle)
}

const h = React.createElement
export function Workshop({ start }: { start?: StudioTab }) {
  const [tab, setTab] = React.useState(start ?? initial)
  React.useEffect(() => {
    function move(event: Event) { setTab((event as CustomEvent<StudioTab>).detail) }
    window.addEventListener(launch, move)
    return () => window.removeEventListener(launch, move)
  }, [])
  return h(Studio, { tab, setTab, editor: h(ActionWorkshop) })
}

function ActionWorkshop() {
  const [data, setData] = React.useState<Catalogue>()
  const [pack, setPack] = React.useState<Pack>()
  const [message, tell] = React.useState('')
  const [failed, fail] = React.useState(false)
  const edits = React.useRef<EditSync | null>(null)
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
    })
  }
  function change(edit: WorkshopEdit) {
    const next = editScene(loaded, source.options, edit)
    if (!next) return
    setData({ ...source, options: next })
    commit(saveEdit(edit))
  }
  return h(PackEditor, {
    key: pack.id + pack.rev, pack, options: data.options, change, message,
    bind: (routes: Record<string, string>) => commit(saveOptions({ ...source.options, routes })),
  })
}
