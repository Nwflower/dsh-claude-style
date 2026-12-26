/**
 * A part name resolved to the host's class names selects the elements the part
 * tables name, and weighs one class (D101): inside its region and nowhere else,
 * outside a skipped subtree, a root name on the anchor's own children alone.
 * The marking pass reads the same tables element by element and reports the
 * class names it meets, so on one tree the two answers have to be the same set
 * for every part; a class name first met on a later element joins in the task
 * that reads it.
 *
 * @capability part-marking
 * @features engine
 * @risk A rule written for one host element paints a neighbour with the same class name in another region, or stops painting the element it was written for; a component the page shows for the first time keeps the host's own look.
 */
import { expect, test } from 'vitest'
import { installParts } from '@dsh-claude-style/engine/parts'
import { adoptPartClasses, announceClasses, finishSheet, meetClass, onPartClasses, partSelector } from '@dsh-claude-style/engine/part-classes'
import type { PartClassVocabulary } from '@dsh-claude-style/engine/part-classes'
import { partNames, partRegions } from '@dsh-claude-style/engine/parts-table'
import { mountStylesheet, mountTemplateStylesheet, bindStylesheetRules, patchStylesheetRules, rewriteStylesheet } from '@dsh-claude-style/engine/stylesheet'
import { CONVERSATION_SCROLL_SELECTOR, SIDEBAR_SLOT_SELECTOR } from '@dsh-claude-style/contracts/dom'
import { hostElement } from '../../fixtures/host-markup'
import { pageCleanups } from '../../fixtures/page'
import { partRegion } from '../../fixtures/part-region'
import { PART_ATTR, TEST_PARTS } from '../../fixtures/vocabulary'

const cleanups = pageCleanups()
const settle = () => new Promise(resolve => setTimeout(resolve, 0))
const ABSENT = 'test-absent'
const STAMPED = 'row'
const STAMP_ATTR = 'data-test-stamped-part'
const VOCABULARY: PartClassVocabulary = { ...TEST_PARTS, absent: ABSENT, stamp: STAMP_ATTR, stamped: [STAMPED] }
const sidebar = partRegion(SIDEBAR_SLOT_SELECTOR, TEST_PARTS)
const written = (part: string) => `[${PART_ATTR}~="${part}"]`
const selected = (part: string) => [...document.querySelectorAll(partSelector(written(part)))]

/** One element carrying a local name under a hash, the way one host module names it. */
function box(local: string, hash: string, ...children: Node[]) {
  const element = document.createElement('div')
  element.className = `_${local}_${hash}_1`
  element.append(...children)
  return element
}

function followPage() {
  adoptPartClasses(VOCABULARY)
  cleanups.push(installParts(TEST_PARTS))
}

/**
 * Every region of the tables on one page: each of its names on the anchor's own
 * children and deeper, again inside the subtree the region skips, and every name
 * of every region once more outside all of them. Two hashes stand for two host
 * modules naming the same thing.
 */
function mountEveryRegion() {
  const page = document.createElement('div')
  const regions = partRegions(TEST_PARTS)
  const everyLocal = new Set(regions.flatMap(region => [...Object.keys(region.parts), ...Object.keys(region.rootParts ?? {})]))
  for (const local of everyLocal) page.append(box(local, 'ab'))
  for (const region of regions) {
    if (region.within === 'body') continue
    const locals = [...Object.keys(region.parts), ...Object.keys(region.rootParts ?? {})]
    for (const anchor of region.within.split(',').map(selector => hostElement(selector.trim()))) {
      const deeper = document.createElement('div')
      for (const local of locals) {
        anchor.append(box(local, 'ab'))
        deeper.append(box(local, 'cd'))
      }
      anchor.append(deeper)
      if (region.skip !== undefined) {
        const skipped = hostElement(region.skip)
        skipped.className = `_${locals[0]}_ab_1`
        for (const local of locals) skipped.append(box(local, 'cd', box(local, 'ab')))
        anchor.append(skipped)
      }
      page.append(anchor)
    }
  }
  document.body.append(page)
  return page
}

test('every part selects on one tree the elements the marking pass names', () => {
  mountEveryRegion()
  followPage()
  let total = 0
  for (const part of partNames(TEST_PARTS)) {
    const marked = [...document.querySelectorAll(written(part))]
    const resolved = selected(part)
    expect(resolved, part).toEqual(marked)
    total += resolved.length
  }
  // The tree names every part somewhere, so an empty answer on both sides would prove nothing.
  expect(total).toBeGreaterThan(partNames(TEST_PARTS).length)
})

