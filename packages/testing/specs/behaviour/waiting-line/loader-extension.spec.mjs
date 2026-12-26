/**
 * @capability waiting-line
 * @features chat-wait
 * @risk A replacement runs beside the animated dots, loses the waiting text, or leaves its owner alive on a hidden brand or finished turn.
 */
import { spec, surface } from '../../fixtures/behaviour.mjs'

const dots = surface('chat-wait.loader-dot')
const extension = `[${surface.attribute('skin.extension')}="wait.loader"]`

async function addTurn(t) {
  await t.page.evaluate(([scroll, session, flow, running, shimmer]) => {
    const column = document.createElement('div')
    column.setAttribute(session, 'smoke-session')
    const body = document.createElement('div')
    body.setAttribute(flow, '')
    const row = document.createElement('div')
    row.setAttribute(running, 'true')
    const content = document.createElement('span')
    const words = document.createElement('span')
    words.setAttribute(shimmer, 'true')
    words.textContent = 'Working'
    content.append(words)
    row.append(content)
    body.append(row)
    column.append(body)
    document.querySelector(scroll).prepend(column)
  }, [t.host('chat.scroller'), t.host('conversation.session-attribute'), t.host.attribute('chat.flow'),
    t.host.attribute('chat.running'), t.host('chat.shimmer-attribute')])
  await t.settle()
}

export default spec({ page: 'chat-wait' }, ({ test }) => {
  test('a single decoration replaces the live dots and releases them on every handover', async t => {
    await t.prefs({ brand: 'claude', chatWait: true, motion: 'full' })
    await addTurn(t)
    t.expectThat.absent(await t.read.count(extension), 'an unclaimed decoration has no container')
    const original = await t.read.count(dots)
    t.expectThat.equal(original > 0, true, 'the live turn starts with the theme dots')
    const takeover = await t.page.evaluate(selector => {
      const animations = [...document.querySelectorAll(selector)].flatMap(dot => dot.getAnimations())
      const api = window.__DSH_CLAUDE_STYLE_CONTROLS__
      const events = []
      const stop = api.register('wait.loader', (element, context) => {
        events.push(Object.keys(context))
        element.textContent = '◇'
        return () => { events.push('release') }
      })
      window.__waitingExtension = { stop, events }
      return { canceled: animations.length > 0 && animations.every(animation => animation.playState === 'idle'), events }
    }, dots)
    t.expectThat.equal(takeover, { canceled: true, events: [[]] }, 'the old animation is canceled and the decoration receives no turn data')
    t.expectThat.absent(await t.read.count(dots), 'the original dots are released')
    t.expectThat.equal(await t.read.count(extension), 1, 'one decoration stands on the row')
    const exclusive = await t.page.evaluate(() => {
      try {
        window.__DSH_CLAUDE_STYLE_CONTROLS__.register('wait.loader', () => {})()
        return false
      } catch (error) { return error instanceof Error }
    })
    t.expectThat.equal(exclusive, true, 'a second animation cannot take ownership')
    await t.prefs({ motion: 'reduced' })
    t.expectThat.absent(await t.read.count(dots), 'a motion change cannot revive a second player')
    await t.prefs({ brand: 'deepseek' })
    t.expectThat.absent(await t.read.count(extension), 'the host whale owns its brand')
    await t.prefs({ brand: 'claude' })
    t.expectThat.equal(await t.read.count(extension), 1, 'the decoration returns with the Claude brand')
    await t.page.locator(t.host('chat.running')).first().evaluate(row => row.remove())
    await t.settle()
    t.expectThat.equal(await t.page.evaluate(() => window.__waitingExtension.events), [[], 'release', [], 'release'],
      'the active owner is released once on each departure')
    await addTurn(t)
    t.expectThat.equal(await t.read.count(extension), 1, 'a later turn starts in the registered owner')
    await t.page.evaluate(() => {
      window.__waitingExtension.stop()
      window.__waitingExtension.stop()
    })
    t.expectThat.equal(await t.read.count(dots), original, 'unregistering restores the current turn in place')
    t.expectThat.absent(await t.read.count(extension), 'there is no empty container after unregister')
    t.expectThat.still(await t.read.animations(dots), 'the restored player respects reduced motion')
  })
})
