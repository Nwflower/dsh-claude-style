/**
 * The conversation header's title row in the Windows caption row, on a header the
 * shell's own marks put there. A pass reads the layout the pass before it wrote,
 * so the numbers it decides on move by the few pixels of its own placement: this
 * reads whether the caption row comes to rest, and whether the row it raised is
 * handed back whole when the title no longer fits there.
 *
 * @capability header-band
 * @features header-band
 * @risk The caption row answers its own threshold both ways as passes run, so the header and its title flicker between two layouts while the window stands still; or a rise left on the row outlives the title, and the next lift stands the row a lift too high.
 */
import { spec, surface } from '../../fixtures/behaviour.mjs'
import { BAND, COLUMN_TOP, HEADER, INSET, TITLE_HEIGHT, mountCaptionHeader, samePlacement } from '../../fixtures/caption-header.mjs'

const PART = surface.attribute('skin.part')
const TOKENS = surface.attribute('header-band.tokens')
const ROW_STAMP = surface.attribute('header-band.row')
const ROW_LIFT = surface.property('header-band.row-lift')
const HEADER_TOP = surface.property('header-band.top')
/** The row's own parts, by the marks the walk writes on them. */
const TITLE_ROW = '[' + PART + '~="title-row"]'
const TITLE = '[' + PART + '~="header-title"]'
const TRAIL = '[' + PART + '~="header-actions"]'
/** The row's own top once it stands on the caption row's line: the title box's lower edge. */
const ROW_LINE = BAND / 2 + TITLE_HEIGHT / 2

/**
 * A style a pass cannot hear: the skin's observer reads the page's tree and its
 * two `aria-` marks, so a box that moves needs a pass asked for.
 */
async function place(t, patch) {
  await t.page.evaluate(([id, trail, patch]) => {
    const header = document.getElementById(id)
    if (patch.left !== undefined) header.style.left = patch.left
    if (patch.top !== undefined) header.style.top = patch.top
    if (patch.trail !== undefined) header.querySelector(trail).style.width = patch.trail + 'px'
  }, [HEADER, TRAIL, patch])
  await t.page.evaluate(() => window.__dshClaudePass())
  await t.settle()
}

/** What the reader sees: where the title stands, and the row the pass raised under it. */
const read = (t) => t.page.evaluate(([id, rowSelector, titleSelector, trailSelector, tokens, stamp, lift, top]) => {
  const header = document.getElementById(id)
  const row = header.querySelector(rowSelector)
  const title = header.querySelector(titleSelector)
  const trail = header.querySelector(trailSelector)
  const box = (element) => element.getBoundingClientRect()
  const line = (element) => Math.round(box(element).top + box(element).height / 2)
  return {
    tokens: header.getAttribute(tokens),
    stamped: row.hasAttribute(stamp),
    lift: row.style.getPropertyValue(lift),
    inset: header.style.getPropertyValue(top),
    titleLine: line(title),
    titleMax: parseFloat(getComputedStyle(title).maxWidth) || null,
    titleInRow: Math.round(box(title).top) >= Math.round(box(row).top) - 1,
    trailInRow: Math.round(box(trail).top) >= Math.round(box(row).top) - 1,
    rowTop: Math.round(box(row).top),
  }
}, [HEADER, TITLE_ROW, TITLE, TRAIL, TOKENS, ROW_STAMP, ROW_LIFT, HEADER_TOP])

