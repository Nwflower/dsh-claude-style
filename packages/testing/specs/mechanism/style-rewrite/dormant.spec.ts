/**
 * @capability style-rewrite
 * @features sodium, engine
 * @risk An unmounted surface invalidates the chat on every insert, or reopening a panel loses its separators.
 */
import { afterEach, expect, test } from 'vitest'
import { createSodiumEngine, SODIUM_MEMBERS } from '@dsh-claude-style/client/mechanisms'
import { GENERAL_GROUP_SLOT_SELECTOR, MENU_ITEM_ROLE_SELECTOR, MENU_ROLE_SELECTOR, PANEL_ACTIVITIES_SELECTOR, SLOT_ANCHOR_SELECTOR, SLOT_ERROR_ATTRIBUTE, SLOT_ITEM_SELECTOR, PLUGIN_SHEET_OWNER_ATTRIBUTE, PLUGIN_STYLE_PATH_ATTRIBUTE } from '@dsh-claude-style/contracts/dom'

const cleanups: (() => void)[] = []
afterEach(() => {
  for (const stop of cleanups.splice(0).reverse()) stop()
  document.body.replaceChildren()
})

// Whole CSSOM selector lists (D114, D117), including both ends of the gripped sections.
const visible = `.test_section:is(:has(> .test_body > ${PANEL_ACTIVITIES_SELECTOR}), :has(> .test_body > ${SLOT_ANCHOR_SELECTOR} > :not(${SLOT_ITEM_SELECTOR}:empty)):not(:has(> .test_body > ${SLOT_ANCHOR_SELECTOR} > * > ${SLOT_ANCHOR_SELECTOR}:only-child:empty), :has(> .test_body > ${SLOT_ANCHOR_SELECTOR} > * > ${SLOT_ANCHOR_SELECTOR}:only-child > ${SLOT_ITEM_SELECTOR}:empty):not(:has(> .test_body > ${SLOT_ANCHOR_SELECTOR} > * > ${SLOT_ANCHOR_SELECTOR} > :not(${SLOT_ITEM_SELECTOR}:empty)))))`
const grip = visible.replace('.test_section', '.test_section:has(> .test_head > .test_grip)')
const cases = [
  { id: 'primitives', root: 'test_viewport', selectors: [
    `.test_viewport ${SLOT_ITEM_SELECTOR}:nth-child(n+2 of ${SLOT_ITEM_SELECTOR}:has(> :is(.test_wrap, ${MENU_ITEM_ROLE_SELECTOR}):not([hidden]), > :not([hidden], ${MENU_ROLE_SELECTOR}) > :is(.test_wrap, ${MENU_ITEM_ROLE_SELECTOR}):not([hidden])))`,
  ] },
  { id: 'session-panel', root: 'test_section', selectors: [
    `.test_section:nth-child(n+2 of ${visible})`,
    `.test_section:nth-child(n+2 of ${grip}), .test_section:nth-last-child(n+2 of ${grip})`,
  ] },
  { id: 'settings-general', root: 'test_card', selectors: [
    `.test_card > ${GENERAL_GROUP_SLOT_SELECTOR} > ${SLOT_ITEM_SELECTOR} > ${SLOT_ANCHOR_SELECTOR} > ${SLOT_ITEM_SELECTOR}:where(:not(:has(~ [${SLOT_ERROR_ATTRIBUTE}], ~ ${SLOT_ITEM_SELECTOR} > *))) > :last-child, .test_card > ${GENERAL_GROUP_SLOT_SELECTOR} > ${SLOT_ITEM_SELECTOR} > ${SLOT_ANCHOR_SELECTOR} > [${SLOT_ERROR_ATTRIBUTE}]:where(:not(:has(~ [${SLOT_ERROR_ATTRIBUTE}], ~ ${SLOT_ITEM_SELECTOR} > *)))`,
  ] },
]

function mount({ id, selectors }: typeof cases[number]) {
  const adapter = SODIUM_MEMBERS.flatMap(member => member.adapters).find(item => item.id === id)!
  const style = document.createElement('style')
  style.setAttribute(PLUGIN_SHEET_OWNER_ATTRIBUTE, adapter.owner)
  style.setAttribute(PLUGIN_STYLE_PATH_ATTRIBUTE, adapter.modulePath!)
  style.textContent = selectors.map(selector => `${selector} { border-top: 1px solid }`).join('\n')
  document.head.append(style)
  cleanups.push(() => style.remove())
  const rules = [...style.sheet!.cssRules] as CSSStyleRule[]
  return { style, rules, read: () => rules.map(rule => rule.selectorText) }
}

test.each(cases)('$id rules sleep only until the first root mounts and resume after the last leaves', async (entry) => {
  const { read } = mount(entry)
  const original = read()
  const engine = createSodiumEngine()
  cleanups.push(engine.stop)
  engine.start()
  const dormant = read()
  expect(dormant).toHaveLength(entry.selectors.length)
  for (const selector of dormant) expect(selector).not.toContain(':has(')
  const first = document.createElement('div')
  first.className = entry.root
  const second = first.cloneNode() as HTMLElement
  document.body.append(first, second)
  await Promise.resolve()
  expect(read()).toEqual(original)
  first.remove()
  await Promise.resolve()
  expect(read()).toEqual(original)
  second.className = 'other'
  await Promise.resolve()
  expect(read()).toEqual(dormant)
  engine.stop()
  expect(read()).toEqual(original)
})

test('replacement sheets get their own lifetime and third party edits stay in place', async () => {
  const entry = cases[0]!
  const old = mount(entry)
  const engine = createSodiumEngine()
  cleanups.push(engine.stop)
  engine.start()
  old.style.remove()
  const next = mount(entry)
  const original = next.read()
  engine.refresh()
  expect(old.read()).toEqual(original)
  expect(next.read()).not.toEqual(original)
  next.rules[0].selectorText = '.external'
  const root = document.createElement('div')
  root.className = entry.root
  document.body.append(root)
  await Promise.resolve()
  root.remove()
  await Promise.resolve()
  engine.stop()
  expect(next.read()).toEqual(['.external'])
})
