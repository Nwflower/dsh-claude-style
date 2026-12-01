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

/** The artwork box every lockup sits in, whichever words the row draws beside it. */
function combineBox(svg: string) {
  const box = buildElement('span', 'dsh-claude-model-combine')
  box.setAttribute('aria-hidden', 'true')
  box.innerHTML = svg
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
  const head = mark.at === -1 ? '' : text.slice(0, mark.at)
  // The word's own separator goes with the word: the lockup's margin stands in
  // for it, so the label does not end up with two gaps.
  const tail = mark.at === -1 ? text : text.slice(mark.at + mark.word.length).replace(/^[\s\-–—]+/, '')
  if (head) el.appendChild(document.createTextNode(head))
  el.appendChild(box)
  el.appendChild(document.createTextNode(tail))
  el.appendChild(buildElement('span', 'dsh-claude-model-combine-alt', text))
  return el
}
