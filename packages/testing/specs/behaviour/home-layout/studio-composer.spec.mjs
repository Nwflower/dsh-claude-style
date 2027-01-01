/**
 * The studio home starts its first visible content on the input text's line:
 * the greeting mark, dashboard content, workspace control, draft text and
 * permission label share that left edge while their cards keep their own.
 *
 * @capability home-layout
 * @features home,composer,home-ripple
 * @risk The home page's left-hand content reads ragged, and the permission line slips away from the draft it belongs to.
 */
import { host, spec, surface } from '../../fixtures/behaviour.mjs'
import { CONVERSATION_PARTS } from '@dsh-claude-style/engine/parts-table'
import { localClass, partClass } from '../../fixtures/parts.mjs'

const CARD = host('composer.card')
const VARIANT = host('composer.variant')
const INPUT = host('composer.input')
const SCROLLER = host('chat.scroller')
const ROOT_SLOT = host('shell.root-slot')
const SCROLL_ATTRIBUTE = host.attribute('composer.scroll')
const PHASE_ATTRIBUTE = host('shell.phase')
const PART_ATTRIBUTE = surface.attribute('skin.part')
const STACK = `[${PART_ATTRIBUTE}~="composer-stack"]`
const HEADLINE = `[${PART_ATTRIBUTE}~="hero-headline"]`
const MARK = `[${PART_ATTRIBUTE}~="hero-mark"]`
const WORKSPACE = `[${PART_ATTRIBUTE}~="hero-workspace-row"] button`
const PANEL = surface('home.panel')
const PERMISSION = surface('permissions.trigger')

/** Put the stand-in composer where the host renders the studio home, with its greeting, context row and scrolling field. */
async function mountStudio(t) {
  await t.page.evaluate(([cardSelector, inputSelector, scrollerSelector, rootSlotSelector, scrollAttribute, phaseAttribute,
    stackSelector, rootClass, heroClass, headlineClass, markClass, rowClass, panelClass]) => {
    const rootSlot = document.querySelector(rootSlotSelector)
    const scroller = document.querySelector(scrollerSelector)
    const stack = document.querySelector(stackSelector)
    const card = document.querySelector(cardSelector)
    const input = document.querySelector(inputSelector)
    if (rootSlot === null || scroller === null || stack === null || card === null || input === null) {
      throw new Error('the studio home fixture is incomplete')
    }
    const heroRoot = document.createElement('div')
    heroRoot.className = rootClass
    heroRoot.setAttribute(phaseAttribute, 'hero')
    rootSlot.insertBefore(heroRoot, scroller)
    heroRoot.append(scroller)
    stack.classList.add(heroClass)

    const field = document.createElement('div')
    field.setAttribute(scrollAttribute, '')
    card.insertBefore(field, input)
    field.append(input)
    input.textContent = 'Prompt'

    const headline = document.createElement('div')
    headline.className = headlineClass
    headline.style.display = 'flex'
    headline.style.alignItems = 'center'
    headline.style.gap = '8px'
    const mark = document.createElement('span')
    mark.className = markClass
    mark.style.display = 'inline-block'
    mark.style.width = '21px'
    mark.style.height = '21px'
    headline.append(mark, document.createTextNode('What’s up next?'))
    stack.prepend(headline)

    const context = document.createElement('div')
    context.className = rowClass
    const workspace = document.createElement('button')
    workspace.type = 'button'
    workspace.textContent = 'Workspace'
    context.append(workspace)
    const panel = document.createElement('section')
    panel.className = panelClass
    stack.append(panel)
    stack.insertBefore(context, card)
  }, [CARD, INPUT, SCROLLER, ROOT_SLOT, SCROLL_ATTRIBUTE, PHASE_ATTRIBUTE, STACK, localClass('root'),
    partClass(CONVERSATION_PARTS, 'composer-hero'), partClass(CONVERSATION_PARTS, 'hero-headline'),
    partClass(CONVERSATION_PARTS, 'hero-mark'), partClass(CONVERSATION_PARTS, 'hero-workspace-row'),
    PANEL.slice(1)])
  await t.prefs({ homeLayout: 'studio' })
  await t.settle()
}

