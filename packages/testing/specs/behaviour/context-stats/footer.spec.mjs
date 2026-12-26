/**
 * @capability context-stats
 * @features context-stats, composer
 * @risk Compact statistics cover controls, move React-owned nodes, draw the ring away from the row the popover position draws it in, or leave footer positioning behind on a mode switch.
 */
import { spec } from '../../fixtures/behaviour.mjs'
import { seatStatsSession } from '../../fixtures/stats-session.mjs'

const stats = { turns: 2, steps: 20, decodeMs: 10000, decodeTokens: 1000 }
const usage = { uncachedInputTokens: 1000, cacheReadTokens: 99000, cacheWriteTokens: 0, outputTokens: 100 }

async function reading(t) {
  return t.page.evaluate(([cardSelector, lineSelector, part, lineMark, detailMark, ringSelector, meterMark, labelSelector]) => {
    const card = document.querySelector(cardSelector)
    const dock = card.parentElement.querySelector(`[${part}~="composer-dock"]`)
    const row = card.querySelector(`[${part}~="trailing"]`)?.parentElement ?? null
    const line = document.querySelector(lineSelector)
    const ring = document.querySelector(ringSelector)
    const meter = document.querySelector(`[${meterMark}]`)
    const box = element => {
      if (element === null) return null
      const { left, right, top, bottom, width, height } = element.getBoundingClientRect()
      return { left, right, top, bottom, width, height }
    }
    const label = line === null ? null : line.querySelector(labelSelector)
    const visible = line === null ? [] : [...line.children].filter(child => child.getClientRects().length > 0)
      .sort((left, right) => left.getBoundingClientRect().left - right.getBoundingClientRect().left)
    const segments = visible.map(child => (child.textContent ?? '').replace(/\s+/g, ' ').trim())
    const tops = visible.map(child => Math.round(child.getBoundingClientRect().top))
    return {
      mode: line === null ? null : line.getAttribute(lineMark),
      detail: line === null ? null : line.getAttribute(detailMark),
      lineInDock: line !== null && line.parentElement === dock,
      lineInToolbar: line !== null && (row?.contains(line) ?? false),
      position: line === null ? null : getComputedStyle(line).position,
      segments: visible.length,
      order: segments,
      clipped: line !== null && line.scrollWidth > line.clientWidth,
      singleLine: new Set(tops).size === 1,
      gap: line === null ? null : getComputedStyle(line).columnGap,
      text: segments.join(' '),
      cacheLabel: label === null ? null : label.getClientRects().length,
      ring: box(ring),
      meterHidden: meter !== null && getComputedStyle(meter).display === 'none',
      card: box(card),
      dock: box(dock),
      dockMinHeight: dock === null ? null : getComputedStyle(dock).minHeight,
      dockPaddingTop: dock === null ? null : getComputedStyle(dock).paddingTop,
      line: box(line),
      toolbar: box(row),
      tools: row === null ? null : box(row.querySelector(`[${part}~="tools"]`)),
      trailing: row === null ? null : box(row.querySelector(`[${part}~="trailing"]`)),
    }
  }, [t.host('composer.card'), t.surface('stats.inline-line'), t.surface.attribute('skin.part'), t.surface.attribute('stats.footer-line'), t.surface.attribute('stats.footer-detail'), t.surface('stats.meter-ring'), t.surface.attribute('stats.context-meter'), t.surface('stats.inline-label')])
}

