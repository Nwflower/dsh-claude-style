import { BRAND_ATTR, CUSTOM_PALETTE_ATTR, QUIET_ATTR } from '../../constants'
import { motionReduced, subscribePrefs } from '../../core/prefs'
import { pageHidden, subscribePageHidden } from '../../core/page-visibility'
import { requestFrame } from '@dsh-claude-style/engine/frame'
import type { EffortTier } from './ladder'

const DARK_THEME_ATTR = 'data-ds-dark-theme'
const TIER_FX_CLEAR_MS = 920

export type EffortBrandKind = 'claude' | 'deepseek' | 'custom'

export interface EffortBrandTheme {
  brand: EffortBrandKind
  theme: 'dark' | 'light'
}

/** Resolve active skin brand (`claude` | `deepseek` | `custom`) and appearance (`dark` | `light`). */
export function resolveEffortBrandTheme(): EffortBrandTheme {
  const theme = document.body.hasAttribute(DARK_THEME_ATTR) ? 'dark' : 'light'
  if (document.body.hasAttribute(CUSTOM_PALETTE_ATTR)) {
    return { brand: 'custom', theme }
  }
  const attr = document.body.getAttribute(BRAND_ATTR)
  return { brand: attr === 'deepseek' ? 'deepseek' : 'claude', theme }
}

const SPARK_ANGLES_DEG = [-145, -108, -72, -35, 35, 72, 108, 145] as const

