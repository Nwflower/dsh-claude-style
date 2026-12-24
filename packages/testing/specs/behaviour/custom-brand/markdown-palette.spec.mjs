/**
 * @capability custom-brand
 * @features brand,settings,shared
 * @risk A reply loses its heading hierarchy, recolours unrelated Markdown, or becomes unreadable after a theme change.
 */
import { PALETTE_PRESETS } from '@dsh-claude-style/contracts/prefs'
import { PAGE_PARTS } from '@dsh-claude-style/engine/parts-table'
import { host, spec } from '../../fixtures/behaviour.mjs'
import { partClass } from '../../fixtures/parts.mjs'

async function mountReply(t, streaming = false) {
  const kind = host('chat.user-row')
  const step = `${kind}="${host('chat.assistant-step-kind')}"`
  const part = host('chat.group-part')
  const markdown = `class="${partClass(PAGE_PARTS, 'markdown')}" ${host.attribute('chat.reasoning-text')}="default"`
  const sample = `<div ${markdown}><h2>Title</h2><p><strong>Bold</strong></p><blockquote><p>Quote</p></blockquote></div>`
  const headings = [1, 2, 3, 4, 5, 6].map(level => `<h${level}>Level <strong>${level}</strong></h${level}>`).join('')
  await t.page.locator(host('chat.scroller')).first().evaluate((scroller, html) => scroller.insertAdjacentHTML('afterbegin', html), `
    <div ${host.attribute('chat.flow')}>
      <div ${kind}="${host('chat.user-kind')}" class="other-row">${sample}</div>
      <div ${step} ${part}="${host('chat.group-part-reasoning')}" class="other-row">${sample}</div>
      <div ${kind}="${host('chat.tool-call-kind')}" class="other-row">${sample}</div>
      <div ${step} ${part}="${host('chat.group-part-response')}" ${streaming ? host('chat.process-member') : ''}>
        <div id="reply" ${markdown} ${streaming ? host('chat.streaming-attribute') : ''}>
          ${headings}
          <p>Body <strong>Bold <code>Inline</code></strong> <a href="#link"><strong>Link</strong></a></p>
          <pre><code>Block</code></pre>
          <blockquote><p>Quote</p></blockquote>
        </div>
        <strong id="action">Action</strong>
      </div>
    </div>`)
  await t.settle()
}

function readReply(t) {
  return t.page.evaluate(() => {
    const reply = document.querySelector('#reply')
    const colour = element => getComputedStyle(element).color
    const headings = [...reply.querySelectorAll('h1,h2,h3,h4,h5,h6')]
    const inks = {
      ...Object.fromEntries(headings.map(node => [node.localName, colour(node)])),
      bold: colour(reply.querySelector('p > strong')),
      quote: colour(reply.querySelector('blockquote p')),
    }
    const preserved = document.querySelectorAll('.other-row :is(h2,strong,blockquote p), #action, #reply > p, #reply a strong, #reply code')
    const nested = headings.map(node => colour(node.querySelector('strong')))

    // Composite the quote's translucent wash before measuring WCAG text contrast (D97).
    const canvas = getComputedStyle(document.body).backgroundColor
    const wash = getComputedStyle(reply.querySelector('blockquote')).backgroundColor
    const context = new OffscreenCanvas(1, 1).getContext('2d', { willReadFrequently: true })
    const luminance = paint => {
      context.fillStyle = paint
      context.fillRect(0, 0, 1, 1)
      const [red, green, blue] = Array.from(context.getImageData(0, 0, 1, 1).data, byte => byte / 255)
      const linear = c => c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
      return 0.2126 * linear(red) + 0.7152 * linear(green) + 0.0722 * linear(blue)
    }
    const contrasts = Object.entries(inks).map(([role, ink]) => {
      const page = luminance(canvas)
      const background = role === 'quote' ? luminance(wash) : page
      const text = luminance(ink)
      return [role, (Math.max(background, text) + 0.05) / (Math.min(background, text) + 0.05)]
    })
    return { inks, nested, preserved: [...preserved].map(colour), contrasts }
  })
}

export default spec({ page: 'host-palette' }, ({ test }) => {
  test('only reply Markdown changes, during streaming and after completion', async t => {
    await mountReply(t, true)
    const original = await readReply(t)
    await t.prefs({ markdownPalette: true })
    const live = await readReply(t)
    for (const [role, ink] of Object.entries(live.inks)) {
      t.expectThat.equal(ink !== original.inks[role], true, `${role} changes only on request`)
    }
    t.expectThat.equal(live.preserved, original.preserved, 'prose, links, code, actions, thoughts, tools and user rows keep their ink')
    await t.page.locator('#reply').evaluate((reply, [stream, member]) => {
      reply.removeAttribute(stream)
      reply.parentElement.removeAttribute(member)
    }, [host('chat.streaming-attribute'), host('chat.process-member')])
    await t.settle()
    t.expectThat.equal(await readReply(t), live, 'finishing the reply keeps the same palette')
    await t.prefs({ markdownPalette: false })
    t.expectThat.equal(await readReply(t), original, 'switching off restores the default')
    await t.prefs({ palette: 'host' })
    const hostColours = await readReply(t)
    await t.prefs({ markdownPalette: true })
    t.expectThat.equal(await readReply(t), hostColours, 'following the host keeps its own colours')
  })

  test('existing replies keep distinct, legible colours on every light and dark preset', async t => {
    await mountReply(t)
    await t.prefs({ markdownPalette: true })
    for (const dark of [false, true]) {
      await t.page.evaluate(([attr, on]) => document.body.toggleAttribute(attr, on), [host('shell.dark-theme'), dark])
      const palettes = new Set()
      for (const preset of PALETTE_PRESETS) {
        await t.prefs({ paletteColors: preset })
        const label = `${preset} ${dark ? 'dark' : 'light'}`
        const reading = await readReply(t)
        const inks = Object.values(reading.inks)
        palettes.add(inks.join('|'))
        t.expectThat.equal(new Set(inks).size, 8, `${label} distinguishes all six levels, bold and quotes`)
        t.expectThat.equal(reading.nested, inks.slice(0, 6), `${label} bold in a heading keeps the heading colour`)
        for (const [role, ratio] of reading.contrasts) {
          t.expectThat.equal(ratio >= 4.5, true, `${label} ${role} contrast is ${ratio.toFixed(2)}:1`)
        }
      }
      t.expectThat.equal(palettes.size > 1, true, 'changing the preset recolours the existing reply')
    }
  })
})