test('both triggerEffort and triggerCaption resolve to trigger-effort inside the conversation region alone', () => {
  const conversation = partRegion(CONVERSATION_SCROLL_SELECTOR, TEST_PARTS)
  const anchor = hostElement(CONVERSATION_SCROLL_SELECTOR)
  const effort = box('triggerEffort', 'ab')
  const caption = box('triggerCaption', 'ab')
  const outside = box('triggerCaption', 'ab')
  anchor.append(effort, caption)
  document.body.append(anchor, outside)
  followPage()
  expect(conversation.part('triggerEffort')).toBe('trigger-effort')
  expect(conversation.part('triggerCaption')).toBe('trigger-effort')
  expect(effort.getAttribute(PART_ATTR)).toBe('trigger-effort')
  expect(caption.getAttribute(PART_ATTR)).toBe('trigger-effort')
  expect(selected('trigger-effort')).toEqual([effort, caption])
  expect(partSelector(written('trigger-effort'))).toContain(`.${caption.className}`)
})

test('a finished rule weighs one class, whatever region condition it carries', () => {
  const anchor = hostElement(SIDEBAR_SLOT_SELECTOR)
  const title = sidebar.box('title')
  title.classList.add('probe')
  anchor.append(title)
  document.body.append(anchor)
  followPage()
  const finished = finishSheet({ text: ['', '{order:1}'], rules: [[['', [sidebar.part('title'), 1] as const, '']]] })
  const sheet = document.createElement('style')
  document.head.append(sheet)
  cleanups.push(() => sheet.remove())
  // At equal weight the later rule wins, in either order.
  sheet.textContent = `${finished}.probe{order:2}`
  expect(getComputedStyle(title).order).toBe('2')
  sheet.textContent = `.probe{order:2}${finished}`
  expect(getComputedStyle(title).order).toBe('1')
})

test('a part the page shows no class for matches nothing, and its rule keeps its place', () => {
  followPage()
  expect(selected(sidebar.part('title'))).toHaveLength(0)
  const template = { text: ['a{order:1}', '{order:2}b{order:3}'], rules: [[['', [sidebar.part('title'), 1] as const, '']]] }
  expect(finishSheet(template)).toBe(`a{order:1}.${ABSENT}{order:2}b{order:3}`)
})

test('a required earlier part with no class collapses its rule to the absent class without combinators', async () => {
  const anchor = hostElement(SIDEBAR_SLOT_SELECTOR)
  document.body.append(anchor)
  followPage()
  const template = { text: ['', '{order:1}'], rules: [[['body ', [sidebar.part('title'), 0] as const, ' > * + *']]] }
  expect(finishSheet(template)).toBe(`.${ABSENT}{order:1}`)
  const first = document.createElement('span')
  const second = document.createElement('span')
  const group = box('title', 'ab', first, second)
  anchor.append(group)
  await settle()
  const finished = finishSheet(template)
  expect(finished).toContain(`.${group.className}`)
  const sheet = document.createElement('style')
  sheet.textContent = finished
  document.head.append(sheet)
  cleanups.push(() => sheet.remove())
  expect(getComputedStyle(first).order).toBe('0')
  expect(getComputedStyle(second).order).toBe('1')
})

test('an optional absent part inside :not() or a list stays inline so live branches still match', () => {
  followPage()
  const link = document.createElement('a')
  document.body.append(link)
  const finished = finishSheet({
    text: ['', '{order:7}'],
    rules: [[['a:not(', [sidebar.part('title'), 2] as const, ')']]],
  })
  expect(finished).toBe(`a:not(.${ABSENT}){order:7}`)
  const sheet = document.createElement('style')
  sheet.textContent = finished
  document.head.append(sheet)
  cleanups.push(() => sheet.remove())
  expect(getComputedStyle(link).order).toBe('7')
})

