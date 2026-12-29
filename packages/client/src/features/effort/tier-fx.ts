import { QUIET_ATTR } from '../../constants'
import { motionReduced, subscribePrefs } from '../../core/prefs'
import { pageHidden, subscribePageHidden } from '../../core/page-visibility'
import { requestFrame } from '@dsh-claude-style/engine/frame'
import { motionMs } from '../../shared/motion'
import type { EffortTier } from './ladder'

const TIER_FX_CLEAR_MS = motionMs('--dsh-claude-duration-clear')

const SPARK_ANGLES_DEG = [-145, -108, -72, -35, 35, 72, 108, 145] as const

const TIER_FX_CSS = `
:host {
  position: absolute;
  inset: 0;
  pointer-events: none;
  overflow: visible;
  --bx: 50%;
  --fx-low: var(--dsh-claude-effort-low, currentColor);
  --fx-mid: var(--dsh-claude-effort-high, currentColor);
  --fx-high: var(--dsh-claude-apex-flash, currentColor);
  --fx-rest: currentColor;
  --fx-apex: var(--dsh-claude-apex, currentColor);
  --fx-apex-core: var(--dsh-claude-apex-flash, currentColor);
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
}
.beam2 {
  position: absolute;
  top: -15%;
  left: -40%;
  width: 44%;
  height: 130%;
  opacity: 0;
  transform: translate3d(-30%, 0, 0) skewX(-18deg);
}
.wash {
  position: absolute;
  inset: 0;
  opacity: 0;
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
  corner-shape: round;
  box-sizing: border-box;
  opacity: 0;
  transform: scale(0.35);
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
}
/* Promote FX layers only while a tier burst plays so idle/closed popovers hold zero GPU layers. */
.stage[data-play] .beam,
.stage[data-play] .beam2,
.stage[data-play] .halo,
.stage[data-play] .halo2,
.stage[data-play] .spark {
  will-change: transform, opacity;
}
.stage[data-play] .wash {
  will-change: opacity;
}

/* REST: calm inward settle ring */
.stage[data-play="rest"] .halo {
  border: 2px solid color-mix(in srgb, var(--fx-rest) 68%, transparent);
  animation: fx-rest-in var(--dsh-claude-duration-flight) var(--dsh-claude-ease-settle) forwards;
}
.stage[data-play="rest"] .wash {
  background: color-mix(in srgb, var(--fx-rest) 18%, transparent);
  animation: fx-flash var(--dsh-claude-duration-fade) var(--dsh-claude-ease-out) forwards;
}

/* SPARK: brisk luminous beam + single ring + 4 corner sparks */
.stage[data-play="spark"] .beam {
  background: linear-gradient(90deg, transparent 0%, color-mix(in srgb, var(--fx-low) 60%, var(--dsw-alias-bg-overlay, currentColor)) 50%, transparent 100%);
  animation: fx-beam var(--dsh-claude-duration-flight) var(--dsh-claude-ease-glide) forwards;
}
.stage[data-play="spark"] .halo {
  border: 2px solid var(--fx-low);
  box-shadow: 0 0 10px color-mix(in srgb, var(--fx-low) 55%, transparent);
  animation: fx-ring-sm var(--dsh-claude-duration-step) var(--dsh-claude-ease-settle) forwards;
}
.stage[data-play="spark"] .spark[data-group="a"] {
  background: var(--fx-low);
  animation: fx-spark var(--dsh-claude-duration-step) var(--dsh-claude-ease-settle) forwards;
}

/* PULSE: warm glow wave + dual staggered rings + 6 radial sparks */
.stage[data-play="pulse"] .wash {
  background: linear-gradient(90deg, color-mix(in srgb, var(--fx-low) 36%, transparent), color-mix(in srgb, var(--fx-mid) 48%, transparent));
  animation: fx-flash var(--dsh-claude-duration-step) var(--dsh-claude-ease-out) forwards;
}
.stage[data-play="pulse"] .beam {
  background: linear-gradient(90deg, transparent 0%, color-mix(in srgb, var(--fx-mid) 70%, var(--dsw-alias-bg-overlay, currentColor)) 50%, transparent 100%);
  animation: fx-beam var(--dsh-claude-duration-step) var(--dsh-claude-ease-glide) forwards;
}
.stage[data-play="pulse"] .halo {
  border: 2.5px solid var(--fx-mid);
  box-shadow: 0 0 12px color-mix(in srgb, var(--fx-low) 65%, transparent);
  animation: fx-ring-md var(--dsh-claude-duration-step) var(--dsh-claude-ease-settle) forwards;
}
.stage[data-play="pulse"] .halo2 {
  border: 2px solid var(--fx-low);
  animation: fx-ring-lg var(--dsh-claude-duration-step) var(--dsh-claude-ease-settle) var(--dsh-claude-duration-swap-gap) forwards;
}
.stage[data-play="pulse"] .spark[data-group="a"],
.stage[data-play="pulse"] .spark[data-group="b"] {
  background: var(--fx-mid);
  animation: fx-spark var(--dsh-claude-duration-step) var(--dsh-claude-ease-settle) var(--dsh-claude-duration-instant) forwards;
}

/* SURGE: plasma double-beam sweep + radiant ring + 8 high-energy sparks */
.stage[data-play="surge"] .wash {
  background: linear-gradient(90deg, color-mix(in srgb, var(--fx-low) 46%, transparent), color-mix(in srgb, var(--fx-high) 62%, transparent));
  animation: fx-flash var(--dsh-claude-duration-step) var(--dsh-claude-ease-out) forwards;
}
.stage[data-play="surge"] .beam {
  background: linear-gradient(90deg, transparent 0%, color-mix(in srgb, var(--fx-high) 85%, var(--dsw-alias-bg-overlay, currentColor)) 50%, transparent 100%);
  animation: fx-beam var(--dsh-claude-duration-step) var(--dsh-claude-ease-settle) forwards;
}
.stage[data-play="surge"] .beam2 {
  background: linear-gradient(90deg, transparent 0%, color-mix(in srgb, var(--fx-mid) 78%, transparent) 50%, transparent 100%);
  animation: fx-beam var(--dsh-claude-duration-step) var(--dsh-claude-ease-settle) var(--dsh-claude-duration-swap-gap) forwards;
}
.stage[data-play="surge"] .halo {
  border: 2.5px solid var(--fx-high);
  box-shadow: 0 0 16px var(--fx-mid);
  animation: fx-ring-lg var(--dsh-claude-duration-step) var(--dsh-claude-ease-settle) forwards;
}
.stage[data-play="surge"] .halo2 {
  border: 2px solid var(--fx-mid);
  animation: fx-ring-lg var(--dsh-claude-duration-step) var(--dsh-claude-ease-settle) var(--dsh-claude-duration-instant) forwards;
}
.stage[data-play="surge"] .spark {
  background: var(--fx-high);
  box-shadow: 0 0 8px var(--fx-mid);
  animation: fx-spark var(--dsh-claude-duration-step) var(--dsh-claude-ease-settle) forwards;
}

/* APEX: top-rung dual radiant ring + crown sparks (slider-local, pairs with dot matrix) */
.stage[data-play="apex"] .halo {
  border: 2.5px solid var(--fx-apex);
  box-shadow: 0 0 18px color-mix(in srgb, var(--fx-apex) 78%, transparent), 0 0 6px var(--fx-apex-core);
  animation: fx-ring-lg var(--dsh-claude-duration-step) var(--dsh-claude-ease-settle) forwards;
}
.stage[data-play="apex"] .halo2 {
  border: 2px solid var(--fx-apex-core);
  box-shadow: 0 0 12px color-mix(in srgb, var(--fx-apex) 52%, transparent);
  animation: fx-ring-lg var(--dsh-claude-duration-step) var(--dsh-claude-ease-settle) var(--dsh-claude-duration-swap-gap) forwards;
}
.stage[data-play="apex"] .spark {
  background: var(--fx-apex-core);
  box-shadow: 0 0 9px var(--fx-apex);
  animation: fx-spark var(--dsh-claude-duration-step) var(--dsh-claude-ease-settle) forwards;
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
    host.removeAttribute('data-effort-fx')
  }

  function play(tier: EffortTier, centerX: number) {
    clear()
    if (motionReduced() || pageHidden()) return
    host.style.setProperty('--bx', `${Math.round(centerX)}px`)
    host.setAttribute('data-effort-fx', tier)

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
      host.removeAttribute('data-effort-fx')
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