export default spec({ page: 'desktop', bands: ['wide', 'compact'] }, ({ test }) => {
  test('the caption row comes to rest, and hands the row back when the title no longer fits', async (t) => {
    await mountCaptionHeader(t)
    const lifted = await read(t)
    t.expectThat.equal((lifted.tokens ?? '').includes('title'), true, 'the caption row holds the title')
    t.expectThat.equal(lifted.stamped, true, 'the row stands raised for it')
    t.expectThat.equal(lifted.titleLine, BAND / 2, 'the title stands on the caption line')
    t.expectThat.equal(lifted.rowTop, ROW_LINE, 'the row stands on the line the title left')

    // Passes run on a still window answer the same placement: the numbers a pass
    // reads are the ones it wrote, and a threshold they sit on must not answer
    // both ways a pass apart.
    for (let pass = 0; pass < 3; pass++) {
      await t.page.evaluate(() => window.__dshClaudePass())
      await t.settle()
      t.expectThat.equal(samePlacement(await read(t), lifted), true, 'pass ' + (pass + 1) + ' leaves the caption row where it stood')
    }

    // The cluster beside the title grows past what the group can hold: the
    // title returns with it, so the preset badge never stands alone below.
    await place(t, { trail: lifted.titleMax })
    const crowded = await read(t)
    t.expectThat.equal((crowded.tokens ?? '').includes('title'), false, 'the title returns to the row with its cluster')
    t.expectThat.equal(crowded.stamped, false, 'the row is not raised without the title')
    t.expectThat.equal(crowded.lift, '', 'the rise is taken off the row with the title')
    t.expectThat.equal(crowded.titleInRow, true, 'the title stands back in the row')
    t.expectThat.equal(crowded.trailInRow, true, 'the cluster that no longer fits stands in the row')
    await t.page.evaluate(() => window.__dshClaudePass())
    await t.settle()
    t.expectThat.equal(samePlacement(await read(t), crowded), true, 'the crowded caption row stands still as passes run')
    await place(t, { trail: 60 })
    const restored = await read(t)
    t.expectThat.equal((restored.tokens ?? '').includes('title'), true, 'the title returns to the caption row with its cluster')
    t.expectThat.equal(restored.titleInRow, false, 'the title leaves the row again')
    t.expectThat.equal(restored.trailInRow, false, 'the cluster leaves the row with the title')

    // The row moves out past the room the title needs: the title returns to it,
    // and the rise the row carried goes with the title.
    await place(t, { left: 'calc(100% - 130px)' })
    const handed = await read(t)
    t.expectThat.equal((handed.tokens ?? '').includes('title'), false, 'the caption row gives the title back')
    t.expectThat.equal(handed.stamped, false, 'the row is not raised')
    t.expectThat.equal(handed.lift, '', 'the rise is taken off the row with the title')
    t.expectThat.equal(handed.rowTop, COLUMN_TOP + INSET, 'the row stands where the host puts it, under the column top')
    await place(t, { left: '0px' })

    // Lifted again: the row reaches the caption row's line, with no rise of an
    // earlier placement standing in the arithmetic.
    const again = await read(t)
    t.expectThat.equal((again.tokens ?? '').includes('title'), true, 'the caption row holds the title again')
    t.expectThat.equal(again.rowTop, ROW_LINE, 'the row reaches the line it left, not a rise above it')
    t.expectThat.equal(again.inset, '0px', 'a header standing below the line takes no inset')
    t.expectThat.equal(again.lift, '-' + (COLUMN_TOP - ROW_LINE) + 'px', 'the row rises the walk the inset cannot take')

    // A header whose own edge stands above the line takes the walk into its
    // inset, and the row keeps its own place under it.
    await place(t, { top: '0px' })
    const closed = await read(t)
    t.expectThat.equal(closed.rowTop, ROW_LINE, 'the row stands on the line from the inset alone')
    t.expectThat.equal(closed.inset, ROW_LINE + 'px', 'the inset walks the header down to the line')
    t.expectThat.equal(closed.lift, '0px', 'the row needs no rise of its own')

    // Growing and shrinking the fixed utilities cluster (as the animated Session
    // island pill does) schedules a pass via ResizeObserver with no manual trigger,
    // either tightening title max-width or handing a crowded piece back to the row.
    await place(t, { top: COLUMN_TOP + 'px' })
    const beforeIsland = await read(t)
    await t.page.evaluate(([id, part]) => {
      const utilities = document.getElementById(id).querySelector('[' + part + '~="header-utilities"]')
      utilities.style.width = '234px'
    }, [HEADER, PART])
    await t.page.waitForFunction(([id, titleSelector, trailSelector, rowSelector, tokensAttr, prev]) => {
      const header = document.getElementById(id)
      const title = header?.querySelector(titleSelector)
      const trail = header?.querySelector(trailSelector)
      const row = header?.querySelector(rowSelector)
      if (!header || !title || !trail || !row) return false
      const tokens = header.getAttribute(tokensAttr) ?? ''
      const max = parseFloat(getComputedStyle(title).maxWidth) || null
      const trailInRow = Math.round(trail.getBoundingClientRect().top) >= Math.round(row.getBoundingClientRect().top) - 1
      return !tokens.includes('title') || (!prev.trailInRow && trailInRow) || (max !== null && prev.titleMax !== null && max < prev.titleMax)
    }, [HEADER, TITLE, TRAIL, TITLE_ROW, TOKENS, beforeIsland], { timeout: 3000 })
    const duringIsland = await read(t)
    t.expectThat.equal(samePlacement(duringIsland, beforeIsland), false, 'expanding utilities reflows the caption row automatically')

    await t.page.evaluate(([id, part]) => {
      const utilities = document.getElementById(id).querySelector('[' + part + '~="header-utilities"]')
      utilities.style.width = '114px'
    }, [HEADER, PART])
    await t.page.waitForFunction(([id, titleSelector, tokensAttr, prev]) => {
      const header = document.getElementById(id)
      const title = header?.querySelector(titleSelector)
      if (!header || !title) return false
      const max = parseFloat(getComputedStyle(title).maxWidth) || null
      return header.getAttribute(tokensAttr) === prev.tokens && max === prev.titleMax
    }, [HEADER, TITLE, TOKENS, beforeIsland], { timeout: 3000 })
    t.expectThat.equal(samePlacement(await read(t), beforeIsland), true, 'shrinking utilities restores the caption row automatically')
  })
})