test('a class name first met on a later element joins its part in the task that reads it, and is announced once', async () => {
  const anchor = hostElement(SIDEBAR_SLOT_SELECTOR)
  const early = box('title', 'ab')
  anchor.append(early)
  document.body.append(anchor)
  followPage()
  let announced = 0
  cleanups.push(onPartClasses(() => { announced += 1 }))
  expect(selected(sidebar.part('title'))).toEqual([early])
  const late = box('title', 'zz')
  const again = box('title', 'ab')
  anchor.append(late, again)
  await settle()
  expect(announced).toBe(1)
  expect(selected(sidebar.part('title'))).toEqual([early, late, again])
  // A name the page has shown before is no news.
  anchor.append(box('title', 'zz'))
  await settle()
  expect(announced).toBe(1)
})

test('a class name that opens with a digit is written into the selector escaped', () => {
  const anchor = hostElement(SIDEBAR_SLOT_SELECTOR)
  const title = document.createElement('div')
  title.className = `7x_${'title'}`
  anchor.append(title)
  document.body.append(anchor)
  followPage()
  expect(selected(sidebar.part('title'))).toEqual([title])
})

test('a hash that reads as a local name stays in front of the local name', () => {
  const root = document.createElement('div')
  root.className = '_oiwwW_' + 'root'
  document.body.append(root)
  followPage()
  expect(root.getAttribute(PART_ATTR)).toBe('host-root')
})

test('a local name before an unindexed hash stays the local name', () => {
  const anchor = hostElement(SIDEBAR_SLOT_SELECTOR)
  const title = document.createElement('div')
  title.className = '_title_' + 'ab'
  anchor.append(title)
  document.body.append(anchor)
  followPage()
  expect(selected(sidebar.part('title'))).toEqual([title])
})

test('a part a feature stamps by hand is read from the stamp, and the marking pass\'s own attribute from nowhere', () => {
  const stamped = document.createElement('div')
  stamped.setAttribute(STAMP_ATTR, STAMPED)
  const marked = document.createElement('div')
  marked.setAttribute(PART_ATTR, STAMPED)
  const other = document.createElement('div')
  other.setAttribute(STAMP_ATTR, sidebar.part('title'))
  document.body.append(stamped, marked, other)
  adoptPartClasses(VOCABULARY)
  expect(selected(STAMPED)).toEqual([stamped])
  expect(selected(sidebar.part('title'))).toHaveLength(0)
  expect(finishSheet({ text: ['', '{order:1}'], rules: [[['', [STAMPED, 1] as const, '']]] })).not.toContain(PART_ATTR)
})

test('incremental finishSheet stays consistent across direct meetClass, unrelated classes, multi-part rules and re-adoption', () => {
  adoptPartClasses(VOCABULARY)
  const hashed = (local: string, hash: string) => `_${local}_${hash}_1`
  const titlePart = sidebar.part('title')
  const activePart = sidebar.part('active')
  const sheetA = {
    text: ['', '{order:1}', '{order:2}'],
    rules: [
      [['', [titlePart, 1] as const, '']],
      [['', [activePart, 1] as const, '']],
    ],
  }
  const sheetB = {
    text: ['', '{order:3}'],
    rules: [[['', [titlePart, 0] as const, ' ', [activePart, 1] as const, '']]],
  }
  let announced = 0
  cleanups.push(onPartClasses(() => { announced += 1 }))

  expect(finishSheet(sheetA)).toBe(`.${ABSENT}{order:1}.${ABSENT}{order:2}`)
  expect(finishSheet(sheetB)).toBe(`.${ABSENT}{order:3}`)

  const titleClass = hashed('title', 'aa')
  meetClass('title', titleClass)
  const afterDirectMeet = finishSheet(sheetA)
  expect(afterDirectMeet).toContain(`.${titleClass}`)
  expect(afterDirectMeet).toContain(`{order:1}.${ABSENT}{order:2}`)
  expect(partSelector(written(titlePart))).toContain(`.${titleClass}`)

  announceClasses()
  expect(announced).toBe(1)
  expect(finishSheet(sheetA)).toBe(afterDirectMeet)
  expect(finishSheet(sheetB)).toBe(`.${ABSENT}{order:3}`)

  meetClass('panelGlyph', hashed('panelGlyph', 'bb'))
  announceClasses()
  expect(announced).toBe(2)
  expect(finishSheet(sheetA)).toBe(afterDirectMeet)
  expect(finishSheet(sheetB)).toBe(`.${ABSENT}{order:3}`)

  const activeClass = hashed('active', 'cc')
  meetClass('active', activeClass)
  announceClasses()
  expect(announced).toBe(3)
  expect(finishSheet(sheetA)).toContain(`.${titleClass}`)
  expect(finishSheet(sheetA)).toContain(`.${activeClass}`)
  expect(finishSheet(sheetB)).toContain(`.${titleClass}`)
  expect(finishSheet(sheetB)).toContain(`.${activeClass}`)

  const nextAbsent = 'test-other-absent'
  adoptPartClasses({ ...VOCABULARY, absent: nextAbsent })
  expect(finishSheet(sheetA)).toBe(`.${nextAbsent}{order:1}.${nextAbsent}{order:2}`)
  expect(finishSheet(sheetB)).toBe(`.${nextAbsent}{order:3}`)
})

