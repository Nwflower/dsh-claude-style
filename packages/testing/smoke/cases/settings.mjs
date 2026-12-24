import { BAND_ANIMATION, check, basicChecks, commonChecks } from './_shared.mjs'

export default {
  'late-forms'(r) {
    check('apply() completes', r.applyError === null, r.applyError)
    check('the store stays on the defaults (the studio home) until the namespace is served',
      r.lateBefore === 'studio', JSON.stringify(r.lateBefore))
    check('a namespace served after apply still binds the form and its value (classic)',
      r.lateAfter === 'classic' && r.homeLayoutAttr === 'classic',
      JSON.stringify({ after: r.lateAfter, final: r.homeLayoutAttr }))
    check('a saved collapsed choice never presses a running row before or after the settings arrive',
      r.lateReasoningBefore?.clicks === 0 && r.lateReasoningBefore?.expanded === false &&
        r.lateReasoningAfter?.clicks === 0 && r.lateReasoningAfter?.expanded === false,
      JSON.stringify({ before: r.lateReasoningBefore, after: r.lateReasoningAfter }))
    commonChecks(r)
  },
  settings(r) {
    basicChecks(r)
    const settings = r.settings || {}
    check('the settings section registers with the settings dialog', settings.registered === true, JSON.stringify(settings.registered))
    const pending = settings.pendingAppearance
    check('the form alone cannot open appearance editors or write records before the overlay arrives',
      pending?.doors.length === 2 && pending.doors.every(Boolean) && pending.inert === 2 && pending.picked && pending.writes === 0,
      JSON.stringify(pending))
    const sameMembers = (actual = [], target = []) =>
      actual.length === target.length && new Set(actual).size === target.length && target.every((item) => actual.includes(item))
    const PALETTE_CHILDREN = ['paletteCards', 'markdownPalette', 'backgroundOpacity']
    const expected = {
      general: ['brand', 'username', 'pageZoom', 'interfaceFontSize', 'sodium', 'soundCues', 'systemNotifications', 'statsFooterTokenFormat', 'billingCurrency', 'billingTable'],
      appearance: ['sidebarBrand', 'brandLockup', 'typeface', 'homeLayout', 'homeSessionScope', 'homeRipple', 'mascot', 'mascotScope', 'palette', ...PALETTE_CHILDREN],
      conversation: ['viewTabs', 'hideToolbarOutsideConversation', 'headerBand', 'processRows', 'questionCard', 'answerAnchor', 'turnNavPosition', 'messageActions'],
      composer: ['composerScope', 'composerBottomGap', 'permissionsControl', 'modelPicker', 'effortSlider', 'effortAccent', 'modelDescriptions', 'modelGroupsFolded', 'quickProviders', 'peakrate', 'contextDisplay', 'statsPosition'],
      sidebar: ['collapseFooter', 'banLocale', 'sidebarSearch', 'searchStyle', 'workspaceView', 'sidebarPeek', 'sidebarEntries', 'sidebarLayout', 'sessionPanel'],
      motion: ['motion', 'chatAnimations', 'chatWait', 'statusDetail', 'statusMotion', 'chatReveal', 'chatSend', 'messageEnter', 'caretMotion', 'ongoingIndicator', 'reasoningDisplay', 'autoPopover'],
    }
    const generalGroups = [
      { label: 'Basics and notifications', rows: ['brand', 'username', 'pageZoom', 'interfaceFontSize', 'sodium', 'soundCues', 'systemNotifications'] },
      { label: 'Usage and billing', rows: ['statsFooterTokenFormat', 'billingCurrency', 'billingTable'] },
    ]
    const conversationGroups = [
      { label: 'Header and views', rows: ['viewTabs', 'hideToolbarOutsideConversation', 'headerBand'] },
      { label: 'Transcript and rewind', rows: ['processRows', 'questionCard', 'answerAnchor', 'turnNavPosition', 'messageActions'] },
    ]
    const composerGroups = [
      { label: 'Input and models', rows: ['composerScope', 'composerBottomGap', 'permissionsControl', 'modelPicker', 'effortSlider', 'effortAccent', 'modelDescriptions', 'modelGroupsFolded', 'quickProviders', 'peakrate'] },
      { label: 'Meter and statistics bar', rows: ['contextDisplay', 'statsPosition'] },
    ]
    const REWIND_CHILDREN = ['rewindCheckpoints', 'rewindStorageLimit', 'rewindStorageDir']
    const MODEL_CHILDREN = ['effortSlider', 'effortAccent', 'modelDescriptions', 'modelGroupsFolded', 'quickProviders', 'peakrate']
    const expectedGrey = { appearance: ['homeSessionScope'], conversation: ['headerBand'] }
    const expectedNotes = { appearance: ['homeSessionScope'], conversation: ['headerBand'] }
    const notesOf = tab => ((pages[tab] || {}).notes || []).filter(key => key !== 'typeface')
    const pages = settings.pages || {}
    for (const tab of Object.keys(expected)) {
      const page = pages[tab] || {}
      check(`the ${tab} tab is selected in the six-tab strip and carries its rows, greying only the rows that wait for something`,
        JSON.stringify(page.tabs) === JSON.stringify(Object.keys(expected)) && page.selected === tab &&
          sameMembers(page.rows, expected[tab]) &&
          sameMembers(page.disabled || [], expectedGrey[tab] || []) &&
          sameMembers(notesOf(tab), expectedNotes[tab] || []),
        JSON.stringify(page))
    }
    const matchesGroups = (page, target) =>
      Array.isArray(page.groups) && page.groups.length === target.length &&
      page.groups.every((group, index) => group.label === target[index].label && JSON.stringify(group.rows) === JSON.stringify(target[index].rows))
    check('General, Chat and Composer organize their rows in rank order under their own section headings',
      matchesGroups(pages.general || {}, generalGroups) &&
        matchesGroups(pages.conversation || {}, conversationGroups) &&
        matchesGroups(pages.composer || {}, composerGroups),
      JSON.stringify({ general: (pages.general || {}).groups, conversation: (pages.conversation || {}).groups, composer: (pages.composer || {}).groups }))
    const messageActionsOn = settings.messageActionsOn || {}
    check('turning message actions on unfolds its three checkpoint rows at the end of the transcript group',
      sameMembers(messageActionsOn.rows, [...expected.conversation, ...REWIND_CHILDREN]) &&
        sameMembers(messageActionsOn.disabled, ['headerBand']),
      JSON.stringify(messageActionsOn))
    const onWindows = settings.onWindows || {}
    check('on the Windows window the title-bar row takes input while message-action children stay folded under its off default',
      sameMembers(onWindows.rows, expected.conversation) &&
        sameMembers(onWindows.disabled, []) &&
        sameMembers(onWindows.notes, []),
      JSON.stringify(onWindows))
    const palette = settings.paletteCards || {}
    const paletteCard = (state, id) => (state.cards || []).find((card) => card.brand === id) || {}
    const followingCards = palette.following || {}
    const pinnedCards = palette.pinned || {}
    const customCards = palette.custom || {}
    // The presets PALETTE_PRESETS names, ahead of any scheme the reader stores.
    const PRESETS = 6
    check('every colour card is a button, the card the page paints is pressed and the others stand ready: the presets always, the reader schemes after them once stored',
      [followingCards, pinnedCards].every((state) => (state.cards || []).length === PRESETS) && (customCards.cards || []).length === PRESETS + 1 &&
        [followingCards, pinnedCards, customCards].every((state) => state.cards.every((card) => card.role === 'button' && card.pressed === (card.active ? 'true' : 'false') &&
          typeof card.label === 'string' && card.label.length > 0)),
      JSON.stringify(palette))
    check('following the brand presses the brand\'s card with no reset to offer; a picked card paints its own colours while the mark stays, and offers the way back',
      followingCards.mark?.join() === 'DeepSeek' &&
        paletteCard(followingCards, 'deepseek').pressed === 'true' && paletteCard(followingCards, 'claude').pressed === 'false' &&
        paletteCard(followingCards, 'deepseek').reset === null &&
        pinnedCards.mark?.join() === 'DeepSeek' &&
        paletteCard(pinnedCards, 'claude').pressed === 'true' && paletteCard(pinnedCards, 'deepseek').pressed === 'false' &&
        typeof paletteCard(pinnedCards, 'claude').reset === 'string' && paletteCard(pinnedCards, 'claude').reset.length > 0,
      JSON.stringify({ following: followingCards, pinned: pinnedCards }))
    check('the reader\'s own card presses itself, keeps the brand\'s tokens under it, and carries the same reset',
      customCards.mark?.join() === 'DeepSeek' &&
        paletteCard(customCards, 'custom').pressed === 'true' &&
        paletteCard(customCards, 'claude').pressed === 'false' && paletteCard(customCards, 'deepseek').pressed === 'false' &&
        typeof paletteCard(customCards, 'custom').reset === 'string' && paletteCard(customCards, 'custom').reset.length > 0,
      JSON.stringify(customCards))
    const typefaceNote = settings.typefaceNote || {}
    // Which faces this machine draws is the machine's to say, so the note under
    // the skin's own typeface is not fixed here; a typeface that does not use
    // those faces carries none whatever the machine has.
    check('the typeface row reports the faces the page cannot draw under the skin\'s own typeface alone, and names them as a reader does when it does',
      typefaceNote.system?.note === false &&
        (typefaceNote.claude?.note !== true || /^Missing .*:/.test(typefaceNote.claude.text)),
      JSON.stringify(typefaceNote))
    const off = settings.parentsOff || {}
    check('a titled sub-row folds out of the tab while an ancestor switch in its parent chain is off',
      !!off.general && sameMembers(off.general.rows, expected.general.filter(key => key !== 'billingTable')) &&
        !!off.appearance && sameMembers(off.appearance.rows, expected.appearance.filter(key => key !== 'mascotScope' && !PALETTE_CHILDREN.includes(key))) &&
        sameMembers(off.appearance.disabled, ['homeSessionScope']) &&
        !!off.conversation && sameMembers(off.conversation.rows, [...expected.conversation, 'rewindCheckpoints']) &&
        !!off.composer && sameMembers(off.composer.rows, expected.composer.filter(key => !MODEL_CHILDREN.includes(key))) &&
        !!off.sidebar && sameMembers(off.sidebar.rows, expected.sidebar.filter(key => key !== 'searchStyle')),
      JSON.stringify(off))
    const appearance = pages.appearance?.rows || []
    const offAppearance = (off.appearance || {}).rows || []
    const paletteStart = appearance.indexOf('palette') + 1
    check('the Markdown colours switch sits between the colour cards and background opacity, and following the host hides all three rows',
      PALETTE_CHILDREN.every((key, index) => appearance[paletteStart + index] === key && !offAppearance.includes(key)),
      JSON.stringify({ appearance, offAppearance }))
    const unmet = settings.requirementsOff || {}
    check('with the composer restyle off, bottom gap folds away, the model picker with its sub-rows, the permission control and the meter/bar rows grey out while global billing in General stays live; with the footer takeover off, its sub-row folds away',
      !!unmet.general && sameMembers(unmet.general.disabled, []) &&
        !!unmet.composer && sameMembers(unmet.composer.rows, expected.composer.filter(key => key !== 'composerBottomGap')) &&
        sameMembers(unmet.composer.disabled, ['permissionsControl', 'modelPicker', ...MODEL_CHILDREN, 'contextDisplay', 'statsPosition']) &&
        sameMembers(unmet.composer.notes, ['permissionsControl', 'modelPicker', 'contextDisplay', 'statsPosition']) &&
        !!unmet.sidebar && sameMembers(unmet.sidebar.rows, expected.sidebar.filter(key => key !== 'banLocale')) && sameMembers(unmet.sidebar.disabled, []),
      JSON.stringify(unmet))
    const hero = settings.heroOnly || {}
    check('with the restyle on the home page alone, the picker and the permission control take input while the bottom gap, meter and statistics bar still wait for a conversation',
      !!hero.composer && sameMembers(hero.composer.rows, expected.composer) &&
        sameMembers(hero.composer.disabled, ['composerBottomGap', 'contextDisplay', 'statsPosition']),
      JSON.stringify(hero))
    const pageZoom = settings.pageZoom || {}
    const zoomed = pageZoom.zoomed || {}
    const shrunk = pageZoom.shrunk || {}
    const following = pageZoom.following || {}
    check('page zoom reaches the document and the page is drawn at it above and below its own size; following the system writes neither',
      zoomed.attr === '1.5' && zoomed.zoom === '1.5' &&
        shrunk.attr === '0.8' && shrunk.zoom === '0.8' &&
        following.attr === null && following.zoom === '1',
      JSON.stringify(pageZoom))
    const control = settings.pageZoomControl || {}
    const box = control.box || {}
    const track = control.track || {}
    const reset = control.reset || {}
    const card = control.card || {}
    check('the zoom row takes any percentage in one field, resets from the label beside it and opens a seekbar over the same range, closed until the field is asked for',
      box.type === 'text' && box.value === '112' && box.placeholder === '100' && typeof box.label === 'string' && box.label.length > 0 &&
        typeof reset.text === 'string' && reset.text.length > 0 &&
        track.type === 'range' && track.min === 60 && track.max === 200 && track.step === 1 && track.value === 112 && typeof track.label === 'string' && track.label.length > 0 &&
        card.open === 'false',
      JSON.stringify(control))
    const atDefault = settings.pageZoomAtDefault || {}
    const defaultBox = atDefault.box || {}
    check('the reset label stands only while the page is drawn away from the default size',
      defaultBox.value === '100' && atDefault.reset === undefined,
      JSON.stringify(atDefault))
    const link = settings.link || {}
    const mark = settings.mark || {}
    check('the heading carries the plugin\'s repository link, opening in a new tab with an accessible name',
      link.href === 'https://github.com/Nwflower/dsh-claude-style' && link.target === '_blank' &&
        (link.rel || '').includes('noopener') && typeof link.label === 'string' && link.label.length > 0,
      JSON.stringify(link))
    check('the link\'s mark is the inlined asset, painted as a mask in the quiet ink',
      mark.mask.includes('data:image/svg+xml') && mark.size === '16px×16px',
      JSON.stringify(mark))
    const paintCards = settings.paintCards || {}
    const cards = paintCards.cards || []
    const previews = paintCards.previews || {}
    check('the Motion tab\'s row is two preview cards, each naming its paint over a sample of the words taking turns: the stored choice alone is drawn as picked, and a card holds its name and nothing else but that sample',
      cards.length === 2 && cards.every((card) => typeof card.label === 'string' && card.label.length > 0 && card.named === true && card.sample === true && card.sampleHidden === true) &&
        cards.every((card) => Array.isArray(card.words) && card.words.length === 2 && card.words[0] !== card.words[1]) &&
        cards[0].active === true && cards[0].pressed === 'true' && cards[1].active === false && cards[1].pressed === 'false',
      JSON.stringify(cards))
    check('each card previews its own paint: the host\'s band crosses a copy of the words, the wash fills them with seven orbiting washes over the ramp',
      previews.sweep?.band?.animation === BAND_ANIMATION && previews.sweep?.band?.matches === true && previews.sweep?.washes === 0 &&
        previews.wash?.band === null && previews.wash?.animation === 'dsh-claude-wash-hue, dsh-claude-wash-drift' && previews.wash?.washes === 7 &&
        previews.sweep?.words?.join() === previews.wash?.words?.join(),
      JSON.stringify(previews))
    const delayOf = (value) => Number.parseFloat(value || '0')
    check('the card\'s two wordings take turns where one stands: both run the line\'s swap on the preset card\'s period, the second offset half a turn, and they share one centre in a box as wide as the longer of them',
      ['sweep', 'wash'].every((kind) => {
        const preview = previews[kind] || {}
        const delays = preview.wordDelays || []
        const centres = preview.wordCentres || []
        return preview.wordAnimations?.join() === 'dsh-claude-motion-word,dsh-claude-motion-word' &&
          delays.length === 2 && delayOf(delays[0]) === 0 && delayOf(delays[1]) < 0 &&
          Math.abs(delayOf(delays[1])) === 2 && centres[0] === centres[1] &&
          preview.width === Math.max(...(preview.wordWidths || [0]))
      }),
      JSON.stringify(previews))
    const caretPreview = settings.caretPreview || {}
    const typingCaret = caretPreview.typing || {}
    const standingCaret = caretPreview.standing || {}
    const offCaret = caretPreview.off || {}
    check('the caret row previews its two answers on one typed line: a character waiting for its turn is unseen while the typed ones stand, the caret stands where the last typed character ends, and it is lit for the whole time the line is being typed and blinks on the native cycle once the line stands whole',
      typingCaret.typed === 'visible' && typingCaret.waiting === 'hidden' && typingCaret.x === 34 &&
        typingCaret.animation === 'none' && standingCaret.animation === 'dsh-claude-caret-blink',
      JSON.stringify(caretPreview))
    check('the on card\'s caret glides to each new place the line hands it and the off card\'s arrives there at once',
      typingCaret.transition === '0.08s' && offCaret.animation === 'dsh-claude-caret-blink' && offCaret.transition === '0s',
      JSON.stringify(caretPreview))
    const revealPreview = settings.revealPreview || {}
    const fade = revealPreview.fade || {}
    const waiting = revealPreview.waiting || {}
    const plain = revealPreview.plain || {}
    check('the new-text fade row previews its two answers: the fade card\'s character lands unseen and settles over the reveal\'s own duration, the other stands solid as it arrives, and a character waiting for its turn is unseen',
      fade.animation === 'dsh-claude-fade-in' && Number.parseFloat(fade.duration) === 0.24 && fade.fill === 'both' &&
        waiting.opacity === '0' && plain.animation === 'none' && plain.opacity === '1',
      JSON.stringify(revealPreview))
    const revealRow = settings.revealRow || {}
    const caretRow = settings.caretRow || {}
    const enterRow = settings.enterRow || {}
    const statusRow = settings.statusRow || {}
    const namedCards = (row, labels) => row.switch === null && JSON.stringify(row.labels) === JSON.stringify(labels) && row.disabled === false && row.cards.every((off) => off === false)
    check('the rows whose two answers differ only in motion are the two answers: each card names itself over its sample, and the row carries no switch beside them',
      namedCards(revealRow, ['Fade in', 'Appears at once']) &&
        namedCards(caretRow, ['Glides along', 'Jumps ahead']) &&
        namedCards(enterRow, ['Grows into its place', 'Flies up from the composer']),
      JSON.stringify({ revealRow, caretRow, enterRow }))
    const enterRowOff = settings.enterRowOff || {}
    const statusRowOff = settings.statusRowOff || {}
    check('a row of cards under a switch greys out and takes no input while that switch is off, and comes back with it',
      statusRow.disabled === false && statusRow.cards.length === 2 && statusRow.cards.every((off) => off === false) &&
        enterRowOff.disabled === true && enterRowOff.cards.length === 2 && enterRowOff.cards.every((off) => off === true) &&
        statusRowOff.disabled === true && statusRowOff.cards.length === 2 && statusRowOff.cards.every((off) => off === true) &&
        JSON.stringify(statusRowOff.labels) === JSON.stringify(['Highlight sweep', 'Colour wash']),
      JSON.stringify({ statusRow, enterRowOff, statusRowOff }))
    // The sound row: three named levels drawn by the feature itself, and the
    // cue each press asks for. Off carries no gain and stays silent; a second
    // press of the level already in force sounds again, because that press is
    // the reader asking to hear it.
    const soundRow = settings.soundRow || {}
    const soundAsks = settings.soundAsks || []
    const soundRowAfter = settings.soundRowAfter || []
    check('the sound row is one named group of three levels, each a pick of its own with the level in force pressed',
      soundRow.label === 'Sound cue' &&
        JSON.stringify((soundRow.buttons || []).map(button => [button.label, button.disabled])) ===
          JSON.stringify([['Off', false], ['Soft', false], ['Clear', false]]) &&
        (soundRow.buttons || []).map(button => button.pressed).join() === 'true,false,false',
      JSON.stringify(soundRow))
    check('picking a level sounds its own cue at the gain it just chose, the repeat of the level in force sounds again, and the off pick stays silent',
      JSON.stringify(soundAsks) === JSON.stringify([{ name: 'tink', volume: 0.2 }, { name: 'tink', volume: 0.55 }, { name: 'tink', volume: 0.2 }]) &&
        soundRowAfter.map(button => button.pressed).join() === 'false,true,false',
      JSON.stringify({ soundAsks, soundRowAfter }))
    const ongoingSide = settings.ongoingSide || {}
    check('the marker side stands in the ongoing-effect row\'s title line as a named group of two choices, the default left one pressed, and no row of its own',
      ongoingSide.label === 'Marker side' && JSON.stringify(ongoingSide.buttons) === JSON.stringify([{ label: 'Left', pressed: 'true' }, { label: 'Right', pressed: 'false' }]),
      JSON.stringify(ongoingSide))
    const ongoing = settings.ongoingCards || {}
    const ongoingCards = ongoing.cards || []
    const looks = ['breathe', 'ring', 'shimmer']
    check('the ongoing-effect row names three independent cards, each carrying a decorative title before its marker, with only the default breathing choice pressed',
      ongoingCards.length === 3 && ongoingCards.map(card => card.look).join() === looks.join() &&
        new Set(ongoingCards.map(card => card.label)).size === 3 &&
        ongoingCards.every(card => typeof card.label === 'string' && card.label.length > 0 &&
          card.sample === true && card.titleFirst === true && typeof card.title === 'string' && card.title.length > 0 &&
          card.active === (card.look === 'breathe') && card.pressed === String(card.look === 'breathe')),
      JSON.stringify(ongoingCards))
    const [breathe, ring, shimmer] = ongoingCards
    check('the carried preview parents give the breathing dot its opacity cadence, the ring its rotation and the shimmer title its sweep with no visible marker',
      breathe?.markPaint?.animation === 'dsh-claude-status-breathe' && Number.parseFloat(breathe.markPaint.duration) === 1.2 &&
        breathe.markPaint.visibility === 'visible' && breathe.titlePaint?.animation === 'none' &&
        ring?.markPaint?.animation === 'dsh-claude-ongoing-spin' && Number.parseFloat(ring.markPaint.duration) === 0.85 &&
        Number.parseFloat(ring.markPaint.width) > Number.parseFloat(breathe.markPaint.width) && Number.parseFloat(ring.markPaint.border) > 0 &&
        ring.markPaint.visibility === 'visible' && ring.titlePaint?.animation === 'none' &&
        shimmer?.titlePaint?.animation === 'dsh-claude-title-shine' && Number.parseFloat(shimmer.titlePaint.duration) === 3 &&
        shimmer.markPaint?.visibility === 'hidden' && shimmer.markPaint.animation === 'none',
      JSON.stringify(ongoingCards))
    for (const look of looks) {
      const cards = ongoing.choices?.[look] || []
      check(`storing ${look} selects only that card and leaves every option's own preview independent`,
        cards.length === 3 && cards.every((card, index) => card.look === looks[index] &&
          card.active === (card.look === look) && card.pressed === String(card.look === look) &&
          card.titlePaint?.animation === ongoingCards[index]?.titlePaint?.animation &&
          card.markPaint?.animation === ongoingCards[index]?.markPaint?.animation &&
          card.markPaint?.visibility === ongoingCards[index]?.markPaint?.visibility),
        JSON.stringify(cards))
    }
    const stored = settings.ongoingStored || {}
    check('all three stored effects reach the native running row live, with the shimmer title and native marker mutually exclusive',
      stored.ring?.attribute === 'ring' && stored.ring.mark?.animation === ring?.markPaint?.animation &&
        stored.ring.mark?.visibility === 'visible' && stored.ring.title?.animation === 'none' &&
        stored.breathe?.attribute === 'breathe' && stored.breathe.mark?.animation === breathe?.markPaint?.animation &&
        stored.breathe.mark?.visibility === 'visible' && stored.breathe.title?.animation === 'none' &&
        stored.shimmer?.attribute === 'shimmer' && stored.shimmer.applicable === true &&
        stored.shimmer.mark?.visibility === 'hidden' && stored.shimmer.title?.animation === shimmer?.titlePaint?.animation,
      JSON.stringify(stored))
    const reduced = settings.ongoingReduced || {}
    check('reduced motion keeps all three previews static and restores the visible native marker for the stored shimmer choice',
      reduced.cards?.length === 3 && reduced.cards.every(card => card.titlePaint?.animation === 'none' &&
        card.markPaint?.animation === 'none' && card.markPaint.visibility === 'visible') &&
        reduced.running?.attribute === 'shimmer' && reduced.running.title?.animation === 'none' &&
        reduced.running.mark?.animation === 'none' && reduced.running.mark.visibility === 'visible',
      JSON.stringify(reduced))
    commonChecks(r)
  },
  switches(r) {
    basicChecks(r)
    const sw = r.switches || {}
    const keys = Object.keys(sw.start || {})
    const present = (marks, key) => !!marks && marks[key] > 0
    check('every switched feature is on by default', keys.length === 5 && keys.every((key) => present(sw.start, key)), JSON.stringify(sw.start))
    for (const step of sw.steps || []) {
      check(`switching ${step.key} off leaves none of its marks and keeps the others`,
        !present(step.off, step.key) && keys.filter((key) => key !== step.key).every((key) => present(step.off, key)),
        JSON.stringify(step.off))
      check(`switching ${step.key} back on brings it back, live`,
        keys.every((key) => present(step.on, key)), JSON.stringify(step.on))
    }
    check('all switches off leave no switched feature on the page',
      !!sw.allOff && keys.every((key) => !present(sw.allOff, key)), JSON.stringify(sw.allOff))
    check('all switches back on bring every feature back', !!sw.allOn && keys.every((key) => present(sw.allOn, key)), JSON.stringify(sw.allOn))
    const view = sw.view || {}
    const dateView = sw.dateView || {}
    check('the date view stays off until the bell is pressed, and the bell gives the reader\'s grouping back',
      dateView.start === 'workspace' && dateView.on === 'flat' && dateView.off === 'workspace',
      JSON.stringify(dateView))
    const archivedView = view.archived || {}
    const allView = view.all || {}
    const activeView = view.active || {}
    check('the 已归档 view drives the host\'s own view: archived rows alone in one flat list, and the row checked',
      archivedView.snapshot?.archivedFilter === 'only' && archivedView.snapshot?.groupBy === 'flat' &&
        archivedView.checked === 'true',
      JSON.stringify(archivedView))
    check('the 全部 view asks the host to keep archived rows among the others, with the grouping that stood before the visit, and stands checked',
      allView.snapshot?.archivedFilter === 'show' && allView.snapshot?.groupBy === 'flat' &&
        allView.checked === 'true',
      JSON.stringify(allView))
    check('the 工作区 view puts the filter back with the date view\'s own flat list standing before the visit, and stands checked again',
      activeView.snapshot?.archivedFilter === 'default' && activeView.snapshot?.groupBy === 'flat' &&
        activeView.checked === 'true',
      JSON.stringify(activeView))
    const flatView = sw.flat || {}
    check('a 单列表 pick in the host\'s own view menu stands, and 已归档 brings it back instead of dropping it',
      flatView.picked?.snapshot?.groupBy === 'flat' && flatView.archived?.snapshot?.groupBy === 'flat' &&
        flatView.active?.snapshot?.groupBy === 'flat',
      JSON.stringify(flatView))
    const reinstall = sw.reinstall || {}
    check('a store left on 已归档 comes back on that view when the feature installs again',
      reinstall.snapshot?.archivedFilter === 'only' && reinstall.snapshot?.groupBy === 'flat' &&
        reinstall.checked === 'true',
      JSON.stringify(reinstall))
    const rail = sw.rail || {}
    check('the host dropping the section heading takes the workspace control off the page with it, leaving the host\'s own tree where it stands',
      !!rail.wide && rail.wide.menu > 0 && rail.wide.rows > 0 && !!rail.collapsed &&
        rail.collapsed.menu === 0 && rail.collapsed.rows === rail.wide.rows,
      JSON.stringify(rail))
    check('the heading coming back seats the control in the section again',
      !!rail.back && rail.back.menu > 0 && rail.back.rows === rail.wide.rows, JSON.stringify(rail.back))
    commonChecks(r)
  },
  'switches-off'(r) {
    basicChecks(r)
    const sw = r.switches || {}
    const keys = Object.keys(sw.start || {})
    check('a feature switched off before the page loads never installs',
      keys.length === 5 && keys.every((key) => sw.start[key] === 0), JSON.stringify(sw.start))
    check('switching them on installs every one, live',
      !!sw.allOn && keys.every((key) => sw.allOn[key] > 0), JSON.stringify(sw.allOn))
    commonChecks(r)
  },
}
