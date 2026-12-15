import * as React from 'react'
import { MASCOT_BRAND, MASCOT_MODEL, MASCOT_PACK } from '../../constants'
import type { PackOptions, PackSummary } from '@dsh-claude-style/contracts/mascot-packs'
import type { SettingsRowView } from '../../core/feature'
import { copy } from './copy'
import { assetUrl, getCatalogue, packChange, publish, saveOptions } from './pack-store'
import type { Catalogue } from './pack-store'
import { importFiles } from './pack-import'
import { PACK_BASE_HEIGHT } from './pack-geometry'
const h = React.createElement
export function PackSettings({ prefs, write, disabled }: SettingsRowView) {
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
      const result = await importFiles(files)
      const added = result.packs.find(pack => pack.id === result.added)
      if (added) await pin(added, result)
      else adopt(result)
    })
  }
  const button = (label: string, run: () => void, selected = false, ariaLabel?: string) =>
    h('button', { type: 'button', onClick: run, 'aria-pressed': selected, 'aria-label': ariaLabel }, label)
  return h('fieldset', { className: 'dsh-claude-pack-settings', disabled: busy || disabled },
    h('legend', null, copy('packTitle')),
    h('div', { className: 'dsh-claude-pack-line' },
      button(copy('packTheme'), () => write({ mascot: MASCOT_BRAND }), prefs.mascot === MASCOT_BRAND),
      button(copy('packModel'), () => write({ mascot: MASCOT_MODEL }), prefs.mascot === MASCOT_MODEL),
    ),
    catalogue?.packs.length ? h('div', { className: 'dsh-claude-pack-grid', 'aria-label': copy('packCustom') },
      catalogue.packs.map(pack => h('button', {
        type: 'button', key: pack.id, className: 'dsh-claude-pack-choice',
        onClick: () => void action(() => pin(pack)),
        'aria-pressed': prefs.mascot === MASCOT_PACK && pack.id === options?.id,
        'aria-label': copy('packSelect') + ' · ' + pack.name,
      },
        h('img', { alt: '', src: assetUrl(pack, 'avatar'), width: 48, height: 48, loading: 'lazy' }),
        h('span', null, pack.name),
        h('small', null, copy('packCount', { count: pack.count })),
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
    h('div', { className: 'dsh-claude-pack-line' },
      button(copy('packFolder'), () => folder.current?.click()),
      button(copy('packImport'), () => zip.current?.click()),
      button(copy('packReload'), () => void action(async () => adopt(await getCatalogue('refresh')))),
    ),
    active && options ? h('div', { className: 'dsh-claude-pack-line' },
      h('label', null, copy('packSize'),
        h('input', {
          type: 'range', min: 60, max: 160, step: 5, value: size,
          onChange: (event: React.ChangeEvent<HTMLInputElement>) => setSize(Number(event.target.value)),
          onPointerUp: () => void action(() => save({ ...options, size })),
          onKeyUp: () => { if (options.size !== size) void action(() => save({ ...options, size })) },
        }),
        `${size}% · ${Math.round(size * PACK_BASE_HEIGHT / 100)} px`,
      ),
      h('label', null,
        h('input', { type: 'checkbox', checked: options.sound, onChange: () => void action(() => save({ ...options, sound: !options.sound })) }),
        copy('packSound'),
      ),
    ) : null,
    catalogue && !catalogue.packs.length ? h('small', null, copy('packEmpty')) : null,
    catalogue?.problems.length ? h('small', null, copy('packMissing') + ' · ' + catalogue.problems.join(', ')) : null,
    h('span', { role: 'status' }, busy ? copy('packLoading') : status),
  )
}