test('rewriteStylesheet returns false and preserves externally modified style text', () => {
  const id = 'test-rewrite-external-guard'
  const initial = '.a{order:1}'
  const external = '.b{order:2}'
  const next = '.c{order:3}'
  cleanups.push(mountStylesheet({ id, text: initial, packageName: 'test-pkg', pluginCss: 'test.css' }))
  const sheet = document.getElementById(id) as HTMLStyleElement
  expect(sheet.textContent).toBe(initial)
  sheet.textContent = external
  expect(rewriteStylesheet(id, initial, next)).toBe(false)
  expect(sheet.textContent).toBe(external)
  expect(rewriteStylesheet(id, external, next)).toBe(true)
  expect(sheet.textContent).toBe(next)
})

test('universal part branch kept inside :is() finishes into a valid CSS rule', () => {
  adoptPartClasses(VOCABULARY)
  meetClass('title', ['_title', 'aa'].join('_'))
  meetClass('active', ['_active', 'bb'].join('_'))
  const finished = finishSheet({
    text: ['', '{order:1}'],
    rules: [[
      ['div:is(*', [sidebar.part('title'), 0] as const, ')'],
      ['div', [sidebar.part('active'), 1] as const, ''],
    ]],
  })
  const sheet = document.createElement('style')
  sheet.textContent = finished
  document.head.append(sheet)
  cleanups.push(() => sheet.remove())
  expect(sheet.sheet?.cssRules.length).toBe(1)
})

test('CSSOM rule patching updates top-level and nested rules in order without rewriting textContent or tearing down @font-face', () => {
  const id = 'test-cssom-incremental'
  const initial = [
    '@font-face{font-family:"TestIncrementalFace";src:local("Arial")}',
    '.before{order:1}',
    `.${ABSENT}{order:2}`,
    '.after{order:3}',
    `@media (min-width:1px){.${ABSENT}{order:4}}`,
  ].join('')
  cleanups.push(mountStylesheet({ id, text: initial, packageName: 'test-pkg', pluginCss: 'test.css' }))
  const styleEl = document.getElementById(id) as HTMLStyleElement
  const faceBefore = [...document.fonts].find(face => face.family.includes('TestIncrementalFace'))
  expect(faceBefore).toBeDefined()

  const bound = bindStylesheetRules(id, initial, [1, 3], 4)
  expect(bound).not.toBeNull()

  const topTarget = document.createElement('div')
  topTarget.className = 'before live-top'
  const mediaTarget = document.createElement('div')
  mediaTarget.className = 'after live-media'
  document.body.append(topTarget, mediaTarget)

  expect(patchStylesheetRules(bound!, [[0, '.live-top'], [1, '.live-media']])).toBe(true)
  expect(styleEl.textContent).toBe(initial)
  expect([...document.fonts].includes(faceBefore!)).toBe(true)
  expect(getComputedStyle(topTarget).order).toBe('2')
  expect(getComputedStyle(mediaTarget).order).toBe('4')

  const external = '.live-top{order:9}'
  styleEl.textContent = external
  expect(patchStylesheetRules(bound!, [[0, '.live-top']])).toBe(false)
  expect(styleEl.textContent).toBe(external)
  expect(getComputedStyle(topTarget).order).toBe('9')
})

