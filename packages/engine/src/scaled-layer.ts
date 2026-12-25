import { MENU_ANCHOR_NAME_PROPERTY, MENU_POSITION_ANCHOR_PROPERTY, PLUGIN_HEADER_MEASURING_SELECTOR, SLOT_ANCHOR_SELECTOR, SLOT_ITEM_ATTRIBUTE, TOAST_HOLD_PROPERTY, TOOLTIP_ROLE_SELECTOR } from '@dsh-claude-style/contracts/dom'
import { observeMarker, subscribeMutations } from './bus'
import { findHostMenuAnchorOf, hasHostMenuAnchorIn } from './host-seats'

/**
 * Host floating cards use viewport-pixel placement inside the body's zoomed space (D43, D81).
 * Counter-scale only those cards — plus display:contents portal children, fixed 0x0 contextual
 * menu anchor points, anchored toasts and fixed non-portaled tooltips — so host-written lengths
 * and measurements stay one-to-one; skin-owned cards handle scale themselves and stay untouched.
 */

/** What this mechanism needs from the skin it serves (D73). */
export interface PageScaleVocabulary {
  /** Whether a node belongs to the skin's own floating layer. */
  isOwn(node: Element): boolean
  /** The scale the page is drawn at right now: 1 while the page is not scaled. */
  scale(): number
  /** Runs inside the body child observer; must not mutate those children. */
  onChange?(): void
  /** Every card is handed back; the readings of the page in hand wait to be read again. */
  onRelease?(): void
}

/** Which placement category a watched element belongs to. */
type WatchedRole = 'body' | 'anchor' | 'tooltip'

/** Per-node placement metadata kept in `heard` and dispatched from one shared body watcher. */
interface WatchedNode {
  role: WatchedRole
  anchorName: string
  inlineDisplay: string
}

/**
 * Per-card anchor lookup cache: live 0x0 anchors are held weakly (`WeakRef`) so
 * a departed card or collapsed portal can never strongly pin detached DOM subtrees;
 * non-0x0 triggers and misses store only the mutation epoch to avoid repeated scans.
 */
type CachedAnchor =
  | { kind: 'hit', name: string, anchor: WeakRef<HTMLElement> }
  | { kind: 'non-zero', name: string, epoch: number }
  | { kind: 'miss', name: string, epoch: number }

/** Cached stylesheet `display: contents` classification keyed by current className. */
interface CachedPortal {
  className: string
  isPortal: boolean
}

/** Body children that never wrap visual portal cards and need no watch or computed-style probe. */
const SKIPPED_BODY_TAGS = new Set(['SCRIPT', 'STYLE', 'LINK', 'TEMPLATE', 'NOSCRIPT'])

