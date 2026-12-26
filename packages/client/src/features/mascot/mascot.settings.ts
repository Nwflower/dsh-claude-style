import * as React from 'react'
import { DEPLOY_ROOT, assetUrlUnder } from '@dsh-claude-style/contracts/routes'
import { CRAB_IDLE_SHEET_URL, DEEPY_IDLE_SHEET_URL, WHALE_GIRL_IDLE_SHEET_URL } from 'virtual:dsh-claude-style/mascot-preview'
import { MASCOT_BRAND, MASCOT_CRAB, MASCOT_DEEPY, MASCOT_OFF, MASCOT_WHALEGIRL } from '../../constants'
import { pageHidden, subscribePageHidden } from '../../core/page-visibility'
import { resolveMascot } from '../../core/prefs'
import { useMotionReduced } from '../../shared/page-state'
import { PREVIEW_CARD_CLASS, PREVIEW_PICKER_CLASS, activateOnCardKey } from '../../shared/preview-cards'
import { ClaudeStyleSwitch } from '../../shared/settings-switch'
import { copy } from './copy'
import { createMascotCanvas, decodeImage, watchMascotInk } from './mascot-canvas'
import type { CanvasSheetSpec, DecodedSheetImages } from './mascot-canvas'
import { PackSettings } from './pack-settings'
import { CRAB_FRAME_MS, CRAB_GUTTER, CRAB_SHEETS, DEEPY_FRAME_MS, DEEPY_GUTTER, DEEPY_SCALE, DEEPY_SHEETS, WHALE_GIRL_FRAME_MS, WHALE_GIRL_SHEETS } from './sheets'
import type { CopyKey } from './copy'
import type { SettingsControlsOf, SettingsRowView } from '../../core/feature'
import type manifest from './mascot.manifest'

/**
 * The mascot settings row controls (D76): an on/off switch in the row header
 * and three character preview cards below it while enabled. Following the
 * theme marks the active brand's character as "following theme"; picking any
 * character pins it and offers a button to follow the theme again, matching
 * the colour cards (features/settings/palette-cards.ts).
 */

export const controls: SettingsControlsOf<typeof manifest> = {
  'mascot-toggle': MascotToggle,
  'mascot-picker': MascotPicker,
}

type CharacterId = typeof MASCOT_CRAB | typeof MASCOT_DEEPY | typeof MASCOT_WHALEGIRL

interface CharacterSpec {
  readonly id: CharacterId
  readonly labelKey: CopyKey
  readonly sheet: CanvasSheetSpec
  readonly frameMs: number
  readonly gutter: number
  readonly sourceScale: number
  readonly pixelated: boolean
  readonly hasInk: boolean
  /** CSS pixels per logical cell in the card preview. */
  readonly cellPx: number
}

const CHARACTERS: readonly CharacterSpec[] = [
  { id: MASCOT_CRAB, labelKey: 'mascotCrab', sheet: CRAB_SHEETS.idle, frameMs: CRAB_FRAME_MS, gutter: CRAB_GUTTER, sourceScale: 1, pixelated: true, hasInk: true, cellPx: 2 },
  { id: MASCOT_DEEPY, labelKey: 'mascotDeepy', sheet: DEEPY_SHEETS.idle, frameMs: DEEPY_FRAME_MS, gutter: DEEPY_GUTTER, sourceScale: DEEPY_SCALE, pixelated: false, hasInk: false, cellPx: 2 },
  { id: MASCOT_WHALEGIRL, labelKey: 'mascotWhaleGirl', sheet: WHALE_GIRL_SHEETS.idle, frameMs: WHALE_GIRL_FRAME_MS, gutter: 0, sourceScale: 1, pixelated: true, hasInk: false, cellPx: 1 },
]

function loadPreviewImages(id: CharacterId): Promise<DecodedSheetImages> {
  if (id === MASCOT_CRAB) {
    return Promise.all([decodeImage(CRAB_IDLE_SHEET_URL.body), decodeImage(CRAB_IDLE_SHEET_URL.ink)])
      .then(([body, ink]) => ({ body, ink }))
  }
  const address = id === MASCOT_DEEPY ? DEEPY_IDLE_SHEET_URL : WHALE_GIRL_IDLE_SHEET_URL
  return decodeImage(assetUrlUnder(address, DEPLOY_ROOT)).then(body => ({ body }))
}

