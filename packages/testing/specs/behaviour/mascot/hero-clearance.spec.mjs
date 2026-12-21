/**
 * The hero context row keeps its right end clear of the mascot standing on the
 * card below it (#378): the row spans the whole stack while the card sits
 * inside the side clearance, and the widest character reaches 146px in from
 * the right edge of the card.
 *
 * @capability mascot
 * @features mascot,home
 * @risk The mascot covers the git branch and the worktree picker at the right end of the context row on the home page.
 */
import { spec } from '../../fixtures/behaviour.mjs'
import { mountRowControl, readClearance } from '../../fixtures/hero-clearance.mjs'

export default spec({ page: 'automode-hero' }, ({ test }) => {
  test('a phone leaves the short preset its full label beside the crab', async t => {
    await t.page.setViewportSize({ width: 390, height: 840 })
    await mountRowControl(t)
    await t.page.getByRole('button', { name: 'master', exact: true }).evaluate(button => {
      const workspace = document.createElement('button')
      workspace.textContent = 'Default'
      workspace.style.minWidth = '90px'
      button.before(workspace)
      button.style.cssText = 'display:inline-flex;align-items:center;min-width:0;margin-inline-start:auto'
      const icon = document.createElement('span')
      icon.textContent = '◈'
      icon.style.flex = 'none'
      const label = document.createElement('span')
      label.className = 'fixture-preset-name'
      label.style.cssText = 'min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap'
      label.textContent = '标准模式'
      button.replaceChildren(icon, label)
    })
    await t.settle()
    const label = '.fixture-preset-name'
    const normal = await t.read.overflow(label)
    t.expectThat.equal(normal !== null && normal.clientWidth > 0 && normal.scrollWidth <= normal.clientWidth + 1, true, 'the short name fits at phone width: ' + JSON.stringify(normal))
    const placement = await readClearance(t)
    t.expectThat.equal(placement?.clear, true, 'the preset remains outside the crab frame')
    await t.page.evaluate(selector => { document.querySelector(selector).textContent = '宽度不足时应该显示省略号的很长的预设名称' }, label)
    await t.settle()
    const long = await t.read.overflow(label)
    t.expectThat.equal(long !== null && long.scrollWidth > long.clientWidth, true, 'a name beyond the remaining width still truncates')
    t.expectThat.equal((await readClearance(t))?.clear, true, 'the long preset stays outside the crab frame')
  })

  test('the context row keeps its right end clear of the standing mascot', async t => {
    await mountRowControl(t)
    const reading = await readClearance(t)
    t.expectThat.equal(reading && reading.standing, true, 'the hero stack carries the standing mark while the mascot is out')
    t.expectThat.equal(reading !== null && reading.pad >= 160, true, 'the row reserves the side clearance plus the widest character')
    t.expectThat.equal(reading !== null && reading.clear, true, 'the right-end control of the row stays clear of the mascot')
  })
})
