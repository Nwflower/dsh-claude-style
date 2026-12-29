import { DARK_THEME_ATTRIBUTE } from '@dsh-claude-style/contracts/dom'
import { observeSize, subscribeMutations } from '@dsh-claude-style/engine/bus'
import { buildElement } from '@dsh-claude-style/engine/dom'
import { requestFrame } from '@dsh-claude-style/engine/frame'
import { findHeroRoot } from '@dsh-claude-style/engine/host'
import type { FrameTask } from '@dsh-claude-style/engine/frame'
import { BRAND_ATTR, HOME_LAYOUT_OFF, PALETTE_ATTR, PALETTE_CARD_ATTR, TYPEFACE_ATTR } from '../../constants'
import { motionReduced, readPrefs } from '../../core/prefs'
import { pageHidden, subscribePageHidden } from '../../core/page-visibility'
import { inPageBox, inPagePixels } from '../../shared/page-zoom'
import { createGlyphField, readColour } from './ripple-field'
import type { FieldPalette, GlyphField, Rgb } from './ripple-field'
import { RIPPLE } from './ripple-params'
import { createWaveField } from './ripple-wave'
import type { WaveField } from './ripple-wave'
import { installHeroFrameSlot } from './hero-frame-slot'
import type { HostContext } from '@dsh-claude-style/engine/host'
import type { FeatureUi } from '../../core/feature'
import type manifest from './home-ripple.manifest'

/** The hero page's root while the field is mounted in it; the stylesheet gives the root a stacking context of its own. */
const RIPPLE_ATTR = 'data-dsh-claude-ripple'
/** The theme tokens the canvas is drawn with (theme/tokens.json). */
const INK_TOKEN = '--dsh-claude-ripple-ink'
const WAVE_TOKEN = '--dsh-claude-ripple-wave'
const FONT_TOKEN = '--dsh-claude-font-code'
/** The consecutive unreadable-colour rounds the feature rides out before it retires (D12). */
const FAILED_ROUNDS_TO_RETIRE = 5

/** The field on one hero root: the canvas, the grid it is sized for, and the two layers that fill it. */
interface Mounted {
  root: HTMLElement
  canvas: HTMLCanvasElement
  width: number
  height: number
  dpr: number
  waves: WaveField
  field: GlyphField
  /** What the page's tokens resolve to, or null until it has applied them. */
  palette: FieldPalette | null
  /** Whether theme, brand, typeface or layout changed since `palette` was last resolved. */
  paletteDirty: boolean
  stopPresses: () => void
  stopFrames: () => void
  stopSize: () => void
  stopVisibility: () => void
  stopTheme: () => void
  wake: () => void
  /** The pending idle wake-up, or 0. */
  timer: number
}

/**
 * A token's colour as channels, or null while the page has not applied the
 * token yet: the tokens stand behind the palette attribute, which is written
 * once the preferences have been read, so a page that opens on the home screen
 * mounts the field before its colours exist. A value the canvas cannot paint is
 * a mistake in the token table (D12).
 */
function colour(style: CSSStyleDeclaration, token: string): Rgb | null {
  const value = style.getPropertyValue(token).trim()
  if (value === '') return null
  const channels = readColour(value)
  if (channels === null) throw new Error(`home-ripple: ${token} is "${value}", not an opaque colour`)
  return channels
}

/**
 * The new-conversation page's background: a field of digits and letters, set
 * in the code face, that redraws a couple of times a second under a drifting
 * cloud and shows only where the cloud is thin. A press on the page starts
 * waves from it that reveal the characters they pass, blue at the front and
 * grey behind.
 *
 * The canvas is a child of the hero root, under the page's own content, and
 * never takes a press. It is mounted while the hero root exists and handed back
 * the moment it does not; the host's markup is not touched. While nothing
 * moves, the next draw is waited for on a timer set to the next change of
 * characters; frames run only while a wave or its afterglow is on the canvas.
 * The colours are read when a frame draws, and the size when the root resizes.
 */