function MascotSpritePreview(props: { spec: CharacterSpec, reduced: boolean }) {
  const { spec, reduced } = props
  const stageRef = React.useRef<HTMLSpanElement | null>(null)
  const canvasRef = React.useRef<HTMLCanvasElement | null>(null)
  const reducedRef = React.useRef(reduced)
  reducedRef.current = reduced
  const playbackRef = React.useRef<(() => void) | null>(null)

  React.useEffect(() => {
    const canvas = canvasRef.current
    if (canvas === null) return
    const surface = createMascotCanvas(canvas, {
      frameMs: spec.frameMs,
      gutter: spec.gutter,
      sourceScale: spec.sourceScale,
      pixelated: spec.pixelated,
    })
    let alive = true
    let hidden = pageHidden()
    let visible = true
    let decoded: DecodedSheetImages | null = null
    let animation: ReturnType<typeof surface.paint> = null
    const syncPlayback = () => {
      if (animation === null) return
      if (hidden || !visible) animation.pause()
      else animation.play()
    }
    const applyMode = () => {
      if (decoded === null) return
      animation?.cancel()
      animation = surface.paint(spec.sheet, decoded, 'loop', { still: reducedRef.current, paused: hidden || !visible })
    }
    playbackRef.current = applyMode
    const stopVisibility = subscribePageHidden(nextHidden => {
      hidden = nextHidden
      syncPlayback()
    })
    const stopInk = spec.hasInk ? watchMascotInk(() => surface.refreshInk()) : null
    const stage = stageRef.current
    let observer: IntersectionObserver | null = null
    if (stage !== null && typeof IntersectionObserver === 'function') {
      observer = new IntersectionObserver(entries => {
        const entry = entries[entries.length - 1]
        if (entry === undefined) return
        visible = entry.isIntersecting
        syncPlayback()
      })
      observer.observe(stage)
    }
    void loadPreviewImages(spec.id).then(images => {
      if (!alive) return
      decoded = images
      applyMode()
    }, error => {
      if (!alive) return
      console.warn(`[dsh-claude-style] mascot preview "${spec.id}" did not load.`, error)
    })
    return () => {
      alive = false
      playbackRef.current = null
      stopVisibility()
      stopInk?.()
      observer?.disconnect()
      animation?.cancel()
      surface.clear()
    }
  }, [spec])

  React.useEffect(() => {
    playbackRef.current?.()
  }, [reduced])

  const windowStyle = {
    width: `${spec.sheet.box[2] * spec.cellPx}px`,
    height: `${spec.sheet.box[3] * spec.cellPx}px`,
  } as React.CSSProperties

  return React.createElement(
    'span',
    { ref: stageRef, className: 'dsh-claude-mascot-card-stage', 'data-mascot': spec.id, 'aria-hidden': 'true' },
    React.createElement(
      'span',
      { className: 'dsh-claude-mascot-card-window', style: windowStyle },
      React.createElement('canvas', { ref: canvasRef, className: 'dsh-claude-mascot-card-strip', 'data-mascot': spec.id }),
    ),
  )
}

function MascotToggle(props: SettingsRowView) {
  const on = props.prefs.mascot !== MASCOT_OFF
  return React.createElement(ClaudeStyleSwitch, {
    on,
    disabled: props.disabled,
    label: copy('mascotTitle'),
    onPick(next: boolean) {
      props.write({ mascot: next ? MASCOT_BRAND : MASCOT_OFF })
    },
  })
}

function MascotPicker(props: SettingsRowView) {
  const { prefs, write, disabled } = props
  const reduced = useMotionReduced()

  if (prefs.mascot === MASCOT_OFF) return null

  const following = prefs.mascot === MASCOT_BRAND
  const active = resolveMascot(prefs)
  const pick = (id: CharacterId) => { if (!disabled) write({ mascot: id }) }
  const follow = () => { if (!disabled) write({ mascot: MASCOT_BRAND }) }

  return React.createElement(
    React.Fragment,
    null,
    React.createElement(
      'div',
      { className: `${PREVIEW_PICKER_CLASS} dsh-claude-mascot-cards`, role: 'group', 'aria-label': copy('mascotTitle') },
    CHARACTERS.map(spec => {
      const selected = spec.id === active
      const label = copy(spec.labelKey)
      return React.createElement(
        'div',
        {
          key: spec.id,
          className: `${PREVIEW_CARD_CLASS} dsh-claude-mascot-card`,
          role: 'button',
          tabIndex: disabled ? -1 : 0,
          'data-mascot': spec.id,
          'data-active': selected ? '' : undefined,
          'aria-pressed': selected ? 'true' : 'false',
          'aria-disabled': disabled ? 'true' : undefined,
          'aria-label': label,
          onClick: () => { if (!selected) pick(spec.id) },
          onKeyDown: (event: React.KeyboardEvent<HTMLDivElement>) => activateOnCardKey(event, () => { if (!selected) pick(spec.id) }),
        },
        React.createElement(MascotSpritePreview, { spec, reduced }),
        React.createElement('span', { className: 'dsh-claude-settings-card-label' }, label),
        React.createElement(
          'span',
          { className: 'dsh-claude-preview-card-actions' },
          selected && following
            ? React.createElement('span', { className: 'dsh-claude-preview-card-tag', 'data-state': 'following' }, copy('mascotFollowingTheme'))
            : null,
          selected && !following
            ? React.createElement('button', {
              type: 'button',
              className: 'dsh-claude-preview-card-action',
              'data-action': 'follow-theme',
              disabled,
              onClick(event: React.MouseEvent<HTMLButtonElement>) {
                event.stopPropagation()
                follow()
              },
            }, copy('mascotFollowTheme'))
            : null,
        ),
      )
    }),
    ),
    React.createElement(PackSettings, props),
  )
}
