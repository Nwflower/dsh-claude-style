/**
 * Growth arriving in consecutive frames stops restarting the whole-column
 * glide, and a later pause brings it back (D116).
 *
 * @capability chat-follow
 * @features chat-follow
 * @risk A high-TPS reasoning stream keeps a WAAPI animation on the entire transcript active every frame; leaving it running degrades long sessions, while never resuming after a pause removes the visible glide.
 */
import { spec } from '../../fixtures/behaviour.mjs'
import { FOLLOWING_TAIL_ATTRIBUTE, STREAMING_ATTRIBUTE } from '@dsh-claude-style/contracts/dom'

export default spec({ page: 'chat-follow' }, ({ test }) => {
  test('dense streamed growth stops creating column animations and a pause restores them', async (t) => {
    const flowSelector = t.host('chat.flow')
    const scrollerSelector = t.host('chat.scroller')
    await t.prefs({ chatAnimations: true, motion: 'full' })

    const result = await t.page.evaluate(async ([flowSel, scrollerSel, followAttr, streamAttr]) => {
      const frame = document.querySelector(flowSel)
      const viewport = document.querySelector(scrollerSel)
      if (!(frame instanceof HTMLElement) || viewport === null || frame.parentElement === null) throw new Error('dense slide: missing chat frame or scroller')
      frame.parentElement.setAttribute(followAttr, '')

      const live = document.createElement('section')
      const body = document.createElement('div')
      body.setAttribute(streamAttr, '')
      body.style.height = '700px'
      live.append(body)
      frame.append(live)
      viewport.scrollTop = viewport.scrollHeight
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
      // Let the mount and one small growth arm the size baseline and settle.
      body.style.height = '704px'
      viewport.scrollTop = viewport.scrollHeight
      await new Promise((resolve) => setTimeout(resolve, 280))

      const created = []
      const original = Element.prototype.animate
      // cost: D116 — counting created column animations requires wrapping the browser method.
      Element.prototype.animate = function (...args) {
        if (this instanceof Element && (this.matches(flowSel) || this.closest(flowSel) !== null)) created.push(performance.now())
        return original.apply(this, args)
      }
      try {
        const counts = []
        const sampledAt = []
        for (let frameIndex = 1; frameIndex <= 24; frameIndex += 1) {
          body.style.height = `${700 + frameIndex * 12}px`
          viewport.scrollTop = viewport.scrollHeight
          await new Promise((resolve) => requestAnimationFrame(resolve))
          counts.push(created.length)
          sampledAt.push(performance.now())
        }
        const denseShift = new DOMMatrix(getComputedStyle(frame).transform).m42
        const beforePause = created.length
        await new Promise((resolve) => setTimeout(resolve, 400))
        body.style.height = `${700 + 25 * 12}px`
        viewport.scrollTop = viewport.scrollHeight
        await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
        const resumedShift = new DOMMatrix(getComputedStyle(frame).transform).m42
        return { counts, sampledAt, denseShift, beforePause, afterPause: created.length, resumedShift }
      } finally {
        // cost: D116 — return the browser method once the animation count is read.
        Element.prototype.animate = original
        live.remove()
      }
    }, [flowSelector, scrollerSelector, FOLLOWING_TAIL_ATTRIBUTE, STREAMING_ATTRIBUTE])

    const firstGlide = result.counts.findIndex((count) => count > 0)
    const created = Math.max(...result.counts)
    let longestStillMs = 0
    let stillSince = result.sampledAt[0] ?? 0
    for (let index = 1; index < result.counts.length; index += 1) {
      if (result.counts[index] !== result.counts[index - 1]) stillSince = result.sampledAt[index]
      else longestStillMs = Math.max(longestStillMs, result.sampledAt[index] - stillSince)
    }
    t.expectThat.equal(firstGlide >= 0 && firstGlide <= 3, true, `an early growth glides before denseness takes hold (${JSON.stringify(result.counts)})`)
    t.expectThat.equal(created > 0 && longestStillMs >= 100, true, `dense growth holds its animation count steady for a sustained stretch (${longestStillMs}ms; ${JSON.stringify(result.counts)})`)
    t.expectThat.equal(Math.abs(result.denseShift) <= 0.5, true, `the column rests at its host position while dense (${result.denseShift}px)`)
    t.expectThat.equal(result.afterPause > result.beforePause && result.resumedShift > 4, true, `a pause restores the glide (${result.beforePause} → ${result.afterPause} animations, ${result.resumedShift}px)`)
  }, { frames: true })
})
