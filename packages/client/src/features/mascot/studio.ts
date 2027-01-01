import * as React from 'react'
import { DEPLOY_ROOT, assetUrlUnder } from '@dsh-claude-style/contracts/routes'
import { GEMINI_PREVIEW_URL } from 'virtual:dsh-claude-style/mascot-assets'
import type { PackSummary } from '@dsh-claude-style/contracts/mascot-packs'
import { readPrefs, savePrefs, subscribePrefs } from '../../core/prefs'
import { vendorImages } from '../../shared/vendor-brands'
import { copy } from './copy'
import { assetUrl, getCatalogue, packChange, publish, removeGemini, saveOptions } from './pack-store'
import type { Catalogue } from './pack-store'
import { importFiles } from './pack-import'
import { gemini, installGemini } from './gemini-install'
import type { Progress } from './gemini-install'
import type { StudioTab } from './workshop-channel'

const h = React.createElement
export type { StudioTab }
type Props = {
  tab: StudioTab
  setTab: (tab: StudioTab) => void
  editor: React.ReactNode
  onBusyChange?: (busy: boolean) => void
  abortRef?: React.MutableRefObject<() => void>
}
const tools = 'https://github.com/Tlyer233/dsh-claude-style'
const link = (href: string, label: string) => h('a', { href, target: '_blank', rel: 'noopener noreferrer' }, label)
const button = (text: string, onClick: () => void, disabled = false, primary = false) =>
  h('button', { type: 'button', onClick, disabled, 'data-primary': primary || undefined }, text)

function Credits() {
  return h('div', { className: 'dsh-claude-studio-credits' },
    h('div', null, h('span', null, copy('studioSource')), link(gemini.source, 'hunmer/aboutme-pets')),
    h('div', null, h('span', null, copy('studioArtwork')), link(gemini.artwork, 'lokicorvus/crosspet')),
    h('details', null,
      h('summary', null, copy('studioDetails')),
      h('div', null, h('span', null, copy('studioCredit')), link(tools + '/tree/feat/mascot-packs', 'Tlyer233')),
      h('div', null, h('span', null, copy('studioScripts')),
        link(gemini.code + 'gemini-install.ts', 'gemini-install.ts'), link(gemini.code + 'gemini-canvas.ts', 'gemini-canvas.ts')),
      h('div', null, h('span', null, copy('studioOffline')),
        link(tools + '/blob/21bd1227a4b7a34d4df317f02c04ca720aab5ff2/scripts/art/prepare-mascots.py', 'prepare-mascots.py')),
      h('div', null, link(gemini.license, 'CC BY-NC-SA 4.0'), copy('studioLicense')),
    ),
    h('footer', null, link('https://hunmer.github.io/aboutme-pets/', copy('studioPreview')), link(gemini.origin, copy('studioStar'))),
  )
}

function Transfer({ progress, stop }: { progress: Progress; stop: () => void }) {
  const { count, bytes, stage } = progress
  const done = stage === 'install'
  const percent = done ? 100 : Math.min(99, Math.floor(50 * (bytes / gemini.bytes + count / gemini.count)))
  const label = done ? copy('studioInstall') : copy(stage === 'convert' ? 'studioConvert' : 'studioDownload')
  return h('div', { className: 'dsh-claude-studio-progress' },
    h('div', null, h('strong', null, label), h('span', null, percent + '%')),
    h('progress', { value: percent, max: 100, 'aria-label': label }),
    h('div', null, h('small', null, Math.round(bytes / 1048576) + ' / ' + Math.ceil(gemini.bytes / 1048576) + ' MiB · ' +
      count + ' / ' + copy('packCount', { count: gemini.count })),
      !done && button(copy('studioCancel'), stop)),
  )
}

