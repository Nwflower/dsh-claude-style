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
})
