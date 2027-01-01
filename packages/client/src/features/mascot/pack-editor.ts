import * as React from 'react'
import { PACK_STATES, poolFor, clipFor } from '@dsh-claude-style/contracts/mascot-packs'
import type { Pack, PackAction, PackClip, PackOptions, PackState, SceneEdit, WorkshopEdit } from '@dsh-claude-style/contracts/mascot-packs'
import { observeSize } from '@dsh-claude-style/engine/bus'
import { useMotionReduced } from '../../shared/page-state'
import { assetUrl } from './pack-store'
import { frameOrder, playbackTimes } from './pack-motion'
import { loadPackSheet } from './pack-sheet'
import { copy } from './copy'

const h = React.createElement
interface PreviewProps {
  pack: Pack
  action: PackAction
  clip?: PackClip
  side?: number
  paused?: boolean
  cursor?: React.RefObject<HTMLSpanElement | null>
}
function Preview({ pack, action, clip, side = 68, cursor, paused }: PreviewProps) {
  const ref = React.useRef<HTMLSpanElement>(null)
  const reduced = useMotionReduced()
  const frozen = React.useRef(paused)
  React.useEffect(() => {
    frozen.current = paused
    for (const node of [ref.current, cursor?.current]) {
      for (const animation of node?.getAnimations() ?? []) {
        if (paused) animation.pause()
        else animation.play()
      }
    }
  }, [paused, cursor])
  React.useEffect(() => {
    const strip = ref.current
    if (!strip) return
    let animation: Animation | undefined
    let progress: Animation | undefined
    const w = action.width
    const height = action.height
    const cols = action.columns
    const frame = (i: number) => `translate(${-(i % cols) * w}px,${-Math.floor(i / cols) * height}px)`
    const sprite = strip.parentElement!
    const url = assetUrl(pack, pack.actions.indexOf(action))
    let request = 0
    const play = (transform: string) => {
      sprite.style.transform = transform
      strip.textContent = ''
      strip.style.backgroundImage = `url("${url}")`
      strip.style.width = `${w * cols}px`
      strip.style.height = `${height * Math.ceil(action.frames / cols)}px`
      const order = frameOrder(action, undefined, clip)
      strip.style.transform = frame(clip ? order[0] : action.still)
      if (reduced) return
      let elapsed = 0
      const frames = order.map(i => {
        const at = elapsed
        elapsed += action.durs?.[i] ?? 1000 / action.fps
        return { transform: frame(i), offset: at, easing: 'steps(1)' }
      })
      for (const key of frames) key.offset /= elapsed
      frames.push({ ...frames[0], offset: 1 })
      animation = strip.animate(frames, { duration: elapsed, iterations: Infinity })
      progress = cursor?.current?.animate([{ transform: 'translateX(0)' }, { transform: 'translateX(100%)' }],
        { duration: elapsed, iterations: Infinity })
      if (frozen.current) {
        animation.pause()
        progress?.pause()
      }
    }
    const view = new IntersectionObserver(([entry]) => {
      const current = ++request
      animation?.cancel()
      progress?.cancel()
      strip.style.backgroundImage = ''
      if (!entry.isIntersecting) return
      loadPackSheet(action, url, side).then(
        sheet => {
          if (current === request) play(sheet.transform)
        },
        () => {
          if (current !== request) return
          strip.style.cssText = ''
          sprite.style.transform = 'none'
          strip.style.width = `${side}px`
          strip.textContent = copy('packFail')
        },
      )
    })
    view.observe(sprite.parentElement!)
    return () => {
      request++
      view.disconnect()
      animation?.cancel()
      progress?.cancel()
      strip.style.backgroundImage = ''
    }
  }, [pack, action, reduced, clip?.[0], clip?.[1], side, cursor])
  return h(
    'span',
    { className: 'dsh-claude-pack-crop', style: { width: side, height: side } },
    h('span', { className: 'dsh-claude-pack-sprite', style: { width: action.width, height: action.height } },
      h('span', { className: 'dsh-claude-pack-preview', ref })),
  )
}