export function Studio({ tab, setTab, editor, onBusyChange, abortRef }: Props) {
  const [data, setData] = React.useState<Catalogue>()
  const [mode, setMode] = React.useState(readPrefs().mascot)
  const [progress, setProgress] = React.useState<Progress>()
  const [message, tell] = React.useState('')
  const [failed, fail] = React.useState(false)
  const [busy, lock] = React.useState(false)
  const [confirm, ask] = React.useState(false)
  const controller = React.useRef<AbortController | undefined>(undefined)
  const zip = React.useRef<HTMLInputElement>(null)
  const folder = React.useRef<HTMLInputElement>(null)
  React.useEffect(() => {
    onBusyChange?.(busy)
  }, [busy, onBusyChange])
  React.useEffect(() => {
    if (!abortRef) return
    abortRef.current = () => { controller.current?.abort() }
  }, [abortRef])
  React.useEffect(() => {
    let live = true
    let received = false
    function update(event: Event) {
      received = true
      setData((event as CustomEvent<Catalogue>).detail)
    }
    window.addEventListener(packChange, update)
    const off = subscribePrefs(prefs => setMode(prefs.mascot))
    void getCatalogue().then(result => { if (live && !received) setData(result) }, () => {
      if (live && !received) { fail(true); tell(copy('packFail')) }
    })
    return () => {
      live = false
      controller.current?.abort()
      window.removeEventListener(packChange, update)
      off()
    }
  }, [])
  const packs = data?.packs ?? []
  const installed = packs.find(p => p.id === 'gemini')
  const active = packs.find(p => p.id === data?.options.id) ?? packs[0]
  const inUse = (pack: PackSummary) => mode === 'pack' && data?.options.id === pack.id
  const change = (view: StudioTab) => { ask(false); setTab(view) }
  function run(task: () => Promise<void>) {
    if (busy) return
    fail(false)
    lock(true)
    ask(false)
    tell('')
    void task().catch((error: unknown) => {
      if (controller.current?.signal.aborted) tell(copy('studioStop'))
      else {
        fail(true)
        tell(error instanceof Error ? error.message : copy('packFail'))
      }
    }).finally(() => {
      controller.current = undefined
      setProgress(undefined)
      lock(false)
    })
  }
  function install(replace?: string) {
    run(async () => {
      const instance = new AbortController()
      controller.current = instance
      await installGemini(instance.signal, setProgress, replace)
      tell(copy('studioReady'))
    })
  }
  function select(pack: PackSummary, edit = false) {
    if (!data) return
    run(async () => {
      const { options } = await saveOptions({ ...data.options, id: pack.id })
      publish({ ...data, options })
      if (!edit && !await savePrefs({ mascot: 'pack' })) throw new Error(copy('studioPinFailed'))
      if (edit) change('actions')
    })
  }
  function upload(event: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.currentTarget.files ?? [])
    event.currentTarget.value = ''
    if (files.length) run(async () => {
      publish(await importFiles(files))
      tell(copy('studioReady'))
    })
  }
  function controls(pack: PackSummary) {
    return h('div', { className: 'dsh-claude-studio-buttons' },
      button(copy(inUse(pack) ? 'studioUsing' : 'studioUse'), () => select(pack), busy || inUse(pack), !inUse(pack)),
      button(copy('packActions'), () => select(pack, true), busy, inUse(pack)),
      pack.sourceVersion && pack.sourceVersion !== gemini.version &&
        button(copy('studioRefresh'), () => install(pack.rev), busy),
      tab === 'library' && pack.sourceVersion && !confirm && button(copy('studioRemove'), () => ask(true), busy),
    )
  }
  const discovery = tab === 'discover'
  const amount = copy('packCount', { count: gemini.count }) + ' · ' + copy('studioSounds', { count: gemini.sounds })
  const browse = h('article', { className: 'dsh-claude-studio-card dsh-claude-studio-feature' },
    h('div', { className: 'dsh-claude-studio-hero' },
      h('div', null, h('small', null, '01   /   ABOUTME PETS'),
        h('h2', null, h('img', { src: vendorImages('vendor-gemini', 'light')?.mark?.url, alt: '' }), 'Gemini'),
        h('span', null, amount)),
      h('img', { className: 'dsh-claude-studio-portrait', src: assetUrlUnder(GEMINI_PREVIEW_URL, DEPLOY_ROOT), alt: '' }),
    ),
    h(Credits),
    progress ? null : installed?.sourceVersion ? controls(installed) : installed ? h('p', null, copy('studioConflict')) :
      h('div', { className: 'dsh-claude-studio-download' },
        button(copy(failed ? 'studioRetry' : 'studioGet') + ' · ' + Math.ceil(gemini.bytes / 1048576) + ' MiB', () => install(), busy, true),
        h('small', null, copy('studioHint'))),
  )
  const library = h(React.Fragment, null,
    !packs.length && h('section', { className: 'dsh-claude-studio-empty' },
      h('strong', null, copy('packEmpty')), h('p', null, copy('studioLibraryEmpty')),
      button(copy('studioDiscover'), () => change('discover'), busy, true)),
    packs.map(pack => h('article', { key: pack.id, className: 'dsh-claude-studio-card dsh-claude-studio-pack' },
      h('div', { className: 'dsh-claude-studio-item' },
        h('img', { alt: '', width: 72, height: 72, src: assetUrl(pack, 'avatar') }),
        h('div', null, h('strong', null, pack.name), h('small', null, copy('packCount', { count: pack.count }),
          ' · ', pack.sourceVersion ? link(gemini.source, 'hunmer/aboutme-pets') : copy('studioLocal')))),
      controls(pack),
      confirm && pack.sourceVersion && h('div', { role: 'group' },
        h('p', null, copy('studioConfirm')),
        h('div', { className: 'dsh-claude-studio-buttons' }, button(copy('studioCancel'), () => ask(false)),
          button(copy('studioRemove'), () => run(async () => {
            publish(await removeGemini(pack.rev))
            tell(copy('studioRemoved'))
          }))))),
    ),
    h('div', { className: 'dsh-claude-studio-buttons dsh-claude-studio-library-tools' },
      h('input', { hidden: true, type: 'file', accept: '.zip', ref: zip, onChange: upload }),
      h('input', { hidden: true, type: 'file', multiple: true, ref: folder, onChange: upload }),
      button(copy('packFolder'), () => {
        folder.current?.setAttribute('webkitdirectory', '')
        folder.current?.click()
      }, busy),
      button(copy('packImport'), () => zip.current?.click(), busy),
      button(copy('packReload'), () => run(async () => publish(await getCatalogue('refresh'))), busy),
    ),
  )
  const tabButton = (view: StudioTab, label: string) =>
    h('button', { type: 'button', disabled: busy || (view === 'actions' && !active),
      'aria-pressed': tab === view, onClick: () => change(view) }, label)
  return h('div', { className: 'dsh-claude-studio' },
    h('nav', { 'aria-label': copy('packWorkshop') }, tabButton('discover', copy('studioDiscover')),
      tabButton('library', copy('studioLibrary') + ' · ' + packs.length), tabButton('actions', copy('packActions'))),
    tab === 'actions' && active ? editor : h('div', { className: 'dsh-claude-studio-content' },
      !data ? !failed && h('p', null, copy('packLoading')) : discovery ? browse : library,
      progress && h(Transfer, { progress, stop: () => controller.current?.abort() }),
      h('footer', { className: 'dsh-claude-studio-footer' },
        message && h('p', { role: failed ? 'alert' : 'status' }, message),
        h('small', { className: 'dsh-claude-studio-target' }, copy('studioTarget')))),
  )
}