export function install(ctx: HostContext, ui: FeatureUi<typeof manifest>) {
  let mounted: Mounted | null = null
  let frameSlotDeclared = false
  let slotHeroRoot: HTMLElement | null = null

  function readPalette(canvas: HTMLCanvasElement): FieldPalette | null {
    const style = getComputedStyle(canvas)
    const ink = colour(style, INK_TOKEN)
    const wave = colour(style, WAVE_TOKEN)
    if (ink === null || wave === null) return null
    return {
      ink,
      wave,
      dark: document.body.hasAttribute(DARK_THEME_ATTRIBUTE),
      fontFamily: style.getPropertyValue(FONT_TOKEN).trim(),
    }
  }

  /** Size the canvas to the root, and build the grid and the two layers for that size. */
  function layout(current: Mounted) {
    const width = current.root.clientWidth
    const height = current.root.clientHeight
    const dpr = Math.min(window.devicePixelRatio || 1, 2)
    if (width === current.width && height === current.height && dpr === current.dpr) return
    const columns = Math.ceil(width / RIPPLE.cellWidth)
    const rows = Math.ceil(height / RIPPLE.cellHeight)
    current.width = width
    current.height = height
    current.dpr = dpr
    // The canvas covers whole cells, so the last column and row may reach past the root's edge.
    current.canvas.width = Math.round(columns * RIPPLE.cellWidth * dpr)
    current.canvas.height = Math.round(rows * RIPPLE.cellHeight * dpr)
    current.canvas.style.width = `${columns * RIPPLE.cellWidth}px`
    current.canvas.style.height = `${rows * RIPPLE.cellHeight}px`
    current.waves = createWaveField(columns, rows)
    current.field.resize(columns, rows, current.waves)
    current.paletteDirty = true
  }

  function mount(root: HTMLElement) {
    const canvas = buildElement('canvas', 'dsh-claude-ripple-canvas')
    root.appendChild(canvas)
    root.setAttribute(RIPPLE_ATTR, '')
    const waves = createWaveField(0, 0)
    const current: Mounted = {
      root,
      canvas,
      width: -1,
      height: -1,
      dpr: 0,
      waves,
      field: createGlyphField(canvas, 0, 0, waves),
      palette: null,
      paletteDirty: true,
      stopPresses: () => {},
      stopFrames: () => {},
      stopSize: () => {},
      stopVisibility: () => {},
      stopTheme: () => {},
      wake: () => {},
      timer: 0,
    }
    let previous = performance.now()
    let frameWanted = false
    /** The consecutive rounds whose colour read failed; a readable read clears it. */
    let failedRounds = 0

    /** Ask for a frame now; a pending timer is dropped, since the frame decides the next wake-up. */
    function wake() {
      window.clearTimeout(current.timer)
      current.timer = 0
      // A page off screen runs no frame: coming back to it asks again.
      if (pageHidden() || frameWanted) return
      frameWanted = true
      current.stopFrames = requestFrame(task)
    }
    current.wake = wake

    /** Wait on a timer for the next change of characters. */
    function sleep(now: number) {
      if (pageHidden() || motionReduced()) return
      const period = 1000 / RIPPLE.changeRate
      current.timer = window.setTimeout(wake, period - (now % period) + 1)
    }

    const task: FrameTask = {
      write(now) {
        frameWanted = false
        const still = motionReduced()
        current.waves.advance(still ? 0 : (now - previous) / 1000)
        previous = now
        if (current.canvas.width > 0 && current.field.needsDraw(now, still)) {
          // Cache the resolved palette across animation frames so 120Hz waves
          // avoid calling getComputedStyle every frame; re-read only while
          // unresolved or after theme/copy/layout invalidation (D12, D40).
          if (current.paletteDirty || current.palette === null) {
            try {
              current.palette = readPalette(canvas)
              current.paletteDirty = current.palette === null
              failedRounds = 0
            } catch (error) {
              failedRounds += 1
              reportError(error)
              if (failedRounds >= FAILED_ROUNDS_TO_RETIRE) {
                ui.retire('homeRipple')
                return
              }
            }
          }
          if (current.palette !== null) current.field.draw(now, current.palette, still)
        }
        if (current.field.busy() && !still) wake()
        else sleep(now)
      },
    }

    function onPress(event: PointerEvent) {
      if (event.button !== 0 || motionReduced()) return
      // The press arrives in the window's pixels and the cells are the page's:
      // the offset is divided by the page's scale before it is counted in them.
      const box = inPageBox(canvas.getBoundingClientRect())
      const column = Math.floor((inPagePixels(event.clientX) - box.left) / RIPPLE.cellWidth)
      const row = Math.floor((inPagePixels(event.clientY) - box.top) / RIPPLE.cellHeight)
      previous = performance.now()
      current.waves.disturb(column, row)
      wake()
    }
    root.addEventListener('pointerdown', onPress, { passive: true })
    current.stopPresses = () => { root.removeEventListener('pointerdown', onPress) }
    // The size callback hears the root's size once on subscribing, which builds the first grid.
    current.stopSize = observeSize(root, () => {
      layout(current)
      wake()
    })
    // A page off screen holds both clocks: the frames and the character clock are
    // work for a window nobody sees, and what they queued is what the return has
    // to catch up on. Coming back starts from now, so the field redraws at its own
    // pace rather than replaying the absence.
    current.stopVisibility = subscribePageHidden((hidden) => {
      if (!hidden) {
        previous = performance.now()
        wake()
        return
      }
      window.clearTimeout(current.timer)
      current.timer = 0
      // A cancelled frame never reaches `write`, which is the only other place
      // this flag comes down: left standing, it would hold every later wake-up.
      frameWanted = false
      current.stopFrames()
    })
    current.stopTheme = subscribeMutations(document.body, {
      attributes: true,
      attributeFilter: [DARK_THEME_ATTRIBUTE, PALETTE_ATTR, PALETTE_CARD_ATTR, BRAND_ATTR, TYPEFACE_ATTR],
    }, () => {
      current.paletteDirty = true
      current.field.invalidate()
      wake()
    })
    return current
  }

  function unmount() {
    if (mounted === null) return
    window.clearTimeout(mounted.timer)
    mounted.stopFrames()
    mounted.stopSize()
    mounted.stopPresses()
    mounted.stopVisibility()
    mounted.stopTheme()
    mounted.field.dispose()
    mounted.canvas.width = 0
    mounted.canvas.height = 0
    mounted.canvas.remove()
    mounted.root.removeAttribute(RIPPLE_ATTR)
    mounted = null
  }

  /**
   * Each pass follows the hero root: mount on it, move with it, leave when the
   * page does. The field belongs to the skin's home, so a home layout turned off
   * leaves the host's page without it.
   */
  function sync() {
    const candidate = frameSlotDeclared ? slotHeroRoot : findHeroRoot()
    const root = readPrefs().homeLayout === HOME_LAYOUT_OFF ? null : candidate
    if (mounted !== null && (mounted.root !== root || !mounted.canvas.isConnected)) unmount()
    if (mounted === null && root !== null) mounted = mount(root)
  }

  const stopFrameSlot = installHeroFrameSlot(ctx, {
    onDeclaredChange(declared) {
      frameSlotDeclared = declared
      sync()
    },
    onHeroRootChange(root) {
      slotHeroRoot = root
      sync()
    },
  })

  ui.homeRipple = {
    sync,
    onCopyChange() {
      if (mounted === null) return
      mounted.paletteDirty = true
      mounted.field.invalidate()
      mounted.wake()
    },
    skipOnContentOnly: true,
  }

  return () => {
    stopFrameSlot()
    unmount()
    delete ui.homeRipple
  }
}
