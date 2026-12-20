import { modelCopy, resolveModelBrand } from '../../shared/model-copy'
import { buildElement } from '@dsh-claude-style/engine/dom'
import { COMBINE_SVGS, COMBINE_WORDS } from 'virtual:dsh-claude-style/generated'

/** Match the model vendor, never the reseller route; unmatched models have no lockup (D79). */
export function modelBrand(modelId: unknown, modelName: unknown) {
  return resolveModelBrand(modelCopy, modelId, modelName)
}

/** A lockup includes the vendor word, so it replaces that word in the catalog name when present. */
export function modelCombine(brand: string | null, name: string) {
  if (brand === null || !COMBINE_SVGS[brand]) return null
  const word = COMBINE_WORDS[brand]
  const at = word === undefined ? -1 : name.toLowerCase().indexOf(word.toLowerCase())
  return { id: brand, word, svg: COMBINE_SVGS[brand], at }
}

interface CombineTemplate {
  node: HTMLSpanElement
  scopedRefs: boolean
}

/** Cached lockup templates keyed by SVG string so repeated rows clone nodes instead of reparsing HTML. */
const combineTemplates = new Map<string, CombineTemplate>()
const SVG_REF_ATTRS = ['clip-path', 'fill', 'stroke', 'mask', 'filter', 'style', 'href', 'xlink:href'] as const
const SVG_URL_REF_RE = /url\(\s*#([^)\s]+)\s*\)/g
const SVG_FRAGMENT_REF_RE = /^#([^\s]+)$/
let combineSvgSerial = 0

function scopeSvgRefs(value: string, idMap: Map<string, string>): string {
  const rewritten = value.replace(SVG_URL_REF_RE, (full, id: string) => {
    const next = idMap.get(id)
    return next === undefined ? full : `url(#${next})`
  })
  const fragment = SVG_FRAGMENT_REF_RE.exec(rewritten)
  if (fragment === null) return rewritten
  const next = idMap.get(fragment[1])
  return next === undefined ? rewritten : `#${next}`
}

function scopeSvgIds(root: Element, suffix: string) {
  const idMap = new Map<string, string>()
  let dup = 0
  for (const el of root.querySelectorAll('[id]')) {
    const orig = el.getAttribute('id')
    if (!orig) continue
    if (!idMap.has(orig)) {
      const next = `${orig}-${suffix}`
      idMap.set(orig, next)
      el.setAttribute('id', next)
    } else {
      // Upstream lockup SVGs may emit duplicate <defs> blocks with identical IDs.
      el.setAttribute('id', `${orig}-${suffix}-d${++dup}`)
    }
  }
  if (idMap.size === 0) return
  for (const el of root.querySelectorAll('*')) {
    for (const name of SVG_REF_ATTRS) {
      const value = el.getAttribute(name)
      if (value === null) continue
      const updated = scopeSvgRefs(value, idMap)
      if (updated !== value) el.setAttribute(name, updated)
    }
  }
}

function combineBox(svg: string) {
  let template = combineTemplates.get(svg)
  if (template === undefined) {
    const node = buildElement('span', 'dsh-claude-model-combine')
    node.setAttribute('aria-hidden', 'true')
    node.innerHTML = svg
    template = { node, scopedRefs: svg.includes('url(#') }
    combineTemplates.set(svg, template)
  }
  const box = template.node.cloneNode(true) as HTMLSpanElement
  if (template.scopedRefs) scopeSvgIds(box, String(++combineSvgSerial))
  return box
}

/**
 * The vendor lockup alone, or null when the brand table has no artwork for it.
 * A row whose words a plugin draws still keeps the vendor's mark; the mark is
 * hidden from assistive technology because the row itself carries its name.
 */
export function buildModelCombineMark(name: unknown, brand: string | null) {
  const text = typeof name === 'string' ? name : ''
  const mark = modelCombine(brand, text)
  return mark === null ? null : combineBox(mark.svg)
}

/**
 * A row's name line when a plugin owns its words: the vendor lockup still
 * belongs to the skin, followed by the contribution exactly where it stands.
 * The contribution decides the words and badges; the lockup is not its to draw.
 */
export function buildClaimedModelLabel(name: unknown, brand: string | null, words: HTMLElement) {
  const fragment = document.createDocumentFragment()
  const mark = buildModelCombineMark(name, brand)
  if (mark !== null) fragment.appendChild(mark)
  fragment.appendChild(words)
  return fragment
}

/**
 * The model's display name, with the vendor's word drawn as the lockup in its
 * place. The lockup is art, so it is hidden from assistive technology and the
 * hidden segment beside it carries the whole display name instead: the row is
 * then addressed by the name the catalog holds, whatever the label draws.
 */
export function buildModelLabel(name: unknown, brand: string | null) {
  const el = buildElement('span', 'dsh-claude-model-name')
  const text = typeof name === 'string' ? name : ''
  const mark = modelCombine(brand, text)
  if (mark === null) {
    el.textContent = text
    return el
  }
  const box = combineBox(mark.svg)
  // The head keeps its punctuation (`azure-`) but not a free-floating space:
  // the gap before the lockup is the lockup's own margin, so one separator is
  // drawn, not two.
  const head = mark.at === -1 ? '' : text.slice(0, mark.at).replace(/\s+$/, '')
  // The word's own separator goes with the word: the lockup's margin stands in
  // for it, so the label does not end up with two gaps.
  const tail = mark.at === -1 ? text : text.slice(mark.at + mark.word.length).replace(/^[\s\-–—]+/, '')
  if (head) {
    el.appendChild(document.createTextNode(head))
    box.setAttribute('data-after-head', '')
  }
  el.appendChild(box)
  el.appendChild(document.createTextNode(tail))
  el.appendChild(buildElement('span', 'dsh-claude-model-combine-alt', text))
  return el
}
