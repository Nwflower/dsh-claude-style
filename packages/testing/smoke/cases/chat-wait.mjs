import { BAND_ANIMATION, basicChecks, check } from './_shared.mjs'

/**
 * The waiting line (packages/client/src/features/chat-wait/): the running row's
 * line beside the host's words, the loader's six activity-selected compositor states,
 * the wording states and swaps, the overtime badge and the margin it waits out,
 * the row's pin and its ownership hand-overs.
 */
export default {
  'chat-wait'(r) {
    basicChecks(r)
    const wait = r.wait || {}
    const working = wait.working || {}
    check('the running row takes the skin\'s line beside the host\'s words, which step aside',
      working.marked === true && working.besideWords === true && working.wordsShown === false, JSON.stringify(working))
    const loader = working.loader || {}
    const STATES = ['default', 'search', 'write', 'read', 'code', 'think']
    const STATE_DOTS = { default: 3, search: 3, write: 3, read: 3, code: 4, think: 3 }
    const numeric = (text) => (String(text).match(/-?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/g) || []).map(Number)
    const finitePose = (pose) => {
      const translate = numeric(pose.translate)
      const scale = numeric(pose.scale)
      return translate.length === 2 && (scale.length === 1 || scale.length === 2) &&
        [...translate, ...scale, pose.opacity].every(Number.isFinite)
    }
    const poses = loader.poses || []
    const visiblePoses = poses.filter((pose) => pose.opacity > 0.5)
    check('加载点由四个合成圆点组成：当前活动状态对应三或四个可见圆点、几何有效、颜色取品牌主色，Web Animations 只在可见圆点上运行',
      loader.shown === true && STATES.includes(loader.state) && loader.dots === STATE_DOTS[loader.state] &&
        poses.length === 4 && visiblePoses.length === loader.dots && poses.every(finitePose) &&
        visiblePoses.every((pose) => numeric(pose.scale).every((one) => one > 0.2)) && loader.fill === 'rgb(217, 119, 87)' &&
        loader.shadow === 'none' && loader.animations === loader.dots &&
        loader.width === 20 && loader.height === 20 && working.whaleShown === false,
      JSON.stringify({ loader, whaleShown: working.whaleShown }))
    // 语义选择：宿主快照依次进入思考、读取、搜索、写回答、编辑代码和未知工具，
    // 探针记录每次从旧状态到目标状态循环的每帧状态与阶段，核对实际活动驱动了整个切换。
    const semantic = wait.semantic || []
    const semanticTargets = ['think', 'read', 'search', 'write', 'code', 'default']
    const semanticValid = semantic.length === semanticTargets.length && semantic.every((entry, index) => {
      const finalLoader = entry.loader || {}
      return entry.expected === semanticTargets[index] && entry.states[entry.states.length - 1] === entry.expected &&
        entry.expected === finalLoader.state && finalLoader.dots === STATE_DOTS[entry.expected] &&
        finalLoader.animations === finalLoader.dots && finalLoader.running === finalLoader.animations &&
        finalLoader.poses.every(finitePose)
    })
    check('加载点按真实活动选择状态：思考、读取、搜索、写回答、编辑代码和未知工具依次驱动对应姿态',
      semanticValid,
      JSON.stringify(semantic.map((entry) => ({ expected: entry.expected, states: entry.states, loader: entry.loader }))))
    const phaseOrder = semantic.map((entry) => {
      const phases = entry.phases || []
      const outAt = phases.indexOf('out')
      const inAt = phases.indexOf('in', outAt + 1)
      const loopAt = phases.indexOf('loop', inAt + 1)
      return outAt >= 0 && inAt > outAt && loopAt > inAt
    })
    check('每次语义切换都经过 out → in → loop：旧状态收向中心，in 开始时换状态，再从中心展开并回到循环',
      semantic.length === semanticTargets.length && phaseOrder.every(Boolean) &&
        semantic.every((entry) => entry.states.length >= 2),
      JSON.stringify(semantic.map((entry) => ({ expected: entry.expected, states: entry.states, phases: entry.phases }))))
    check('the DeepSeek brand keeps the host\'s whale tail, stands the skin\'s dots down and waits on the host\'s own word',
      wait.deepseek?.loader?.shown === false && wait.deepseek?.whaleShown === true && wait.deepseek?.word === 'Deep diving',
      JSON.stringify(wait.deepseek))
    check('the Claude brand takes the dots back and waits on the skin\'s own word',
      wait.claudeAgain?.loader?.shown === true && wait.claudeAgain?.whaleShown === false && wait.claudeAgain?.word === 'Thinking…',
      JSON.stringify(wait.claudeAgain))
    check('only the host words are marked and a third-party line stays visible before or after the waiting line mounts',
      working.wordsMarked === true && working.foreignShown === true && wait.foreignAfter?.foreignShown === true,
      JSON.stringify({ working, after: wait.foreignAfter }))
    check('the line says what the turn is doing, sweeping, with the turn\'s clock in the host\'s units',
      working.word === 'Thinking…' && working.sweep === BAND_ANIMATION && working.statusMotion === 'sweep' && /^1m [5-9]s$/.test(working.clock || ''),
      JSON.stringify(working))
    check('the band rides the copy holding the words, never the label (a first write and a reduced-motion one alike)',
      working.sweepOnLabel === false && wait.reduced?.sweepOnLabel === false,
      JSON.stringify({ working: working.sweepOnLabel, reduced: wait.reduced?.sweepOnLabel }))
    check('the Motion tab\'s other paint takes the line\'s words over: the copy runs the wash and its two loops, and the band returns when it is picked again',
      wait.wash?.statusMotion === 'wash' && wait.wash?.sweep === 'dsh-claude-wash-hue, dsh-claude-wash-drift' &&
        wait.sweepAgain?.statusMotion === 'sweep' && wait.sweepAgain?.sweep === BAND_ANIMATION,
      JSON.stringify({ wash: wait.wash, sweepAgain: wait.sweepAgain }))
    check('a model at work shows no overtime badge', working.badge === null, JSON.stringify(working))
    const silent = wait.silent || []
    const blurOf = (frame) => Number((/blur\(([\d.]+)px\)/.exec(frame.filter || '') || [])[1] || 0)
    const leaving = silent.filter((frame) => frame.phase === 'exit')
    const last = silent[silent.length - 1] || {}
    check('the old wording leaves upward with a blur: the leave pose is set, its opacity falls and its glyphs blur',
      leaving.length > 2 && leaving.every((frame) => frame.displayed === 'Running tools…') &&
        Number(leaving[0].opacity) > 0.5 && Number(leaving[leaving.length - 1].opacity) < 0.1 &&
        leaving.some((frame) => blurOf(frame) > 0.5),
      JSON.stringify({ frames: silent.length, leaving: leaving.map((frame) => [frame.opacity, frame.filter]) }))
    // Every frame holding both copies is a frame the leaving one is still in the
    // box for: while it fades it is the copy the reading is taken off, so a swap
    // that only starts the arriving copy once the leaving one has gone shows the
    // leave's own frames alone and never both at a readable opacity.
    const overlap = silent.filter((frame) => frame.copies > 1)
    check('the two halves overlap: both copies stand in the box across the leaving one\'s whole fade, and the band keeps sweeping throughout',
      overlap.length > 2 && overlap.some((frame) => Number(frame.opacity) > 0.3) && overlap.some((frame) => Number(frame.opacity) < 0.3) &&
        silent.every((frame) => frame.sweep === BAND_ANIMATION),
      JSON.stringify({ overlapping: overlap.length, opacities: overlap.map((frame) => frame.opacity), sweepOff: silent.filter((frame) => frame.sweep !== BAND_ANIMATION).length }))
    const enter = wait.enterFrames || []
    check('the wording arriving rises from below through a blur, its opacity climbing to rest',
      enter.some((frame) => frame.opacity > 0.05 && frame.opacity < 0.95) && enter[0].opacity < 0.5 && blurOf(enter[0]) > 0.5 &&
        Number(enter[enter.length - 1].opacity) > 0.9 && blurOf(enter[enter.length - 1]) < 0.5 &&
        enter.every((frame, at) => at === 0 || frame.opacity >= enter[at - 1].opacity - 0.01),
      JSON.stringify(enter))
    const boxes = silent.map((frame) => frame.box)
    // The wording this swap reaches is the shorter of the two, so the box comes
    // down where the other swap of this case went up: what is asserted is the
    // one move and the direction it holds, not the sign of it.
    const travelled = boxes[boxes.length - 1].width - boxes[0].width
    const toward = travelled < 0 ? -1 : 1
    // A sizer's subpixel measurement can move the box by a fraction of a pixel
    // before the real travel; a loaded machine leaves up to a fifth of one. That
    // is not a direction change, and it is below what a reader can see; the
    // total displacement and every visible step still go the wording's way.
    const MEASURE_EPSILON_PX = 0.25
    check('the box the swap runs in never reads as empty, holds its height, and moves the clock only where the words themselves changed',
      boxes.length > 4 &&
        boxes.every((box) => box.width > 0 && box.height === boxes[0].height) &&
        boxes.every((box, at) => at === 0 || (toward * (box.width - boxes[at - 1].width) >= -MEASURE_EPSILON_PX && toward * (box.clockLeft - boxes[at - 1].clockLeft) >= -MEASURE_EPSILON_PX)) &&
        boxes[boxes.length - 1].clockLeft - boxes[0].clockLeft === travelled,
      JSON.stringify({ first: boxes[0], last: boxes[boxes.length - 1], widths: boxes.map((box) => box.width), heights: boxes.map((box) => box.height), clockLefts: boxes.map((box) => box.clockLeft) }))
    // The width is travelled rather than written (shared/swapping-text.ts pins
    // the box and writes the width it heads for): on this 25 ms grid the clock's
    // displacement comes in many small steps, where a width written in one task
    // moves it the whole way inside one frame.
    const steps = boxes.map((box, at) => at === 0 ? 0 : toward * (box.width - boxes[at - 1].width)).filter((step) => step > 0)
    // A width written in one task moves the clock the whole way inside one
    // frame; a travelled one never covers the whole travel in one frame. A
    // stalled display can hand two samples a whole stretch of the travel at
    // once, so the ceiling is the travel itself rather than a share of it.
    check('the box travels to its new width over several frames, so the clock slides with it instead of jumping',
      Math.abs(travelled) > 4 && steps.length >= 3 && Math.max(...steps) < Math.abs(travelled),
      JSON.stringify({ steps: steps.length, largest: steps.length === 0 ? 0 : Math.max(...steps), travelled }))
    check('the new wording is the one left standing once the copy that left is taken down',
      silent[0].displayed === 'Running tools…' && silent[0].copies === 1 && silent[0].phase === null &&
        Number(last.opacity) === 1 && last.copies === 1 && last.word === 'Thinking…',
      JSON.stringify({ first: [silent[0].displayed, silent[0].copies, silent[0].phase], rest: [last.opacity, last.filter, last.copies, last.word] }))
    check('a wait nothing can be read from stands on the word the brand says while the model thinks, not a second word of its own',
      last.word === working.word, JSON.stringify({ silent: last.word, working: working.word }))
    check('a model silent past ten seconds shows the overtime badge', last.badge === 'No response yet', JSON.stringify(last))
    // The margin the badge waits out is the session's own: twice its average
    // time to first token, never under ten seconds (wait-state.ts). The probe
    // places each wait's start and lands whole statistics values on the session.
    const marginNoStats = wait.marginNoStats || {}
    const marginSlow = wait.marginSlowSession || {}
    const marginCleared = wait.marginStatsCleared || {}
    check('a session whose first token is slow keeps the badge down past ten seconds, and the floor returns when its statistics go',
      marginNoStats.badge === 'No response yet' && marginSlow.badge === null && marginCleared.badge === 'No response yet',
      JSON.stringify({ noStats: marginNoStats.badge, slow: marginSlow.badge, cleared: marginCleared.badge }))
    const marginUnder = wait.marginFastUnderFloor || {}
    const marginOver = wait.marginFastPastFloor || {}
    check('the floor holds under a fast session: six seconds of silence carries no badge, twelve does',
      marginUnder.badge === null && marginOver.badge === 'No response yet',
      JSON.stringify({ under: marginUnder.badge, over: marginOver.badge }))
    const marginHolds = wait.marginAverageHolds || {}
    const marginPassed = wait.marginTwiceAveragePassed || {}
    check('the margin is twice the average first-token time: an eight-second average holds at twelve seconds of silence and lets out at twenty',
      marginHolds.badge === null && marginPassed.badge === 'No response yet',
      JSON.stringify({ holds: marginHolds.badge, passed: marginPassed.badge }))
    const tools = wait.tools || {}
    check('a tool call in flight is named as such',
      tools.word === 'Running tools…' && tools.badge === null, JSON.stringify(tools))
    const fileCall = wait.fileCall || {}
    check('a call that has its arguments names the file it works on',
      fileCall.word === 'Reading app.js', JSON.stringify(fileCall))
    const arriving = wait.arriving || {}
    check('a call whose arguments are still arriving keeps the plain tool state',
      arriving.word === 'Running tools…', JSON.stringify(arriving))
    const phrase = wait.phrase || {}
    check('reasoning the line can take words from says the model\'s own clause',
      phrase.word === 'Checking the file is true' && phrase.copies === 1, JSON.stringify(phrase))
    const clauseHeld = wait.clauseHeld || {}
    check('从句在下一次意图到达之前一直站着，中间不退回等待词',
      clauseHeld.word === 'Checking the file is true', JSON.stringify(clauseHeld))
    const narrow = wait.narrow || {}
    check('a wording with no room is carried whole and clipped where the row ends, and the clock stays on the row',
      narrow.box?.clipped === true && narrow.box.labelRight <= narrow.box.lineRight + 1 &&
        narrow.box.clockLeft < narrow.box.rowRight && narrow.box.clockRight <= narrow.box.rowRight + 1 &&
        narrow.word === 'Checking whether the whole row model still reads the same arguments',
      JSON.stringify({ word: narrow.word, box: narrow.box }))
    const dotName = wait.dotName || {}
    check('the dot inside a file name does not end the sentence: the clause carries the whole name',
      dotName.word === 'Reading app.js now', JSON.stringify(dotName))
    const reduced = wait.reduced || {}
    check('with the animation choice set to Reduced the new wording is written at once, with no swap',
      reduced.word === 'Checking the row now' && reduced.phase === null && reduced.copies === 1 && reduced.displayed === 'Checking the row now',
      JSON.stringify(reduced))
    const reducedHeld = wait.reducedHeld || {}
    check('句子不带自己的从句时，站着的那句在该选择下也留在原处',
      reducedHeld.word === 'Checking the row now' && reducedHeld.copies === 1, JSON.stringify(reducedHeld))
    // Reduced presses every skin animation to a hundredth of a millisecond but
    // leaves its iteration count alone, so an animation left running strobes
    // instead of settling: the loader's dots have to be held, and the words'
    // own paint is already either left out under the choice or held by
    // shared/motion.css. Two readings a tenth of a second apart say so.
    const still = wait.reducedStill || {}
    const held = (reading) => reading !== null && reading !== undefined && reading.loader !== undefined &&
      (reading.sweep === 'none' || reading.sweepState === 'paused')
    const stillSame = (one, two) => one !== undefined && one !== null && two !== undefined && two !== null &&
      one.loader !== undefined && two.loader !== undefined &&
      STATES.includes(one.loader.state) && one.loader.state === two.loader.state &&
      one.loader.phase === 'loop' && two.loader.phase === 'loop' &&
      JSON.stringify(one.loader.poses) === JSON.stringify(two.loader.poses) &&
      one.loader.animations === 0 && two.loader.animations === 0 && held(one) && held(two)
    check('「减弱」时加载点停在当前活动所选状态的静态姿态、字上的画法也停住：相隔十分之一秒的两次读数一致',
      stillSame(still.first, still.second),
      JSON.stringify({ first: { loader: still.first?.loader, sweep: still.first?.sweep, sweepState: still.first?.sweepState }, second: { loader: still.second?.loader, sweep: still.second?.sweep, sweepState: still.second?.sweepState } }))
    check('words that settle shorter take the box down with them, so the clock sits right after them',
      reduced.box?.sizer?.text === reduced.word && reduced.box.width === reduced.box.sizer.width &&
        reduced.box.clockLeft - reduced.box.labelLeft - reduced.box.width <= 10,
      JSON.stringify({ word: reduced.word, box: reduced.box }))
    const off = wait.off || {}
    check('a holding row — the slot the host keeps after the turn stops — takes the line back, and a live row gets it again',
      wait.holding.line === false && wait.holding.marked === false &&
        wait.holdingReleased.line === true && wait.holdingReleased.marked === true,
      JSON.stringify({ holding: wait.holding, released: wait.holdingReleased }))
    check('switching the chat-area animations off takes the line down and gives the host\'s words back',
      off.line === false && off.marked === false && off.wordsShown === true && off.wordsMarked === false && off.foreignShown === true,
      JSON.stringify(off))
    // 钉住状态行的是聊天区跟随自己的规则：跟随关掉后宿主自己管位置，这一行留在
    // 文档里随内容走，再打开又钉回输入框上方。
    const pin = wait.pin || {}
    check('状态行的钉住随聊天区跟随的开关：跟随关掉后行留在文档里，再打开又钉回去',
      pin.on?.follow === true && pin.on?.pinned === true &&
        pin.off?.follow === false && pin.off?.pinned === false &&
        pin.back?.follow === true && pin.back?.pinned === true,
      JSON.stringify(pin))
    check('消息调序与可见性切换时，状态行跟随当前可见的最后一条内容',
      pin.reordered?.pinned === false && pin.hidden?.pinned === true, JSON.stringify(pin))
    check('后排入的用户消息或提问卡让状态行回到文档流，行下遮罩同时退场',
      pin.afterMessage?.pinned === false && pin.afterMessage?.mask === null &&
        pin.afterQuestion?.pinned === false && pin.afterQuestion?.mask === null,
      JSON.stringify(pin))
    // 钉住的行把脚下的画布一直铺到输入框顶，宿主在行下沿留出的那条缝里
    // 就不会露出滑动中的正文（chat-wait.css）。
    check('状态行钉住时行下的画布铺到输入框顶，跟随关掉后这块画布随之退场',
      pin.on?.mask?.position === 'absolute' && pin.on.mask.background === pin.on.mask.ink &&
        Number.parseFloat(pin.on.mask.height) >= 17 &&
        pin.off?.mask === null &&
        pin.back?.mask?.position === 'absolute' && pin.back.mask.background === pin.back.mask.ink,
      JSON.stringify(pin))
    const replaced = wait.replaced || {}
    check('replacing the host words transfers their hiding marker without hiding the third-party line',
      replaced.previousMarked === false && replaced.current?.wordsMarked === true && replaced.current?.wordsShown === false &&
        replaced.current?.foreignShown === true, JSON.stringify(replaced))
    check('a running row keeps its sticky bottom offset across data-holding handover until it leaves',
      wait.holdingPin?.before === '135px' && wait.holdingPin?.wordsShownImmediate === true &&
        wait.holdingPin?.immediate === '135px' && wait.holdingPin?.settled === '135px' &&
        wait.removed?.inlineStyleCount === 1,
      JSON.stringify({ holdingPin: wait.holdingPin, removed: wait.removed }))
    check('a running row leaving removes its host words marker', wait.removed?.wordsMarked === false, JSON.stringify(wait.removed))
    for (const name of ['takeover', 'editedReplacement', 'visibleReplacement', 'existingOwner']) {
      const owner = wait[name] || {}
      check(`a visible replacement owns the waiting words (${name}) without disabling the other chat animations`,
        owner.line === false && owner.marked === false && owner.wordsMarked === false &&
          owner.externalHiding === 'none' && owner.foreignShown === true && owner.follow === true,
        JSON.stringify(owner))
    }
    for (const name of ['emptyReplacement', 'hiddenReplacement', 'hostRestored', 'ownerRemoved']) {
      const owner = wait[name] || {}
      check(`the waiting line returns when the replacement stops owning the words (${name})`,
        owner.line === true && owner.marked === true && owner.wordsMarked === true, JSON.stringify(owner))
    }
  },
}