const TIER_FX_CSS = `
:host {
  position: absolute;
  inset: 0;
  pointer-events: none;
  overflow: visible;
  --bx: 50%;
  --fx-low: #d97757;
  --fx-mid: #f5a962;
  --fx-high: #ffcf8c;
  --fx-rest: #8f8a88;
  --fx-apex: var(--dsh-claude-apex, #8b7ad0);
  --fx-apex-core: var(--dsh-claude-apex-flash, #ffd8a8);
}
:host([data-brand="claude"]) {
  --fx-low: #d97757;
  --fx-mid: #ee8f50;
  --fx-high: #ffb36b;
}
:host([data-brand="claude"][data-theme="dark"]) {
  --fx-low: #e68868;
  --fx-mid: #f5a962;
  --fx-high: #ffd8a8;
}
:host([data-brand="deepseek"]) {
  --fx-low: #4d6bfe;
  --fx-mid: #28a6ff;
  --fx-high: #7c5cff;
}
:host([data-brand="deepseek"][data-theme="dark"]) {
  --fx-low: #6d88ff;
  --fx-mid: #38bdf8;
  --fx-high: #a78bfa;
}
:host([data-brand="custom"]) {
  --fx-low: var(--dsh-claude-effort-low, var(--dsw-alias-brand-primary, #d97757));
  --fx-mid: var(--dsh-claude-effort-high, var(--dsw-alias-brand-primary, #d97757));
  --fx-high: var(--dsh-claude-apex-flash, #ffd8a8);
}
.stage {
  position: absolute;
  inset: 0;
  pointer-events: none;
  overflow: visible;
}
.groove {
  position: absolute;
  left: 0;
  right: 0;
  top: 50%;
  height: 26px;
  margin-top: -13px;
  border-radius: 8px;
  overflow: hidden;
}
.beam {
  position: absolute;
  top: -15%;
  left: -40%;
  width: 58%;
  height: 130%;
  opacity: 0;
  transform: translate3d(-25%, 0, 0) skewX(-18deg);
  will-change: transform, opacity;
}
.beam2 {
  position: absolute;
  top: -15%;
  left: -40%;
  width: 44%;
  height: 130%;
  opacity: 0;
  transform: translate3d(-30%, 0, 0) skewX(-18deg);
  will-change: transform, opacity;
}
.wash {
  position: absolute;
  inset: 0;
  opacity: 0;
  will-change: opacity;
}
.halo,
.halo2 {
  position: absolute;
  left: var(--bx);
  top: 50%;
  width: 30px;
  height: 30px;
  margin-left: -15px;
  margin-top: -15px;
  border-radius: 50%;
  box-sizing: border-box;
  opacity: 0;
  transform: scale(0.35);
  will-change: transform, opacity;
}
.spark {
  position: absolute;
  left: var(--bx);
  top: 50%;
  width: 4px;
  height: 4px;
  margin-left: -2px;
  margin-top: -2px;
  border-radius: 1px;
  background: var(--fx-mid);
  box-shadow: 0 0 6px var(--fx-low);
  opacity: 0;
  transform: translate3d(0, 0, 0) scale(0.3);
  will-change: transform, opacity;
}

/* REST: calm inward settle ring */
.stage[data-play="rest"] .halo {
  border: 2px solid color-mix(in srgb, var(--fx-rest) 68%, transparent);
  animation: fx-rest-in 420ms cubic-bezier(0.22, 1, 0.36, 1) forwards;
}
.stage[data-play="rest"] .wash {
  background: color-mix(in srgb, var(--fx-rest) 18%, transparent);
  animation: fx-flash 360ms ease-out forwards;
}

/* SPARK: brisk luminous beam + single ring + 4 corner sparks */
.stage[data-play="spark"] .beam {
  background: linear-gradient(90deg, transparent 0%, color-mix(in srgb, var(--fx-low) 60%, #ffffff) 50%, transparent 100%);
  animation: fx-beam 480ms cubic-bezier(0.2, 0.9, 0.3, 1) forwards;
}
.stage[data-play="spark"] .halo {
  border: 2px solid var(--fx-low);
  box-shadow: 0 0 10px color-mix(in srgb, var(--fx-low) 55%, transparent);
  animation: fx-ring-sm 520ms cubic-bezier(0.16, 1, 0.3, 1) forwards;
}
.stage[data-play="spark"] .spark[data-group="a"] {
  background: var(--fx-low);
  animation: fx-spark 440ms cubic-bezier(0.16, 1, 0.3, 1) forwards;
}

/* PULSE: warm glow wave + dual staggered rings + 6 radial sparks */
.stage[data-play="pulse"] .wash {
  background: linear-gradient(90deg, color-mix(in srgb, var(--fx-low) 36%, transparent), color-mix(in srgb, var(--fx-mid) 48%, transparent));
  animation: fx-flash 620ms ease-out forwards;
}
.stage[data-play="pulse"] .beam {
  background: linear-gradient(90deg, transparent 0%, color-mix(in srgb, var(--fx-mid) 70%, #ffffff) 50%, transparent 100%);
  animation: fx-beam 600ms cubic-bezier(0.2, 0.9, 0.3, 1) forwards;
}
.stage[data-play="pulse"] .halo {
  border: 2.5px solid var(--fx-mid);
  box-shadow: 0 0 12px color-mix(in srgb, var(--fx-low) 65%, transparent);
  animation: fx-ring-md 620ms cubic-bezier(0.16, 1, 0.3, 1) forwards;
}
.stage[data-play="pulse"] .halo2 {
  border: 2px solid var(--fx-low);
  animation: fx-ring-lg 680ms cubic-bezier(0.16, 1, 0.3, 1) 70ms forwards;
}
.stage[data-play="pulse"] .spark[data-group="a"],
.stage[data-play="pulse"] .spark[data-group="b"] {
  background: var(--fx-mid);
  animation: fx-spark 540ms cubic-bezier(0.16, 1, 0.3, 1) 20ms forwards;
}

/* SURGE: plasma double-beam sweep + radiant ring + 8 high-energy sparks */
.stage[data-play="surge"] .wash {
  background: linear-gradient(90deg, color-mix(in srgb, var(--fx-low) 46%, transparent), color-mix(in srgb, var(--fx-high) 62%, transparent));
  animation: fx-flash 720ms ease-out forwards;
}
.stage[data-play="surge"] .beam {
  background: linear-gradient(90deg, transparent 0%, color-mix(in srgb, var(--fx-high) 85%, #ffffff) 50%, transparent 100%);
  animation: fx-beam 560ms cubic-bezier(0.16, 1, 0.3, 1) forwards;
}
.stage[data-play="surge"] .beam2 {
  background: linear-gradient(90deg, transparent 0%, color-mix(in srgb, var(--fx-mid) 78%, transparent) 50%, transparent 100%);
  animation: fx-beam 640ms cubic-bezier(0.16, 1, 0.3, 1) 90ms forwards;
}
.stage[data-play="surge"] .halo {
  border: 2.5px solid var(--fx-high);
  box-shadow: 0 0 16px var(--fx-mid);
  animation: fx-ring-lg 660ms cubic-bezier(0.16, 1, 0.3, 1) forwards;
}
.stage[data-play="surge"] .halo2 {
  border: 2px solid var(--fx-mid);
  animation: fx-ring-lg 740ms cubic-bezier(0.16, 1, 0.3, 1) 80ms forwards;
}
.stage[data-play="surge"] .spark {
  background: var(--fx-high);
  box-shadow: 0 0 8px var(--fx-mid);
  animation: fx-spark 600ms cubic-bezier(0.16, 1, 0.3, 1) forwards;
}

/* APEX: top-rung dual radiant ring + crown sparks (slider-local, pairs with dot matrix) */
.stage[data-play="apex"] .halo {
  border: 2.5px solid var(--fx-apex);
  box-shadow: 0 0 18px color-mix(in srgb, var(--fx-apex) 78%, transparent), 0 0 6px var(--fx-apex-core);
  animation: fx-ring-lg 700ms cubic-bezier(0.16, 1, 0.3, 1) forwards;
}
.stage[data-play="apex"] .halo2 {
  border: 2px solid var(--fx-apex-core);
  box-shadow: 0 0 12px color-mix(in srgb, var(--fx-apex) 52%, transparent);
  animation: fx-ring-lg 780ms cubic-bezier(0.16, 1, 0.3, 1) 85ms forwards;
}
.stage[data-play="apex"] .spark {
  background: var(--fx-apex-core);
  box-shadow: 0 0 9px var(--fx-apex);
  animation: fx-spark 640ms cubic-bezier(0.16, 1, 0.3, 1) forwards;
}

@keyframes fx-rest-in {
  0% { opacity: 0.72; transform: scale(1.65); }
  100% { opacity: 0; transform: scale(0.45); }
}
@keyframes fx-flash {
  0% { opacity: 0; }
  18% { opacity: 0.85; }
  100% { opacity: 0; }
}
@keyframes fx-beam {
  0% { opacity: 0; transform: translate3d(-25%, 0, 0) skewX(-18deg); }
  22% { opacity: 0.95; }
  100% { opacity: 0; transform: translate3d(280%, 0, 0) skewX(-18deg); }
}
@keyframes fx-ring-sm {
  0% { opacity: 0.95; transform: scale(0.45); }
  100% { opacity: 0; transform: scale(1.9); }
}
@keyframes fx-ring-md {
  0% { opacity: 0.98; transform: scale(0.42); }
  100% { opacity: 0; transform: scale(2.35); }
}
@keyframes fx-ring-lg {
  0% { opacity: 1; transform: scale(0.4); }
  100% { opacity: 0; transform: scale(2.9); }
}
@keyframes fx-spark {
  0% { opacity: 0; transform: translate3d(0, 0, 0) scale(0.5); }
  20% { opacity: 1; transform: translate3d(calc(var(--dx) * 0.35), calc(var(--dy) * 0.35), 0) scale(1.3); }
  100% { opacity: 0; transform: translate3d(var(--dx), var(--dy), 0) scale(0.25); }
}
`

