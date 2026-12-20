/**
 * The subscription plugin's advisor seats share the composer footer with the
 * permission controls. Its own narrow-width rules hide the model name and the
 * separate reasoning seat inside a size-container query, leaving one compact
 * advisor button. The themed host row must remain their size container so the
 * phone layout does not spend a second line on the full advisor label.
 *
 * @capability composer
 * @features composer
 * @risk On a phone the full advisor model and reasoning labels wrap beneath the
 *   permission controls and the composer gains another footer row.
 */
import { host, spec, surface } from '../../fixtures/behaviour.mjs'

/** The subscription plugin's advisor rules that decide the compact seat and its width (1.58.1). */
const ADVISOR_CSS = [
  '.dshadv-trigger-label{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
  '.dshadv-group-start{border-left:1px solid rgba(127,127,127,.24);margin-left:2px;padding-left:10px}',
  '.dshadv-trigger-caption{flex:none;margin-right:6px}',
  '@container (max-width:560px){',
  '  .dshadv-effort-trigger{display:none}',
  '  .dshadv-trigger .dshadv-trigger-label{display:none}',
  '  .dshadv-trigger .dshadv-trigger-caption{margin-right:0}',
  '  .dshadv-trigger::after{content:"";display:block;flex:none;width:5px;height:5px;margin-left:5px;border-right:1.5px solid currentColor;border-bottom:1.5px solid currentColor;opacity:.65;transform:translateY(-2px) rotate(45deg)}',
  '}',
].join('\n')

async function mountAdvisor(t) {
  await t.page.setViewportSize({ width: 390, height: 844 })
  await t.page.addStyleTag({ content: ADVISOR_CSS })
  await t.page.evaluate(([rightSelector, accessSlot]) => {
    const right = document.querySelector(rightSelector)
    const item = document.createElement('div')
    item.dataset.slotItem = ''
    item.style.display = 'contents'
    const trigger = document.createElement('button')
    trigger.type = 'button'
    trigger.className = 'dshadv-trigger dshadv-group-start'
    const caption = document.createElement('span')
    caption.className = 'dshadv-trigger-caption'
    caption.textContent = '顾问'
    const label = document.createElement('span')
    label.className = 'dshadv-trigger-label'
    label.textContent = 'GPT-6.3-Astra'
    trigger.append(caption, label)
    const effort = document.createElement('button')
    effort.type = 'button'
    effort.className = 'dshadv-effort-trigger'
    effort.textContent = '持续'
    item.append(trigger, effort)
    right.append(item)
    const permission = document.querySelector(accessSlot + ' button')
    if (permission !== null) permission.textContent = '完全权限'
  }, [host('composer.right-slot'), host('composer.access-slot')])
  await t.settle()
}

function readFooter(t) {
  return t.page.evaluate(([rowSelector, trailingSelector]) => {
    const row = document.querySelector(rowSelector)
    const trailing = document.querySelector(trailingSelector)
    const tools = trailing.previousElementSibling
    const trigger = document.querySelector('.dshadv-trigger')
    const effort = document.querySelector('.dshadv-effort-trigger')
    const label = trigger.querySelector('.dshadv-trigger-label')
    const paint = element => getComputedStyle(element)
    const rowRect = row.getBoundingClientRect()
    const toolsRect = tools.getBoundingClientRect()
    const trailingRect = trailing.getBoundingClientRect()
    const middle = rect => rect.top + rect.height / 2
    return {
      container: paint(row).containerType,
      rowHeight: Math.round(rowRect.height),
      sameLine: Math.abs(middle(toolsRect) - middle(trailingRect)) <= 1,
      singleLine: rowRect.height <= Math.max(toolsRect.height, trailingRect.height) + 2,
      labelVisible: paint(label).display !== 'none',
      effortVisible: paint(effort).display !== 'none',
      effortWidth: Math.round(effort.getBoundingClientRect().width),
      fits: trailingRect.right <= rowRect.right + 1 && toolsRect.right <= trailingRect.left,
    }
  }, [surface('composer.row'), host('composer.trailing')])
}

export default spec({ page: 'model-meter' }, ({ test }) => {
  test('advisor seats compact into the permission line on a phone and stay complete on a wide composer', async (t) => {
    await mountAdvisor(t)
    const phone = await readFooter(t)
    t.expectThat.equal(phone.container, 'inline-size', 'the themed row remains a size container')
    t.expectThat.equal(phone.labelVisible, false, 'the compact advisor hides its model name')
    t.expectThat.equal(phone.effortVisible, false, 'the compact advisor hides its separate reasoning seat')
    t.expectThat.equal(phone.effortWidth, 0, 'the hidden reasoning seat takes no room')
    t.expectThat.equal(phone.sameLine, true, 'the advisor stays on the permission line')
    t.expectThat.equal(phone.singleLine, true, 'the footer keeps its single-line height')
    t.expectThat.equal(phone.fits, true, 'the trailing controls stay inside the row')

    await t.page.setViewportSize({ width: 1280, height: 844 })
    await t.settle()
    const wide = await readFooter(t)
    t.expectThat.equal(wide.labelVisible, true, 'a wide composer shows the advisor model name')
    t.expectThat.equal(wide.effortVisible, true, 'a wide composer shows the advisor reasoning seat')
    t.expectThat.equal(wide.sameLine, true, 'the wide footer keeps its controls on one line')
  })
})
