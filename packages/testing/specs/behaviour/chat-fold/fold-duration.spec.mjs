/**
 * Short folds finish sooner than long ones in both directions, and native
 * scroll anchoring is suspended only while the scroller carries a rolling door.
 *
 * @capability chat-fold
 * @features chat-fold
 * @risk Short disclosures still wait for the full movement duration, or a rolling fold leaves scroll anchoring off after it lands.
 */
import { host, spec } from '../../fixtures/behaviour.mjs'

export default spec({ page: 'chat-fold' }, ({ test }) => {
  test('a short fold rolls faster than a long one, replays a queued press and restores scroll anchoring', async (t) => {
    await t.prefs({ chatAnimations: true, motion: 'full', reasoningDisplay: 'continuous' })
    const marks = {
      scroller: host.attribute('chat.scroller'),
      flow: host.attribute('chat.flow'),
      disclosure: host.attribute('fold.disclosure'),
      rolling: t.surface.attribute('chat.rolling'),
    }
    const readings = await t.page.evaluate(async (names) => {
      const frame = () => new Promise((resolve) => requestAnimationFrame(resolve))
      const until = async (check, label) => {
        const deadline = performance.now() + 2000
        while (!check()) {
          if (performance.now() > deadline) throw new Error(`fold duration probe timed out waiting for ${label}`)
          await frame()
        }
      }
      const readDuration = (target) => {
        const roll = target.getAnimations().find((animation) => animation.effect.getKeyframes()
          .some((keyframe) => typeof keyframe.height === 'string'))
        if (roll === undefined) throw new Error('the fold did not create a height roll')
        return Number(roll.effect.getComputedTiming().duration)
      }
      const results = []
      document.getElementById('foldDurationProbe')?.remove()
      try {
        for (const size of [80, 400]) {
          const scroller = document.createElement('div')
          scroller.id = 'foldDurationProbe'
          scroller.setAttribute(names.scroller, '')
          scroller.style.cssText = 'position:fixed;left:0;top:0;width:480px;height:560px;overflow-y:auto;z-index:100000;background:#fff;color:#000'
          const flow = document.createElement('div')
          flow.setAttribute(names.flow, '')
          const family = document.createElement('div')
          const control = document.createElement('button')
          control.type = 'button'
          control.setAttribute(names.disclosure, '')
          control.setAttribute('aria-expanded', 'false')
          control.setAttribute('aria-controls', 'foldDurationBody')
          control.textContent = 'Probe fold'
          control.style.cssText = 'display:block;width:100%;height:24px;padding:0;border:0'
          let body = null
          control.addEventListener('click', () => {
            const open = control.getAttribute('aria-expanded') === 'true'
            control.setAttribute('aria-expanded', String(!open))
            if (open) {
              body?.remove()
            } else {
              body = document.createElement('div')
              body.id = 'foldDurationBody'
              body.style.height = `${size}px`
              body.textContent = 'Fold body'
              family.append(body)
            }
          })
          family.append(control)
          flow.append(family)
          scroller.append(flow)
          document.body.append(scroller)
          await frame()
          await frame()
          control.click()
          await until(() => family.querySelector(`[${names.rolling}]`) !== null, 'opening roll to start')
          body = family.querySelector(`[${names.rolling}]`)
          results.push({ direction: 'opening', size, duration: readDuration(body), anchor: getComputedStyle(scroller).overflowAnchor })
          await until(() => !body.hasAttribute(names.rolling), 'opening roll to finish')
          results.push({ direction: 'opened', size, connected: body.isConnected, expanded: control.getAttribute('aria-expanded'), anchor: getComputedStyle(scroller).overflowAnchor })
          control.click()
          await until(() => body.hasAttribute(names.rolling), 'closing roll to start')
          results.push({ direction: 'closing', size, duration: readDuration(body), anchor: getComputedStyle(scroller).overflowAnchor })
          await until(() => !body.hasAttribute(names.rolling), 'closing roll to finish')
          results.push({ direction: 'closed', size, connected: body.isConnected, expanded: control.getAttribute('aria-expanded'), anchor: getComputedStyle(scroller).overflowAnchor })
          if (size === 80) {
            control.click()
            await until(() => family.querySelector(`[${names.rolling}]`) !== null, 'reopening roll to start')
            body = family.querySelector(`[${names.rolling}]`)
            await until(() => !body.hasAttribute(names.rolling), 'reopening roll to finish')
            const firstTarget = body
            control.click()
            control.click()
            await until(() => firstTarget.hasAttribute(names.rolling), 'first queued close to start')
            results.push({ direction: 'queued-closing', size, duration: readDuration(firstTarget), anchor: getComputedStyle(scroller).overflowAnchor })
            await until(() => !firstTarget.hasAttribute(names.rolling), 'first queued close to finish')
            let nextTarget = null
            await until(() => {
              const live = family.querySelector(`[${names.rolling}]`)
              if (!(live instanceof HTMLElement) || live === firstTarget) return false
              nextTarget = live
              return true
            }, 'queued open to start')
            results.push({ direction: 'queued-opening', size, duration: readDuration(nextTarget), anchor: getComputedStyle(scroller).overflowAnchor })
            await until(() => !nextTarget.hasAttribute(names.rolling), 'queued open to finish')
            results.push({ direction: 'queued-final', size, connected: nextTarget.isConnected, expanded: control.getAttribute('aria-expanded'), anchor: getComputedStyle(scroller).overflowAnchor })
          }
          scroller.remove()
        }
      } finally {
        document.getElementById('foldDurationProbe')?.remove()
      }
      return results
    }, marks)
    t.expectThat.equal(readings, [
      { direction: 'opening', size: 80, duration: 120, anchor: 'none' },
      { direction: 'opened', size: 80, connected: true, expanded: 'true', anchor: 'auto' },
      { direction: 'closing', size: 80, duration: 120, anchor: 'none' },
      { direction: 'closed', size: 80, connected: false, expanded: 'false', anchor: 'auto' },
      { direction: 'queued-closing', size: 80, duration: 120, anchor: 'none' },
      { direction: 'queued-opening', size: 80, duration: 120, anchor: 'none' },
      { direction: 'queued-final', size: 80, connected: true, expanded: 'true', anchor: 'auto' },
      { direction: 'opening', size: 400, duration: 200, anchor: 'none' },
      { direction: 'opened', size: 400, connected: true, expanded: 'true', anchor: 'auto' },
      { direction: 'closing', size: 400, duration: 200, anchor: 'none' },
      { direction: 'closed', size: 400, connected: false, expanded: 'false', anchor: 'auto' },
    ], 'short folds use the reveal duration, long folds keep the movement duration, and anchoring returns after each roll')
  }, { frames: true })
})