function Trim({ pack, action, clip: saved, onChange }: PreviewProps & { onChange(value?: PackClip): void }) {
  const cursor = React.useRef<HTMLSpanElement>(null)
  const [paused, pause] = React.useState(false)
  const [drag, setDrag] = React.useState<PackClip>()
  const moving = React.useRef(false)
  const times = playbackTimes(action)
  const last = times.length - 1
  const clip = drag ?? saved
  const [start, end] = clip ?? [0, last]
  const preset = pack.defaultClips?.[action.id]
  const seconds = (ms: number) => (ms / 1000).toFixed(2) + ' s'
  function slider(first: boolean) {
    const name = copy(first ? 'packClipStart' : 'packClipEnd')
    const value = first ? start : end
    return h('input', {
        className: 'dsh-claude-pack-edge',
        type: 'range', min: 0, max: last, step: 1, value,
        'aria-label': name, 'aria-valuetext': seconds(times[value]),
        onPointerDown: (event: React.PointerEvent<HTMLInputElement>) => {
          event.currentTarget.setPointerCapture(event.pointerId)
          moving.current = true
        },
        onLostPointerCapture: () => {
          if (!moving.current) return
          moving.current = false
          if (drag) onChange(drag[0] === 0 && drag[1] === last ? undefined : drag)
          setDrag(undefined)
        },
        onChange: (event: React.ChangeEvent<HTMLInputElement>) => {
          const n = Number(event.target.value)
          const from = first ? Math.min(n, end - 1) : start
          const to = first ? end : Math.max(start + 1, n)
          if (moving.current) setDrag([from, to])
          else onChange(from === 0 && to === last ? undefined : [from, to])
        },
      })
  }
  return h('div', { className: 'dsh-claude-pack-trim' },
    h(Preview, { pack, action, clip, side: 216, cursor, paused }),
    h('div', null,
      h('strong', null, action.name, ' · ', seconds(times[end] - times[start])),
      h('span', { className: 'dsh-claude-pack-timeline' },
        h('span', { className: 'dsh-claude-pack-interval',
          style: { left: `${start * 100 / last}%`, width: `${(end - start) * 100 / last}%` } },
          h('span', { ref: cursor })),
        slider(true), slider(false)),
      h('small', null, seconds(times[start]), ' – ', seconds(times[end])),
      h('div', { className: 'dsh-claude-workshop-row' },
        h('button', { type: 'button', onClick: () => pause(!paused) }, copy(paused ? 'packPlay' : 'packPause')),
        preset && h('button', {
          type: 'button', disabled: start === preset[0] && end === preset[1],
          onClick: () => onChange(preset),
        }, copy('packDefaultClip')),
        h('button', { type: 'button', disabled: !clip, onClick: () => onChange() }, copy('packFullClip'))),
    ),
  )
}

const groups = [['idle', 'extra', 'input', 'sleeping', 'waking'],
  ['waiting', 'thinking', 'writing', 'compacting', 'notification', 'happy', 'error'],
  ['preparing', 'read', 'write', 'edit', 'terminal', 'search', 'web', 'tool'],
  ['typing', 'music', 'building', 'assisting', 'conducting'],
  ['poke-left', 'poke-right', 'tickle', 'drag', 'landing']] as const

interface EditorProps {
  pack: Pack
  options: PackOptions
  message: string
  change(edit: WorkshopEdit): void
  bind(routes: Record<string, string>): void
  onDraftDirtyChange?: (dirty: boolean) => void
  onPreviewOpenChange?: (open: boolean) => void
  flushDraftRef?: React.MutableRefObject<() => void>
  discardDraftRef?: React.MutableRefObject<() => void>
}

function Gallery({ children, close }: { children?: React.ReactNode; close(): void }) {
  const ref = React.useRef<HTMLDialogElement>(null)
  React.useEffect(() => {
    const dialog = ref.current!
    dialog.showModal()
    return () => dialog.close()
  }, [])
  return h('dialog', {
    ref, className: 'dsh-claude-workshop-dialog', 'aria-label': copy('packPreview'),
    onCancel: close, onClick: (e: React.MouseEvent) => { if (e.target === ref.current) close() },
  }, h('div', null, children))
}

