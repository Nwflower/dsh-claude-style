/**
 * The model seat carries its own resting chrome. The composer's row can be
 * rebuilt without the skin's trailing part mark; the seat's two buttons must
 * still read as the skin's text controls, with no browser border or grey fill.
 *
 * @capability model-picker
 * @features model, composer, effort
 * @risk A host composer rebuild leaves the seat unstyled: the model name and the effort level become browser buttons with a visible border and grey background.
 */
import { CONVERSATION_PARTS } from '@dsh-claude-style/engine/parts-table'
import { spec, surface } from '../../fixtures/behaviour.mjs'
import { partClass } from '../../fixtures/parts.mjs'

const SEAT = surface('model.seat')
const MODEL = surface('model.trigger')
const EFFORT = surface('effort.trigger')
const LABEL = surface('model.seat-name')
const PART = surface.attribute('skin.part')
const TRAILING_CLASS = partClass(CONVERSATION_PARTS, 'trailing')

/**
 * Remove the host class and part name that place the seat's row as the trailing
 * group for the length of one style read, then put them back. A sheet compiled
 * before the class was met reads the row through the class alone, so the read
 * observes what such a row renders.
 */
function readWithoutTrailing(t) {
  return t.page.evaluate(([seatSelector, modelSelector, effortSelector, labelSelector, part, trailingClass]) => {
    const seat = document.querySelector(seatSelector)
    if (seat === null) throw new Error('the model seat is not on the page')
    const row = seat.closest(`[${part}~="trailing"]`)
    if (row === null) throw new Error('the seat is not inside a trailing row')
    const names = (row.getAttribute(part) ?? '').split(/\s+/).filter(Boolean)
    row.setAttribute(part, names.filter(name => name !== 'trailing').join(' '))
    row.classList.remove(trailingClass)
    const read = (node) => {
      const style = getComputedStyle(node)
      const box = node.getBoundingClientRect()
      return {
        display: style.display,
        alignItems: style.alignItems,
        height: Math.round(box.height * 10) / 10,
        border: [style.borderTopWidth, style.borderRightWidth, style.borderBottomWidth, style.borderLeftWidth],
        background: style.backgroundColor,
        fontFamily: style.fontFamily,
        fontSize: style.fontSize,
        lineHeight: style.lineHeight,
        textOverflow: style.textOverflow,
        whiteSpace: style.whiteSpace,
        cursor: style.cursor,
      }
    }
    const model = seat.querySelector(modelSelector)
    const effort = seat.querySelector(effortSelector)
    const label = seat.querySelector(labelSelector)
    const state = { seat: read(seat), model: read(model), effort: read(effort), label: read(label) }
    row.setAttribute(part, names.join(' '))
    row.classList.add(trailingClass)
    return state
  }, [SEAT, MODEL, EFFORT, LABEL, PART, TRAILING_CLASS])
}

export default spec({ page: 'effort' }, ({ test }) => {
  test('the seat keeps its chrome when the composer row loses the host class behind its trailing part', async (t) => {
    const state = await readWithoutTrailing(t)
    const at = ': ' + JSON.stringify(state)
    t.expectThat.equal(state.seat.display, 'inline-flex', 'the seat remains one inline control' + at)
    t.expectThat.equal(state.seat.alignItems, 'center', 'the seat aligns its two texts' + at)
    for (const [name, button] of [['model', state.model], ['effort', state.effort]]) {
      t.expectThat.equal(button.border.every(width => width === '0px'), true, `the ${name} button keeps no border` + at)
      t.expectThat.equal(button.background, 'rgba(0, 0, 0, 0)', `the ${name} button keeps no fill` + at)
      t.expectThat.equal(button.height, state.seat.height, `the ${name} button keeps the seat height` + at)
      t.expectThat.equal(button.fontFamily, state.seat.fontFamily, `the ${name} button keeps the seat face` + at)
      t.expectThat.equal(button.fontSize, state.seat.fontSize, `the ${name} button keeps the seat size` + at)
      t.expectThat.equal(button.lineHeight, '20px', `the ${name} button keeps the interface line` + at)
      t.expectThat.equal(button.cursor, 'pointer', `the ${name} button keeps the pointer` + at)
    }
    t.expectThat.equal(state.label.textOverflow, 'ellipsis', 'the model name still ends in an ellipsis' + at)
    t.expectThat.equal(state.label.whiteSpace, 'nowrap', 'the model name still keeps one line' + at)
  })
})