/**
 * Isolated per-tier slider FX overlay inside its own ShadowRoot, placed above the
 * knob so bursts and glows remain visible at every stop (including the left edge)
 * while triggering zero document.body MutationObserver notifications.
 */
export function createEffortTierFx() {
  const host = document.createElement('div')
  host.className = 'dsh-claude-effort-fx'
  host.setAttribute(QUIET_ATTR, '')
  host.setAttribute('aria-hidden', 'true')

  const shadow = host.attachShadow({ mode: 'open' })
  const style = document.createElement('style')
  style.textContent = TIER_FX_CSS
  shadow.appendChild(style)

  const stage = document.createElement('div')
  stage.className = 'stage'

  const groove = document.createElement('div')
  groove.className = 'groove'
  const wash = document.createElement('div')
  wash.className = 'wash'
  const beam = document.createElement('div')
  beam.className = 'beam'
  const beam2 = document.createElement('div')
  beam2.className = 'beam2'
  groove.appendChild(wash)
  groove.appendChild(beam)
  groove.appendChild(beam2)
  stage.appendChild(groove)

  const halo = document.createElement('div')
  halo.className = 'halo'
  const halo2 = document.createElement('div')
  halo2.className = 'halo2'
  stage.appendChild(halo)
  stage.appendChild(halo2)

  SPARK_ANGLES_DEG.forEach((deg, idx) => {
    const spark = document.createElement('span')
    spark.className = 'spark'
    spark.setAttribute('data-group', idx < 4 ? 'a' : idx < 6 ? 'b' : 'c')
    const rad = (deg * Math.PI) / 180
    const dist = 24 + (idx % 3) * 10
    spark.style.setProperty('--dx', `${Math.round(Math.cos(rad) * dist)}px`)
    spark.style.setProperty('--dy', `${Math.round(Math.sin(rad) * dist)}px`)
    stage.appendChild(spark)
  })

  shadow.appendChild(stage)

  let clearTimer = 0
  let cancelStartFrame: (() => void) | null = null

  function clear() {
    if (cancelStartFrame !== null) {
      cancelStartFrame()
      cancelStartFrame = null
    }
    if (clearTimer !== 0) {
      clearTimeout(clearTimer)
      clearTimer = 0
    }
    stage.removeAttribute('data-play')
  }

  function play(tier: EffortTier, centerX: number) {
    clear()
    if (motionReduced() || pageHidden()) return
    const resolved = resolveEffortBrandTheme()
    host.setAttribute('data-brand', resolved.brand)
    host.setAttribute('data-theme', resolved.theme)
    host.style.setProperty('--bx', `${Math.round(centerX)}px`)

    cancelStartFrame = requestFrame({
      write() {
        cancelStartFrame = null
        if (motionReduced() || pageHidden()) return
        stage.setAttribute('data-play', tier)
      },
    })

    clearTimer = setTimeout(() => {
      clearTimer = 0
      stage.removeAttribute('data-play')
    }, TIER_FX_CLEAR_MS)
  }

  const stopPrefs = subscribePrefs(() => {
    if (motionReduced()) clear()
  })
  const stopVisibility = subscribePageHidden((hidden) => {
    if (hidden) clear()
  })

  return {
    el: host,
    play,
    clear,
    dispose() {
      clear()
      stopPrefs()
      stopVisibility()
    },
  }
}
