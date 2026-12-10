import { buildElement, closestFrom } from '@dsh-claude-style/engine/dom'
import { copy } from './copy'
import { motionEaseAt, motionMs, motionValue } from '../../shared/motion'
import { releaseCardHeight, travelCardHeight } from './card-resize'
import { motionReduced } from '../../core/prefs'
import { requestFrame } from '@dsh-claude-style/engine/frame'
import { CARET_FIELD_ATTR, QUIET_ATTR } from '../../constants'
import { createSubMenuList } from './sub-menu-list'
import type { createModelRows } from './rows'
import type { HostModelCatalogSnapshot, HostModelEntry, HostModelGroup } from '@dsh-claude-style/contracts/services'

/**
 * The model picker's second level: the search field at the top of the card and
 * the list under it. The card's placement, its opening and closing stay with
 * the picker; what lives here is its content.
 *
 * The field clears the way transitions.dev's "Input clear with dissolve" (MIT)
 * does: the words leaving fly down through a blur, the placeholder falls in
 * from above, and a streak ignites under each word. The streak's envelope
 * cannot be a keyframe, so the clear runs per frame (D40), and its times,
 * distances and curve are read from the token table (D9).
 */

const FILLED_ATTR = 'data-dsh-claude-field-filled'
const CLEARING_ATTR = 'data-dsh-claude-field-clearing'
const LARGE_CATALOG_THRESHOLD = 12

/** The clear control's mark. */
const CLEAR_SVG = '<svg viewBox="0 0 16 16" width="11" height="11" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><path d="M4 4l8 8M12 4l-8 8"/></svg>'

/**
 * The streak's four washes per word, after the recipe: each centre as a share
 * of the word's own half width, its two radii, and the share of ink it carries.
 */
const GLOW_LAYERS = [[0, 0.8, 7, 0.22], [0.45, 0.55, 8, 0.18], [-0.4, 0.65, 6, 0.16], [0.15, 0.9, 5, 0.14]] as const
/** How far past a word's half width its streak reaches. */
const GLOW_SPREAD = 1.5
/** Where the envelope peaks inside the clear, as a share of its length. */
const GLOW_PEAK_AT = 0.15
/** The streak's own strength on the field: the sheet holds the two palettes' values. */
const GLOW_STRENGTH_PROPERTY = '--dsh-claude-clear-glow-opacity'

export interface ModelSubMenuOptions {
  rows: ReturnType<typeof createModelRows>
  snapshot(): HostModelCatalogSnapshot | null
  /** The model in force, or null while the catalog is still arriving. */
  current(): { group: HostModelGroup, model: HostModelEntry } | null
  /** Full signature including current selection, used for paint memoization. */
  signature(): string
  /** Catalog-only signature (without current selection) so switching models avoids rebuilding chunks. */
  catalogSignature?: () => string
  /** The rows this paint built are in place: the picker hands its label cells over. */
  onPaint?: () => void
  /** The list's height changed (open, query, fold): the card must re-place itself. */
  reposition?: () => void
  /** Commit a model chosen with keyboard navigation in the search field. */
  pickModel?: (provider: string, modelId: string) => void
}

/**
 * The second card's content.
 *
 * @returns `{ head, body }` for the card to carry, `render` for a repaint (the
 *     signature and the query decide whether it draws), `reset` to force the
 *     next one, `clearQuery` for the Escape route, `forget` for a fold and
 *     `release` for the feature's teardown.
 */