test('remounting a CSSOM-patched sheet with identical initial text resets stale rules for the new generation', () => {
  const id = 'test-cssom-remount-reset'
  const initial = `.${ABSENT}{order:5}`
  cleanups.push(mountStylesheet({ id, text: initial, packageName: 'test-pkg', pluginCss: 'test.css' }))
  const target = document.createElement('div')
  target.className = 'stale-live'
  document.body.append(target)

  const bound = bindStylesheetRules(id, initial, [0], 1)
  expect(bound).not.toBeNull()
  expect(patchStylesheetRules(bound!, [[0, '.stale-live']])).toBe(true)
  expect(getComputedStyle(target).order).toBe('5')

  cleanups.push(mountStylesheet({ id, text: initial, packageName: 'test-pkg', pluginCss: 'test.css' }))
  expect(getComputedStyle(target).order).toBe('0')
  expect(patchStylesheetRules(bound!, [[0, '.stale-live']])).toBe(false)
})

test('onPartClasses reports only the parts affected by newly met classes', () => {
  adoptPartClasses(VOCABULARY)
  const received: string[][] = []
  cleanups.push(onPartClasses(changed => { received.push([...changed]) }))
  meetClass('title', ['_title', 'xy'].join('_'))
  announceClasses()
  expect(received).toHaveLength(1)
  expect(received[0]).toContain(sidebar.part('title'))
  expect(received[0]).not.toContain(sidebar.part('active'))
})

test('re-inserting a CSSOM-bound template style element re-binds and replays all dynamic rules', () => {
  adoptPartClasses(VOCABULARY)
  const id = 'test-template-reattach'
  const template = {
    text: ['', '{order:7}', '{order:8}'],
    rules: [
      [['', [sidebar.part('title'), 1] as const, '']],
      [['', [sidebar.part('active'), 1] as const, '']],
    ],
    ordinals: [0, 1],
    styleRuleCount: 2,
  }
  cleanups.push(mountTemplateStylesheet({ id, sheet: template, packageName: 'test-pkg', pluginCss: 'test.css' }))
  const styleEl = document.getElementById(id) as HTMLStyleElement
  const initialText = styleEl.textContent

  const anchor = hostElement(SIDEBAR_SLOT_SELECTOR)
  const titleEl = box('title', 'r1')
  const activeEl = box('active', 'r2')
  const lateActiveEl = box('active', 'r3')
  anchor.append(titleEl, activeEl, lateActiveEl)
  document.body.append(anchor)

  meetClass('title', titleEl.className)
  announceClasses()
  expect(getComputedStyle(titleEl).order).toBe('7')
  expect(styleEl.textContent).toBe(initialText)

  const sheetBefore = styleEl.sheet
  document.head.append(styleEl)
  expect(styleEl.sheet).not.toBe(sheetBefore)

  meetClass('active', activeEl.className)
  announceClasses()
  expect(getComputedStyle(titleEl).order).toBe('7')
  expect(getComputedStyle(activeEl).order).toBe('8')
  expect(styleEl.textContent).toBe(initialText)

  meetClass('active', lateActiveEl.className)
  announceClasses()
  expect(getComputedStyle(lateActiveEl).order).toBe('8')
  expect(styleEl.textContent).toBe(initialText)
})

test('an in-place same-length Text.data edit causes patchStylesheetRules to return false and preserve the external edit', () => {
  const id = 'test-cssom-inplace-text-edit'
  const initial = `.ext-probe{order:1}.${ABSENT}{order:2}`
  const edited = `.ext-probe{order:8}.${ABSENT}{order:2}`
  expect(edited.length).toBe(initial.length)

  cleanups.push(mountStylesheet({ id, text: initial, packageName: 'test-pkg', pluginCss: 'test.css' }))
  const styleEl = document.getElementById(id) as HTMLStyleElement
  const probe = document.createElement('div')
  probe.className = 'ext-probe patched-live'
  document.body.append(probe)

  const bound = bindStylesheetRules(id, initial, [1], 2)
  expect(bound).not.toBeNull()
  expect(patchStylesheetRules(bound!, [[0, '.patched-live']])).toBe(true)
  expect(getComputedStyle(probe).order).toBe('2')

  const textNode = styleEl.firstChild as Text
  expect(textNode.nodeType).toBe(Node.TEXT_NODE)
  textNode.data = edited
  expect(styleEl.firstChild).toBe(textNode)
  expect(patchStylesheetRules(bound!, [[0, '.patched-live']])).toBe(false)
  expect(styleEl.textContent).toBe(edited)
  expect(getComputedStyle(probe).order).toBe('8')
})

