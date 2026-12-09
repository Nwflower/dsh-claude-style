/**
 * Runs in the page after the bundle: applies the skin, then runs the steps the
 * other parts register, in the order page.cjs injects them, and answers with the
 * report object the cases read.
 *
 * A part reaches shared state through window.__dshSmokeProbe alone: the report
 * it fills in, the registration list, the readers every part uses, and the
 * surfaces a step builds and a later one hands back at teardown.
 */
(function () {
  window.__applyError = null
  try { window.__skin.apply(window.__ctx) } catch (e) { window.__applyError = String((e && e.stack) || e) }
  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms) }) }
  /** One frame, through the rAF the stand-in did not wrap, so asking for it is no pass of the skin's. */
  function frame() { return new Promise(function (done) { window.__nativeRaf(function () { done() }) }) }
  /** Whether every finite time-based animation on the page has landed; endless and scroll-driven ones hold their own schedules. */
  function landed() {
    return document.getAnimations().every(function (animation) {
      if (animation.playState !== 'running' && animation.playState !== 'pending') return true
      if (animation.timeline !== document.timeline) return true
      var timing = animation.effect === null ? null : animation.effect.getComputedTiming()
      return timing !== null && timing.iterations === Infinity
    })
  }
  /**
   * Record `read()` on every frame from now until the page has settled, and
   * answer the readings with the settled one last (D92: the settle rule). The
   * page has settled when its finite animations have landed and the skin's
   * scheduler has run no pass for eight frames' worth of a 60 Hz display
   * (134 ms, over at least two frames, so a slower display waits the same wall
   * clock); a feature that paints its own frames asks the page for them without
   * asking the scheduler for a pass, so it does not hold the rule. A clock of
   * the page's own — the waiting line ticks four times a second while a turn
   * runs — is its life, the way an endless animation is, so a quiet run between
   * two ticks counts. `quietMs` adds a stretch of wall clock with no pass at
   * all, for a reading that counts passes itself. A page that never settles
   * fails the step by name.
   */
  async function watch(read, quietMs) {
    var readings = []
    var quietFrames = 0
    var lastPass = performance.now()
    var started = performance.now()
    for (;;) {
      if (read !== undefined) readings.push(read())
      var before = window.__dshClaudePasses
      await frame()
      if (window.__dshClaudePasses === before) quietFrames += 1
      else {
        quietFrames = 0
        lastPass = performance.now()
      }
      if (quietFrames >= 2 && performance.now() - lastPass >= Math.max(134, quietMs || 0) && landed()) break
      if (performance.now() - started > 8000) throw new Error('smoke: the page did not settle within eight seconds')
    }
    if (read !== undefined) readings.push(read())
    return readings
  }
  /** Wait for the page to settle (see watch). */
  function settle(quietMs) { return watch(undefined, quietMs) }
  /**
   * Record `read()` on every frame until `reached(readings)` holds, for a page
   * that keeps moving on a clock of its own and so never settles; the readings
   * end with the one that reached. A state that never comes fails the step by
   * name once `limitMs` (eight seconds unless the state's own clock is longer)
   * has passed.
   */
  async function until(read, reached, what, limitMs) {
    var limit = limitMs === undefined ? 8000 : limitMs
    var readings = []
    var started = performance.now()
    for (;;) {
      readings.push(read())
      if (reached(readings)) return readings
      if (performance.now() - started > limit) throw new Error('smoke: ' + what + ' did not happen within ' + limit + ' ms')
      await frame()
    }
  }
  /**
   * Wait for one scheduler pass after this call. A step that changes the page
   * and reads a mark the next pass writes waits on the page's own pass count,
   * not on a duration: a busy display only pushes that pass later (D92).
   */
  async function nextPass(what) {
    var from = window.__dshClaudePasses
    await until(function () { return window.__dshClaudePasses },
      function (counts) { return counts[counts.length - 1] > from },
      what === undefined ? 'the scheduler to pass over the change' : what)
  }
  /** A skin name the page renders, read from the surface table by id (packages/testing/data/surface.json). */
  function surface(id) {
    var entry = window.SMOKE_SURFACE.find(function (item) { return item.id === id })
    if (entry === undefined) throw new Error('smoke: unknown surface ' + id)
    return entry.selector || entry.attribute
  }
  function attrs(el) { return el ? Array.prototype.map.call(el.attributes, function (a) { return a.name }) : null }
  /**
   * The aside a settings row carries in its title line, read off the row's plain
   * tree: the row's first child is that line — the text and the aside — and the
   * drawn control follows it. A row with no aside answers null.
   */
  function settingsAside(row) {
    var head = [].concat(row.props.children)[0]
    var aside = head === null || head === undefined || head.props === undefined ? undefined : [].concat(head.props.children)[1]
    return aside === undefined || aside === null || aside.props === undefined || aside.props.role !== 'group' ? null : aside
  }
  // A segmented control's sliding pill (packages/client/src/shared/sliding-pill.ts) against
  // the item it should sit under: its mark, its written placement, the item's
  // own fill (which gives way to the pill) and the transitions running on it.
  function pillState(control, item) {
    var box = control.getBoundingClientRect()
    var itemBox = item.getBoundingClientRect()
    // A transform on an ancestor scales both rects while the styles under it keep
    // their layout (shared/sliding-pill.ts, shared/page-zoom.ts): the control's
    // rect over its layout width takes that scale back out, so the item is read in
    // the pixels the written placement is in.
    var scale = control.offsetWidth === 0 ? 1 : box.width / control.offsetWidth
    var slides = control.getAnimations({ subtree: true }).filter(function (a) {
      return a.effect && a.effect.pseudoElement === '::before'
    })
    return {
      attr: control.hasAttribute('data-dsh-claude-pill'),
      content: getComputedStyle(control, '::before').content,
      x: parseFloat(control.style.getPropertyValue('--dsh-claude-pill-x')),
      w: parseFloat(control.style.getPropertyValue('--dsh-claude-pill-w')),
      itemX: (itemBox.left - box.left) / scale - control.clientLeft,
      itemW: itemBox.width / scale,
      itemFill: getComputedStyle(item).backgroundColor,
      slides: slides.map(function (a) { return a.transitionProperty }),
    }
  }

  /**
   * Run `change` and answer the pill's state at the moment its slide starts.
   *
   * The placement is written in a pass, so the control's style mutation is the
   * first moment the new position and its transition are both in the page —
   * even when the next frame is far away. The observer is dropped on a timeout
   * as well.
   */
  async function pillSlide(control, item, change, what) {
    var switchedAt = null
    var observer = new MutationObserver(function () {
      var state = pillState(control, item)
      if (state.slides.length > 0) switchedAt = state
    })
    observer.observe(control, { attributes: true, attributeFilter: ['style'] })
    try {
      change()
      var readings = await until(function () { return switchedAt },
        function (read) { return read[read.length - 1] !== null }, what)
      return readings[readings.length - 1]
    } finally {
      observer.disconnect()
    }
  }

  var probe = {
    sleep: sleep,
    frame: frame,
    watch: watch,
    settle: settle,
    until: until,
    nextPass: nextPass,
    surface: surface,
    attrs: attrs,
    cardOptions: function (card) {
      if (card === null) return []
      var host = card.querySelector('.dsh-claude-model-sub-host')
      if (host && host.shadowRoot) {
        return host.shadowRoot.querySelectorAll('.dsh-claude-model-group-section:not([hidden]) .dsh-claude-model-option:not([hidden])')
      }
      return card.querySelectorAll('.dsh-claude-model-option:not([hidden])')
    },
    settingsAside: settingsAside,
    pillState: pillState,
    pillSlide: pillSlide,
    report: { applyError: window.__applyError, teardownRegistered: typeof window.__dispose === 'function' },
    steps: [],
    // The view-tab strip and the search root the shell cases build, and the
    // sibling's sheet the page carried before the bundle ran: the teardown step
    // reads all three back.
    viewStrip: null,
    searchRoot: null,
    siblingSheet: null,
    /** Register one step; the parts run in the order page.cjs injects them. */
    step: function (body) { probe.steps.push(body) },
    /**
     * One case's own collection: `body` runs when the cases this page load
     * carries include one of `names` (page.cjs sets window.SMOKE_GROUPS to
     * them, and window.SMOKE_CASE to the page's own name for the pages that
     * carry a single case). This is the only place that decides, and a list
     * that matches none of them leaves that case's assertions short of their
     * fields, so they fail.
     */
    onlyFor: async function (names, body) {
      var running = window.SMOKE_GROUPS || [window.SMOKE_CASE]
      if (names.some(function (name) { return running.indexOf(name) !== -1 })) await body()
    },
  }
  window.__dshSmokeProbe = probe
  window.__smoke = (async function () {
    // Every part is injected as one script, so yielding once lets that script
    // finish registering its steps before the first one runs.
    await Promise.resolve()
    for (var i = 0; i < probe.steps.length; i++) await probe.steps[i]()
    return probe.report
  })()
})()