export function PackEditor({ pack, options, change, message, bind, onDraftDirtyChange, onPreviewOpenChange, flushDraftRef, discardDraftRef }: EditorProps) {
  const [state, setState] = React.useState<PackState>('idle')
  const [search, query] = React.useState('')
  const [category, setCategory] = React.useState('')
  const [only, filter] = React.useState(false)
  const [paused, pause] = React.useState(false)
  const [page, setPage] = React.useState(0)
  const [{ capacity, side }, resize] = React.useState({ capacity: 6, side: 94 })
  const [preview, open] = React.useState('')
  const grid = React.useRef<HTMLDivElement>(null)
  const pools = React.useMemo(() => new Map(PACK_STATES.map(s => [s, poolFor(pack, options, s)])), [pack, options])
  const pool = pools.get(state)!
  const countFor = (s: PackState) => pools.get(s)!.actions.length
  const selected = pool.actions
  const picked = (id: string) => selected.includes(id)
  const playback = !selected.length ? copy('packNoExtra') :
    selected.length === 1 ? copy('packSingle') : copy('packRandom', { count: selected.length })
  const clip = (a: PackAction) => clipFor(pack, options, a)
  // Freeze this ordering while picking so the next click stays under the pointer.
  function orderFor(s: PackState) {
    const first = new Set([
      ...pools.get(s)!.actions,
      ...pack.defaults[s] ?? [],
      ...pack.actions.map(a => a.id),
    ])
    return new Map([...first].map((id, i) => [id, i]))
  }
  const [order, setOrder] = React.useState(() => orderFor('idle'))
  const categories = [...new Set(pack.actions.map(a => a.category).filter(Boolean))]
  const items = pack.actions.filter(a => (!only || picked(a.id)) && (!category || a.category === category) &&
    (a.name + ' ' + a.id).toLowerCase().includes(search.trim().toLowerCase()))
  items.sort((a, b) => order.get(a.id)! - order.get(b.id)!)
  const pages = Math.max(1, Math.ceil(items.length / capacity))
  const at = Math.min(page, pages - 1)
  const offset = at * capacity
  const enlarged = pack.actions.find(a => a.id === preview)
  const index = items.findIndex(a => a.id === preview)
  const send = (edit: SceneEdit) => change({ id: pack.id, rev: pack.rev, state, ...edit })
  React.useLayoutEffect(() => {
    const node = grid.current!
    // D40: only the available grid rectangle drives page size.
    return observeSize(node, ([entry]) => {
      const { width, height } = entry.contentRect
      if (!width || !height) return
      const cols = Math.max(1, Math.floor((width + 8) / 146))
      const rows = Math.min(Math.max(1, Math.floor((height + 8) / 136)), Math.max(1, Math.floor(30 / cols)))
      const side = Math.min(102, Math.max(72, Math.floor((height + 8) / rows) - 64))
      resize({ capacity: rows * cols, side })
    })
  }, [])
  React.useEffect(() => { if (grid.current) grid.current.scrollTop = 0 }, [at, search, category, state, only])
  const button = (text: string, run: () => void, disabled = false, pressed?: boolean) =>
    h('button', { type: 'button', onClick: run, disabled, 'aria-pressed': pressed }, text)
  const opt = (value: string, label: string) => h('option', { key: value, value }, label)
  function choose(s: PackState) {
    setState(s)
    setOrder(orderFor(s))
    setPage(0)
    open('')
  }
  function controls(action: PackAction, large = false) {
    const checked = picked(action.id)
    return h('div', { className: 'dsh-claude-workshop-choices' },
      h('label', { title: action.name },
        h('input', { type: 'checkbox', checked, 'aria-label': action.name,
          onChange: () => send({ op: 'select', action: action.id, checked: !checked }) }),
        h('span', null, large ? copy(checked ? 'packRemove' : 'packAdd') : action.name)))
  }
  function advance(step: number) {
    const next = index + step
    setPage(Math.floor(next / capacity))
    open(items[next].id)
  }
  const groupLabel = (i: number) => copy(`packGroup${i as 0 | 1 | 2 | 3 | 4}`)
  const stateName = (s: PackState) => copy(`packState_${s}`)
  const hint = (s: PackState) => copy(`packHint_${s}`)
  const keywords = Object.keys(options.routes).filter(key => options.routes[key] === pack.id).join(', ')
  const [draft, setDraft] = React.useState(keywords)
  React.useEffect(() => { setDraft(keywords) }, [keywords])
  const draftDirty = draft !== keywords
  React.useEffect(() => { onDraftDirtyChange?.(draftDirty) }, [draftDirty, onDraftDirtyChange])
  React.useEffect(() => { onPreviewOpenChange?.(preview !== '') }, [preview, onPreviewOpenChange])
  function route(text: string) {
    if (text === keywords) return
    const routes = Object.fromEntries(Object.entries(options.routes).filter(([, id]) => id !== pack.id))
    for (const part of text.split(/[,，]/)) {
      const key = part.trim().toLowerCase()
      if (key && key !== '__proto__') routes[key] = pack.id
    }
    bind(routes)
  }
  React.useEffect(() => {
    if (flushDraftRef) flushDraftRef.current = () => { route(draft) }
    if (discardDraftRef) discardDraftRef.current = () => { setDraft(keywords) }
  })
  return h('section', { className: 'dsh-claude-pack-settings dsh-claude-workshop', 'aria-label': copy('packWorkshop') },
    h('header', null,
      h('img', { width: 34, height: 34, src: assetUrl(pack, 'avatar'), alt: '' }),
      h('strong', null, pack.name),
      h('small', null, playback),
      h('span', { role: message === copy('packSaveError') ? 'alert' : 'status' }, message || copy('packFresh')),
    ),
    h('div', { className: 'dsh-claude-workshop-body' },
      h('nav', { 'aria-label': copy('packChoosing') },
        groups.map((states, i) => h('div', { key: i }, h('strong', null, groupLabel(i)),
          states.map(s => h('button', { type: 'button', key: s, title: hint(s),
            'aria-pressed': s === state, onClick: () => choose(s) }, stateName(s),
            h('span', { className: 'dsh-claude-workshop-count',
              title: copy('packPick', { count: countFor(s) }),
              'aria-label': copy('packPick', { count: countFor(s) }) }, countFor(s))))))),
      h('div', { className: 'dsh-claude-workshop-main' },
        h('div', { className: 'dsh-claude-workshop-row' },
          h('strong', null, stateName(state)),
          h('select', { value: state, title: hint(state), 'aria-label': copy('packChoosing'),
            onChange: (e: React.ChangeEvent<HTMLSelectElement>) => choose(e.target.value as PackState) },
            groups.map((states, i) => h('optgroup', { key: i, label: groupLabel(i) },
              states.map(s => h('option', { key: s, value: s, title: hint(s) },
                stateName(s) + ' · ' + copy('packPick', { count: countFor(s) })))))),
          button(copy('packReset'), () => send({ op: 'reset' })),
        ),
        h('small', { className: 'dsh-claude-workshop-hint' }, hint(state)),
        h('div', { className: 'dsh-claude-workshop-filters' },
          h('input', { type: 'search', value: search, placeholder: copy('packSearch'), 'aria-label': copy('packSearch'),
            onChange: (e: React.ChangeEvent<HTMLInputElement>) => { query(e.target.value); setPage(0) } }),
          h('select', { value: category, 'aria-label': copy('packAll'),
            onChange: (e: React.ChangeEvent<HTMLSelectElement>) => { setCategory(e.target.value); setPage(0) } },
            opt('', copy('packAll')), categories.map(c => opt(c, c)))),
        h('div', { className: 'dsh-claude-workshop-row' },
          button(copy('packAllActions') + ' ' + pack.count, () => { filter(false); query(''); setCategory(''); setPage(0) }, false, !only),
          button(copy('packSelected') + ' ' + selected.length, () => { filter(true); setPage(0) }, false, only),
          button(copy(paused ? 'packPlay' : 'packPause'), () => pause(!paused))),
        h('div', { ref: grid, className: 'dsh-claude-workshop-grid' },
          !items.length && h('small', null, copy('packNone')),
          items.slice(offset, offset + capacity).map(a => h('article', {
            key: a.id, 'data-selected': picked(a.id), 'aria-label': a.name,
          },
          h('button', { type: 'button', title: copy('packPreview') + ' · ' + a.name,
            'aria-label': copy('packPreview') + ' · ' + a.name,
            onClick: () => open(a.id) },
            h(Preview, { pack, action: a, clip: clip(a), side, paused: paused || !!preview }),
            clip(a) && h('small', null, copy('packTrimmed'))),
          controls(a)))),
        h('div', { className: 'dsh-claude-workshop-pager' },
          button(copy('packPrev'), () => setPage(at - 1), at === 0),
          h('span', null, at + 1, ' / ', pages),
          button(copy('packNext'), () => setPage(at + 1), at + 1 >= pages)),
        h('small', null, copy('packHint')),
        h('details', { className: 'dsh-claude-workshop-more' },
          h('summary', null, copy('packMore')),
          h('label', null, copy('packModels'), h('input', { type: 'text',
            value: draft, placeholder: pack.models.join(', '),
            onChange: (e: React.ChangeEvent<HTMLInputElement>) => setDraft(e.target.value),
            onBlur: (e: React.FocusEvent<HTMLInputElement>) => route(e.target.value) }))))),
    enlarged && h(Gallery, { close: () => open('') },
      h('div', { className: 'dsh-claude-workshop-row' },
        h('span', null, pack.name, ' · ', stateName(state)),
        button(copy('packExit'), () => open(''))),
      h(Trim, { key: enlarged.id, pack, action: enlarged, clip: clip(enlarged),
        onChange: (value?: PackClip) => send({ op: 'trim', action: enlarged.id, clip: value }) }),
      h('small', null, copy('packShared')),
      controls(enlarged, true),
      h('div', { className: 'dsh-claude-workshop-row' },
        button(copy('packPreviousAction'), () => advance(-1), index <= 0),
        h('span', { role: 'status' }, message),
        button(copy('packNextAction'), () => advance(1), index < 0 || index + 1 >= items.length))),
  )
}