/** CSS Anchor Positioning functions in inline insets are resolved in CSS space, not viewport px. */
const ANCHOR_FUNCTION = /anchor(?:-size)?\(/i

/** The scale one card's own space is drawn at: the page's scale taken out again. */
export function counterScale(scale: number) {
  if (!(scale > 0) || scale === 1) return 1
  // Rounded: the number goes into a style string the mechanism compares itself
  // against on every pass, and a longer fraction would only lengthen it.
  return Math.round(1e6 / scale) / 1e6
}

/** Whether an inline `zoom` declaration actually scales away from 100%. */
function isEffectiveInlineZoom(raw: string) {
  const value = raw.trim().toLowerCase()
  if (value === '' || value === '1' || value === 'normal' || value === 'initial' || value === 'unset' || value === 'revert' || value === 'revert-layer') return false
  if (value.endsWith('%')) {
    const pct = Number.parseFloat(value)
    return Number.isFinite(pct) && pct > 0 && pct !== 100
  }
  const num = Number.parseFloat(value)
  return Number.isFinite(num) && num > 0 && num !== 1
}

/** Read a node's inline `position-anchor` name, or empty string when absent. */
function readPositionAnchor(node: HTMLElement) {
  return node.style.getPropertyValue(MENU_POSITION_ANCHOR_PROPERTY).trim()
}

/** Read a node's inline `anchor-name`, or empty string when absent. */
function readAnchorName(node: HTMLElement) {
  return node.style.getPropertyValue(MENU_ANCHOR_NAME_PROPERTY).trim()
}

/** Fast inline-only gate for 0x0 fixed anchorPoint spans (zero style reads on normal buttons). */
function hasViewportAnchorCoords(node: HTMLElement) {
  return node.style.left !== '' && node.style.top !== ''
    && !ANCHOR_FUNCTION.test(node.style.left) && !ANCHOR_FUNCTION.test(node.style.top)
}

/** Whether a node is a 0x0 fixed anchorPoint span mounted by ui-primitives Menu.tsx. */
function isFixedZeroAnchor(node: HTMLElement) {
  if (!hasViewportAnchorCoords(node)) return false
  if (node.style.position === 'fixed' && node.style.width === '0px' && node.style.height === '0px') return true
  const computed = getComputedStyle(node)
  return computed.position === 'fixed' && computed.width === '0px' && computed.height === '0px'
}

/** Fast inline-only gate for viewport-pixel floating cards and anchored toasts (no style reads). */
function hasFloatingInlineInsets(node: HTMLElement, role: WatchedRole) {
  const hasPair = node.style.left !== '' && node.style.top !== ''
    && (node.style.right === '' || node.style.right === 'auto')
    && (node.style.bottom === '' || node.style.bottom === 'auto')
    && !ANCHOR_FUNCTION.test(node.style.left) && !ANCHOR_FUNCTION.test(node.style.top)
  if (hasPair) return true
  return role === 'body'
    && node.getAttribute('role') === 'alert'
    && node.style.left !== ''
    && !ANCHOR_FUNCTION.test(node.style.left)
    && node.style.getPropertyValue(TOAST_HOLD_PROPERTY) !== ''
}

/** Document order comparator: ancestors always sort before their descendants. */
function compareDocumentOrder(left: HTMLElement, right: HTMLElement) {
  if (left === right) return 0
  return (left.compareDocumentPosition(right) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0 ? -1 : 1
}

/**
 * Counter-scale host floating overlays written in viewport pixels: body-level
 * cards, children of `display: contents` body portals, fixed 0x0 contextual
 * menu anchor points, anchored toasts and fixed non-portaled tooltips.
 * Stylesheet-positioned cards already scale normally. `settle` refreshes after
 * scale changes; `stop` restores every written card.
 */
export function installScaledLayer(vocabulary: PageScaleVocabulary) {
  /** Per-generation: nodes tracked while scale !== 1, dispatched through one shared watcher. */
  const heard = new Map<HTMLElement, WatchedNode>()
  /** Per-generation: `display: contents` body portal wrappers active while scale !== 1. */
  const portals = new Set<HTMLElement>()
  /** Per-generation: nodes carrying a `zoom` written by this mechanism, restored on teardown. */
  const written = new Set<HTMLElement>()
  /** Weak per-card anchor cache, reset on scale -> 1 / teardown so detached anchors never pin (D40). */
  let anchorCache = new WeakMap<HTMLElement, CachedAnchor>()
  /** Weak per-node `display: contents` cache keyed by className to avoid repeat computed-style probes. */
  let contentsCache = new WeakMap<HTMLElement, CachedPortal>()
  /** Weak snapshot of inline `style` right after our own `zoom` write to suppress self-feedback carry. */
  let selfWritten = new WeakMap<HTMLElement, string>()
  /** Lazily opened while scale !== 1 so 100% scale keeps zero subtree observers or style reads (D81). */
  let tooltips: ReturnType<typeof observeMarker<HTMLElement>> | null = null
  let stopActiveWatch: (() => void) | null = null
  let watchedAnchorCount = 0
  let hasPendingAnchor = false
  let anchorEpoch = 0
  let stopped = false

  /** Snapshot `style` right after a self-write so our own zoom change does not trigger a second pass. */
  const recordSelfWrite = (node: HTMLElement) => {
    selfWritten.set(node, node.getAttribute('style') ?? '')
  }

  /** Give one card the page's own space back. A card never carried is left untouched. */
  const hand = (card: HTMLElement) => {
    if (!written.delete(card)) return
    card.style.removeProperty('zoom')
    recordSelfWrite(card)
  }

  /** Avoid double counter-scaling when an ancestor already runs in unzoomed viewport space. */
  const hasCarriedAncestor = (node: HTMLElement) => {
    for (let parent = node.parentElement; parent !== null && parent !== document.body; parent = parent.parentElement) {
      if (written.has(parent)) return true
      if (isEffectiveInlineZoom(parent.style.zoom)) return true
      if (parent.matches(PLUGIN_HEADER_MEASURING_SELECTOR)) return true
    }
    return false
  }

  /**
   * Whether a body child is a transparent `display: contents` portal wrapper.
   * Inline display/insets/position-anchor short-circuit before `getComputedStyle`
   * so anchor-positioned menus and `#app` never trigger forced layout or repeat
   * style recalcs; stylesheet-driven display is cached per `className`.
   */
  const isContentsPortal = (node: HTMLElement) => {
    if (SKIPPED_BODY_TAGS.has(node.tagName)) return false
    if (node.matches(SLOT_ANCHOR_SELECTOR) || node.hasAttribute(SLOT_ITEM_ATTRIBUTE)) return false
    if (node.style.display === 'contents') return true
    if (node.style.display !== '') return false
    if (node.style.left !== '' || node.style.top !== '' || readPositionAnchor(node) !== '') return false
    const className = typeof node.className === 'string' ? node.className : ''
    const cached = contentsCache.get(node)
    if (cached !== undefined && cached.className === className) return cached.isPortal
    const isPortal = getComputedStyle(node).display === 'contents'
    contentsCache.set(node, { className, isPortal })
    return isPortal
  }

  /**
   * Resolve a portaled card's 0x0 fixed anchorPoint span. Only live 0x0 anchors
   * are stored as element references; non-0x0 triggers and misses store the
   * current `anchorEpoch` so neither detached subtrees nor repeated scans occur.
   */
  const resolveZeroMenuAnchor = (card: HTMLElement): HTMLElement | null => {
    const name = readPositionAnchor(card)
    if (name === '') {
      anchorCache.delete(card)
      return null
    }
    const kept = anchorCache.get(card)
    if (kept !== undefined && kept.name === name) {
      if (kept.kind === 'hit') {
        const anchor = kept.anchor.deref()
        if (anchor !== undefined && anchor.isConnected && !vocabulary.isOwn(anchor)
          && readAnchorName(anchor) === name && isFixedZeroAnchor(anchor)) {
          return anchor
        }
      } else if (kept.epoch === anchorEpoch) {
        if (kept.kind === 'miss') hasPendingAnchor = true
        return null
      }
    }
    const anchor = findHostMenuAnchorOf(card)
    if (anchor === null) {
      anchorCache.set(card, { kind: 'miss', name, epoch: anchorEpoch })
      hasPendingAnchor = true
      return null
    }
    if (vocabulary.isOwn(anchor) || !isFixedZeroAnchor(anchor)) {
      anchorCache.set(card, { kind: 'non-zero', name, epoch: anchorEpoch })
      return null
    }
    anchorCache.set(card, { kind: 'hit', name, anchor: new WeakRef(anchor) })
    return anchor
  }

  /** Whether a node qualifies by its own inline insets + computed position (before ancestor check). */
  const isPositionEligible = (node: HTMLElement, role: WatchedRole) => {
    if (vocabulary.isOwn(node)) return false
    if (role === 'anchor') return isFixedZeroAnchor(node)
    if (!hasFloatingInlineInsets(node, role)) return false
    const position = getComputedStyle(node).position
    return role === 'tooltip' ? position === 'fixed' : (position === 'fixed' || position === 'absolute')
  }

  /** Full eligibility check used on targeted single-node style updates (`carry`). */
  const isFloatingCard = (node: Element, role: WatchedRole): node is HTMLElement => {
    if (!(node instanceof HTMLElement) || vocabulary.isOwn(node)) return false
    if (role === 'anchor') {
      if (!hasViewportAnchorCoords(node)) return false
      if (hasCarriedAncestor(node)) return false
      return isFixedZeroAnchor(node)
    }
    if (!hasFloatingInlineInsets(node, role)) return false
    if (hasCarriedAncestor(node)) return false
    const position = getComputedStyle(node).position
    return role === 'tooltip' ? position === 'fixed' : (position === 'fixed' || position === 'absolute')
  }

  const releaseChildren = () => {
    if (tooltips !== null) {
      tooltips.release()
      tooltips = null
    }
    if (stopActiveWatch !== null) {
      stopActiveWatch()
      stopActiveWatch = null
    }
    portals.clear()
    heard.clear()
    watchedAnchorCount = 0
    hasPendingAnchor = false
    for (const node of [...written]) hand(node)
    // Drop weak caches so returning to 100% scale or tearing down never pins detached anchors.
    anchorCache = new WeakMap()
    contentsCache = new WeakMap()
    selfWritten = new WeakMap()
  }

  /** Write or clear `zoom` for one node, returning whether its `written` membership changed. */
  const applyDecision = (node: HTMLElement, shouldCarry: boolean, value: string) => {
    const wasCarried = written.has(node)
    if (!shouldCarry || value === '1') {
      hand(node)
    } else if (node.style.zoom !== value) {
      node.style.zoom = value
      written.add(node)
      recordSelfWrite(node)
    }
    return written.has(node) !== wasCarried
  }

  /**
   * Re-evaluate one node on an inline `style` mutation. Whenever its `written`
   * state flips, re-evaluate watched descendants in document order (shallow to
   * deep) so multi-level nesting neither double-scales nor loses compensation.
   */
  const carry = (node: HTMLElement, role: WatchedRole, propagate = true) => {
    if (stopped) return
    const value = String(counterScale(vocabulary.scale()))
    const shouldCarry = value !== '1' && isFloatingCard(node, role)
    const flipped = applyDecision(node, shouldCarry, value)
    if (!propagate || !flipped) return
    const descendants: [HTMLElement, WatchedNode][] = []
    for (const [other, entry] of heard) {
      if (other !== node && node.contains(other)) descendants.push([other, entry])
    }
    descendants.sort(([a], [b]) => compareDocumentOrder(a, b))
    for (const [other, entry] of descendants) carry(other, entry.role, false)
  }

  /** Sync only when the tooltip marker set actually diverges from currently watched tooltip nodes. */
  const onTooltipChange = () => {
    if (stopped || tooltips === null) return
    const activeTips = tooltips.all()
    let trackedTooltipCount = 0
    for (const [node, entry] of heard) {
      if (entry.role === 'tooltip') trackedTooltipCount += 1
      if (entry.role === 'tooltip' && !activeTips.includes(node)) {
        sync()
        return
      }
    }
    let matchedCount = 0
    for (let i = 0; i < activeTips.length; i += 1) {
      const tip = activeTips[i]
      if (!(tip instanceof HTMLElement) || vocabulary.isOwn(tip)) continue
      const entry = heard.get(tip)
      if (entry === undefined) {
        sync()
        return
      }
      if (entry.role === 'tooltip') matchedCount += 1
    }
    if (matchedCount !== trackedTooltipCount) sync()
  }

  /** Single shared body-subtree watcher active only while scale !== 1 (avoids per-node observer churn). */
  const handleActiveMutations = (records: MutationRecord[]) => {
    if (stopped) return
    let needsSync = false
    let dirtyNodes: HTMLElement[] | null = null
    for (let i = 0; i < records.length; i += 1) {
      const record = records[i]
      if (record.type === 'childList') {
        if (portals.size > 0 && record.target instanceof HTMLElement && portals.has(record.target)) {
          needsSync = true
        }
        if (!needsSync && watchedAnchorCount > 0 && record.removedNodes.length > 0) {
          for (const [node, entry] of heard) {
            if (entry.role === 'anchor' && !node.isConnected) {
              needsSync = true
              break
            }
          }
        }
        if (hasPendingAnchor && record.addedNodes.length > 0) {
          for (let j = 0; j < record.addedNodes.length; j += 1) {
            if (hasHostMenuAnchorIn(record.addedNodes[j])) {
              anchorEpoch += 1
              needsSync = true
              break
            }
          }
        }
        continue
      }
      const target = record.target
      if (!(target instanceof HTMLElement)) continue
      if (record.attributeName === 'style') {
        const selfStyle = selfWritten.get(target)
        if (selfStyle !== undefined) {
          selfWritten.delete(target)
          if ((target.getAttribute('style') ?? '') === selfStyle) continue
        }
        if (hasPendingAnchor && readAnchorName(target) !== '') {
          anchorEpoch += 1
          needsSync = true
          continue
        }
        if (portals.has(target)) {
          contentsCache.delete(target)
          needsSync = true
          continue
        }
        const entry = heard.get(target)
        if (entry === undefined) continue
        if (vocabulary.isOwn(target)) {
          needsSync = true
          continue
        }
        if (entry.role === 'body') {
          const nextAnchor = readPositionAnchor(target)
          const nextDisplay = target.style.display
          const displayChanged = nextDisplay !== entry.inlineDisplay
          entry.inlineDisplay = nextDisplay
          if (displayChanged) contentsCache.delete(target)
          if (nextAnchor !== entry.anchorName || (displayChanged && isContentsPortal(target))) {
            needsSync = true
            continue
          }
        } else if (entry.role === 'anchor' && readAnchorName(target) !== entry.anchorName) {
          anchorEpoch += 1
          needsSync = true
          continue
        }
        if (dirtyNodes === null) dirtyNodes = [target]
        else if (!dirtyNodes.includes(target)) dirtyNodes.push(target)
      } else if (record.attributeName === 'class') {
        if (portals.has(target)) {
          contentsCache.delete(target)
          needsSync = true
        } else {
          const entry = heard.get(target)
          if (entry === undefined) continue
          if (entry.role === 'body') {
            contentsCache.delete(target)
            if (vocabulary.isOwn(target)) needsSync = true
          } else if (vocabulary.isOwn(target)) {
            needsSync = true
          } else if (entry.role === 'anchor' || entry.role === 'tooltip') {
            if (dirtyNodes === null) dirtyNodes = [target]
            else if (!dirtyNodes.includes(target)) dirtyNodes.push(target)
          }
        }
      }
    }
    if (needsSync) {
      sync()
      return
    }
    if (dirtyNodes === null) return
    if (dirtyNodes.length > 1) dirtyNodes.sort(compareDocumentOrder)
    for (let i = 0; i < dirtyNodes.length; i += 1) {
      const node = dirtyNodes[i]
      if (!node.isConnected) continue
      const entry = heard.get(node)
      if (entry !== undefined) carry(node, entry.role)
    }
  }

  const recordWatched = (node: HTMLElement, role: WatchedRole) => {
    let anchorName = ''
    if (role === 'body') anchorName = readPositionAnchor(node)
    else if (role === 'anchor') anchorName = readAnchorName(node)
    const inlineDisplay = role === 'body' ? node.style.display : ''
    const existing = heard.get(node)
    if (existing === undefined) {
      heard.set(node, { role, anchorName, inlineDisplay })
      if (role === 'anchor') watchedAnchorCount += 1
    } else {
      if (existing.role === 'anchor' && role !== 'anchor') watchedAnchorCount -= 1
      else if (existing.role !== 'anchor' && role === 'anchor') watchedAnchorCount += 1
      existing.role = role
      existing.anchorName = anchorName
      existing.inlineDisplay = inlineDisplay
    }
  }

  /**
   * Three-phase pass with strict read-before-write separation:
   * 1) Classify overlays and batch all `getComputedStyle` probes before any DOM write.
   * 2) Drop departed portals and hand back departed or skin-claimed nodes.
   * 3) Apply `zoom` shallow-to-deep (`bodyCards`, then document-ordered anchors/tooltips).
   */
  const sync = () => {
    if (stopped) return
    // At 100% scale no floating card needs counter-scaling, so skip subtree
    // watches, portal unwrapping, tooltip watches and computed-style probes
    // until `settle` runs at a non-unit scale (D81).
    const scaleValue = String(counterScale(vocabulary.scale()))
    if (scaleValue === '1') {
      if (heard.size > 0 || written.size > 0 || portals.size > 0 || tooltips !== null || stopActiveWatch !== null) releaseChildren()
      return
    }
    if (tooltips === null) tooltips = observeMarker<HTMLElement>(TOOLTIP_ROLE_SELECTOR, onTooltipChange)
    if (stopActiveWatch === null) {
      stopActiveWatch = subscribeMutations(document.body, {
        subtree: true,
        childList: true,
        attributes: true,
        attributeFilter: ['style', 'class'],
      }, handleActiveMutations)
    }

    hasPendingAnchor = false
    const present = new Set<HTMLElement>()
    const presentPortals = new Set<HTMLElement>()
    const bodyDecisions: { node: HTMLElement, shouldCarry: boolean }[] = []
    const subtreeDecisions: { node: HTMLElement, role: 'anchor' | 'tooltip', eligible: boolean }[] = []

    // Phase 1 (read-only): classify body children, portals, 0x0 anchors and tooltips
    // and evaluate every `getComputedStyle` probe before any `zoom` write occurs.
    const collectCard = (card: HTMLElement) => {
      if (vocabulary.isOwn(card)) {
        anchorCache.delete(card)
        return
      }
      if (present.has(card)) return
      present.add(card)
      bodyDecisions.push({ node: card, shouldCarry: isPositionEligible(card, 'body') })
      const anchor = resolveZeroMenuAnchor(card)
      if (anchor !== null && !present.has(anchor)) {
        present.add(anchor)
        // `resolveZeroMenuAnchor` already verified `isFixedZeroAnchor(anchor)`.
        subtreeDecisions.push({ node: anchor, role: 'anchor', eligible: true })
      }
    }

    const collectBodyBranch = (node: HTMLElement, depth: number) => {
      if (SKIPPED_BODY_TAGS.has(node.tagName)) return
      if (vocabulary.isOwn(node)) {
        anchorCache.delete(node)
        return
      }
      if (depth < 2 && isContentsPortal(node)) {
        presentPortals.add(node)
        for (const child of node.children) {
          if (child instanceof HTMLElement) collectBodyBranch(child, depth + 1)
        }
        return
      }
      collectCard(node)
    }

    for (const child of document.body.children) {
      if (child instanceof HTMLElement) collectBodyBranch(child, 0)
    }

    for (const tip of tooltips.all()) {
      if (tip instanceof HTMLElement && !vocabulary.isOwn(tip) && !present.has(tip)) {
        present.add(tip)
        subtreeDecisions.push({ node: tip, role: 'tooltip', eligible: isPositionEligible(tip, 'tooltip') })
      }
    }

    // Phase 2 (write — cleanup departed nodes before carrying descendants):
    for (const portal of [...portals]) {
      if (!presentPortals.has(portal)) portals.delete(portal)
    }
    for (const portal of presentPortals) portals.add(portal)
    for (const [node, entry] of [...heard]) {
      if (present.has(node)) continue
      heard.delete(node)
      anchorCache.delete(node)
      if (entry.role === 'anchor') watchedAnchorCount -= 1
      hand(node)
    }

    // Phase 3 (write — apply decisions shallow-to-deep with zero style reads):
    for (let i = 0; i < bodyDecisions.length; i += 1) {
      const { node, shouldCarry } = bodyDecisions[i]
      recordWatched(node, 'body')
      applyDecision(node, shouldCarry && !hasCarriedAncestor(node), scaleValue)
    }

    if (subtreeDecisions.length > 1) subtreeDecisions.sort((a, b) => compareDocumentOrder(a.node, b.node))
    for (let i = 0; i < subtreeDecisions.length; i += 1) {
      const { node, role, eligible } = subtreeDecisions[i]
      recordWatched(node, role)
      applyDecision(node, eligible && !hasCarriedAncestor(node), scaleValue)
    }
  }

  const stopWatch = subscribeMutations(document.body, { childList: true }, (records) => {
    if (stopped) return
    if (hasPendingAnchor) {
      for (let i = 0; i < records.length; i += 1) {
        const added = records[i].addedNodes
        let found = false
        for (let j = 0; j < added.length; j += 1) {
          if (hasHostMenuAnchorIn(added[j])) {
            anchorEpoch += 1
            found = true
            break
          }
        }
        if (found) break
      }
    }
    sync()
    vocabulary.onChange?.()
  })
  sync()

  return {
    settle() {
      anchorEpoch += 1
      sync()
    },
    stop() {
      if (stopped) return
      stopped = true
      stopWatch()
      releaseChildren()
      vocabulary.onRelease?.()
    },
  }
}
