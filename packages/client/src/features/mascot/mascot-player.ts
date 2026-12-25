import { COMPOSER_STACK, conversationSessionId, findComposerCard, findComposerSeat, findConversationSession, findHeroRoot } from '@dsh-claude-style/engine/host'
import { motionReduced } from '../../core/prefs'
import { pageHidden, subscribePageHidden } from '../../core/page-visibility'
import { MASCOT_STANDING_ATTR } from '../../constants'
import { createMascotBubble } from './mascot-bubble'
import { createMascotSignals } from './mascot-signals'
import type { MascotMoment } from './mascot-signals'
import { decideStage, finishStage, freshStage, nextDecisionAt, switchSettles, takeMoment } from './mascot-stage'
import type { MascotPick, PlayMode } from './mascot-stage'
import { createMascotCanvas, watchMascotInk } from './mascot-canvas'
import type { DecodedSheetImages, MascotCanvasSurface } from './mascot-canvas'
import { buildElement, createStamp, setAttributeIfChanged } from '@dsh-claude-style/engine/dom'
import type { HostContext } from '@dsh-claude-style/engine/host'
import type { FeatureUi } from '../../core/feature'
import type manifest from './mascot.manifest'
import type { makeMotion } from './pack-motion'

/** One animation's sheet: its frame count, its crop box `[x, y, width, height]` in logical pixels, and its still frame. */
export interface MascotSheet {
  frozen?: boolean
  advance?: boolean
  order?: number[]
  frames: number
  box: number[]
  still: number
  /** Each frame's own duration in milliseconds; absent means `frames` equal `frameMs` frames. */
  durs?: number[]
  /** Frames per sheet row (eight when absent); a strip that holds one long row says so here. */
  columns?: number
}

/** A character's sheet pipeline: whether a sheet plays, whether it never will, how it is painted. */
export interface MascotSheets {
  ready(key: string): boolean
  failed(key: string): boolean
  images(key: string): DecodedSheetImages | null
  paint(style: CSSStyleDeclaration, key: string): void
  dispose(): void
}

/**
 * The characters the player plays. A union of literals: the anchor mark is
 * built from the name, and the build reads the marks the stylesheets key on
 * off this type (scripts/build/source-tree.mjs).
 */
export type MascotName = 'crab' | 'deepy' | 'whalegirl' | 'pack'

export interface MascotCharacter {
  custom?: {
    motion: ReturnType<typeof makeMotion>
    ready(index: number): boolean
    failed(index: number): boolean
    image(index: number): HTMLImageElement | null
    display(index: number, root: HTMLElement, sound: boolean, audioClip: string): void
    size: number
    id: string
    silence(): void
  }
  name: MascotName
  sheets: Record<string, MascotSheet>
  frameMs: number
  gutter?: number
  sourceScale?: number
  pixelated?: boolean
  hasInk?: boolean
  extras: string[]
  createSheets(onReady: () => void): MascotSheets
}

/**
 * One mascot on the composer — the crab or Deepy — played from its sheets
 * by the state the agent is in (packages/client/src/features/mascot/mascot-signals.ts).
 *
 * It stands on the composer card, or on the approval panel that takes the
 * card's place: that panel is the composer chain's fallback wrapper, whose
 * class-name fragment is the placement contract. The chat target is
 * subscribed while a session is followed, because an unsubscribed read
 * answers nothing in the trajectory view; one-off moments come from the
 * session's event stream. Priority and the clock rules are mascot-stage.ts's.
 *
 * Frames are cropped in exact integer source pixels onto a sprite canvas, so
 * playing never mutates the DOM or wakes a pass and stays free of subpixel
 * jitter across fractional page zoom and display density (D81); the old sheet
 * keeps playing until the new one is ready, so a switch never blinks. A host
 * placement slot or activity service retires the host reads here.
 *
 * @param ui - shared handle table (`ui.composer`).
 * @param character - `{ name, sheets, frameMs, gutter, extras, createSheets }`:
 *     `name` prefixes its class names and its anchor mark
 *     (`dsh-claude-<name>`, `data-dsh-claude-<name>-anchor`); `sheets` is the
 *     animation table (`{ frames, box, still, durs?, columns? }` per key, every
 *     key the signals, moments, sleep, extras and reactions name); `gutter` the
 *     transparent margin each frame cell carries in the character's sheets, in
 *     logical pixels (absent when they carry none); `extras` the idle extras;
 *     `createSheets(onReady)` returns `{ ready, failed, paint, dispose }`.
 * @returns `{ sync, release, onActivity, dispose }`.
 */