/** The input text's left edge and every first visible piece that should join it. */
function readContentLine(t) {
  return t.page.evaluate(([inputSelector, panelSelector, permissionSelector, headlineSelector, markSelector, workspaceSelector]) => {
    const left = (element) => element.getBoundingClientRect().left
    const textLeft = (element) => {
      const range = document.createRange()
      range.selectNodeContents(element)
      const box = range.getBoundingClientRect()
      return box.width > 0 ? box.left : null
    }
    const contentLeft = (element) => {
      const style = getComputedStyle(element)
      return left(element) + Number.parseFloat(style.borderLeftWidth) + Number.parseFloat(style.paddingLeft)
    }
    const input = document.querySelector(inputSelector)
    const panel = document.querySelector(panelSelector)
    const permission = document.querySelector(permissionSelector)
    const headline = document.querySelector(headlineSelector)
    const mark = headline === null ? null : headline.querySelector(markSelector)
    const workspace = document.querySelector(workspaceSelector)
    return {
      input: textLeft(input),
      greeting: mark === null ? null : left(mark),
      panel: panel === null ? null : left(panel) + Number.parseFloat(getComputedStyle(panel).paddingLeft),
      workspace: workspace === null ? null : contentLeft(workspace),
      permission: permission === null ? null : textLeft(permission),
    }
  }, [INPUT, PANEL, PERMISSION, HEADLINE, MARK, WORKSPACE])
}

