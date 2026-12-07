import { COMPOSER_ATTR, COMPOSER_HIDDEN_ATTR, HOME_LAYOUT_STUDIO, MOBILE_PORTRAIT_ATTR, PART_ATTR, STAMPED_PART_ATTR, TRANSCRIPT_ATTR } from '../../constants'
import { CHAT_FLOW_SELECTOR, COMPOSER_ATTACHMENT_RAIL_SELECTOR, COMPOSER_CARD_SELECTOR, COMPOSER_FILE_INPUT_SELECTOR, COMPOSER_INPUT_SELECTOR, COMPOSER_PLACEHOLDER_SELECTOR, COMPOSER_VARIANT_ATTRIBUTE, CONVERSATION_VIEW_CONTEXT, CONVERSATION_VIEW_STATS, CONVERSATION_VIEW_TRAJECTORY, MOBILE_PORTRAIT_SELECTOR, PERMISSION_SLOT_SELECTOR, PERMISSION_TRIGGER_SELECTOR, PHASE_ATTRIBUTE, SIDEBAR_CHAT_SELECTOR } from '@dsh-claude-style/contracts/dom'
import { batchAdditions, subscribeMutations } from '@dsh-claude-style/engine/bus'
import { requestFrame } from '@dsh-claude-style/engine/frame'
import { conversationColumn } from '@dsh-claude-style/engine/chat-dom'
import { COMPOSER_STACK, closestComposerCard, conversationSessionId, conversationViewPreference, findAccessTrigger, findComposerRowIn, findPageComposerSeat, findConversationScroller, findConversationSession, findHeroRoot, observeComposerCards, observeComposerPlaceholders } from '@dsh-claude-style/engine/host'
import { composerRestyleRetired, readPrefs } from '../../core/prefs'
import type { HostContext } from '@dsh-claude-style/engine/host'
import type { FeatureHandle, RepositionReason } from '@dsh-claude-style/engine/scheduler'
import type { FeatureUi } from '../../core/feature'
import type manifest from './composer.manifest'
import { closestFrom, setAttributeIfChanged } from '@dsh-claude-style/engine/dom'
import { writeScroll } from '@dsh-claude-style/engine/scroll-owner'
import { captureComposerCaret, composerComposing, focusKeepingComposerCaret } from '../../shared/composer-caret'
import { createPlaceholderCopy, SYNTHETIC_ATTR } from './placeholder-copy'
import { createComposerResponsive } from './responsive'
import { createComposerViewportFollow } from './visual-viewport'

/** Inspection views where the host's composer seat stands down; content and plugin views keep it. */
const COMPOSER_HIDDEN_VIEWS: ReadonlySet<string> = new Set([CONVERSATION_VIEW_TRAJECTORY, CONVERSATION_VIEW_CONTEXT, CONVERSATION_VIEW_STATS])

/** What other features read off the composer's reading (ui.composer). */
export interface ComposerHandle extends FeatureHandle {
  isHero(): boolean
  heroCard(): HTMLElement | null
  cards(): readonly HTMLElement[]
  isActive(): boolean
  isStudioHome(): boolean
  isChatHidden(): boolean
}

/**
 * The composer's own layout: one feature for the whole input area.
 *
 * Each pass starts here. It reads the page's composer state once — whether
 * the host shows the hero composer, and whether the restyle applies to it —
 * and every other feature reads that answer through `ui.composer` for the
 * rest of the pass. From the same reading it writes what the stylesheet
 * keys on: the hero/inline variant on the cards and their stack, the
 * composer gate on <body>, the attachment state and tiles, and whether the
 * chat tab (the composer's only view) is up. The scheduler triggers its
 * behaviours through hooks: a press on the inline card focuses the editor, a
 * composer input refreshes the hint's synthetic placeholder, and the transcript
 * follows the card when it changes height. The idle hint's own words live
 * here too — they read the same card state this reading produces.
 */
