/**
 * The host's back-to-end button clears the full composer stack as a task dock
 * changes size, and falls back to the input card when the stack is absent.
 *
 * @capability chat-follow
 * @features chat-follow
 * @risk A dock above the input card can cover the button and prevent the reader from returning to the end.
 */
import { spec } from '../../fixtures/behaviour.mjs'

export default spec({ page: 'chat-follow' }, ({ test }) => {
  test('the back-to-end button clears a dock as it grows and shrinks', async (t) => {
    await t.prefs({ chatAnimations: true })
    const stackSelector = t.host('composer.stack')
    const cardSelector = t.host('composer.card')
    const dockSelector = '[data-test-task-dock]'
    const styleId = 'test-task-dock-size'
    const tailSelector = '#debugTail > button'
    const gap = 12

    await t.page.evaluate(([stack, card, dock, id]) => {
      const input = document.querySelector(card)
      const tray = input.closest(stack)
      tray.style.cssText = 'position:fixed;inset:auto 0 0;display:flex;flex-direction:column'
      const style = document.createElement('style')
      style.id = id
      style.textContent = `${dock} { height: 28px; flex: none; order: -1; }`
      document.head.append(style)
      const taskDock = document.createElement('div')
      taskDock.setAttribute('data-test-task-dock', '')
      taskDock.textContent = 'Tasks'
      tray.prepend(taskDock)
    }, [stackSelector, cardSelector, dockSelector, styleId])

    const waitForGap = (anchor, dockHeight) => t.page.waitForFunction(([anchor, tail, dock, height, gap]) => {
      const box = document.querySelector(anchor)?.getBoundingClientRect()
      const button = document.querySelector(tail)
      if (box === undefined || button === null || getComputedStyle(button).position !== 'fixed') return false
      const dockBox = document.querySelector(dock)?.getBoundingClientRect()
      if (height !== null && (dockBox === undefined || Math.abs(dockBox.height - height) > 1 || Math.abs(dockBox.top - box.top) > 1)) return false
      return Math.abs(box.top - button.getBoundingClientRect().bottom - gap) <= 1
    }, [anchor, tailSelector, dockSelector, dockHeight, gap])
    const setDockHeight = (height) => t.page.evaluate(([id, height]) => {
      // Resize only the dock: no DOM mutation should be needed to reposition the button.
      document.getElementById(id).sheet.cssRules[0].style.height = `${height}px`
    }, [styleId, height])

    await waitForGap(stackSelector, 28)
    await setDockHeight(96)
    await waitForGap(stackSelector, 96)
    await setDockHeight(28)
    await waitForGap(stackSelector, 28)
    await t.page.locator(dockSelector).evaluate((dock) => dock.remove())
    await waitForGap(stackSelector, null)

    await t.page.evaluate(([stack, card, id]) => {
      const input = document.querySelector(card)
      const tray = input.closest(stack)
      tray.replaceWith(input)
      document.getElementById(id).remove()
    }, [stackSelector, cardSelector, styleId])
    await waitForGap(cardSelector, null)
  })
})
