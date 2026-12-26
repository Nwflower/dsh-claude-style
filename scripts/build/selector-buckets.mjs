/**
 * selector-buckets.mjs — give the last compound of every shipped selector a key
 * the browser buckets rules by (D101).
 *
 * A browser finds an element's rules by the class names, id, attribute names and
 * tag in each selector's last compound; a selector with none of them there is
 * tried on every element of the page. Two things keep the skin's sheet out of
 * that path. A last compound that takes its key from a multi-argument `:is()`
 * or `:where()` is written out as one selector per argument, each keyed on its
 * own. A last compound left with no key after that is refused unless the
 * record of unkeyed selectors names it with its reason.
 */
import selectorParser from 'postcss-selector-parser'
import { compare, selectorSpecificity } from '@csstools/selector-specificity'
import { loadModule } from '../shared/ts-module.mjs'

/**
 * A class, id and tag no element carries: negated, each is a condition every
 * element meets, and it weighs what its argument weighs. A written-out argument
 * lighter than the list it came from takes these to stand at the list's weight.
 */
const ABSENT = loadModule('packages/client/src/constants.ts').ABSENT_NAME
const PADDING = { a: `:not(#${ABSENT})`, b: `:not(.${ABSENT})`, c: `:not(${ABSENT})` }

/** The pseudo-classes that hold a selector list and match what any argument matches. */
const LISTS = new Set([':is', ':where'])

export function lastCompoundStart(selector) {
  return selector.nodes.findLastIndex((node) => node.type === 'combinator') + 1
}

function lastCompound(selector) {
  return selector.nodes.slice(lastCompoundStart(selector))
}

/** Whether a node is `:is()` or `:where()` holding at least one argument. */
function isList(node) {
  return node.type === 'pseudo' && LISTS.has(node.value.toLowerCase()) && node.nodes.length > 0
}

/**
 * Whether a compound carries a key: a class, an id, an attribute or a tag of its
 * own, or a single-argument list whose argument ends in a keyed compound — a
 * browser reads through a list of one to the selector inside it.
 */
function keyed(compound) {
  if (compound.some((node) => node.type === 'class' || node.type === 'id' || node.type === 'attribute' || node.type === 'tag')) return true
  return compound.some((node) => isList(node) && node.nodes.length === 1 && keyed(lastCompound(node.nodes[0])))
}

/** One selector as text, without the space a list leaves around its arguments. */
export function selectorText(selector) {
  return selector.toString().trim()
}

const parser = selectorParser()

/**
 * Write a selector out until its last compound is keyed, or no list in it is
 * left to write out.
 *
 * The first multi-argument list of the last compound is taken apart: each
 * argument replaces the list in a copy of the selector. An argument that weighs
 * what the list weighed and holds no combinator or pseudo-element stands in the
 * compound itself, at its start, where a tag has to be. Any other argument stays
 * in a list of one — `:is()` when it weighs the same, `:where()` plus the padding
 * that makes up the difference when it is lighter — so every copy weighs what the
 * original did, and matches what that one argument matched.
 *
 * Only a rewritten branch needs parsing. Keep the nodes for the specificity
 * check and the part-template pass, which both need the same tree (D101).
 */
function writeOut(selector) {
  const compound = lastCompound(selector)
  if (keyed(compound)) return [selector]
  for (const list of compound) {
    if (!isList(list)) continue
    const branches = list.nodes.flatMap(writeOut)
    if (branches.length === 1) continue
    return replaceList(selector, compound, list, branches)
  }
  return [selector]
}

function replaceList(selector, compound, list, branches) {
  const weight = selectorSpecificity(list)
  const zero = list.value.toLowerCase() === ':where'
  const start = selector.index(compound[0])
  const at = selector.index(list)
  const piece = (from, to) => selector.nodes.slice(from, to).join('')
  const prefix = piece(0, start)
  const middle = piece(start, at)
  const suffix = piece(at + 1)
  const padding = zero ? '' : PADDING.a.repeat(weight.a) + PADDING.b.repeat(weight.b) + PADDING.c.repeat(weight.c)
  return branches.flatMap((branch) => {
    const argument = selectorText(branch)
    const sameWeight = !zero && compare(selectorSpecificity(branch), weight) === 0
    // A tag must open its compound. A universal selector already occupies that position.
    const simple = sameWeight && compound[0].type !== 'universal' &&
      !branch.nodes.some((node) => node.type === 'combinator' || (node.type === 'pseudo' && node.value.startsWith('::')))
    let replacement
    if (simple) replacement = argument + middle
    else if (sameWeight) replacement = `${middle}:is(${argument})`
    else replacement = `${middle}:where(${argument})${padding}`
    return writeOut(parser.astSync(prefix + replacement + suffix).nodes[0])
  })
}

/** Reject a change in cascade weight before cutting the part template (D101). */
export function expandSelector(selector) {
  const expanded = writeOut(selector)
  if (expanded.length === 1) return expanded
  const weight = selectorSpecificity(selector)
  for (const node of expanded) {
    if (compare(selectorSpecificity(node), weight) !== 0) throw new Error(`build: "${selectorText(node)}" does not weigh what "${selectorText(selector)}" weighs (D101)`)
  }
  return expanded
}

function bucketSelectors(input) {
  const selectors = typeof input === 'string' ? parser.astSync(input).nodes : [input]
  return selectors.flatMap(expandSelector).map((node) => ({ selector: selectorText(node), keyed: keyed(lastCompound(node)) }))
}

/** One selector as the record of unkeyed selectors spells it: single spaces, none at the ends. */
function recordKey(selector) {
  return selector.replace(/\s+/g, ' ').trim()
}

export { bucketSelectors, recordKey }