export function createMascotPlayer(ctx: HostContext, ui: FeatureUi<typeof manifest>, character: MascotCharacter) {
  /** Clicks this close in a row are one tickle when four of them land. */
  const TICKLE_GAP_MS = 450
  const TICKLE_CLICKS = 4
  /** How far a press travels before it lifts the mascot. */
  const LIFT_PX = 4
  const PREFIX = `dsh-claude-${character.name}` as const
  /** The transparent margin each frame cell carries in this character's sheets (DEEPY_GUTTER), in logical pixels. */
  const GUTTER = character.gutter ?? 0
  /** A marker on the host element the mascot stands on, which makes it the mascot's containing block. */
  const ANCHOR_ATTR = `data-${PREFIX}-anchor` as const
  const anchorStamp = createStamp(ANCHOR_ATTR)
  /** The composer stack carrying the standing mark, kept so the mark leaves with the mascot. */
  let standingStack: HTMLElement | null = null
  const SHEETS = character.sheets
  const FRAME_MS = character.frameMs
  const custom = character.custom
  const PACK_SCALE = '--dsh-claude-pack-scale'
  const packScale = custom === undefined ? '' : String(custom.size / 100)

  function clearStandingStack() {
    if (standingStack === null) return
    standingStack.removeAttribute(MASCOT_STANDING_ATTR)
    if (custom !== undefined) standingStack.style.removeProperty(PACK_SCALE)
    standingStack = null
  }

  let root: HTMLElement | null = null
  let sprite: HTMLElement | null = null
  let strip: HTMLCanvasElement | null = null
  let surface: MascotCanvasSurface | null = null
  let activeImages: DecodedSheetImages | null = null
  let stopInkWatch: (() => void) | null = null
  /** The signal reader, created when the mascot first stands somewhere. */
  let signals: ReturnType<typeof createMascotSignals> | null = null

  /**
   * Everything the mascot is doing on the page it stands on: the session it
   * follows, the moment on screen and the one waiting its turn, the
   * reaction, the idle extra, the sleep and wake flags, the quiet spell,
   * the animation playing and the reader's own press or click run
   * (mascot-stage.ts decides on it).
   */
  let stage = freshStage(Date.now())

  /** What the stage's decisions read off the page: an idle extra starts only in motion, on a visible page. */
  const surroundings = () => ({ extras: character.extras, extrasAllowed: !motionReduced() && !document.hidden, random: Math.random })

  /** How long one round of an animation lasts: its own per-frame durations, or its frame count at the character's pace. */
  const playMs = (key: string) => {
    const sheet = SHEETS[key]
    return sheet.durs === undefined ? sheet.frames * FRAME_MS : sheet.durs.reduce((sum, ms) => sum + ms, 0)
  }

  const sheets = character.createSheets(onSheetReady)
  const bubble = createMascotBubble(ctx, ui)
  // Pause the sprite canvas playback and decision timer while the tab is hidden;
  // resume and catch up immediately when visibility returns.
  const stopVisibility = subscribePageHidden((hidden) => {
    if (root === null) return
    if (hidden) {
      if (stage.timer !== null) {
        clearTimeout(stage.timer)
        stage.timer = null
      }
      if (stage.animation !== null) stage.animation.pause()
      custom?.silence()
      return
    }
    if (stage.animation !== null && !still()) stage.animation.play()
    step()
  })

  function onSheetReady() {
    if (root !== null) step()
  }

  /** @returns the new root; the sprite and the strip are set beside it. */
  function build() {
    const built = buildElement('span', PREFIX)
    if (custom) {
      built.style.setProperty(PACK_SCALE, packScale)
      built.setAttribute('data-pack', custom.id)
    }
    built.setAttribute('aria-hidden', 'true')
    sprite = buildElement('span', `${PREFIX}-sprite`)
    strip = document.createElement('canvas')
    strip.className = `${PREFIX}-strip`
    surface = createMascotCanvas(strip, {
      frameMs: FRAME_MS,
      gutter: GUTTER,
      sourceScale: character.sourceScale ?? 1,
      pixelated: character.pixelated ?? false,
    })
    sprite.appendChild(strip)
    if (custom) {
      const crop = buildElement('span', 'dsh-claude-pack-crop')
      crop.appendChild(sprite)
      built.appendChild(crop)
    } else built.appendChild(sprite)
    const hit = buildElement('span', `${PREFIX}-hit`)
    hit.addEventListener('pointerdown', onPressStart)
    hit.addEventListener('pointermove', onPressMove)
    hit.addEventListener('pointerup', onPressEnd)
    hit.addEventListener('pointercancel', onPressCancel)
    // The card a mascot stands on can be a button of its own (the home
    // page's "choose a workspace" card): a click on the mascot stays here.
    hit.addEventListener('click', event => { event.stopPropagation() })
    hit.addEventListener('pointerenter', bubble.enter)
    hit.addEventListener('pointerleave', bubble.leave)
    hit.appendChild(bubble.element)
    built.appendChild(hit)
    return built
  }

  /**
   * Where the mascot stands on the page shown: the home page's card, or
   * the main conversation's input area (its composer stack, or the panel
   * that takes the card's place) when the conversation is in scope. Null
   * when neither is on screen.
   */
  function findStand(conversation: boolean): { element: Element, session: string | null, place: string } | null {
    // The composer pass answers with the card it read; with that feature off
    // the page (its scope preference) the hero root and the page's first card
    // are the same answer.
    const heroCard = ui.composer
      ? ui.composer.heroCard()
      : findHeroRoot() === null ? null : findComposerCard()
    if (heroCard !== null) return { element: heroCard, session: null, place: 'card' }
    if (!conversation) return null
    if (ui.composer !== undefined && ui.composer.isChatHidden()) return null
    const content = findConversationSession()
    const seat = content === null ? null : findComposerSeat(content)
    if (seat === null) return null
    const session = conversationSessionId(content)
    // The composer chain's own wrapper (ui-renderer): the host hides it
    // inline when a panel is elected, and mounts that panel right after it.
    const fallback = seat.querySelector<HTMLElement>('[data-chain-overlay-fallback="conversation.composer"]')
    if (fallback !== null && fallback.style.display === 'none') {
      const panel = fallback.nextElementSibling
      return panel === null ? null : { element: panel, session, place: 'panel' }
    }
    const stack = seat.querySelector(COMPOSER_STACK)
    return stack === null ? null : { element: stack, session, place: 'stack' }
  }

  /**
   * Each pass: stand where the page puts the mascot, follow that page's
   * session, read its state.
   * @param conversation - whether the conversation page is in scope.
   */
  function sync(conversation: boolean) {
    const stand = findStand(conversation)
    if (stand === null) {
      release()
      return
    }
    if (root === null) root = build()
    if (signals === null) {
      stage.quietSince = Date.now()
      signals = createMascotSignals(ctx, onMoment, refresh)
    }
    if (root.parentNode !== stand.element) {
      stand.element.appendChild(root)
      if (character.hasInk) surface?.refreshInk()
    }
    if (character.hasInk && stopInkWatch === null) {
      stopInkWatch = watchMascotInk(() => surface?.refreshInk())
    }
    anchorStamp.mark(stand.element, stand.place)
    // The hero's context row stands above the card the mascot stands on; the
    // stack's mark lets the home layout keep the row's right end clear of the
    // character (features/home/home-panel.css).
    const stack = stand.element.closest<HTMLElement>(COMPOSER_STACK)
    if (stack !== standingStack) {
      clearStandingStack()
      standingStack = stack
      standingStack?.setAttribute(MASCOT_STANDING_ATTR, character.name)
      if (custom !== undefined) standingStack?.style.setProperty(PACK_SCALE, packScale)
    }
    if (stand.session !== stage.sessionId) {
      stage.sessionId = stand.session
      // A moment belongs to the page it happened on.
      stage.moment = null
      stage.queued = null
    }
    signals.follow(stage.sessionId)
    refresh()
  }

  function refresh() {
    if (signals === null) return
    stage.level = signals.read(stage.sessionId)
    step()
  }

  /** A moment happened: it takes the stage, or waits behind a greater one (takeMoment). */
  function onMoment(name: MascotMoment) {
    if (takeMoment(stage, name, Date.now())) step()
  }

  /** A once animation reached its last frame: whoever asked for it lets go. */
  function finish(key: string, now: number) {
    finishStage(stage, key, now, Math.random)
  }

  /** Whether the animation choice holds what is on screen now still. */
  function still() {
    return motionReduced() && stage.reaction === null
  }

  /**
   * Draw and pace an animation on the sprite canvas: frames are cropped in
   * integer source pixels before page zoom or display density scales the
   * canvas, so fractional zoom cannot jitter static cells (D81) and ticks
   * never mutate the DOM or wake a pass.
   */
  function play(key: string, mode: PlayMode, images: DecodedSheetImages, startTimeMs = 0) {
    if (stage.animation !== null) {
      stage.animation.cancel()
      stage.animation = null
    }
    if (surface === null) return
    const sheet = SHEETS[key]
    activeImages = images
    let playing: ReturnType<MascotCanvasSurface['paint']> = null
    playing = surface.paint(sheet, images, mode, {
      still: still(),
      paused: pageHidden(),
      startTimeMs,
      onFinished: mode !== 'once' ? undefined : () => {
        if (stage.animation !== playing || stage.current === null || stage.current.key !== key || stage.current.done === true) return
        stage.current.done = true
        finish(key, Date.now())
        step()
      },
    })
    stage.animation = playing
  }

  /**
   * Advance the mascot: settle what is on screen, then arm the one timer
   * at the next moment a time-based decision can flip. Runs on state
   * reads, sheet arrivals, reactions, the reader's hand and that timer —
   * playing itself needs no DOM mutations (play()).
   */
  function step() {
    if (root === null || strip === null || stage.level === null) return
    const now = Date.now()
    if (stage.current !== null && stage.current.mode === 'once' && stage.current.done !== true && now - stage.current.start >= playMs(stage.current.key)) {
      stage.current.done = true
      finish(stage.current.key, now)
    }
    const next = decideStage(stage, now, stage.level, surroundings())
    const selection = custom?.motion.select(next, stage, now, custom.ready, still(), custom.failed)
    if (selection === null) {
      schedule(now, false)
      return
    }
    if (custom && selection) {
      const body = custom.image(selection.index)
      if (body === null) {
        schedule(now, false)
        return
      }
      SHEETS[next.key] = selection.sheet
      custom.display(selection.index, root, !selection.sheet.frozen && !still(), selection.audioClip)
      show(root, next, now, { body })
      if (selection.preload !== undefined) custom.ready(selection.preload)
      schedule(now, false)
      return
    }
    const switching = !custom && (stage.current === null || next.key !== stage.current.key || (stage.reaction !== null && stage.reaction.fresh))
    const settled = !!custom || switchSettles(stage, next, now)
    if (switching && settled) {
      if (sheets.ready(next.key)) {
        const images = sheets.images(next.key)
        if (images !== null) show(root, next, now, images)
      }
      // A once animation whose sheet never came counts as played, so the
      // mascot does not wait on it for good.
      else if (next.mode === 'once' && sheets.failed(next.key)) {
        if (stage.reaction !== null) stage.reaction.fresh = false
        finish(next.key, now)
      }
    } else if (!switching && stage.current !== null && activeImages !== null) {
      // The motion choice flipped under the animation on stage: pin its
      // still frame, or set it playing again from where it stands.
      const currentSheet = SHEETS[stage.current.key]
      if (still() && stage.animation !== null) {
        stage.animation.cancel()
        stage.animation = null
        surface?.pin(currentSheet, activeImages, currentSheet.still)
      } else if (!still() && stage.animation === null && !currentSheet.frozen) {
        const elapsed = stage.current.mode === 'loop' ? (now - stage.current.start) % playMs(stage.current.key) : 0
        play(stage.current.key, stage.current.mode, activeImages, elapsed)
      }
    }
    schedule(now, switching && !settled)
  }

  function show(root: HTMLElement, next: MascotPick, now: number, images: DecodedSheetImages) {
    const sheet = SHEETS[next.key]
    stage.current = { key: next.key, mode: next.mode, priority: next.priority, start: now }
    if (stage.reaction !== null && stage.reaction.key === next.key) stage.reaction.fresh = false
    const style = root.style
    sheets.paint(style, next.key)
    style.setProperty('--dsh-claude-mascot-x', String(sheet.box[0]))
    style.setProperty('--dsh-claude-mascot-y', String(sheet.box[1]))
    style.setProperty('--dsh-claude-mascot-w', String(sheet.box[2]))
    // The sprite's height is one custom property every character shares, and
    // its stylesheet reads it beside the window it clips.
    style.setProperty('--dsh-claude-mascot-h', String(sheet.box[3]))
    if (!custom) setAttributeIfChanged(root, 'data-animation', next.key)
    play(next.key, next.mode, images)
    if (!root.hasAttribute('data-ready')) root.setAttribute('data-ready', '')
  }

  /**
   * The one timer, armed at the next moment a time-based decision can flip
   * (nextDecisionAt). Everything else arrives as an event.
   */
  function schedule(now: number, waitSettle: boolean) {
    if (stage.timer !== null) clearTimeout(stage.timer)
    stage.timer = null
    if (pageHidden()) return
    const at = Math.min(nextDecisionAt(stage, now, waitSettle, playMs), custom?.motion.deadline(now, still()) ?? Infinity)
    if (at === Infinity) return
    stage.timer = setTimeout(() => {
      stage.timer = null
      step()
    }, Math.max(at - now, 0))
  }

  /**
   * The reader's hand on the mascot. A reaction always starts from its
   * first frame (`fresh` until it is shown, even over the same reaction
   * still on screen); until its sheet is ready, what is on screen keeps
   * playing.
   */
  function react(key: string, mode: PlayMode) {
    stage.reaction = { key, mode, fresh: true }
    step()
  }

  function onPressStart(event: PointerEvent) {
    if (event.button !== 0) return
    bubble.leave()
    stage.press = { id: event.pointerId, x: event.clientX, y: event.clientY, lifted: false }
    ;(event.currentTarget as Element).setPointerCapture(event.pointerId)
  }

  function onPressMove(event: PointerEvent) {
    if (stage.press === null || stage.press.lifted || event.pointerId !== stage.press.id) return
    if (Math.hypot(event.clientX - stage.press.x, event.clientY - stage.press.y) < LIFT_PX) return
    stage.press.lifted = true
    stage.clicks = []
    react('drag', 'loop')
  }

  /**
   * The tracked press is over — let go or cancelled: it is cleared, and a
   * lift ends with it. Returns whether it had lifted, or null when the event
   * is not the tracked press.
   */
  function endPress(event: PointerEvent): boolean | null {
    if (stage.press === null || event.pointerId !== stage.press.id) return null
    const lifted = stage.press.lifted
    stage.press = null
    if (lifted) {
      stage.reaction = null
      step()
    }
    return lifted
  }

  /** A press let go without a lift pokes the side it landed on — or tickles, the fourth in a row. */
  function onPressEnd(event: PointerEvent) {
    if (endPress(event) !== false) return
    const now = Date.now()
    if (stage.clicks.length > 0 && now - stage.clicks[stage.clicks.length - 1] > TICKLE_GAP_MS) stage.clicks = []
    stage.clicks.push(now)
    if (stage.clicks.length >= TICKLE_CLICKS) {
      stage.clicks = []
      react('tickle', 'once')
      return
    }
    const box = (event.currentTarget as Element).getBoundingClientRect()
    react(event.clientX - box.left < box.width / 2 ? 'poke-left' : 'poke-right', 'once')
  }

  /** A cancelled press never pokes; endPress has already ended a lift. */
  function onPressCancel(event: PointerEvent) {
    endPress(event)
  }

  /**
   * The reader is at the page: a sleeping mascot wakes up, startled unless
   * stillness was asked for. The hook fires once at the wake (a quiet
   * reader's pointer sweep only rewrites quietSince), so the scheduler's
   * pointer and key paths stay cheap.
   */
  function onActivity() {
    stage.quietSince = Date.now()
    if (!stage.asleep) return
    stage.asleep = false
    stage.waking = !motionReduced()
    step()
  }

  /** The page shows no stand: the mascot leaves it, and its reading stops. */
  function release() {
    custom?.motion.reset()
    custom?.silence()
    if (stage.timer !== null) clearTimeout(stage.timer)
    if (stage.animation !== null) stage.animation.cancel()
    if (stopInkWatch !== null) {
      stopInkWatch()
      stopInkWatch = null
    }
    surface?.clear()
    activeImages = null
    bubble.leave()
    if (root !== null) {
      root.removeAttribute('data-ready')
      root.removeAttribute('data-animation')
      if (root.parentNode !== null) root.parentNode.removeChild(root)
    }
    anchorStamp.release()
    clearStandingStack()
    if (signals !== null) signals.dispose()
    signals = null
    stage = freshStage(Date.now())
  }

  function dispose() {
    stopVisibility()
    release()
    sheets.dispose()
    bubble.dispose()
    surface = null
    root = null
    sprite = null
    strip = null
  }

  return { sync, release, onActivity, dispose }
}
