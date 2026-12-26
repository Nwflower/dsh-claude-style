import * as React from 'react'
import { MASCOT_BRAND, MASCOT_MODEL, MASCOT_PACK } from '../../constants'
import type { PackOptions, PackSummary } from '@dsh-claude-style/contracts/mascot-packs'
import type { SettingsRowView } from '../../core/feature'
import { PREVIEW_CARD_CLASS, PREVIEW_PICKER_CLASS, SettingsSubField } from '../../shared/preview-cards'
import { ClaudeStyleSegmentGroup } from '../../shared/segment-group'
import { SEGMENT_CLASS } from '../../shared/segment-control'
import { ClaudeStyleSwitch } from '../../shared/settings-switch'
import { copy } from './copy'
import { assetUrl, getCatalogue, packChange, publish, saveOptions } from './pack-store'
import type { Catalogue } from './pack-store'
import { PACK_BASE_HEIGHT } from './pack-geometry'
import { getWorkshopRuntime, loadWorkshopRuntime, openWorkshop } from './workshop-channel'
import type { StudioTab, WorkshopRuntime } from './workshop-channel'
const h = React.createElement

function InlineWorkshop({ start }: { start: StudioTab }) {
  const [loaded, setLoaded] = React.useState<WorkshopRuntime | null>(() => getWorkshopRuntime())
  const [failed, setFailed] = React.useState(false)
  React.useEffect(() => {
    if (loaded !== null) return
    let alive = true
    void loadWorkshopRuntime().then(
      next => { if (alive) setLoaded(next) },
      () => { if (alive) setFailed(true) },
    )
    return () => { alive = false }
  }, [loaded])
  if (failed) return h('p', { role: 'alert' }, copy('packFail'))
  if (loaded === null) return h('p', null, copy('packLoading'))
  return h(loaded.Workshop, { start })
}
export function PackSettings({ prefs, write, disabled, close }: SettingsRowView) {
  const [editing, edit] = React.useState<StudioTab>()
  function launch(tab: StudioTab) {
    if (close && openWorkshop(tab)) close()
    else edit(editing === tab ? undefined : tab)
  }
  const [catalogue, setCatalogue] = React.useState<Catalogue>()
  const [busy, setBusy] = React.useState(false)
  const [status, setStatus] = React.useState('')
  const [size, setSize] = React.useState(100)
  const zip = React.useRef<HTMLInputElement>(null)
  const folder = React.useRef<HTMLInputElement>(null)
  React.useEffect(() => {
    function update(event: Event) {
      const data = (event as CustomEvent<Catalogue>).detail
      setCatalogue(data)
      setSize(data.options.size)
    }
    window.addEventListener(packChange, update)
    let alive = true
    void getCatalogue().then(result => {
      if (!alive) return
      setCatalogue(result)
      setSize(result.options.size)
    }, () => { if (alive) setStatus(copy('packFail')) })
    return () => {
      window.removeEventListener(packChange, update)
      alive = false
    }
  }, [])
  const options = catalogue?.options
  const active = catalogue?.packs.find(pack => pack.id === options?.id) ?? catalogue?.packs[0]
  async function action(run: () => Promise<void>) {
    setBusy(true)
    setStatus('')
    try { await run() }
    catch (error) { setStatus(copy('packFail') + ' · ' + (error instanceof Error ? error.message : '')) }
    finally { setBusy(false) }
  }
  function adopt(result: Catalogue) {
    setCatalogue(result)
    setSize(result.options.size)
    publish(result)
  }
  async function save(next: PackOptions, source = catalogue) {
    if (!source) return
    const response = await saveOptions(next)
    adopt({ ...source, options: response.options })
    setStatus(copy('packApply'))
  }
  async function pin(pack: PackSummary, source = catalogue) {
    if (!source) return
    await save({ ...source.options, id: pack.id }, source)
    write({ mascot: MASCOT_PACK })
  }
  function upload(event: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.currentTarget.files ?? [])
    event.currentTarget.value = ''
    if (!files.length) return
    void action(async () => {
      const { importFiles } = await loadWorkshopRuntime()
      const result = await importFiles(files)
      const added = result.packs.find(pack => pack.id === result.added)
      if (added) await pin(added, result)
      else adopt(result)
    })
  }
  const modeButton = (label: string, run: () => void, selected: boolean) =>
    h('button', {
      type: 'button', className: SEGMENT_CLASS, onClick: run,
      'data-active': selected ? '' : undefined,
      'aria-pressed': selected ? 'true' : 'false',
    }, label)
  const actionButton = (label: string, run: () => void) =>
    h('button', { type: 'button', className: 'dsh-claude-settings-button', onClick: run }, label)
  const switchOff = busy || disabled
  return h('fieldset', { className: 'dsh-claude-pack-settings', disabled: switchOff, 'aria-label': copy('packTitle') },
    h(SettingsSubField, {
      title: copy('packTitle'),
      desc: catalogue !== undefined && catalogue.packs.length === 0 ? copy('packEmpty') : undefined,
    },
    h(ClaudeStyleSegmentGroup, { label: copy('packTitle') },
      modeButton(copy('packTheme'), () => write({ mascot: MASCOT_BRAND }), prefs.mascot === MASCOT_BRAND),
      modeButton(copy('packModel'), () => write({ mascot: MASCOT_MODEL }), prefs.mascot === MASCOT_MODEL),
      active && modeButton(copy('packFixed'), () => void action(() => pin(active)), prefs.mascot === MASCOT_PACK),
    )),
    catalogue?.packs.length ? h('div', { className: `${PREVIEW_PICKER_CLASS} dsh-claude-pack-grid`, role: 'group', 'aria-label': copy('packCustom') },
      catalogue.packs.map(pack => h('button', {
        type: 'button', key: pack.id, className: `${PREVIEW_CARD_CLASS} dsh-claude-pack-choice`,
        onClick: () => void action(() => pin(pack)),
        'data-active': prefs.mascot === MASCOT_PACK && pack.id === options?.id ? '' : undefined,
        'aria-pressed': prefs.mascot === MASCOT_PACK && pack.id === options?.id ? 'true' : 'false',
        'aria-label': copy('packSelect') + ' · ' + pack.name,
      },
        h('img', { className: 'dsh-claude-pack-avatar', alt: '', src: assetUrl(pack, 'avatar'), width: 48, height: 48, loading: 'lazy' }),
        h('span', { className: 'dsh-claude-settings-card-label' }, pack.name),
        h('span', { className: 'dsh-claude-settings-row-desc' }, copy('packCount', { count: pack.count })),
      )),
    ) : null,
    h('input', { type: 'file', accept: '.zip', hidden: true, ref: zip, onChange: upload }),
    h('input', {
      type: 'file', multiple: true, hidden: true, onChange: upload,
      ref: (element: HTMLInputElement | null) => {
        folder.current = element
        element?.setAttribute('webkitdirectory', '')
      },
    }),
    h('div', { className: 'dsh-claude-pack-actions' },
      actionButton(copy(editing === 'discover' ? 'packHide' : 'studioOpen'), () => launch('discover')),
      active && actionButton(editing === 'actions' ? copy('packHide') : copy('packActions') + ' · ' + active.name, () => launch('actions')),
      actionButton(copy('packFolder'), () => folder.current?.click()),
      actionButton(copy('packImport'), () => zip.current?.click()),
      actionButton(copy('packReload'), () => void action(async () => adopt(await getCatalogue('refresh')))),
    ),
    active && options ? h(React.Fragment, null,
      h(SettingsSubField, { title: copy('packSize') },
        h('div', { className: 'dsh-claude-pack-size' },
          h('input', {
            type: 'range', min: 60, max: 160, step: 5, value: size,
            'aria-label': copy('packSize'),
            style: { '--dsh-claude-pack-share': `${size - 60}%` } as React.CSSProperties,
            onChange: (event: React.ChangeEvent<HTMLInputElement>) => setSize(Number(event.target.value)),
            onPointerUp: () => void action(() => save({ ...options, size })),
            onKeyUp: () => { if (options.size !== size) void action(() => save({ ...options, size })) },
          }),
          h('span', { className: 'dsh-claude-pack-size-value' }, `${size}% · ${Math.round(size * PACK_BASE_HEIGHT / 100)} px`),
        ),
      ),
      h(SettingsSubField, { title: copy('packSound') },
        h(ClaudeStyleSwitch, {
          on: options.sound, disabled: switchOff, label: copy('packSound'),
          onPick: (next: boolean) => void action(() => save({ ...options, sound: next })),
        }),
      ),
    ) : null,
    catalogue?.problems.length ? h('small', { className: 'dsh-claude-settings-error' }, copy('packMissing') + ' · ' + catalogue.problems.join(', ')) : null,
    h('span', { role: 'status', className: 'dsh-claude-settings-row-desc' }, busy ? copy('packLoading') : status),
    editing && h('div', { className: 'dsh-claude-workshop-inline' }, h(InlineWorkshop, { start: editing, key: editing })),
  )
}
