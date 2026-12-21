import { AUTO_POPOVER_ALL, QUIET_ATTR } from '../../constants'
import { readPrefs } from '../../core/prefs'
import { closestFrom } from '@dsh-claude-style/engine/dom'
import { MODEL_MENU_PANE_ATTRIBUTE } from '@dsh-claude-style/contracts/dom'
import { POPOVER_MARGIN, POPOVER_OPEN_DELAY, canOpenPopover, closeOtherPopovers, createHoverIntent, createPointerWatch, positionAnchoredPopover, registerPopover, removeStrayNodes, setMenuPopoverOpen, unregisterPopover } from '../../shared/popover'
import { pageViewport } from '../../shared/page-zoom'
import { releaseCardHeight } from './card-resize'
import { createModelSubMenu } from './sub-menu'

/**
 * The model picker's cards: the open, close, dwell and placement of the
 * level-1 list, the More-models card beside it, and the side card a plugin
 * option's pane takes when it opens. The cards are separate boxes with a
 * sliver of desktop between them, so the pointer is tracked while one is up
 * and the gap counts as still inside; the rows themselves are painted by the
 * feature's pass (model-picker.ts), which the cards call back on every open
 * through `onOpen`.
 */
export function createModelCards(options: {
  /** Load the catalog and repaint level 1's rows: a card opening repaints from scratch. */
  onOpen(): void
  /** Build level 2's content module when its card is first built (sub-menu.ts). */
  createSub(): ReturnType<typeof createModelSubMenu>
  /** The box the cards hang from: the seat box, with the trigger as its stand-in. */
  anchor(): HTMLElement | null
  /** The trigger the open card hands the focus back to on close. */
  trigger(): HTMLButtonElement | null
  /** Independent registry identity for a picker mounted outside the composer. */
  popoverKey?: string
  owner?: string
  /** Called right after the cards leave the document so row-owned tooltips release too. */
  onDrop?: () => void
  /** Called after the open cards fold, so features drawn inside the card reset with them. */
  onClose?: () => void
  /** Called before the More-models card opens; an open plugin pane yields to it. */
  onOpenSub?: () => void
  /** Called when the open plugin pane yields as the pointer returns to a level-1 row. */
  onPaneClose?: () => void
  /** Whether the open pane stays through focus when the pointer leaves; false while it is only a hover preview. */
  panePinned?(): boolean
}) {
  const popoverKey = options.popoverKey ?? 'model'
  const owner = options.owner ?? 'composer'
  const popoverSelector = `.dsh-claude-model-popover[data-dsh-claude-model-owner="${owner}"]`
  let modelPop: HTMLElement | null = null
  let modelSubPop: HTMLElement | null = null
  let modelPanePop: HTMLElement | null = null
  let modelBody: HTMLElement | null = null
  let modelPaneHost: HTMLElement | null = null
  let modelFooter: HTMLElement | null = null
  /** Level 2's content: the search field and the list it filters (features/model/sub-menu.ts). */
  let modelSub: ReturnType<typeof createModelSubMenu> | null = null
  /**
   * The picker is two cards wide, and the level-2 card only cancels a pending
   * close once the pointer is ON it — so the grace has to cover the journey
   * from a level-1 row, across the gap, onto the sub card. At the shared 100ms
   * a slow traverse ran it out and both cards folded up mid-journey.
   */
  const MODEL_CLOSE_DELAY = 150
  /** Pending fold of the open side card while the pointer is still crossing level 1. */
  let sideFoldTimer: ReturnType<typeof setTimeout> | null = null

  function cancelSideFold() {
    if (sideFoldTimer !== null) {
      clearTimeout(sideFoldTimer)
      sideFoldTimer = null
    }
  }

  function cancelCloseModel() {
    modelHoverIntent.cancel()
    cancelSideFold()
  }

  /** Whether the hover preference covers this picker: the `all` scope alone. */
  function hoverOn() {
    return readPrefs().autoPopover === AUTO_POPOVER_ALL
  }

  function scheduleCloseModel() {
    modelHoverIntent.scheduleClose()
  }

  /**
   * Where the pointer last was, tracked only while a card is up. The two cards
   * are separate boxes with a sliver of desktop between them, and a pointer
   * crossing that sliver has not left the picker — without this the grace
   * simply runs out mid-gap and both cards fold. The watch goes with the card:
   * a generation torn down while the card stands would otherwise leave its
   * document listener, and the closure behind it, for the page's life.
   */
  const pointerWatch = createPointerWatch()
  function trackPointerWhileOpen() {
    const wanted = modelPop !== null && modelPop.getAttribute('data-open') === 'true'
    if (wanted) pointerWatch.bind()
    else pointerWatch.unbind()
  }

  /** True while the tracked pointer sits within one card's box, with the same
   *  8px band of desktop around it that covers the sliver of gap between the
   *  two cards. */
  function pointerInCardBox(card: HTMLElement | null) {
    if (card === null || card.getAttribute('data-open') !== 'true') return false
    return pointerWatch.inBox(card, 8)
  }

  /** True while the pointer sits in any card, or in the gap between them. */
  function pointerInPicker() {
    return pointerInCardBox(modelPop) || pointerInCardBox(modelSubPop) || pointerInCardBox(modelPanePop)
  }

  function cardOpen(card: HTMLElement | null) {
    return card !== null && card.getAttribute('data-open') === 'true'
  }

  function openSideCard() {
    if (cardOpen(modelPanePop)) return modelPanePop
    if (cardOpen(modelSubPop)) return modelSubPop
    return null
  }

  /** Close on leave. The gap between the cards is the intent's keep-alive
   *  (pointerInPicker as stillInside), so reaching here means the pointer is
   *  genuinely away from every card. */
  function closeModelIfAway() {
    // A reader typing in the open side card's field is still using it:
    // shrinking the card on collapse must not fold it out from under them.
    // Pressing elsewhere or Escape closes it then.
    const side = openSideCard()
    if (side !== null && side.contains(document.activeElement) && (side !== modelPanePop || options.panePinned?.() !== false)) return
    closeModelPopovers()
  }

  // The picker takes part in the shared popover rule (shared/popover.ts): one
  // entry for BOTH levels, so opening the More-models card never folds the
  // card that carries it.
  const modelHoverIntent = createHoverIntent(openModelPopover, closeModelIfAway, POPOVER_OPEN_DELAY, MODEL_CLOSE_DELAY, pointerInPicker)
  registerPopover(popoverKey, closeModelPopovers)

  function closeModelPopovers() {
    cancelCloseModel()
    // The shared registry calls every closer on each hand-off, and the host
    // feeds the composer's focus changes through the same path. A picker that
    // is already down has nothing to fold: forgetting it here repaints the
    // whole model list while the reader is typing, which causes a multi-second stall.
    const mainOpen = modelPop !== null && modelPop.getAttribute('data-open') === 'true'
    const subOpen = cardOpen(modelSubPop)
    const paneOpen = cardOpen(modelPanePop)
    const hasQuery = modelSub !== null && modelSub.hasQuery()
    if (!mainOpen && !subOpen && !paneOpen && !hasQuery) return
    if (modelSub !== null) modelSub.forget()
    if (mainOpen && modelPop !== null) setMenuPopoverOpen(modelPop, false, options.trigger())
    if (subOpen && modelSubPop !== null) setMenuPopoverOpen(modelSubPop, false)
    if (paneOpen) closePaneCard()
    options.onClose?.()
  }

  function foldSubMenu() {
    cancelSideFold()
    if (modelSubPop?.getAttribute('data-open') !== 'true') return
    modelSub?.forget()
    setMenuPopoverOpen(modelSubPop, false)
  }

  /** Fold the pane's side card, keeping its plugin mount until its owner clears it. */
  function closePaneCard() {
    cancelSideFold()
    const pane = modelPanePop
    if (pane === null || !cardOpen(pane)) return false
    setMenuPopoverOpen(pane, false)
    pane.removeAttribute('aria-label')
    return true
  }

  function openModelPopover() {
    const trigger = options.trigger()
    if (!canOpenPopover(trigger)) return
    cancelCloseModel()
    // One card at a time: the second level is this same choice and stays,
    // every other popover folds (the level's card hangs from the same box, so
    // leaving it up would stack two panels over one corner).
    closeOtherPopovers(popoverKey)
    foldSubMenu()
    // A card opening repaints from scratch: its countdowns were drawn at
    // whatever minute it was last on screen, and a closed card is not part of
    // any signature (rateSignature).
    options.onOpen()
    positionModelPopovers()
    if (modelPop) {
      modelPop.id ||= `dsh-claude-model-menu-${owner}`
      trigger?.setAttribute('aria-controls', modelPop.id)
      setMenuPopoverOpen(modelPop, true, trigger)
    }
  }

  function openModelSub(focusField?: boolean) {
    if (!canOpenPopover(options.trigger())) return
    cancelCloseModel()
    options.onOpenSub?.()
    closePaneCard()
    // Open BEFORE placing: the placement pass reads the sub card only while
    // it is marked open, so positioning first would skip it and leave the
    // card at its previous position — every open has to place it fresh.
    if (modelSubPop) setMenuPopoverOpen(modelSubPop, true)
    if (modelSub !== null) {
      modelSub.reset()
      modelSub.render()
      // A press on the More-models cell is a reader asking to look a model up:
      // the field takes the focus. A card the hover opened leaves the focus
      // where the reader had it, since they asked for nothing.
      if (focusField === true) modelSub.focus()
    }
    positionModelPopovers()
  }

  function positionModelPopovers() {
    trackPointerWhileOpen()
    const anchor = options.anchor()
    if (!anchor || !modelPop) return
    // From the box, not the model's button: it is the row's one item and its
    // right edge is what the cards hang from (seat-box.ts).
    const pos = positionAnchoredPopover(anchor, modelPop, { side: 'above', gap: 6 })
    const side = cardOpen(modelPanePop) ? modelPanePop : cardOpen(modelSubPop) ? modelSubPop : null
    if (side !== null) {
      const w2 = side.offsetWidth
      const h2 = side.offsetHeight
      const h1 = modelPop.offsetHeight
      // The window in the same pixels as the cards' sizes and the
      // position the first level just took (shared/page-zoom.ts).
      const viewport = pageViewport()
      // Beside the first level; flip to its left when the viewport is tight.
      let x2 = pos.x + modelPop.offsetWidth + 2
      if (x2 + w2 > viewport.width - POPOVER_MARGIN) x2 = Math.max(POPOVER_MARGIN, pos.x - 4 - w2)
      // Bottom-aligned with the first level; a level 2 TALLER than level 1
      // keeps its top instead, so it cannot push itself off the top edge.
      let y2 = pos.y + Math.max(0, h1 - h2)
      y2 = Math.max(POPOVER_MARGIN, Math.min(y2, viewport.height - h2 - POPOVER_MARGIN))
      side.style.left = `${x2}px`
      side.style.top = `${y2}px`
    }
  }

  /** Whether this call built either card's nodes fresh; the caller drops its render signature. */
  function ensureModelChrome() {
    let rebuilt = false
    // Idempotence guard, not just a null check: the picker's own teardown
    // sweep, or a hot-reload generation's stray sweep, can REMOVE the
    // popover node while the closure still references it. With a null-only
    // check the reference stays non-null-but-detached and is never rebuilt
    // — the trigger then toggles a popover that is not in the document and
    // the picker silently loses its click effect. The account footer's
    // equivalent guard (footArea.contains) is the established pattern.
    // Rebuilding also re-points the body and footer children; the rebuild is
    // answered to the caller, whose next paint drops its render signature and
    // fills the fresh nodes before the card can be seen.
    if (modelPop === null || modelPop.parentElement === null) {
      rebuilt = true
      modelPop = document.createElement('div')
      modelPop.className = 'dsh-claude-popover-card dsh-claude-model-popover'
      modelPop.setAttribute('data-dsh-claude-model-owner', owner)
      modelPop.setAttribute(QUIET_ATTR, '')
      setMenuPopoverOpen(modelPop, false)
      modelBody = document.createElement('div')
      modelBody.className = 'dsh-claude-popover-body'
      modelPop.appendChild(modelBody)
      modelFooter = document.createElement('div')
      modelFooter.className = 'dsh-claude-model-footer'
      modelPop.appendChild(modelFooter)
      modelPop.addEventListener('mouseenter', cancelCloseModel)
      // The side card belongs to the row that opened it: while it is up, the
      // pointer landing anywhere else on the first level (a model row, bare
      // card) folds it — the first level itself stays open, it is the
      // hover-intent host. Delegated mouseover, not mouseenter: moving from
      // the row to a model row never crosses the popover's boundary, so a
      // boundary event would never fire.
      modelPop.addEventListener('mouseover', e => {
        const side = openSideCard()
        if (side === null) return
        if (closestFrom(e.target, '.dsh-claude-model-cell')) {
          cancelSideFold()
          return
        }
        if (side === modelPanePop) {
          const paneButton = closestFrom(e.target, `[${MODEL_MENU_PANE_ATTRIBUTE}]`)
          if (paneButton !== null && !(paneButton instanceof HTMLButtonElement && paneButton.disabled)) {
            cancelSideFold()
            return
          }
        }
        // Delayed, not immediate: the side card sits BESIDE level 1, so a
        // pointer on its way from the owning row to the side card crosses
        // level 1's own rows — folding on the spot made that journey
        // impossible at any speed. Folding now waits out the same grace, and
        // stands down only when the pointer has meanwhile reached the side
        // card itself: the pointer still being on level 1 means it left the
        // row that owns the side card, which is exactly when it folds.
        cancelSideFold()
        sideFoldTimer = setTimeout(() => {
          sideFoldTimer = null
          if (pointerInCardBox(side)) return
          if (side === modelPanePop) {
            if (options.onPaneClose !== undefined) options.onPaneClose()
            else closePaneCard()
          } else {
            foldSubMenu()
          }
        }, MODEL_CLOSE_DELAY)
      })
      modelPop.addEventListener('mouseleave', scheduleCloseModel)
      document.body.appendChild(modelPop)
    }
    if (modelSubPop === null || modelSubPop.parentElement === null) {
      rebuilt = true
      modelSubPop = document.createElement('div')
      modelSubPop.className = 'dsh-claude-popover-card dsh-claude-model-popover dsh-claude-model-popover-sub'
      modelSubPop.setAttribute('data-dsh-claude-model-owner', owner)
      modelSubPop.setAttribute(QUIET_ATTR, '')
      setMenuPopoverOpen(modelSubPop, false)
      modelSub = options.createSub()
      // The field is pinned above the list: the reader sees what they typed
      // while they scroll the matches under it, the way level 1 keeps its
      // footer still. Only the body scrolls (the sheet).
      modelSubPop.appendChild(modelSub.head)
      modelSubPop.appendChild(modelSub.body)
      // The card holds the reader's typing, so a press anywhere inside it must
      // not be read as a press outside: the scheduler's own `owns` covers it.
      modelSubPop.addEventListener('mouseenter', cancelCloseModel)
      modelSubPop.addEventListener('mouseleave', scheduleCloseModel)
      document.body.appendChild(modelSubPop)
    }
    if (modelPanePop === null || modelPanePop.parentElement === null) {
      rebuilt = true
      modelPanePop = document.createElement('div')
      modelPanePop.className = 'dsh-claude-popover-card dsh-claude-model-popover dsh-claude-model-popover-sub'
      modelPanePop.setAttribute('data-dsh-claude-model-owner', owner)
      modelPanePop.setAttribute(QUIET_ATTR, '')
      setMenuPopoverOpen(modelPanePop, false)
      modelPaneHost = document.createElement('div')
      modelPaneHost.className = 'dsh-claude-model-pane-body'
      modelPanePop.appendChild(modelPaneHost)
      modelPanePop.addEventListener('mouseenter', cancelCloseModel)
      modelPanePop.addEventListener('mouseleave', scheduleCloseModel)
      document.body.appendChild(modelPanePop)
    }
    return rebuilt
  }

  /**
   * The More-models cell drills in on the same dwell/grace as the trigger. Held
   * here rather than built inside the returned object, so dispose can cancel a
   * dwell still waiting: its timer would otherwise fire into a feature that has
   * been torn down and open a card nothing owns.
   */
  const subIntent = createHoverIntent(openModelSub, closeModelIfAway, POPOVER_OPEN_DELAY, MODEL_CLOSE_DELAY, pointerInPicker)

  return {
    body: () => modelBody,
    paneHost: () => modelPaneHost,
    footer: () => modelFooter,
    popover: () => modelPop,
    subPopover: () => modelSubPop,
    panePopover: () => modelPanePop,
    sub: () => modelSub,
    mainOpen() { return modelPop !== null && modelPop.getAttribute('data-open') === 'true' },
    subOpen() { return modelSubPop !== null && modelSubPop.getAttribute('data-open') === 'true' },
    paneOpen() { return cardOpen(modelPanePop) },
    hoverOn,
    scheduleOpenMain: () => modelHoverIntent.scheduleOpen(),
    scheduleClose: scheduleCloseModel,
    subIntent,
    openMain: openModelPopover,
    openSub: openModelSub,
    closeAll: closeModelPopovers,
    closeSub() { foldSubMenu() },
    position: positionModelPopovers,
    showPane(title: string) {
      if (modelPop === null || modelPanePop === null) return
      foldSubMenu()
      if (modelPanePop.getAttribute('aria-label') !== title) modelPanePop.setAttribute('aria-label', title)
      if (!cardOpen(modelPanePop)) {
        setMenuPopoverOpen(modelPanePop, true)
        modelPanePop.setAttribute('role', 'group')
      }
      positionModelPopovers()
    },
    hidePane() {
      if (closePaneCard()) positionModelPopovers()
    },
    ensureChrome: ensureModelChrome,
    sweep() { removeStrayNodes(document, popoverSelector, [modelPop, modelSubPop, modelPanePop]) },
    /** Take the cards out of the document and forget their nodes; the seat is the pass's to sweep. */
    dropNodes() {
      options.onClose?.()
      modelSub?.release()
      removeStrayNodes(document, popoverSelector, [])
      options.onDrop?.()
      modelPop = null
      modelSubPop = null
      modelPanePop = null
      modelBody = null
      modelPaneHost = null
      modelFooter = null
      modelSub = null
      pointerWatch.unbind()
      cancelCloseModel()
    },
    /** Leave the shared popover registry, with no dwell left waiting to open a card, and stop a travel whose animation would outlive this generation. */
    dispose() {
      subIntent.cancel()
      cancelCloseModel()
      unregisterPopover(popoverKey)
      modelSub?.release()
      releaseCardHeight()
    },
  }
}