export default spec({ page: 'stats-inline' }, ({ test }) => {
  test('footer figures share the toolbar, follow alignment and restore other modes', async t => {
    await seatStatsSession(t, stats, usage)
    await t.prefs({ statsPosition: 'footer', composerBottomGap: 'compact', motion: 'reduced' })
    const center = await reading(t)
    t.expectThat.equal(center.mode, 'toolbar', 'the wide toolbar has room for compact figures')
    t.expectThat.equal(center.detail, 'directions', 'the wide toolbar takes the footer\'s widest detail')
    t.expectThat.equal([center.lineInToolbar, center.position], [true, 'static'], 'the statistics take part in the toolbar layout')
    t.expectThat.absent(center.dock.height, 'the toolbar figures leave no blank dock below the compact composer')
    t.expectThat.equal([center.dockMinHeight, center.dockPaddingTop], ['0px', '0px'], 'the toolbar releases the host\'s reserved statistics row and its top pad')
    t.expectThat.equal(center.segments, 4, 'cost, both token directions and the cache share stand in the toolbar')
    t.expectThat.equal(center.order[0].startsWith('¥') && center.order[1].startsWith('↑') && center.order[2].startsWith('↓') && center.order[3].endsWith('%'), true, 'the cost leads, the directions follow in order and the cache share closes: ' + JSON.stringify(center.order))
    t.expectThat.equal(center.cacheLabel, 0, 'the cache figure carries its percent sign alone')
    t.expectThat.equal(/tok/.test(center.text) && /%$/.test(center.text), true, 'the token figures say their unit and the cache figure closes with its percent sign')
    t.expectThat.visible(center.ring, 'the ring the skin draws stands in the composer row')
    t.expectThat.equal(center.meterHidden, true, 'the host meter leaves the row unpainted behind the ring')
    t.expectThat.boxWithin(center.line, center.toolbar, 'the footer fits inside the toolbar')
    t.expectThat.boxesApart(center.line, center.tools, 'the footer leaves the left controls free')
    t.expectThat.boxesApart(center.line, center.trailing, 'the footer leaves the right controls free')
    await t.prefs({ statsFooterAlign: 'left' })
    const left = await reading(t)
    await t.prefs({ statsFooterAlign: 'right' })
    const right = await reading(t)
    t.expectThat.equal(left.line.left < center.line.left && center.line.left < right.line.left, true, 'alignment moves the compact figures left to right')
    t.expectThat.equal(right.ring, center.ring, 'the alignment moves the figures alone, not the ring')
    for (const [name, reading] of [['left', left], ['right', right]]) {
      t.expectThat.boxWithin(reading.line, reading.toolbar, `the ${name} footer stays inside the toolbar`)
      t.expectThat.boxesApart(reading.line, reading.tools, `the ${name} footer leaves the left controls free`)
      t.expectThat.boxesApart(reading.line, reading.trailing, `the ${name} footer leaves the right controls free`)
    }
    await t.prefs({ statsPosition: 'off' })
    const offState = await reading(t)
    t.expectThat.equal([offState.mode, offState.line], [null, null], 'turning the bar off takes the figures out of the toolbar')
    t.expectThat.equal(offState.ring, center.ring, 'and keeps the ring where the footer drew it')
    t.expectThat.equal(offState.meterHidden, true, 'the host meter stays unpainted behind the ring')
    // InputBar centers the dock alongside a card that can be narrower than the available space (D113).
    await t.page.evaluate(selector => {
      const { style } = document.querySelector(selector).parentElement
      Object.assign(style, { display: 'flex', flexDirection: 'column', alignItems: 'center' })
      style.setProperty('--dsh-composer-card-max-width', '80%')
    }, t.host('composer.card'))
    await t.prefs({ statsPosition: 'inline', statsFooterAlign: 'center' })
    const inlineCenter = await reading(t)
    t.expectThat.equal([inlineCenter.mode, inlineCenter.detail, inlineCenter.lineInDock], ['below', 'full', true], 'inline mode seats the unified bar on the dock line at full detail')
    t.expectThat.equal(inlineCenter.cacheLabel > 0, true, 'the dedicated dock line restores the cache label')
    t.expectThat.equal(center.gap, inlineCenter.gap, 'both placements share the same gap between figures')
    await t.prefs({ statsFooterAlign: 'left' })
    const inlineLeft = await reading(t)
    await t.prefs({ statsFooterAlign: 'right' })
    const inlineRight = await reading(t)
    const { card, line } = inlineCenter
    t.expectThat.equal([inlineLeft.line.left, inlineRight.line.right], [card.left, card.right], 'the dedicated line reaches either edge of the input card')
    t.expectThat.equal(Math.round((line.left - card.left) - (card.right - line.right)), 0, 'the centered line leaves equal space on both sides')
    t.expectThat.equal(inlineLeft.line.left < inlineCenter.line.left && inlineCenter.line.left < inlineRight.line.left, true, 'horizontal position moves the dedicated dock line left to right too')
    await t.prefs({ statsPosition: 'off', statsFooterAlign: 'center' })
  })

  test('one token unit choice reaches independent and compact statistics', async t => {
    await seatStatsSession(t, stats, usage)
    await t.prefs({ statsPosition: 'inline', statsFooterTokenFormat: 'units', motion: 'reduced' })
    const independentUnits = await reading(t)
    t.expectThat.equal(independentUnits.text.includes('100.0K'), true, 'the independent line writes the chosen token units: ' + independentUnits.text)
    await t.prefs({ statsFooterTokenFormat: 'digits' })
    const independentDigits = await reading(t)
    t.expectThat.equal(independentDigits.text.includes('100,000') && !independentDigits.text.includes('100.0K'), true, 'the independent line returns to grouped whole numbers: ' + independentDigits.text)
    await t.prefs({ statsPosition: 'footer', statsFooterTokenFormat: 'units' })
    const compactUnits = await reading(t)
    t.expectThat.equal(compactUnits.text.includes('100.0K'), true, 'the compact footer follows the same token units: ' + compactUnits.text)
  })

  test('a roomier footer expands the token total in place before it moves below', async t => {
    await seatStatsSession(t, stats, usage)
    await t.prefs({ statsPosition: 'footer', statsFooterTokenFormat: 'digits', motion: 'reduced' })
    const at = async width => {
      await t.page.evaluate(([selector, value]) => {
        document.querySelector(selector).parentElement.style.width = `${value}px`
      }, [t.host('composer.card'), width])
      await t.settle()
      return reading(t)
    }

    // The widths where each step first fits depend on the font, so walk outward
    // and read the steps as they appear instead of naming a platform's pixels.
    const found = new Map()
    for (let width = 360; width <= 900; width += 5) {
      const fitted = await at(width)
      // A wrapped toolbar line orders its children by row start; only a single-line
      // sample says which detail step fits before the line gives way.
      if (fitted.mode === 'toolbar' && fitted.singleLine && !found.has(fitted.detail)) {
        t.expectThat.equal(fitted.clipped, false, `the ${fitted.detail} figures fit without clipping`)
        found.set(fitted.detail, fitted)
        for (const source of ['off', 'inline']) {
          await t.prefs({ statsPosition: source })
          await t.prefs({ statsPosition: 'footer' })
          const switched = await reading(t)
          t.expectThat.equal(switched.clipped, false, `switching from ${source} keeps every figure visible`)
          t.expectThat.equal([switched.mode, switched.detail, switched.order], [fitted.mode, fitted.detail, fitted.order], `switching from ${source} preserves the fitting footer detail without a resize`)
          t.expectThat.boxWithin(switched.line, switched.toolbar, 'the switched footer stays inside the toolbar')
          t.expectThat.boxesApart(switched.line, switched.trailing, 'the switched footer leaves room for the model and ring')
        }
      }
      if (found.has('compact') && found.has('exact') && found.has('directions')) break
    }
    t.expectThat.equal([...found.keys()], ['compact', 'exact', 'directions'], 'the footer expands through every step as the card widens')
    const compact = found.get('compact')
    t.expectThat.equal([compact.mode, compact.segments], ['toolbar', 3], 'the narrowest toolbar keeps the folded total')
    t.expectThat.equal(compact.order[1].includes('100.1k') && !/[↑↓]/.test(compact.order[1]), true, 'the folded total stays a compact figure with no directions')
    const exact = found.get('exact')
    t.expectThat.equal([exact.mode, exact.segments], ['toolbar', 3], 'a wider toolbar expands the total without leaving the line')
    t.expectThat.equal(exact.order[1].includes('100,100 tok') && !/[↑↓]/.test(exact.order[1]), true, 'the total becomes its exact grouped value')
    const directions = found.get('directions')
    t.expectThat.equal([directions.mode, directions.segments], ['toolbar', 4], 'the widest toolbar gives the total up for both directions')
    t.expectThat.equal(directions.order[0].startsWith('¥') && directions.order[1].startsWith('↑') && directions.order[2].startsWith('↓') && directions.order[3].endsWith('%'), true, 'the cost leads, the directions follow and the cache share closes: ' + JSON.stringify(directions.order))
  })

  test('footer metrics are independently switchable session aggregates', async t => {
    await seatStatsSession(t, { ...stats, ttftMs: 800, ttftSteps: 1 }, usage)
    await t.prefs({
      statsPosition: 'footer', motion: 'reduced',
      statsFooterCounts: true, statsFooterSpeed: true, statsFooterTtft: true, statsFooterCache: false,
      statsFooterCost: false, statsFooterTotal: false,
    })
    const selected = await reading(t)
    t.expectThat.equal(selected.segments, 3, 'turns/steps, output speed and TTFT stand together')
    t.expectThat.equal(selected.text.includes('2') && selected.text.includes('20') && selected.text.includes('100 tok/s') && selected.text.includes('TTFT 0.8s'), true, 'all three figures render concisely from the session projection: ' + selected.text)
    t.expectThat.visible(selected.ring, 'the context ring stands with the footer whatever the figures show')
    t.expectThat.equal(selected.meterHidden, true, 'the host meter stays unpainted behind the ring')
    await t.prefs({
      statsFooterCounts: false, statsFooterSpeed: false, statsFooterTtft: false, statsFooterCache: true,
      statsFooterCost: true, statsFooterTotal: true,
    })
    const restored = await reading(t)
    t.expectThat.equal(restored.segments >= 3, true, 'the default figures return independently')
    t.expectThat.visible(restored.ring, 'the context ring keeps its place')
  })

  test('a narrow toolbar gives statistics their own line and widening restores the toolbar seat', async t => {
    await seatStatsSession(t, stats, usage)
    await t.prefs({ statsPosition: 'footer', motion: 'reduced' })
    await t.page.setViewportSize({ width: 420, height: 844 })
    await t.page.evaluate(selector => {
      document.querySelector(selector).parentElement.style.width = '320px'
    }, t.host('composer.card'))
    await t.settle()
    const narrow = await reading(t)
    t.expectThat.equal([narrow.mode, narrow.lineInDock], ['below', true], 'the narrow toolbar seats the figures in the dock')
    t.expectThat.visible(narrow.dock, 'the dock keeps the line\'s own room when the figures move below')
    t.expectThat.boxWithin(narrow.line, narrow.dock, 'the below figures stay inside the dock that holds their room')
    t.expectThat.boxesApart(narrow.line, narrow.tools, 'statistics do not cover the left controls')
    t.expectThat.boxesApart(narrow.line, narrow.trailing, 'statistics do not cover the right controls')
    t.expectThat.visible(narrow.ring, 'the ring keeps its place in the row')
    await t.page.setViewportSize({ width: 1440, height: 900 })
    await t.page.evaluate(selector => {
      document.querySelector(selector).parentElement.style.removeProperty('width')
    }, t.host('composer.card'))
    await t.settle()
    t.expectThat.equal((await reading(t)).mode, 'toolbar', 'widening restores the toolbar position')
    await t.prefs({ composerScope: 'off' })
    const off = await reading(t)
    t.expectThat.equal([off.mode, off.meterHidden, off.ring], [null, false, null], 'disabling the restyle clears footer placement, the ring and the hidden meter')
  })

  test('disabling the restyle takes the figures and their measuring twin off the page', async t => {
    await seatStatsSession(t, stats, usage)
    await t.prefs({ statsPosition: 'footer', motion: 'reduced' })
    const on = await t.page.evaluate(selector => document.querySelectorAll(selector).length, t.surface('stats.inline-line'))
    t.expectThat.equal(on, 1, 'the restyle draws one line of figures')
    await t.prefs({ composerScope: 'off' })
    const offCounts = await t.page.evaluate(([lineSelector, probeSelector, statSelector]) => ({
      line: document.querySelectorAll(lineSelector).length,
      probe: document.querySelectorAll(probeSelector).length,
      host: [...document.querySelectorAll(statSelector)].filter(element => getComputedStyle(element).display !== 'none').length,
    }), [t.surface('stats.inline-line'), t.surface('stats.inline-probe'), t.host('composer.stat')])
    t.expectThat.equal([offCounts.line, offCounts.probe], [0, 0], 'the line and its measuring twin leave with the restyle, so nothing paints twice')
    t.expectThat.equal(offCounts.host > 0, true, 'the host draws its own statistics row again')
    await t.prefs({ composerScope: 'all', statsPosition: 'off' })
  })
})
