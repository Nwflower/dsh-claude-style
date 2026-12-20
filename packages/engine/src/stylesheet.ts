/** Mount owned sheets and protect siblings from host stylesheet bookkeeping (D9). */
import { finishRule, indexTemplateParts, joinSheet, onPartClasses, partClassEpoch } from './part-classes'
import type { SheetTemplate } from './part-classes'

/** The generation whose copy of each sheet is mounted, by the sheet's element id. */
const mountedGenerations = new Map<string, number>()
/** The last generation handed out, across the sheets. */
let lastGeneration = 0

/** Tracks CSSOM divergence directly on the node so a fresh bundle generation resets stale rules. */
interface TrackedStyleElement extends HTMLStyleElement {
  __dshCssom?: boolean
}

/** Bound CSSOM handles for incremental selector updates on one mounted `<style>` element. */
export interface BoundStylesheet {
  readonly id: string
  readonly element: HTMLStyleElement
  readonly cssSheet: CSSStyleSheet
  readonly initialTextNode: ChildNode | null
  readonly initialLength: number
  readonly rules: readonly CSSStyleRule[]
}

/** One sheet, as the package that owns it mounts it. */
export interface SheetRequest {
  /** The `<style>` element's id. */
  id: string
  /** The sheet's text. */
  text: string
  /** The package's own name, as its bookkeeping spells it. */
  packageName: string
  /** The sheet's key in the client module system's bookkeeping. */
  pluginCss: string
}

/**
 * The loader claims untagged sheets for the materializing package and later removes claimed tags.
 * Park siblings under a slash-containing non-package tag so their sheets survive another package's reload.
 */
export function parkForeignSheets(untaggedSelector: string, styleId: string, foreignTag: string) {
  const untagged = document.querySelectorAll<HTMLStyleElement>(untaggedSelector)
  for (const el of untagged) {
    if (el.id !== styleId) el.dataset.plugin = foreignTag
  }
}

/**
 * Tag sheets before the host claim sweep and update them in place (D9, D74).
 * The returned stop removes only its own generation, never a newer mount.
 */
export function mountStylesheet(request: SheetRequest) {
  const { id, text, packageName, pluginCss } = request
  const generation = ++lastGeneration
  mountedGenerations.set(id, generation)
  let sheet = document.getElementById(id)
  if (sheet === null) {
    sheet = document.createElement('style')
    sheet.id = id
    document.head.appendChild(sheet)
  }
  sheet.dataset.plugin = packageName
  sheet.dataset.pluginCss = pluginCss
  sheet.dataset.skinChrome = id
  const tracked = sheet as TrackedStyleElement
  if (sheet.textContent !== text || tracked.__dshCssom === true) {
    sheet.textContent = text
    tracked.__dshCssom = false
  }
  return () => {
    if (mountedGenerations.get(id) === generation) sheet.remove()
  }
}

/** Collect every non-keyframe CSSStyleRule in depth-first pre-order, matching PostCSS walkRules. */
function collectStyleRules(list: CSSRuleList, out: CSSStyleRule[]) {
  for (let i = 0; i < list.length; i++) {
    const rule = list[i]
    if (rule instanceof CSSStyleRule) {
      out.push(rule)
      if ('cssRules' in rule && rule.cssRules.length > 0) collectStyleRules(rule.cssRules, out)
    } else if ('cssRules' in rule && !(rule instanceof CSSKeyframesRule)) {
      collectStyleRules((rule as CSSGroupingRule).cssRules, out)
    }
  }
}

/**
 * Bind dynamic rule ordinals to their live CSSStyleRule handles on a mounted sheet.
 * Returns null if the sheet is absent, externally modified, or has a rule count mismatch.
 */