export default spec({ page: 'automode-hero', bands: ['wide', 'medium'] }, ({ test }) => {
  test('the ripple field leaves the studio content in place in both themes and follows the home layout', async (t) => {
    await mountStudio(t)
    const field = t.page.locator(surface('home-ripple.canvas'))
    const before = await readContentLine(t)
    await t.prefs({ homeRipple: true })
    for (const dark of [false, true]) {
      await t.page.evaluate(([attr, on]) => document.body.toggleAttribute(attr, on), [host('shell.dark-theme'), dark])
      await field.waitFor({ state: 'visible' })
      await t.settle()
      t.expectThat.equal(await readContentLine(t), before, 'the background leaves the content line unchanged')
    }
    await t.prefs({ homeLayout: 'off' })
    await field.waitFor({ state: 'detached' })
  })

  test('the studio home starts its content on the input text line', async (t) => {
    await mountStudio(t)
    const reading = await readContentLine(t)
    t.expectThat.equal(await t.read.attribute(CARD, VARIANT), 'inline', 'the studio home uses the single-line composer')
    t.expectThat.equal(reading.input !== null, true, 'the draft has a text line to measure')
    for (const part of ['greeting', 'panel', 'workspace', 'permission']) {
      t.expectThat.equal(reading[part] !== null && Math.abs(reading[part] - reading.input) <= 1, true,
        `${part} starts on the input text line: ${JSON.stringify(reading)}`)
    }
  })

  test('the studio home keeps the 0.4.1-alpha.2 input bar content-sized, unclipped, and expandable', async (t) => {
    await mountStudio(t)
    const EXPANDED = host('composer.expanded')
    const draftClass = partClass(CONVERSATION_PARTS, 'composer-draft')
    const resizeClass = partClass(CONVERSATION_PARTS, 'composer-resize')
    const rowClass = partClass(CONVERSATION_PARTS, 'row')
    const setup = await t.page.evaluate(([cardSelector, scrollAttribute, stackSelector, rootClass, draftCls, resizeCls, rowCls, partAttr]) => {
      const stack = document.querySelector(stackSelector)
      const card = document.querySelector(cardSelector)
      const scroll = card?.querySelector(`[${scrollAttribute}]`)
      if (stack === null || card === null || scroll === null) throw new Error('the input bar fixture is incomplete')
      const style = document.createElement('style')
      style.textContent = [
        `.${rootClass} { display: flex; flex-direction: column; flex: 1 1 auto; min-height: 0; }`,
        `.test-host-card { flex: 1 1 auto; min-height: 0; }`,
        `.${draftCls} { position: relative; display: flex; flex-direction: column; flex: 1 1 auto; min-height: 0; --composer-rest-height: 230px; --composer-expanded-height: 480px; }`,
        `.test-host-scroll { flex: 1 1 auto; min-height: 36px; height: min(var(--dsh-composer-content-height), var(--composer-rest-height)); max-height: var(--composer-rest-height); }`,
        `.${resizeCls} { position: absolute; inset: 2px 10px auto auto; width: 28px; height: 28px; }`,
      ].join('\n')
      document.head.prepend(style)

      stack.style.height = '760px'
      stack.style.display = 'flex'
      stack.style.flexDirection = 'column'
      const barRoot = document.createElement('div')
      barRoot.className = rootClass
      card.parentElement.insertBefore(barRoot, card)
      barRoot.append(card)
      card.classList.add('test-host-card')

      const draft = document.createElement('div')
      draft.className = draftCls
      card.insertBefore(draft, scroll)
      draft.append(scroll)
      scroll.classList.add('test-host-scroll')
      scroll.style.setProperty('--dsh-composer-content-height', '24px')

      const resize = document.createElement('button')
      resize.type = 'button'
      resize.className = resizeCls
      draft.append(resize)

      let row = card.querySelector(`[${partAttr}~="row"]`)
      if (row === null) {
        row = document.createElement('div')
        row.className = rowCls
        row.style.height = '28px'
        card.append(row)
      }
      return true
    }, [CARD, SCROLL_ATTRIBUTE, STACK, localClass('root'), draftClass, resizeClass, rowClass, PART_ATTRIBUTE])
    t.expectThat.equal(setup, true, 'fixture mounted')
    await t.settle()

    const measure = () => t.page.evaluate(([cardSelector, scrollAttribute, stackSelector, partAttr]) => {
      const stack = document.querySelector(stackSelector)
      const card = document.querySelector(cardSelector)
      const scroll = card.querySelector(`[${scrollAttribute}]`)
      const row = card.querySelector(`[${partAttr}~="row"]`)
      const resize = card.querySelector(`[${partAttr}~="composer-resize"]`)
      const stackRect = stack.getBoundingClientRect()
      const cardRect = card.getBoundingClientRect()
      const scrollRect = scroll.getBoundingClientRect()
      const rowRect = row.getBoundingClientRect()
      return {
        scrollHeight: scrollRect.height,
        rowGap: rowRect.top - scrollRect.bottom,
        cardBottomOffset: stackRect.bottom - cardRect.bottom,
        resizeZ: getComputedStyle(resize).zIndex,
        scrollZ: getComputedStyle(scroll).zIndex,
      }
    }, [CARD, SCROLL_ATTRIBUTE, STACK, PART_ATTRIBUTE])

    const single = await measure()
    t.expectThat.equal(single.scrollHeight >= 36 && single.scrollHeight <= 46, true,
      `single-line scroll hugs content instead of stretching to 230px: ${JSON.stringify(single)}`)
    t.expectThat.equal(single.rowGap >= -2 && single.rowGap <= 20, true,
      `toolbar row sits directly below the input box: ${JSON.stringify(single)}`)
    t.expectThat.equal(single.cardBottomOffset >= 0 && single.cardBottomOffset <= 40, true,
      `card stays anchored at the bottom of the studio stack: ${JSON.stringify(single)}`)
    t.expectThat.equal(Number(single.resizeZ) > Number(single.scrollZ), true,
      `expand button stacks above input scroll: ${JSON.stringify(single)}`)

    await t.page.evaluate(([cardSelector, scrollAttribute]) => {
      document.querySelector(cardSelector).querySelector(`[${scrollAttribute}]`).style.setProperty('--dsh-composer-content-height', '48px')
    }, [CARD, SCROLL_ATTRIBUTE])
    await t.settle()
    const twoLine = await measure()
    t.expectThat.equal(Math.abs(twoLine.scrollHeight - 64) <= 1, true,
      `content height adds 16px border-box chrome without clipping: ${JSON.stringify(twoLine)}`)

    await t.page.evaluate(([cardSelector, expandedAttr]) => {
      document.querySelector(cardSelector).setAttribute(expandedAttr, '')
    }, [CARD, EXPANDED])
    await t.settle()
    const expanded = await measure()
    t.expectThat.equal(Math.abs(expanded.scrollHeight - 480) <= 1, true,
      `expanded composer reaches host expanded height: ${JSON.stringify(expanded)}`)
  })

  test('the classic home tray stays compact under the composer card', async (t) => {
    await mountStudio(t)
    await t.page.evaluate(([stackSelector, partAttr]) => {
      const stack = document.querySelector(stackSelector)
      if (stack !== null) {
        stack.style.display = 'flex'
        stack.style.flexDirection = 'column'
        stack.style.gap = '8px'
        stack.querySelector(`[${partAttr}~="composer-dock"]`)?.remove()
      }
    }, [STACK, PART_ATTRIBUTE])
    await t.prefs({ homeLayout: 'classic' })
    await t.settle()
    const tray = await t.page.evaluate(([cardSelector, stackSelector, partAttr]) => {
      const stack = document.querySelector(stackSelector)
      const card = document.querySelector(cardSelector)
      const row = stack?.querySelector(`[${partAttr}~="hero-workspace-row"]`)
      if (card === null || row === null) return null
      return {
        rowHeight: row.getBoundingClientRect().height,
        visibleTrayHeight: row.getBoundingClientRect().bottom - card.getBoundingClientRect().bottom,
      }
    }, [CARD, STACK, PART_ATTRIBUTE])
    t.expectThat.equal(tray !== null && tray.rowHeight <= 62 && tray.visibleTrayHeight > 0 && tray.visibleTrayHeight <= 52, true,
      `classic home tray stays compact instead of 96px tall: ${JSON.stringify(tray)}`)
  })
})