export function createModelSubMenu(options: ModelSubMenuOptions) {
  const rows = options.rows

  const head = buildElement('div', 'dsh-claude-model-search')
  head.setAttribute(QUIET_ATTR, '')
  const box = buildElement('div', 'dsh-claude-model-search-field')
  const field = buildElement('input', 'dsh-claude-model-search-input')
  field.type = 'text'
  field.spellcheck = false
  field.setAttribute('autocomplete', 'off')
  // The mark the caret feature knows a field of the skin's own by
  // (packages/client/src/features/caret/caret.ts).
  field.setAttribute(CARET_FIELD_ATTR, '')
  // The words sit in the mirror so they can fly off it; the field keeps its own
  // glyphs transparent while it has any (the sheet).
  const mirror = buildElement('div', 'dsh-claude-model-search-mirror')
  mirror.setAttribute('aria-hidden', 'true')
  // The mirror is not inside the field, so the offset the field scrolls its text
  // by is written across to it: a long query stays under its own caret.
  const travel = buildElement('span', 'dsh-claude-model-search-travel')
  mirror.appendChild(travel)
  const placeholder = buildElement('div', 'dsh-claude-model-search-placeholder')
  placeholder.setAttribute('aria-hidden', 'true')
  const glow = buildElement('div', 'dsh-claude-model-search-glow')
  glow.setAttribute('aria-hidden', 'true')
  const clear = buildElement('button', 'dsh-claude-model-search-clear')
  clear.type = 'button'
  clear.innerHTML = CLEAR_SVG
  box.appendChild(field)
  box.appendChild(mirror)
  box.appendChild(placeholder)
  box.appendChild(glow)
  box.appendChild(clear)
  head.appendChild(box)
  const body = buildElement('div', 'dsh-claude-popover-body dsh-claude-model-sub-body')
  const emptyStatus = buildElement('div', 'dsh-claude-popover-status')
  emptyStatus.hidden = true

  /** What the list on screen was drawn from: the signature and the query. */
  let painted = ''
  /** The query the last paint was drawn from, which is what a resize answers. */
  let lastQuery = ''
  let measure: CanvasRenderingContext2D | null = null
  /** The frame the clear's next step runs in; null between steps. */
  let frame: (() => void) | null = null
  let searchFrame: (() => void) | null = null
  let clearTimer: ReturnType<typeof setTimeout> | undefined
  let builtCatalogKey = ''

  const list = createSubMenuList({
    body,
    emptyStatus,
    rows,
    onPaint: options.onPaint,
    onGroupToggle() {
      if (list.totalCount() <= LARGE_CATALOG_THRESHOLD) {
        options.reposition?.()
      }
    },
  })

  function cancelPendingSearch() {
    if (searchFrame !== null) {
      searchFrame()
      searchFrame = null
    }
  }

  function cancelDeferredClear() {
    if (clearTimer !== undefined) {
      clearTimeout(clearTimer)
      clearTimer = undefined
    }
  }

  function scheduleSearch() {
    cancelPendingSearch()
    searchFrame = requestFrame({
      write() {
        searchFrame = null
        render()
      },
    })
  }

  /** Write the field's own words and names in the shell's language. */
  function relabel() {
    const hint = copy('searchPlaceholder')
    if (placeholder.textContent !== hint) placeholder.textContent = hint
    if (field.getAttribute('aria-label') !== hint) field.setAttribute('aria-label', hint)
    const name = copy('searchClear')
    if (clear.getAttribute('aria-label') !== name) clear.setAttribute('aria-label', name)
  }

  /**
   * Draw the list the query and the catalog call for.
   * Large catalogs lock card height via `data-large` and render only the chunks
   * near the viewport so scrolling and filtering stay jitter-free.
   */
  function render() {
    cancelDeferredClear()
    cancelPendingSearch()
    if (body.style.display === 'none') body.style.display = ''

    const snap = options.snapshot()
    const groups = (snap && snap.groups) || []
    const current = options.current()
    const query = field.value.trim().toLowerCase()
    const signature = options.signature()
    const at = `${signature}\u0000${query}`
    if (at === painted) return
    const searched = query !== lastQuery
    lastQuery = query
    painted = at
    relabel()

    const card = head.parentElement
    const isOpen = card !== null && card.isConnected && card.getAttribute('data-open') === 'true'
    const catalogKey = options.catalogSignature ? options.catalogSignature() : signature
    const wasLarge = list.totalCount() > LARGE_CATALOG_THRESHOLD
    const before = searched && isOpen && !wasLarge ? card.getBoundingClientRect().height : 0
    const catalogChanged = catalogKey !== builtCatalogKey

    let needFilter = catalogChanged || searched
    if (catalogChanged) {
      builtCatalogKey = catalogKey
      list.rebuildIndex(groups, current)
    } else {
      if (list.syncRemaining(groups)) needFilter = true
      list.syncSelection(current)
      rows.refreshRates()
    }

    if (searched) body.scrollTop = 0
    if (needFilter) list.applyFilter(query)
    else list.syncWindow()

    const isLarge = list.totalCount() > LARGE_CATALOG_THRESHOLD
    card?.toggleAttribute('data-large', isLarge)

    if (searched) {
      list.clearActive()
      if (!isLarge && card !== null && before > 0) {
        travelCardHeight(card, before, options.reposition)
      } else if (!isLarge && isOpen) {
        options.reposition?.()
      }
    } else if (isOpen && !isLarge) {
      options.reposition?.()
    }
  }

  /** Toggle filled state while typing; mirror travel text stays empty until clearQuery() dissolves it. */
  function syncField() {
    box.toggleAttribute(FILLED_ATTR, field.value !== '')
  }

  /**
   * The streak under the words leaving: one radial stack whose every wash sits
   * on a word, so the ignition follows the words rather than the field.
   */
  function buildGlow(text: string) {
    if (measure === null) measure = document.createElement('canvas').getContext('2d')
    if (measure === null) return ''
    const style = getComputedStyle(field)
    measure.font = style.font
    const width = box.clientWidth
    if (width === 0) return ''
    const padLeft = Number.parseFloat(style.paddingLeft) || 0
    const layers: string[] = []
    let left = 0
    const segments = text.split(/(\s+)/)
    for (let s = 0; s < segments.length; s++) {
      const segment = segments[s]
      const segmentWidth = measure.measureText(segment).width
      if (segment.trim() !== '') {
        const centre = padLeft + left + segmentWidth / 2
        const half = Math.max(segmentWidth * 0.45, 8) * GLOW_SPREAD
        for (let l = 0; l < GLOW_LAYERS.length; l++) {
          const offset = GLOW_LAYERS[l][0]
          const radiusShare = GLOW_LAYERS[l][1]
          const radius = GLOW_LAYERS[l][2]
          const alpha = Math.round(GLOW_LAYERS[l][3] * 100)
          const at = (((centre + offset * half) / width) * 100).toFixed(2)
          const size = `${Math.max(half * radiusShare, 2).toFixed(1)}px ${radius}px`
          layers.push(`radial-gradient(ellipse ${size} at ${at}% 100%, color-mix(in srgb, currentColor ${alpha}%, transparent), transparent)`)
        }
      }
      left += segmentWidth
    }
    return layers.join(', ')
  }

  /**
   * Take the clear off: every inline style the flight wrote, the mirror's words,
   * and the list the emptied field now calls for.
   */
  function settle(paint = true) {
    if (frame !== null) frame()
    frame = null
    box.removeAttribute(CLEARING_ATTR)
    mirror.style.transform = ''
    mirror.style.opacity = ''
    mirror.style.filter = ''
    placeholder.style.transform = ''
    placeholder.style.opacity = ''
    placeholder.style.filter = ''
    glow.style.opacity = '0'
    glow.style.background = ''
    travel.textContent = ''
    syncField()
    // The rows follow the field's words: the list the whole catalog calls for
    // is drawn once the words are really gone, not under them on their way out.
    if (paint) render()
  }

  /** One frame of the clear: the words leaving, the placeholder arriving, the streak's envelope. */
  function step(started: number, strength: number) {
    const total = motionMs('--dsh-claude-duration-clear')
    const half = motionMs('--dsh-claude-duration-clear-text')
    const delay = motionMs('--dsh-claude-duration-clear-delay')
    const fly = Number.parseFloat(motionValue('--dsh-claude-distance-rise'))
    const blur = Number.parseFloat(motionValue('--dsh-claude-blur-soft'))
    frame = requestFrame({
      write(now) {
        frame = null
        const elapsed = now - started
        const out = motionEaseAt('--dsh-claude-ease-settle', Math.min(1, elapsed / half))
        mirror.style.transform = `translateY(${(out * fly).toFixed(1)}px)`
        mirror.style.opacity = (1 - out).toFixed(3)
        mirror.style.filter = `blur(${(out * blur).toFixed(1)}px)`
        placeholder.style.transform = `translateY(${(-fly + out * fly).toFixed(1)}px)`
        placeholder.style.opacity = (0.9 + out * 0.1).toFixed(3)
        placeholder.style.filter = `blur(${(blur - out * blur).toFixed(1)}px)`
        let envelope = 0
        if (elapsed > delay) {
          const through = Math.min(1, (elapsed - delay) / Math.max(1, total - delay))
          envelope = through < GLOW_PEAK_AT ? through / GLOW_PEAK_AT : 1 - (through - GLOW_PEAK_AT) / (1 - GLOW_PEAK_AT)
        }
        glow.style.opacity = (envelope * strength).toFixed(3)
        if (elapsed < total) step(started, strength)
        else settle()
      },
    })
  }

  /**
   * Empty the field and put the insertion point back at its start.
   *
   * A value written by hand leaves the selection where the old words ended, and
   * the drawn caret follows the selection: without this it stands over the
   * placeholder's middle with nothing before it. The write announces itself as
   * an input, which is what the caret measures again on — a programmatic write
   * fires no selectionchange.
   */
  function emptyField(silent = false) {
    field.value = ''
    field.setSelectionRange(0, 0)
    if (!silent) field.dispatchEvent(new Event('input', { bubbles: true }))
  }

  /**
   * Empty the field, through the dissolve when the reader asked for motion.
   * @returns whether there was a query to clear.
   */
  function clearQuery() {
    const text = field.value
    if (text === '') return false
    const strength = Number.parseFloat(getComputedStyle(box).getPropertyValue(GLOW_STRENGTH_PROPERTY)) || 0
    if (motionReduced() || strength === 0) {
      emptyField()
      settle()
      return true
    }
    box.setAttribute(CLEARING_ATTR, '')
    box.removeAttribute(FILLED_ATTR)
    // The words fly off the mirror, so it keeps them while the field is already
    // empty; the streak is measured from the same words.
    travel.textContent = text
    travel.style.transform = field.scrollLeft === 0 ? '' : `translateX(${-field.scrollLeft}px)`
    emptyField()
    glow.style.background = buildGlow(text)
    glow.style.opacity = '0'
    placeholder.style.transform = `translateY(${-Number.parseFloat(motionValue('--dsh-claude-distance-rise'))}px)`
    placeholder.style.opacity = '0.9'
    placeholder.style.filter = `blur(${Number.parseFloat(motionValue('--dsh-claude-blur-soft'))}px)`
    step(performance.now(), strength)
    return true
  }

  /**
   * Take a key the reader pressed into the field, as their own typing does.
   *
   * The write announces itself as an input, which is what the caret measures
   * again on (see emptyField), and the list under the field follows the words.
   */
  function type(text: string) {
    field.value += text
    field.setSelectionRange(field.value.length, field.value.length)
    field.dispatchEvent(new Event('input', { bubbles: true }))
  }

  field.addEventListener('input', () => {
    if (box.hasAttribute(CLEARING_ATTR)) {
      if (field.value === '') {
        scheduleSearch()
        return
      }
      settle(false)
    }
    syncField()
    scheduleSearch()
  })
  field.addEventListener('keydown', (event: KeyboardEvent) => {
    if (event.isComposing) return
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      list.moveActive(1)
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      list.moveActive(-1)
    } else if (event.key === 'Enter') {
      const hit = list.activeOrFirst(field.value.trim() !== '')
      if (hit !== undefined) {
        event.preventDefault()
        options.pickModel?.(hit.provider, hit.modelId)
      }
    }
  })
  body.addEventListener('pointermove', (event) => {
    if (closestFrom(event.target, '.dsh-claude-model-option') !== null) {
      list.clearActive()
    }
  }, { passive: true })
  // The press must not take the focus off the field: the reader clears to type
  // again, and a refocus after the flight would restart the drawn caret.
  const keepFocus = (event: Event) => {
    if (document.activeElement === field) event.preventDefault()
  }
  clear.addEventListener('pointerdown', keepFocus)
  clear.addEventListener('mousedown', keepFocus)
  clear.addEventListener('click', (event) => {
    event.stopPropagation()
    clearQuery()
  })

  function hideBodyAndTrim() {
    body.style.display = 'none'
    list.trimOnHide()
  }

  return {
    head,
    body,
    render,
    /** Repaint on the next call, whatever the signature says: an opening card, a new language. */
    reset() {
      cancelDeferredClear()
      if (body.style.display === 'none') body.style.display = ''
      painted = ''
    },
    /** Whether the field holds a query, which the first Escape takes back. */
    hasQuery() { return field.value !== '' },
    /** Whether the field holds the reader's focus, which keeps the card up. */
    focused() { return document.activeElement === field },
    /** Whether focus sits anywhere inside the second-level card (e.g. fold button). */
    containsFocus() {
      const active = document.activeElement
      return active !== null && (head.contains(active) || body.contains(active))
    },
    /** Hand the field the reader's focus: a press on the More-models cell asks for it. */
    focus() { field.focus({ preventScroll: true }) },
    /** Take a key the reader pressed into the field, as their own typing does. */
    type,
    clearQuery,
    /** Fold the card's own state away: a query does not outlive the card that held it. */
    forget() {
      cancelDeferredClear()
      cancelPendingSearch()
      emptyField(true)
      settle(false)
      releaseCardHeight()
      // The field's words went with the fold, so the next paint is not a search.
      lastQuery = ''
      painted = ''
      list.clearActive()
      const delay = motionReduced() ? 0 : motionMs('--dsh-claude-duration-exit') + 30
      if (delay === 0) {
        hideBodyAndTrim()
      } else {
        clearTimer = setTimeout(() => {
          clearTimer = undefined
          hideBodyAndTrim()
        }, delay)
      }
    },
    /** Drop the flight with the card: the feature is leaving the page. */
    release() {
      cancelDeferredClear()
      cancelPendingSearch()
      emptyField(true)
      settle(false)
      releaseCardHeight()
      builtCatalogKey = ''
      lastQuery = ''
      painted = ''
      list.release()
    },
  }
}