export function bindStylesheetRules(
  id: string,
  expectedText: string,
  ordinals: readonly number[],
  totalStyleRules: number,
): BoundStylesheet | null {
  const element = document.getElementById(id)
  if (!(element instanceof HTMLStyleElement) || element.textContent !== expectedText || element.sheet === null) return null
  const allRules: CSSStyleRule[] = []
  collectStyleRules(element.sheet.cssRules, allRules)
  if (allRules.length !== totalStyleRules) return null
  const rules: CSSStyleRule[] = new Array(ordinals.length)
  for (let i = 0; i < ordinals.length; i++) {
    const rule = allRules[ordinals[i]]
    if (rule === undefined) return null
    rules[i] = rule
  }
  return {
    id,
    element,
    cssSheet: element.sheet,
    initialTextNode: element.firstChild,
    initialLength: expectedText.length,
    rules,
  }
}

/**
 * Patch selected dynamic CSSStyleRules in place via CSSOM without rewriting `textContent`
 * or tearing down static rules and `@font-face` declarations.
 * Refuses to write if the element was detached, replaced by a newer generation, or externally edited.
 */
export function patchStylesheetRules(
  bound: BoundStylesheet,
  patches: readonly (readonly [index: number, selector: string])[],
): boolean {
  const current = document.getElementById(bound.id)
  // Any textContent or in-place Text.data mutation replaces `element.sheet` in the DOM, guarding edits in O(1).
  if (current !== bound.element || bound.element.sheet !== bound.cssSheet) return false
  if (bound.element.childNodes.length !== 1 || bound.element.firstChild !== bound.initialTextNode) return false
  if (
    bound.initialTextNode === null
    || bound.initialTextNode.nodeType !== Node.TEXT_NODE
    || (bound.initialTextNode as Text).length !== bound.initialLength
  ) {
    return false
  }
  if (patches.length === 0) return true
  for (let i = 0; i < patches.length; i++) {
    const [index, selector] = patches[i]
    bound.rules[index].selectorText = selector
  }
  ;(bound.element as TrackedStyleElement).__dshCssom = true
  return true
}

/**
 * Replace the text of a sheet that stands mounted, in place: its node, its tags
 * and the generation that owns it stay as they are, so the stop its mount
 * returned still takes it away. The sheet is rewritten only while it reads as
 * `from`, the text this caller left in it: a sheet a newer generation has
 * mounted its own text into is that generation's, and a sheet that is not on
 * the page is left alone.
 *
 * @returns whether the sheet now carries `to`.
 */
export function rewriteStylesheet(id: string, from: string, to: string): boolean {
  const sheet = document.getElementById(id)
  if (sheet === null || sheet.textContent !== from) return false
  const tracked = sheet as TrackedStyleElement
  if (from !== to || tracked.__dshCssom === true) {
    sheet.textContent = to
    tracked.__dshCssom = false
  }
  return true
}

/** One dynamic template sheet mounted on the page and updated as host class names arrive (D101). */
export interface TemplateSheetRequest {
  id: string
  sheet: SheetTemplate
  packageName: string
  pluginCss: string
}

interface StandingTemplate {
  readonly template: SheetTemplate
  readonly byPart: Map<string, number[]>
  bound: BoundStylesheet | null
  selectors: string[]
  initialSelectors: string[]
  epoch: number
}

const standingTemplates = new Map<string, StandingTemplate>()
let stopPartClasses: (() => void) | null = null

function affectedRuleIndices(standing: StandingTemplate, changed: ReadonlySet<string>, epoch: number): Iterable<number> {
  if (standing.epoch !== epoch) return standing.template.rules.keys()
  const indices = new Set<number>()
  for (const part of changed) {
    const rules = standing.byPart.get(part)
    if (rules === undefined) continue
    for (let i = 0; i < rules.length; i++) indices.add(rules[i])
  }
  return indices
}

