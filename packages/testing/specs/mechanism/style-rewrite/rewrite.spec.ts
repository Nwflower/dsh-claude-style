/**
 * The sodium rewrite's mechanism (D117): a rule is rewritten where it stands and
 * written back exactly; a selector the sheet refuses leaves the sheet as its
 * owner wrote it; a rule another writer changed is handed back; and adapter
 * sheet lookup accepts both legacy `data-plugin-css` and module `data-path`.
 *
 * @capability style-rewrite
 * @features engine, sodium
 * @risk A refused rewrite leaves a sheet altered, a third-party edit is overwritten on stop, or a client-module stylesheet fails to match its adapter.
 */
import { afterEach, expect, test } from 'vitest'
import { PLUGIN_SHEET_OWNER_ATTRIBUTE, PLUGIN_SHEET_PATH_ATTRIBUTE, PLUGIN_STYLE_PATH_ATTRIBUTE } from '@dsh-claude-style/contracts/dom'
import { applyRewrite, planRewrite, restoreRewrite } from '@dsh-claude-style/engine/sheet-rewrite'
import { SODIUM_MEMBERS, matchesAdapterSheet } from '@dsh-claude-style/client/mechanisms'

const cleanups: (() => void)[] = []
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup()
  document.body.replaceChildren()
})

function sheetOf(text: string) {
  const style = document.createElement('style')
  style.setAttribute('data-test-sheet', '')
  style.textContent = text
  document.head.append(style)
  cleanups.push(() => style.remove())
  return style.sheet!
}

test('a rewritten rule keeps its place, and writing it back restores the sheet as it was', () => {
  const sheet = sheetOf('.a { color: red } @media (min-width: 1px) { .b:hover { color: blue } } .c { color: green }')
  const before = [...sheet.cssRules].map(rule => rule.cssText)
  const shape = { rewrite: (selector: string) => selector === '.b:hover' ? { selector: '.b.x', captured: { name: 'b' } } : null }
  const planned = planRewrite(sheet, shape)
  expect(planned.map(entry => [entry.original, entry.rewritten, entry.captured])).toEqual([['.b:hover', '.b.x', { name: 'b' }]])
  const rewritten = applyRewrite(planned)
  expect([...sheet.cssRules].map(rule => rule.cssText)).toEqual([before[0], '@media (min-width: 1px) {\n  .b.x { color: blue; }\n}', before[2]])
  expect(planRewrite(sheet, shape, new Set(rewritten.map(entry => entry.rule)))).toEqual([])
  restoreRewrite(rewritten)
  expect([...sheet.cssRules].map(rule => rule.cssText)).toEqual(before)
})

test('rewrite planning visits nested selectors in source order and skips keyframes', () => {
  const sheet = sheetOf('@keyframes k{to{opacity:1}} .parent { & > .child { color: red } } .after { color: blue }')
  const planned = planRewrite(sheet, { rewrite: selector => ({ selector, captured: {} }) })
  expect(planned.map(entry => entry.original)).toEqual(['.parent', '& > .child', '.after'])
})

test('a selector the sheet refuses is an error, and the rules written before it go back', () => {
  const sheet = sheetOf('.a { color: red } .b { color: blue }')
  const before = [...sheet.cssRules].map(rule => rule.cssText)
  const shape = {
    rewrite: (selector: string) => selector === '.b' ? { selector: '.b[[', captured: {} } : { selector: '.a.x', captured: {} },
  }
  expect(() => applyRewrite(planRewrite(sheet, shape))).toThrow()
  expect([...sheet.cssRules].map(rule => rule.cssText)).toEqual(before)
})

test('a rule another writer changed since the rewrite stays theirs, and is handed back', () => {
  const sheet = sheetOf('.a { color: red }')
  const rewritten = applyRewrite(planRewrite(sheet, { rewrite: () => ({ selector: '.a.x', captured: {} }) }))
  const rule = sheet.cssRules[0] as CSSStyleRule
  rule.selectorText = '.a.y'
  expect(restoreRewrite(rewritten)).toEqual([expect.objectContaining({ rewritten: '.a.x' })])
  expect(rule.selectorText).toBe('.a.y')
})

test('adapter sheet lookup matches both legacy data-plugin-css and client-module data-path tags', () => {
  const adapter = SODIUM_MEMBERS.flatMap(member => member.adapters).find(entry => entry.id === 'primitives')!
  const legacy = document.createElement('style')
  legacy.setAttribute(PLUGIN_SHEET_OWNER_ATTRIBUTE, adapter.owner)
  legacy.setAttribute(PLUGIN_SHEET_PATH_ATTRIBUTE, adapter.sheet)
  const moduleTagged = document.createElement('style')
  moduleTagged.setAttribute(PLUGIN_SHEET_OWNER_ATTRIBUTE, adapter.owner)
  moduleTagged.setAttribute(PLUGIN_STYLE_PATH_ATTRIBUTE, adapter.modulePath!)
  const otherSheet = document.createElement('style')
  otherSheet.setAttribute(PLUGIN_SHEET_OWNER_ATTRIBUTE, adapter.owner)
  otherSheet.setAttribute(PLUGIN_STYLE_PATH_ATTRIBUTE, 'src/client/Other.module.css')
  expect(matchesAdapterSheet(legacy, adapter)).toBe(true)
  expect(matchesAdapterSheet(moduleTagged, adapter)).toBe(true)
  expect(matchesAdapterSheet(otherSheet, adapter)).toBe(false)
})
