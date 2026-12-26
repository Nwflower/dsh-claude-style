/**
 * part-template.mjs — leave every selector that reads a part open for the page
 * to finish (D101).
 *
 * A part name stands for host class names the build cannot know, so the sheet
 * ships in pieces: its text, cut at each rule whose selector list reads a part,
 * and that list as pieces of its own — the text between the part reads, and each
 * part name with whether it keys the selector's last compound. The browser half
 * writes the class names in (packages/engine/src/part-classes.ts).
 */
import postcss from 'postcss'
import selectorParser from 'postcss-selector-parser'
import { compare, selectorSpecificity } from '@csstools/selector-specificity'
import { expandSelector, lastCompoundStart, selectorText } from './selector-buckets.mjs'

/** Characters no stylesheet text holds, standing where a cut is made. */
const RULE_CUT = '\u0001'
const PART_CUT = '\u0002'
const ROLE_REQUIRED = 0
const ROLE_KEYING = 1
const ROLE_OPTIONAL = 2
const MAX_EXPANDED_BRANCHES = 256
const parser = selectorParser()

function isRequired(target, root) {
  for (let node = target.parent; node !== root; node = node.parent.parent) {
    const host = node.parent
    if (host === undefined || host.type !== 'pseudo') return false
    const pseudo = host.value.toLowerCase()
    if ((pseudo !== ':is' && pseudo !== ':where' && pseudo !== ':has') || host.nodes.length !== 1) return false
  }
  return true
}

function hasRequiredPart(branch, partAttribute) {
  let found = false
  branch.walkAttributes((attribute) => {
    if (attribute.attribute === partAttribute && isRequired(attribute, branch)) found = true
  })
  return found
}

function expandPartLists(selector, partAttribute, budget = MAX_EXPANDED_BRANCHES) {
  let target = null
  let targetIndex = 0
  let index = 0
  selector.walkPseudos((pseudo) => {
    const current = index++
    if (target !== null || pseudo.nodes.length < 2 || !isRequired(pseudo, selector)) return
    const name = pseudo.value.toLowerCase()
    if (name !== ':is' && name !== ':where') return
    if (!pseudo.nodes.every((branch) => hasRequiredPart(branch, partAttribute))) return
    const weight = selectorSpecificity(pseudo)
    if (name === ':is' && !pseudo.nodes.every((branch) => compare(selectorSpecificity(branch), weight) === 0)) return
    target = pseudo
    targetIndex = current
  })
  if (target === null || target.nodes.length > budget) return [selector]
  const totalWeight = selectorSpecificity(selector)
  const zero = target.value.toLowerCase() === ':where'
  const branchBudget = Math.max(1, Math.floor(budget / target.nodes.length))
  const out = []
  for (const branch of target.nodes) {
    const copy = selector.clone()
    let match = null
    let seen = 0
    copy.walkPseudos((node) => { if (seen === targetIndex) match = node; seen += 1 })
    const simple = !zero && !branch.nodes.some((node) => node.type === 'combinator' || node.type === 'tag' || node.type === 'universal')
    if (simple) {
      for (let i = 0; i < branch.nodes.length; i++) {
        const cloned = branch.nodes[i].clone()
        // Strip leading list padding whitespace so inserting into a compound never creates a descendant combinator.
        if (i === 0 && cloned.spaces) cloned.spaces.before = ''
        if (i === branch.nodes.length - 1 && cloned.spaces) cloned.spaces.after = ''
        match.parent.insertBefore(match, cloned)
      }
      match.remove()
    } else {
      match.empty()
      match.append(branch.clone())
    }
    if (compare(selectorSpecificity(copy), totalWeight) !== 0) {
      throw new Error(`build: part list expansion changed specificity of "${selector.toString().trim()}" (D101)`)
    }
    out.push(...expandPartLists(copy, partAttribute, branchBudget))
  }
  return out
}

function selectorPieces(selector, partAttribute, where) {
  const reads = []
  const start = lastCompoundStart(selector)
  let keyed = false
  selector.walkAttributes((attribute) => {
    if (attribute.attribute !== partAttribute) return
    if (attribute.operator !== '~=' || typeof attribute.value !== 'string') {
      throw new Error(`build: ${where} reads [${partAttribute}] without naming one part whole; a part is read as [${partAttribute}~="name"] (D101)`)
    }
    const keys = !keyed && attribute.parent === selector && selector.index(attribute) >= start
    if (keys) keyed = true
    const role = keys ? ROLE_KEYING : isRequired(attribute, selector) ? ROLE_REQUIRED : ROLE_OPTIONAL
    reads.push([attribute.value, role])
    attribute.replaceWith(selectorParser.string({ value: PART_CUT }))
  })
  const text = selectorText(selector).split(PART_CUT)
  return text.flatMap((piece, at) => at < reads.length ? [piece, reads[at]] : [piece])
}

/**
 * Cut a finished sheet into the template the page finishes.
 *
 * @param text - the sheet as it would otherwise ship.
 * @param partAttribute - the attribute a selector names a part by.
 * @returns `text[n]`, then the selector list `rules[n]`, then `text[n + 1]`.
 */
export function sheetTemplate(text, partAttribute) {
  if (text.includes(RULE_CUT) || text.includes(PART_CUT)) throw new Error('build: the stylesheet holds a control character the part template cuts with')
  const root = postcss.parse(text)
  const rules = []
  const ordinals = []
  let styleRuleCount = 0
  root.walkRules((rule) => {
    if (rule.parent.type === 'atrule' && /keyframes$/i.test(rule.parent.name)) return
    const ordinal = styleRuleCount++
    // D101: write out the last compound before classifying the parts that key it.
    const selectors = parser.astSync(rule.selector)
    const expanded = selectors.nodes.flatMap(expandSelector)
    let readsPart = false
    if (rule.selector.includes(partAttribute)) selectors.walkAttributes((attribute) => {
      if (attribute.attribute === partAttribute) readsPart = true
    })
    if (!readsPart) {
      if (expanded.length !== selectors.nodes.length) rule.selector = expanded.map(selectorText).join(',')
      return
    }
    const where = `"${rule.selector.slice(0, 90)}"`
    rules.push(expanded
      .flatMap((selector) => expandPartLists(selector, partAttribute))
      .map((selector) => selectorPieces(selector, partAttribute, where)))
    ordinals.push(ordinal)
    rule.selector = RULE_CUT
  })
  const pieces = root.toString().split(RULE_CUT)
  if (pieces.length !== rules.length + 1) throw new Error('build: the part template lost a rule between cutting and joining')
  return rules.length === 0 ? { text: pieces, rules } : { text: pieces, rules, ordinals, styleRuleCount }
}