/** Patch only the dynamic rules whose parts gained a new class name; re-bind if the `<style>` node was re-inserted (D101). */
function refinishTemplates(changed: ReadonlySet<string>) {
  const epoch = partClassEpoch()
  for (const [id, standing] of standingTemplates) {
    const patches: [number, string][] = []
    for (const index of affectedRuleIndices(standing, changed, epoch)) {
      const next = finishRule(standing.template.rules[index])
      if (next !== standing.selectors[index]) patches.push([index, next])
    }
    const sheetReplaced = standing.bound !== null
      && standing.bound.element.sheet !== null
      && standing.bound.element.sheet !== standing.bound.cssSheet
    if (patches.length === 0 && !sheetReplaced) {
      standing.epoch = epoch
      continue
    }
    if (standing.bound !== null && patchStylesheetRules(standing.bound, patches)) {
      for (let i = 0; i < patches.length; i++) standing.selectors[patches[i][0]] = patches[i][1]
      standing.epoch = epoch
      continue
    }
    const nextSelectors = standing.selectors.slice()
    for (let i = 0; i < patches.length; i++) nextSelectors[patches[i][0]] = patches[i][1]
    const expectedText = joinSheet(standing.template.text, standing.initialSelectors)
    const { ordinals, styleRuleCount } = standing.template
    if (standing.bound !== null && ordinals !== undefined && styleRuleCount !== undefined) {
      const rebound = bindStylesheetRules(id, expectedText, ordinals, styleRuleCount)
      if (rebound !== null) {
        const allPatches: [number, string][] = []
        for (let i = 0; i < nextSelectors.length; i++) {
          if (nextSelectors[i] !== standing.initialSelectors[i]) allPatches.push([i, nextSelectors[i]])
        }
        if (patchStylesheetRules(rebound, allPatches)) {
          standing.bound = rebound
          standing.selectors = nextSelectors
          standing.epoch = epoch
          continue
        }
      }
      standing.bound = null
    }
    const nextText = joinSheet(standing.template.text, nextSelectors)
    if (rewriteStylesheet(id, expectedText, nextText)) {
      standing.selectors = nextSelectors
      standing.initialSelectors = nextSelectors.slice()
      standing.epoch = epoch
      if (ordinals !== undefined && styleRuleCount !== undefined) {
        standing.bound = bindStylesheetRules(id, nextText, ordinals, styleRuleCount)
      }
    }
  }
}

/**
 * Mount a dynamic template sheet, finish it with the host class names already seen,
 * and incrementally patch its CSSOM rules whenever new class names arrive (D101).
 */
export function mountTemplateStylesheet(request: TemplateSheetRequest) {
  const { id, sheet, packageName, pluginCss } = request
  const selectors = sheet.rules.map(finishRule)
  const text = joinSheet(sheet.text, selectors)
  const stop = mountStylesheet({ id, text, packageName, pluginCss })
  if (sheet.rules.length === 0) {
    standingTemplates.delete(id)
    if (standingTemplates.size === 0 && stopPartClasses !== null) {
      stopPartClasses()
      stopPartClasses = null
    }
    return stop
  }
  const bound = sheet.ordinals !== undefined && sheet.styleRuleCount !== undefined
    ? bindStylesheetRules(id, text, sheet.ordinals, sheet.styleRuleCount)
    : null
  const standing: StandingTemplate = {
    template: sheet,
    byPart: indexTemplateParts(sheet),
    bound,
    selectors,
    initialSelectors: selectors.slice(),
    epoch: partClassEpoch(),
  }
  standingTemplates.set(id, standing)
  if (stopPartClasses === null) stopPartClasses = onPartClasses(refinishTemplates)
  return () => {
    stop()
    if (standingTemplates.get(id) === standing) standingTemplates.delete(id)
    if (standingTemplates.size > 0 || stopPartClasses === null) return
    stopPartClasses()
    stopPartClasses = null
  }
}

/** Whether any dynamic template sheet currently stands mounted on the page. */
export function hasStandingTemplates(): boolean {
  return standingTemplates.size > 0
}
