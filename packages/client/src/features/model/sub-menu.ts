import { buildElement, closestFrom } from '@dsh-claude-style/engine/dom'
import { copy } from './copy'
import { motionEaseAt, motionMs, motionValue } from '../../shared/motion'
import { releaseCardHeight, travelCardHeight } from './card-resize'
import { motionReduced } from '../../core/prefs'
import { requestFrame } from '@dsh-claude-style/engine/frame'
import { CARET_FIELD_ATTR, QUIET_ATTR } from '../../constants'
import { SUB_MENU_SHADOW_CSS } from './sub-menu-styles'
import { createSubMenuList } from './sub-menu-list'
import type { createModelRows } from './rows'
import type { HostModelCatalogSnapshot, HostModelEntry, HostModelGroup } from '@dsh-claude-style/contracts/services'

/**
 * The model picker's second level: the search field at the top of the card and
 * the list under it, isolated inside an open ShadowRoot so typing, caret
 * probing, and filtering never wake external document.body MutationObservers or
 * trigger global stylesheet matching.
 */

const FILLED_ATTR = 'data-dsh-claude-field-filled'
const CLEARING_ATTR = 'data-dsh-claude-field-clearing'
const LARGE_CATALOG_THRESHOLD = 12

const CLEAR_SVG = '<svg viewBox="0 0 16 16" width="11" height="11" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><path d="M4 4l8 8M12 4l-8 8"/></svg>'

const GLOW_LAYERS = [[0, 0.8, 7, 0.22], [0.45, 0.55, 8, 0.18], [-0.4, 0.65, 6, 0.16], [0.15, 0.9, 5, 0.14]] as const
const GLOW_SPREAD = 1.5
const GLOW_PEAK_AT = 0.15
const GLOW_STRENGTH_PROPERTY = '--dsh-claude-clear-glow-opacity'

export interface ModelSubMenuOptions {
  rows: ReturnType<typeof createModelRows>
  snapshot(): HostModelCatalogSnapshot | null
  /** The model in force, or null while the catalog is still arriving. */
  current(): { group: HostModelGroup, model: HostModelEntry } | null
  /** Full signature including current selection, used for paint memoization. */
  signature(): string
  /** Catalog-only signature (without current selection) so selecting a model never rebuilds DOM rows. */
  catalogSignature?: () => string
  /** The rows this paint built are in place: the picker hands its label cells over. */
  onPaint?: () => void
  /** The list's height changed (open, query, fold): the card must re-place itself. */
  reposition?: () => void
  /** Commit a model chosen with keyboard navigation in the search field. */
  pickModel?: (provider: string, modelId: string) => void
}

export function createModelSubMenu(options: ModelSubMenuOptions) {
  const rows = options.rows

  const root = buildElement('div', 'dsh-claude-model-sub-host')
  const shadow = root.attachShadow({ mode: 'open' })
  const styleEl = document.createElement('style')
  styleEl.textContent = SUB_MENU_SHADOW_CSS
  const shell = buildElement('div', 'dsh-claude-model-sub-shell')

  const head = buildElement('div', 'dsh-claude-model-search')
  head.setAttribute(QUIET_ATTR, '')
  const box = buildElement('div', 'dsh-claude-model-search-field')
  const field = buildElement('input', 'dsh-claude-model-search-input')
  field.type = 'text'
  field.spellcheck = false
  field.setAttribute('autocomplete', 'off')
  field.setAttribute(CARET_FIELD_ATTR, '')
  const mirror = buildElement('div', 'dsh-claude-model-search-mirror')
  mirror.setAttribute('aria-hidden', 'true')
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

  shell.appendChild(head)
  shell.appendChild(body)
  shadow.appendChild(styleEl)
  shadow.appendChild(shell)

  let painted = ''
  let lastQuery = ''
  let measure: CanvasRenderingContext2D | null = null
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

  function relabel() {
    const hint = copy('searchPlaceholder')
    if (placeholder.textContent !== hint) placeholder.textContent = hint
    if (field.getAttribute('aria-label') !== hint) field.setAttribute('aria-label', hint)
    const name = copy('searchClear')
    if (clear.getAttribute('aria-label') !== name) clear.setAttribute('aria-label', name)
  }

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

  function render() {
    cancelDeferredClear()
    cancelPendingSearch()
    if (body.style.display === 'none') body.style.display = ''
    shell.toggleAttribute('data-reduced', motionReduced())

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

    const card = root.parentElement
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
    }

    if (searched) body.scrollTop = 0
    if (needFilter) list.applyFilter(query)
    else list.syncWindow()

    const isLarge = list.totalCount() > LARGE_CATALOG_THRESHOLD
    card?.toggleAttribute('data-large', isLarge)

    if (searched) {
      list.clearActive()
      if (isOpen && !motionReduced()) {
        body.removeAttribute('data-entering')
        void body.offsetWidth
        body.setAttribute('data-entering', 'true')
        body.addEventListener('animationend', () => {
          body.removeAttribute('data-entering')
        }, { once: true })
      }
      if (!isLarge && card !== null && before > 0) {
        travelCardHeight(card, before, options.reposition)
      } else if (!isLarge && isOpen) {
        options.reposition?.()
      }
    } else if (isOpen && !isLarge) {
      options.reposition?.()
    }
  }

  /** Only toggle FILLED_ATTR while typing; travel text is populated right on clearQuery(). */
  function syncField() {
    box.toggleAttribute(FILLED_ATTR, field.value !== '')
  }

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
      const segment = segments[s]!
      const segmentWidth = measure.measureText(segment).width
      if (segment.trim() !== '') {
        const centre = padLeft + left + segmentWidth / 2
        const half = Math.max(segmentWidth * 0.45, 8) * GLOW_SPREAD
        for (let l = 0; l < GLOW_LAYERS.length; l++) {
          const offset = GLOW_LAYERS[l]![0]
          const radiusShare = GLOW_LAYERS[l]![1]
          const radius = GLOW_LAYERS[l]![2]
          const alpha = Math.round(GLOW_LAYERS[l]![3] * 100)
          const at = (((centre + offset * half) / width) * 100).toFixed(2)
          const size = `${Math.max(half * radiusShare, 2).toFixed(1)}px ${radius}px`
          layers.push(`radial-gradient(ellipse ${size} at ${at}% 100%, color-mix(in srgb, currentColor ${alpha}%, transparent), transparent)`)
        }
      }
      left += segmentWidth
    }
    return layers.join(', ')
  }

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
    if (paint) render()
  }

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

  function emptyField(silent = false) {
    field.value = ''
    field.setSelectionRange(0, 0)
    if (!silent) field.dispatchEvent(new Event('input', { bubbles: true }))
  }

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

  const keepFocus = (event: Event) => {
    if (shadow.activeElement === field) event.preventDefault()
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
    root,
    head,
    body,
    render,
    reset() {
      cancelDeferredClear()
      if (body.style.display === 'none') body.style.display = ''
      painted = ''
    },
    hasQuery() { return field.value !== '' },
    focused() { return shadow.activeElement === field },
    containsFocus() { return shadow.activeElement !== null },
    focus() { field.focus({ preventScroll: true }) },
    type,
    clearQuery,
    forget() {
      cancelDeferredClear()
      cancelPendingSearch()
      emptyField(true)
      settle(false)
      releaseCardHeight()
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
