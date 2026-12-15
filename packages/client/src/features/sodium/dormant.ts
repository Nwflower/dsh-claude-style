import { observeMarker } from '@dsh-claude-style/engine/bus'
import { applyRewrite, restoreRewrite } from '@dsh-claude-style/engine/sheet-rewrite'
import type { RewrittenRule } from '@dsh-claude-style/engine/sheet-rewrite'
import { GENERAL_GROUP_SLOT_SELECTOR, MENU_ITEM_ROLE_SELECTOR, MENU_ROLE_SELECTOR, PANEL_ACTIVITIES_SELECTOR, SLOT_ANCHOR_SELECTOR, SLOT_ERROR_ATTRIBUTE, SLOT_ITEM_SELECTOR } from '@dsh-claude-style/contracts/dom'
import { firstShape, selectorShape } from './selector-shape'
import type { SodiumAdapter } from './members'

/**
 * These host rules invalidate unrelated siblings even without a single matching
 * menu, panel or settings card (D117). Every branch must require .{root}.
 * The original selector, including its specificity, runs whenever that class exists.
 */
function dormant(id: string, module: string, ...templates: string[]): SodiumAdapter {
  const owner = `@deepseek-ai/dsh-client-ui-${id}`
  return {
    id, owner,
    sheet: `${owner}/${module}.module.css`,
    modulePath: `src/client/${module}.module.css`,
    rewrite: firstShape(templates.map(template => selectorShape(template, '.{root}:not(*)'))),
    whileAbsent: true,
  }
}

const slot = SLOT_ANCHOR_SELECTOR
const item = SLOT_ITEM_SELECTOR
const error = `[${SLOT_ERROR_ATTRIBUTE}]`
const menuItem = `:is(.{wrap}, ${MENU_ITEM_ROLE_SELECTOR}):not([hidden])`
const menu = `.{root} ${item}:nth-child(n+2 of ${item}:has(> ${menuItem}, > :not([hidden], ${MENU_ROLE_SELECTOR}) > ${menuItem}))`

const body = `> .{body} > ${slot}`
const nested = `${body} > * > ${slot}`
const filled = `:not(${item}:empty)`
const content = `:is(:has(> .{body} > ${PANEL_ACTIVITIES_SELECTOR}), :has(${body} > ${filled}):not(:has(${nested}:only-child:empty), :has(${nested}:only-child > ${item}:empty):not(:has(${nested} > ${filled}))))`
const section = `.{root}:nth-child(n+2 of .{root}${content})`
const gripped = `.{root}:has(> .{head} > .{grip})${content}`
const grips = `.{root}:nth-child(n+2 of ${gripped}), .{root}:nth-last-child(n+2 of ${gripped})`

const group = `.{root} > ${GENERAL_GROUP_SLOT_SELECTOR} > ${item} > ${slot}`
const last = `:where(:not(:has(~ ${error}, ~ ${item} > *)))`
const card = `${group} > ${item}${last} > :last-child, ${group} > ${error}${last}`

export const DORMANT_ADAPTERS = [
  dormant('primitives', 'Menu', menu),
  dormant('session-panel', 'SessionPanel', section, grips),
  dormant('settings-general', 'GeneralSection', card),
]

/** One sheet lifetime. A foreign edit ends ownership of just that rule (D114). */
export function suspendAbsentRules(rules: readonly RewrittenRule[]) {
  const roots = [...new Set(rules.map(entry => `.${entry.captured.root}`))]
  const presence = observeMarker(roots.join(', '), sync)
  let suspended: RewrittenRule[] = []
  function sync() {
    if (presence.all().length > 0) {
      restoreRewrite(suspended)
      suspended = []
    } else if (suspended.length === 0) {
      suspended = applyRewrite(rules.filter(entry => entry.rule.selectorText === entry.original))
    }
  }
  try {
    sync()
  } catch (error) {
    presence.release()
    throw error
  }
  return () => {
    presence.release()
    return restoreRewrite(suspended)
  }
}