test('rewriteStylesheet resets CSSOM-diverged rules even when rewriting to the initial text', () => {
  const id = 'test-cssom-rewrite-reset'
  const initial = `.${ABSENT}{order:6}`
  cleanups.push(mountStylesheet({ id, text: initial, packageName: 'test-pkg', pluginCss: 'test.css' }))
  const target = document.createElement('div')
  target.className = 'rewritten-live'
  document.body.append(target)

  const bound = bindStylesheetRules(id, initial, [0], 1)
  expect(bound).not.toBeNull()
  expect(patchStylesheetRules(bound!, [[0, '.rewritten-live']])).toBe(true)
  expect(getComputedStyle(target).order).toBe('6')

  expect(rewriteStylesheet(id, initial, initial)).toBe(true)
  expect(getComputedStyle(target).order).toBe('0')
  const sheetAfterReset = (document.getElementById(id) as HTMLStyleElement).sheet
  cleanups.push(mountStylesheet({ id, text: initial, packageName: 'test-pkg', pluginCss: 'test.css' }))
  expect((document.getElementById(id) as HTMLStyleElement).sheet).toBe(sheetAfterReset)
})

test('re-inserting a template style element replays dynamic rules on an unrelated class announcement', () => {
  adoptPartClasses(VOCABULARY)
  const id = 'test-template-reattach-unrelated'
  const template = {
    text: ['', '{order:11}'],
    rules: [[['', [sidebar.part('title'), 1] as const, '']]],
    ordinals: [0],
    styleRuleCount: 1,
  }
  cleanups.push(mountTemplateStylesheet({ id, sheet: template, packageName: 'test-pkg', pluginCss: 'test.css' }))
  const styleEl = document.getElementById(id) as HTMLStyleElement
  const anchor = hostElement(SIDEBAR_SLOT_SELECTOR)
  const titleEl = box('title', 'u1')
  anchor.append(titleEl)
  document.body.append(anchor)

  meetClass('title', titleEl.className)
  announceClasses()
  expect(getComputedStyle(titleEl).order).toBe('11')

  document.head.append(styleEl)
  expect(getComputedStyle(titleEl).order).toBe('0')

  meetClass('active', ['_active', 'u2'].join('_'))
  announceClasses()
  expect(getComputedStyle(titleEl).order).toBe('11')
})

test('CSSOM rule binding skips nested @keyframes inside @supports and tracks @container rules', () => {
  const id = 'test-cssom-nested-atrules'
  const initial = [
    '@supports (container-type: scroll-state) and (animation-timeline: scroll()){',
    '@keyframes k{from{opacity:0}to{opacity:1}}',
    `.${ABSENT}{order:3}`,
    `@container scroll-state(scrollable: x){.${ABSENT}{order:4}}`,
    '}',
  ].join('')
  cleanups.push(mountStylesheet({ id, text: initial, packageName: 'test-pkg', pluginCss: 'test.css' }))
  const bound = bindStylesheetRules(id, initial, [0, 1], 2)
  expect(bound).not.toBeNull()
  const target = document.createElement('div')
  target.className = 'nested-at-live'
  document.body.append(target)
  expect(patchStylesheetRules(bound!, [[0, '.nested-at-live']])).toBe(true)
  expect(getComputedStyle(target).order).toBe('3')
})

test('a discarded rule invalidates ordinals without losing dynamic updates or overwriting external edits', () => {
  adoptPartClasses(VOCABULARY)
  const id = 'test-discarded-rule'
  const sheet = {
    text: ['.ignored:unknown-pseudo{order:1}', '{order:2}'],
    rules: [[['', [sidebar.part('title'), 1] as const, '']]],
    ordinals: [1],
    styleRuleCount: 2,
  }
  cleanups.push(mountTemplateStylesheet({ id, sheet, packageName: 'test-pkg', pluginCss: 'test.css' }))
  const style = document.getElementById(id) as HTMLStyleElement
  expect(style.sheet!.cssRules).toHaveLength(1)
  const anchor = hostElement(SIDEBAR_SLOT_SELECTOR)
  const title = box('title', 'ab')
  anchor.append(title)
  document.body.append(anchor)
  meetClass('title', title.className)
  announceClasses()
  expect(getComputedStyle(title).order).toBe('2')
  style.textContent = '.external{order:3}'
  meetClass('title', box('title', 'cd').className)
  announceClasses()
  expect(style.textContent).toBe('.external{order:3}')
})