export function install(_ctx: HostContext, ui: FeatureUi<typeof manifest>) {
  let hero = false
  let active = false
  let studioHome = false
  let heroCard: HTMLElement | null = null
  let cardsDirty = true
  let lastCards: readonly HTMLElement[] | null = null
  let lastPlaceholders: readonly HTMLElement[] | null = null
  let lastActive = false
  let lastHero = false
  let lastStudioHome = false
  /** The idle hint's own words, and the synthetic placeholder that carries them. */
  const cards = observeComposerCards(() => { cardsDirty = true })
  const placeholders = observeComposerPlaceholders()
  const placeholderCopy = createPlaceholderCopy(cards, placeholders, composerComposing)
  const responsive = createComposerResponsive()
  const stopViewportFollow = createComposerViewportFollow()
  /**
   * The attachment tiles the skin marked, read once at install so a generation
   * whose teardown a hot reload dropped still has its marks swept.
   */
  const markedTiles = new Set<Element>(document.querySelectorAll(`[data-dsh-claude-attachment]`))

  /**
   * A composition has landed: the hint's writes were held back while one was in
   * flight, and the host's own flag may still stand when this listener runs, so
   * the settle waits for the frame after it.
   */
  const onCompositionEnd = () => {
    cardsDirty = true
    requestFrame({ write() { placeholderCopy.settle(hero, active) } })
  }
  document.addEventListener('compositionend', onCompositionEnd, true)

  /**
   * Read the page's composer state. The host marks the conversation root
   * `data-phase="hero"` exactly when it renders the hero composer (no
   * session yet, or a blank one), so that marker is the whole test; the
   * composer-scope preference then decides whether the restyle covers the
   * page.
   */
  function readState() {
    // The engine's hero root skips the sidebar's docked conversation: a blank
    // sub-agent session carries the same marker but is not this page's start
    // screen.
    hero = findHeroRoot() !== null
    const scope = readPrefs().composerScope
    active = !composerRestyleRetired && (scope === 'all' || (hero ? scope === 'hero' : scope === 'conversation'))
    studioHome = hero && readPrefs().homeLayout === HOME_LAYOUT_STUDIO
  }

  /**
   * Mirror the variant onto every card and its composerStack ancestor, so
   * stack-scoped rules read an attribute instead of re-deriving hero/inline
   * through :has() on every DOM mutation. Write only when the value differs
   * (re-setting the same value still invalidates the element's styles), and
   * once per stack even when several cards share one.
   *
   * The studio home layout draws its composer in the conversation's
   * single-line form, so a studio hero page stamps `inline`, not `hero`.
   */
  function syncVariant(cards: readonly HTMLElement[]) {
    const stacks = new Map<Element, string>()
    for (const card of cards) {
      // A docked conversation keeps the inline form even on a hero page: it is
      // never the page's own start screen.
      const docked = card.closest(SIDEBAR_CHAT_SELECTOR) !== null
      const value = hero && !studioHome && !docked ? 'hero' : 'inline'
      setAttributeIfChanged(card, COMPOSER_VARIANT_ATTRIBUTE, value)
      const stack = card.closest(COMPOSER_STACK)
      if (stack !== null && stacks.get(stack) !== 'hero') stacks.set(stack, value)
    }
    for (const [stack, value] of stacks) setAttributeIfChanged(stack, COMPOSER_VARIANT_ATTRIBUTE, value)
  }

  /**
   * The attachment rails inside a card (ui-attachment): the shell rail and
   * its scrolling inner rail, both `_rail`, the local name the host's own
   * stylesheet carries. Nothing in the parts tables names the rail, so the
   * skin reads it by that local name here (D3).
   */
  const ATTACHMENT_RAIL = '[data-dsh-claude-part~="attachment-rail"]'
  /**
   * The shell rail as ui-attachment draws it, for a card whose nodes the parts
   * walk has not carried into a region yet: the element the host mounts after
   * the restyle was told the card carries no attachment.
   */
  const ATTACHMENT_SHELL_RAIL = COMPOSER_ATTACHMENT_RAIL_SELECTOR
  /**
   * Anything in a card that means it carries attachments: an image tile
   * (`_imageItem`, `_thumbnail`), or any item, image or file card
   * (FileCard's `_card`) on a rail.
   */
  const ATTACHMENT_PRESENT = `[data-dsh-claude-part~="attachment-image-item"], [data-dsh-claude-part~="attachment-thumbnail"], ${ATTACHMENT_RAIL} :is([data-dsh-claude-part~="attachment-item"], img, [data-dsh-claude-part~="composer-card-box"]), ${ATTACHMENT_SHELL_RAIL} :is([data-dsh-claude-part~="attachment-item"], [class*="_imageItem"], img, [data-dsh-claude-part~="composer-card-box"], [class*="_card"])`
  /**
   * The attachment tiles the stylesheet reshapes into thumbnails. They are
   * found here once per pass and marked, so the rules read one attribute
   * instead of re-running this list, with its structural :has(img), on
   * every DOM change.
   */
  const ATTACHMENT_TILES = `${ATTACHMENT_RAIL} :is([data-dsh-claude-part~="attachment-image-item"], [data-dsh-claude-part~="attachment-thumbnail"], [data-dsh-claude-part~="attachment-item"]:has(img), [data-dsh-claude-part~="composer-card-box"]:has(img))`
  const ATTACHMENT_TILE_ATTR = 'data-dsh-claude-attachment'
  /** The pass's mark on a card holding attachments, which the host submits without any text. */
  const ATTACHED_ATTR = 'data-has-attachments'
  /**
   * The card's attachment nodes, as the restyle looks for them. A card the host
   * has rebuilt holds them where neither the parts walk nor a class name says
   * so yet; the rail from the pass before is what says so then.
   */
  const ATTACHMENT_ANYWHERE = ':is([data-dsh-claude-part~="attachment-image-item"], [data-dsh-claude-part~="attachment-thumbnail"], [data-dsh-claude-part~="attachment-item"], [data-dsh-claude-part~="composer-card-box"], [class*="_imageItem"], [class*="_thumbnail"], [class*="_card"])'
  /**
   * The card a node was last seen holding attachments in, kept after the node
   * leaves the page: the host unmounts the rail and mounts it again as one
   * draft, and a rail the page has just lost is the card's own, on its way back.
   */
  const lastHolder = new WeakMap<Element, Element>()
  /** The nodes whose card that list answers for while they stand off the page, with the pass each was lost in. */
  const heldNodes = new Map<Element, number>()
  /** The passes run so far, so a lost rail answers for the one pass that reads the card next. */
  let passCount = 0

  /**
   * Mark the cards that carry attachments, and the tiles inside them, and keep
   * the rail that answers for a card the host has just rebuilt: the host unmounts
   * the rail and mounts it again as one draft, so the pass that reads the card
   * after that commit finds the rail in the node list every matched node's
   * holder was read to.
   */
  function syncAttachments(cards: readonly HTMLElement[]) {
    passCount += 1
    const tiles = new Set<Element>()
    for (const card of cards) {
      const held = heldNodes.size > 0 && [...heldNodes.keys()].some(node => lastHolder.get(node) === card)
      const carries = active && (card.querySelector(ATTACHMENT_PRESENT) !== null || held)
      if (carries) {
        setAttributeIfChanged(card, ATTACHED_ATTR, 'true')
        for (const tile of card.querySelectorAll(ATTACHMENT_TILES)) tiles.add(tile)
      } else {
        card.removeAttribute(ATTACHED_ATTR)
      }
    }
    // The skin wrote every mark, so the sweep reads its own registry (D40)
    // rather than querying the document for the attribute each pass.
    for (const marked of markedTiles) {
      if (tiles.has(marked) && marked.isConnected) continue
      if (marked.isConnected) marked.removeAttribute(ATTACHMENT_TILE_ATTR)
      markedTiles.delete(marked)
    }
    for (const tile of tiles) {
      tile.toggleAttribute(ATTACHMENT_TILE_ATTR, true)
      markedTiles.add(tile)
    }
    // The rail answering for a card in the middle of a rebuild is the one the
    // page has just lost: it answers for the pass that reads the card after
    // the commit, and a node back on the page keeps its card from then on.
    for (const [node, lostIn] of [...heldNodes]) {
      if (node.isConnected || lostIn < passCount - 1) heldNodes.delete(node)
    }
    if (!active) heldNodes.clear()
    for (const card of cards) {
      for (const node of card.querySelectorAll(ATTACHMENT_ANYWHERE)) {
        lastHolder.set(node, card)
        if (!node.isConnected && !heldNodes.has(node)) heldNodes.set(node, passCount)
      }
    }
  }

  const CONTROL_ATTR = 'data-dsh-claude-control'
  /** Set on a primary button the card keeps off the page, so the one left standing takes the press (inline.css). */
  const HIDDEN_ATTR = 'data-dsh-claude-control-hidden'
  /** Whether the card's draft is empty, which the send button's ghost and the one standing primary button read. */
  const DRAFT_EMPTY_ATTR = 'data-dsh-claude-draft-empty'
  /**
   * The card's primary button, as the host draws it: the trailing row's button
   * the parts walk marked as the composer's primary one.
   */
  const TRAILING_SELECTOR = '[data-dsh-claude-part~="trailing"]'
  const PRIMARY_SELECTOR = `${TRAILING_SELECTOR} button[data-dsh-claude-part~="composer-primary"]`
  const CARD_SCOPE_SELECTOR = `${COMPOSER_CARD_SELECTOR}, ${PERMISSION_SLOT_SELECTOR}`

  /**
   * Mark each host control on the composer with what it is, so the
   * stylesheets key on `data-dsh-claude-control` instead of the host's
   * button text — text that changes with the shell language and with each
   * host release. Read from the host's structure (InputBar):
   *   commands — the tools row's `+`, the one button that opens a listbox;
   *   stop / send — the trailing row's primary buttons, told apart by their
   *     glyph: stop draws a rect, the submit arrow a path (queue and steer
   *     are the same submit button under another label). A running
   *     continuable subagent makes the row carry two of them, the host's
   *     stop button beside the submit;
   *   access — the button the permission slot renders (host.ts).
   */
  function syncControls(cards: readonly HTMLElement[]) {
    for (const card of cards) {
      // A docked card's row is outside the part walk, so the sheet's toolbar
      // rules never reach it: the host's own row wraps, and the trailing model
      // cluster falls onto a second line with room to spare. Name the row so
      // inline.css lays it out exactly like the primary card's: the stamp is
      // what the finished sheet reads, the part mark what the pass's readers do (D101).
      const row = findComposerRowIn(card)
      if (row !== null) {
        setAttributeIfChanged(row, STAMPED_PART_ATTR, 'row')
        setAttributeIfChanged(row, PART_ATTR, 'row')
      }
      const commands = card.querySelector('[data-dsh-claude-part~="tools"] button[aria-haspopup="listbox"]')
      if (commands !== null) setAttributeIfChanged(commands, CONTROL_ATTR, 'commands')
      const primaries = card.querySelectorAll<HTMLElement>(PRIMARY_SELECTOR)
      let stop: HTMLElement | null = null
      let send: HTMLElement | null = null
      for (const button of primaries) {
        const control = button.querySelector('svg rect') !== null ? 'stop' : 'send'
        setAttributeIfChanged(button, CONTROL_ATTR, control)
        if (control === 'stop') stop ??= button
        else send ??= button
      }
      // Two buttons stand in one place, so the draft decides which of them the
      // page keeps: an empty card leaves the stop, one with text or attachments
      // the submit, which the host enables on the same condition.
      const submitLive = !card.hasAttribute(DRAFT_EMPTY_ATTR) || card.hasAttribute(ATTACHED_ATTR)
      const standing = stop === null || send === null
        ? stop ?? send
        : submitLive ? send : stop
      for (const button of primaries) {
        const hidden = button !== standing
        if (hidden !== button.hasAttribute(HIDDEN_ATTR)) button.toggleAttribute(HIDDEN_ATTR, hidden)
      }
    }
    for (const card of cards) {
      // The fallback keeps a host that renders the slot outside a card marked.
      const access = card.querySelector<HTMLElement>(PERMISSION_TRIGGER_SELECTOR) ?? (cards.length === 1 ? findAccessTrigger() : null)
      if (access !== null) setAttributeIfChanged(access, CONTROL_ATTR, 'access')
    }
  }

  /**
   * Mark the cards whose draft is empty. The host's editor shows its
   * placeholder exactly then (DraftEditor's `data-composer-placeholder`),
   * and the send button's ghost and ready looks key on this mark — as a
   * stylesheet test (`card:has(placeholder) button`) it made every DOM
   * change re-match the whole document. The placeholder comes and goes as a
   * DOM change, so the pass that follows it moves the mark in the same frame.
   *
   * The host's own placeholder is what this mark follows, and the skin's
   * stand-in is not the host's: the stand-in stands where the host draws no
   * hint of its own, on a card that holds an attachment. Counting it would
   * mark a card whose reader has typed a draft as empty.
   */
  function syncDraftState(cards: readonly HTMLElement[]) {
    for (const card of cards) {
      const hostHint = card.querySelector<HTMLElement>(`${COMPOSER_PLACEHOLDER_SELECTOR}:not([${SYNTHETIC_ATTR}])`)
      card.toggleAttribute(DRAFT_EMPTY_ATTR, hostHint !== null)
    }
  }

  let hiddenRoot: Element | null = null
  let transcriptRoot: Element | null = null
  /** Whether the composer is restyled but the chat tab is not up, as of the last pass. */
  let chatHidden = false
  const portraitCards = new Set<HTMLElement>()

  /**
   * The two marks the conversation root carries for the composer's place.
   *
   * The host mounts the seat on every view. The saved view id is its stable
   * identity, written before React commits the selection (D3): inspection
   * views hide the composer, while chat, reader and other content views keep
   * it. No usable saved value means chat. The mark rides the conversation
   * root rather than <body>, so a view switch invalidates that subtree alone
   * (D9).
   *
   * The second mark says the transcript is mounted. The host grants the
   * seat's pin, the bar behind the card and the view area's content-sized
   * height from `data-phase="active"` alone, so a phase mark landing on
   * `hero` or `settling` with the column already up drops all three and leaves
   * the composer standing in the middle of the rows, which paint on below it
   * (inline.css follows this mark as it follows the phase). Written only while
   * the restyle covers the page: the sheet holding those rules is dropped
   * whole otherwise.
   */
  function syncRootMarks() {
    const root = closestFrom(findPageComposerSeat(), `[${PHASE_ATTRIBUTE}]`)
    const view = conversationViewPreference(conversationSessionId(findConversationSession()))
    chatHidden = active && view !== null && COMPOSER_HIDDEN_VIEWS.has(view)
    if (root !== hiddenRoot) {
      hiddenRoot?.removeAttribute(COMPOSER_HIDDEN_ATTR)
      hiddenRoot = root
    }
    hiddenRoot?.toggleAttribute(COMPOSER_HIDDEN_ATTR, chatHidden)
    if (root !== transcriptRoot) {
      transcriptRoot?.removeAttribute(TRANSCRIPT_ATTR)
      transcriptRoot = root
    }
    transcriptRoot?.toggleAttribute(TRANSCRIPT_ATTR, active && conversationColumn() !== null)
  }

  /**
   * The portrait layer a mobile remote plugin applies to the desktop GUI (D3):
   * it floats the composer's controls with transforms of its own, so the
   * stylesheet scopes the skin's own placement of the send and stop buttons by
   * this mark, carried on the cards themselves. Read every pass — the layer
   * installs and reverts with the viewport.
   */
  function syncMobilePortrait(found: readonly HTMLElement[]) {
    const portrait = active && document.body.matches(MOBILE_PORTRAIT_SELECTOR)
    if (!portrait && portraitCards.size === 0) return
    const next = new Set(portrait ? found : [])
    for (const card of portraitCards) if (!next.has(card)) card.removeAttribute(MOBILE_PORTRAIT_ATTR)
    for (const card of next) card.toggleAttribute(MOBILE_PORTRAIT_ATTR, true)
    portraitCards.clear()
    for (const card of next) portraitCards.add(card)
  }

  function variantDrifted(found: readonly HTMLElement[]) {
    for (let i = 0; i < found.length; i += 1) {
      const variant = found[i].getAttribute(COMPOSER_VARIANT_ATTRIBUTE)
      if (variant !== 'hero' && variant !== 'inline') return true
    }
    return false
  }

  function syncComposer() {
    readState()
    const found = cards.all()
    const currentPlaceholders = placeholders.all()
    const stateChanged = active !== lastActive || hero !== lastHero || studioHome !== lastStudioHome
    const needsCardSync = cardsDirty || stateChanged || found !== lastCards || currentPlaceholders !== lastPlaceholders || heldNodes.size > 0 || variantDrifted(found)
    heroCard = hero ? found.find(card => card.closest(SIDEBAR_CHAT_SELECTOR) === null) ?? null : null
    if (needsCardSync) syncVariant(found)
    document.body.toggleAttribute(COMPOSER_ATTR, active)
    syncMobilePortrait(found)
    if (needsCardSync) syncAttachments(found)
    // Before the draft mark: the draft mark reads the host's own hint, and
    // the skin's stand-in must have left the card before that reading.
    placeholderCopy.sync(hero, active)
    if (needsCardSync) {
      syncDraftState(found)
      syncControls(found)
      cardsDirty = false
      lastCards = found
      lastPlaceholders = currentPlaceholders
      lastActive = active
      lastHero = hero
      lastStudioHome = studioHome
    }
    responsive.sync(found, active)
    syncRootMarks()
  }

  /**
   * Whether a card already carries the marks the frame that paints it reads:
   * the variant the stylesheet keys on, the control mark on each primary
   * button, and one of those buttons left on the page. A card with no primary
   * button has nothing left to mark.
   */
  function markedForPaint(card: HTMLElement) {
    if (!card.hasAttribute(COMPOSER_VARIANT_ATTRIBUTE)) return false
    const primaries = [...card.querySelectorAll<HTMLElement>(PRIMARY_SELECTOR)]
    if (primaries.length === 0) return true
    if (!primaries.every(button => button.hasAttribute(CONTROL_ATTR))) return false
    return primaries.filter(button => !button.hasAttribute(HIDDEN_ATTR)).length === 1
  }

  /**
   * The cards a batch brought in: the card an added node stands in, and the
   * cards inside an added node. The batch's own records name them, so the
   * document is never walked for them (D9).
   */
  function addedCards(records: MutationRecord[]) {
    const topAdded = batchAdditions(records).topAdded
    if (topAdded.length === 0) return []
    const added = new Set<HTMLElement>()
    let lastParent: Element | null | undefined = undefined
    let parentOwner: HTMLElement | null = null
    let inChatFlow = false
    for (let i = 0; i < topAdded.length; i += 1) {
      const node = topAdded[i]
      const parent = node.parentElement
      if (parent !== lastParent) {
        lastParent = parent
        // A composer card never mounts inside the message column; skip transcript subtrees.
        inChatFlow = parent !== null && parent.closest(CHAT_FLOW_SELECTOR) !== null
        parentOwner = inChatFlow || parent === null ? null : parent.closest<HTMLElement>(COMPOSER_CARD_SELECTOR)
      }
      if (inChatFlow || node.matches(CHAT_FLOW_SELECTOR)) continue
      if (parentOwner !== null) {
        added.add(parentOwner)
        cardsDirty = true
      } else if (node.matches(COMPOSER_CARD_SELECTOR)) {
        added.add(node as HTMLElement)
        cardsDirty = true
      }
      if (!cardsDirty && (node.matches(PERMISSION_SLOT_SELECTOR) || (node.childElementCount > 0 && node.querySelector(PERMISSION_SLOT_SELECTOR) !== null))) {
        cardsDirty = true
      }
      if (node.childElementCount > 0) {
        for (const card of node.querySelectorAll<HTMLElement>(COMPOSER_CARD_SELECTOR)) {
          added.add(card)
          cardsDirty = true
        }
      }
    }
    return [...added]
  }

  /**
   * Put the marks a mounted card needs on it before the browser paints.
   *
   * The scheduler's pass lands on the frame after the one a batch paints in,
   * and a batch the size of a session switch is dispatched after that frame's
   * paint (packages/engine/src/bus.ts): a card left for the pass draws one frame in the
   * host's own look — a filled send button and its own edge — and the skin's
   * transition into its own look takes a few hundred milliseconds more.
   *
   * This subscription asks for `beforePaint`, so it runs inside every batch's
   * own callback and writes what that frame paints. The cards are taken
   * off the batch's own records and not off `cards`: the registry behind
   * `observeMatches` listens without `beforePaint`, so on a large batch it
   * is a task late and the card this batch mounted is not in its list yet.
   */
  const stopMutations = subscribeMutations(document.body, { childList: true, characterData: true, subtree: true, beforePaint: true }, (records) => {
    // A third-party control can change its content width without moving the
    // card or the row, so their ResizeObserver alone cannot see it. Text nodes
    // have no parentElement on EventTarget, hence the explicit parent read.
    let controlsChanged = false
    let hasChildList = false
    let lastElement: Element | null | undefined = undefined
    let lastInFlow = false
    let lastInTrailing = false
    let lastInCardScope = false
    for (let i = 0; i < records.length; i += 1) {
      const record = records[i]
      if (record.type === 'childList') hasChildList = true
      const target = record.target
      const element = target instanceof Element ? target : target.parentElement
      if (element !== lastElement) {
        lastElement = element
        lastInFlow = element !== null && element.closest(CHAT_FLOW_SELECTOR) !== null
        if (lastInFlow) {
          lastInTrailing = false
          lastInCardScope = false
        } else {
          lastInTrailing = element !== null && element.closest(TRAILING_SELECTOR) !== null
          lastInCardScope = element !== null && element.closest(CARD_SCOPE_SELECTOR) !== null
        }
      }
      if (lastInTrailing) controlsChanged = true
      if (lastInCardScope) cardsDirty = true
      if (!cardsDirty && record.type === 'childList' && !lastInFlow && record.removedNodes.length > 0) {
        for (let j = 0; j < record.removedNodes.length; j += 1) {
          const removed = record.removedNodes[j]
          if (!(removed instanceof Element)) continue
          if (removed.matches(CARD_SCOPE_SELECTOR) || (removed.childElementCount > 0 && removed.querySelector(CARD_SCOPE_SELECTOR) !== null)) {
            cardsDirty = true
            break
          }
        }
      }
    }
    if (controlsChanged) responsive.measure()
    if (!hasChildList) return
    const pending = addedCards(records).filter(card => !markedForPaint(card))
    if (pending.length === 0) return
    readState()
    document.body.toggleAttribute(COMPOSER_ATTR, active)
    syncVariant(pending)
    syncDraftState(pending)
    syncControls(pending)
  })

  /**
   * A press on the inline card lands in its editor: the card's padding and
   * toolbar row surround a one-line field, and a press on the card that is
   * not one of its controls means the field.
   */
  function focusEditorOnPress(target: EventTarget | null) {
    const card = closestComposerCard(target, 'inline')
    if (!card) return
    if (closestFrom(target, 'button, [role="button"], [role="menu"], [role="radiogroup"], input, select')) return
    const input = card.querySelector<HTMLElement>(COMPOSER_INPUT_SELECTOR)
    if (input === null || document.activeElement === input) return
    // The host's own press handling settles the caret after this listener,
    // and a focus taken here would pre-empt it and re-home the selection to
    // the start of the draft. The press settles first; this focuses only when
    // nothing else did, carrying the selection across.
    const caret = captureComposerCaret(input.ownerDocument)
    requestFrame({
      write() {
        if (!input.isConnected || document.activeElement === input) return
        focusKeepingComposerCaret(input, caret)
      },
    })
  }

  /**
   * Keep a reader who was at the transcript's end there while the card
   * changes height: the card growing with a multi-line draft (or shrinking
   * back) moves the transcript's bottom edge without any scroll. Within
   * 150px of the end counts as at the end.
   */
  function followTranscript() {
    const scroller = findConversationScroller()
    if (scroller === null) return
    const distance = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight
    if (distance < 150) writeScroll(scroller, scroller.scrollHeight, 'composer')
  }

  function openFilePicker(event: KeyboardEvent) {
    if (event.key.toLowerCase() !== 'u' || event.ctrlKey === event.metaKey || event.altKey || event.shiftKey || event.isComposing) return
    const found = cards.all()
    const rememberedHero = heroCard !== null && heroCard.isConnected ? heroCard : null
    const card = closestComposerCard(event.target) ?? rememberedHero ?? found.find(item => item.closest(SIDEBAR_CHAT_SELECTOR) === null) ?? found[0]
    const input = card?.querySelector<HTMLInputElement>(COMPOSER_FILE_INPUT_SELECTOR)
    if (!input || input.disabled) return
    // The capture-phase scheduler sees the key before the editor's line-editing
    // shortcuts. Stop its route as well as its default, then let the host's
    // native input perform the same intake as the File action.
    event.preventDefault()
    event.stopPropagation()
    if (event.repeat) return
    input.click()
  }

  ui.composer = {
    sync: syncComposer,
    isHero() { return hero },
    heroCard() { return heroCard },
    cards() { return cards.all() },
    isActive() { return active },
    isStudioHome() { return studioHome },
    /** Whether the composer is restyled but the chat tab is not up, as of this pass. */
    isChatHidden() { return chatHidden },
    onCopyChange() {
      cardsDirty = true
      readState()
    },
    onInput() {
      cardsDirty = true
      placeholderCopy.onInput(hero, active)
    },
    onPointerDown: focusEditorOnPress,
    onKey: openFilePicker,
    /**
     * The card's arrangement follows its width, which a scroll leaves as it
     * was; the transcript follows the card's own size change.
     */
    reposition(reason: RepositionReason) {
      if (reason === 'scroll') return
      responsive.measure()
      if (reason === 'composer') followTranscript()
    }
  }
  readState()

  return () => {
    stopMutations()
    active = false
    heroCard = null
    document.removeEventListener('compositionend', onCompositionEnd, true)
    placeholderCopy.dispose()
    responsive.dispose()
    stopViewportFollow()
    cards.release()
    placeholders.release()
    document.body.removeAttribute(COMPOSER_ATTR)
    hiddenRoot?.removeAttribute(COMPOSER_HIDDEN_ATTR)
    hiddenRoot = null
    transcriptRoot?.removeAttribute(TRANSCRIPT_ATTR)
    transcriptRoot = null
    chatHidden = false
    for (const card of portraitCards) card.removeAttribute(MOBILE_PORTRAIT_ATTR)
    portraitCards.clear()
    const marks = ['data-composer-variant', ATTACHED_ATTR, ATTACHMENT_TILE_ATTR, DRAFT_EMPTY_ATTR, CONTROL_ATTR, HIDDEN_ATTR, STAMPED_PART_ATTR]
    for (const mark of marks) {
      for (const marked of document.querySelectorAll(`[${mark}]`)) marked.removeAttribute(mark)
    }
  }
}
