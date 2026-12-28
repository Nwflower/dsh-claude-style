import path from 'node:path'
import { HOST, check } from '../lane.mjs'
import { retryPastLateOverlay } from '../dsh-web.mjs'
import { sanitizePage } from '../../../scripts/shared/privacy.mjs'
import { loadModule } from '../../../scripts/shared/ts-module.mjs'
import actionCopy from '../../client/src/features/message-actions/message-actions.copy.json' with { type: 'json' }

/** The sheet dsh-rewind's browser half mounts while it runs, tagged with its package name (D111). */
const { REWIND_PEER_SHEET_SELECTOR } = loadModule('packages/contracts/src/dom.ts')
const { REWIND_PEER_PACKAGE } = loadModule('packages/contracts/src/session-rewind.ts')

/** How many of each message action the page carries, counted by the label the copy table gives it. */
function countActions(page) {
  const count = (key) => page.getByRole('button', { name: new RegExp(`^(${actionCopy[key].zh}|${actionCopy[key].en})$`) }).count()
  return Promise.all(['retract', 'edit', 'rerun', 'delete', 'history'].map(count))
    .then(([retract, edit, rerun, remove, history]) => ({ retract, edit, rerun, delete: remove, history }))
}

/** The visible host Tooltip, read off the page: its words and the look the host gives it. */
function readTooltip(page) {
  return page.evaluate(() => {
    const shown = [...document.querySelectorAll('[role="tooltip"]')].filter((tip) => tip.getBoundingClientRect().height > 0 && getComputedStyle(tip).opacity === '1')
    const tip = shown[shown.length - 1]
    if (tip === undefined) return null
    const style = getComputedStyle(tip)
    return { text: (tip.textContent ?? '').trim(), background: style.backgroundColor, color: style.color, radius: style.borderRadius, size: style.fontSize }
  })
}

/** Hover one control and read the Tooltip it raises, once the page has painted it. */
async function hoverTooltip(page, locator) {
  await locator.hover()
  await page.waitForFunction(() => [...document.querySelectorAll('[role="tooltip"]')].some((tip) => tip.getBoundingClientRect().height > 0 && getComputedStyle(tip).opacity === '1'), { timeout: 6000 }).catch(() => {})
  return readTooltip(page)
}


function messageActionsScenario({ check }) {
  return {
    script: 'greeting',
    prompt: 'hello there',
    patch: [
      '- id: ui-skin-claude-style',
      '  config:',
      '    messageActions: true',
    ],
    async beforeSend(context) {
      const { page, notes } = context
      const value = page.locator('.dsh-claude-home-stat-value').first()
      await value.waitFor({ timeout: 20000 }).catch(() => {})
      if (await value.count() === 0) {
        notes.homeTip = null
        return
      }
      notes.homeTitle = await value.getAttribute('title')
      notes.homeText = (await value.textContent() ?? '').trim()
      notes.homeTip = await retryPastLateOverlay(page, () => hoverTooltip(page, value))
      await page.mouse.move(5, 5)
    },
    async assert({ page, session, notes, out }) {
      const ROW = '[data-chat-flow-kind="user"]'
      const LINE = `${ROW} [data-clock]`
      const EDITOR = `${ROW} textarea`
      // 宿主那一行里三个按钮按顺序排：时间之后是复制，然后是皮肤的两个。
      const buttons = page.locator(`${LINE} button`)
      const copyButton = buttons.nth(0)
      const retractButton = buttons.nth(1)
      const editButton = buttons.nth(2)
      await buttons.nth(2).waitFor({ timeout: 20000 })
      const read = () => page.evaluate((row) => {
        const line = document.querySelector(row)
        const clock = line?.querySelector('[data-clock]') ?? null
        const bubble = line?.querySelector('[data-message-bubble]') ?? null
        return {
          buttons: clock === null ? 0 : clock.querySelectorAll('button').length,
          opacity: clock === null ? null : getComputedStyle(clock).opacity,
          sessionId: document.querySelector('[data-conversation-session]')?.getAttribute('data-conversation-session') ?? null,
          draft: (document.querySelector('[data-composer-input]')?.innerText ?? '').trim(),
          bubbleText: (bubble?.textContent ?? '').trim(),
          bubbleShown: bubble === null ? false : getComputedStyle(bubble).display !== 'none',
        }
      }, ROW)
      const resting = await read()
      const answerButtons = {
        rerun: await page.getByRole('button', { name: /^(重跑这一轮|Run this turn again)$/ }).count(),
        delete: await page.getByRole('button', { name: /^(删除此轮|Delete this turn)$/ }).count(),
      }
      const answerState = await page.locator(HOST.answerRow).evaluateAll((rows) => rows.map((row) => ({
        turn: row.getAttribute('data-chat-turn'),
        key: row.getAttribute('data-chat-node-key'),
        parentKey: row.parentElement?.getAttribute('data-chat-node-key'),
        actions: row.querySelectorAll('[data-clock] button').length,
        parentActions: row.parentElement?.querySelectorAll('[data-clock] button').length,
      })))
      const clockState = await page.locator('[data-clock]').evaluateAll((rows) => rows.map((row) => ({
        turn: row.getAttribute('data-chat-turn'),
        key: row.getAttribute('data-chat-node-key'),
        closestKind: row.closest('[data-chat-flow-kind]')?.getAttribute('data-chat-flow-kind'),
        closestTurn: row.closest('[data-chat-turn]')?.getAttribute('data-chat-turn'),
        closestKey: row.closest('[data-chat-node-key]')?.getAttribute('data-chat-node-key'),
      })))
      await page.hover(HOST.answerRow)
      await sanitizePage((expression) => page.evaluate(expression))
      await page.screenshot({ path: path.join(out, 'message-actions.png') })
      await page.hover(ROW)
      await page.waitForFunction((row) => {
        const clock = document.querySelector(row)?.querySelector('[data-clock]')
        return clock !== null && clock !== undefined && getComputedStyle(clock).opacity === '1'
      }, ROW, { timeout: 5000 }).catch(() => {})
      const hovered = await read()
      const ourTip = await hoverTooltip(page, retractButton)
      const retractLabel = await retractButton.getAttribute('aria-label')
      await page.mouse.move(5, 5)
      await page.waitForTimeout(400)
      const hostTip = await hoverTooltip(page, copyButton)
      await editButton.click()
      await page.waitForSelector(EDITOR, { timeout: 5000 })
      const edited = await page.inputValue(EDITOR)
      const whileEditing = await read()
      await page.keyboard.press('Escape')
      await page.waitForSelector(EDITOR, { state: 'detached', timeout: 5000 }).catch(() => {})
      const cancelled = await read()
      await page.hover(ROW)
      await retractButton.click()
      await page.getByRole('button', { name: /^(确认回退|Confirm rewind)$/ }).waitFor({ timeout: 20000 })
      for (const theme of ['light', 'dark']) {
        await page.evaluate(value => document.body.toggleAttribute('data-ds-dark-theme', value === 'dark'), theme)
        await page.evaluate(async () => {
          const panel = document.querySelector('.dsh-claude-rewind-modal')
          let previous = ''
          let stable = 0
          for (let frame = 0; frame < 90; frame += 1) {
            const current = getComputedStyle(document.body).backgroundColor + '|' + (panel === null ? '' : getComputedStyle(panel).backgroundColor + getComputedStyle(panel).opacity)
            stable = current === previous ? stable + 1 : 0
            if (stable >= 3) return
            previous = current
            await new Promise(requestAnimationFrame)
          }
          throw new Error('the rewind dialog did not settle visually')
        })
        await sanitizePage((expression) => page.evaluate(expression))
        await page.screenshot({ path: path.join(out, `rewind-confirm-${theme}.png`) })
      }
      await page.getByRole('button', { name: /^(确认回退|Confirm rewind)$/ }).click()
      await page.waitForFunction((before) => document.querySelector('[data-conversation-session]')?.getAttribute('data-conversation-session') !== before, resting.sessionId, { timeout: 30000 }).catch(() => {})
      await page.waitForFunction(() => (document.querySelector('[data-composer-input]')?.innerText ?? '').trim() === 'hello there', { timeout: 30000 }).catch(() => {})
      const rewound = await read()
      await page.waitForFunction((before) => {
        const row = document.querySelector(`[data-row-key="session:${CSS.escape(before)}"]`)
        return row === null || getComputedStyle(row).display === 'none'
      }, resting.sessionId, { timeout: 10000 }).catch(() => {})
      const sourceRowHidden = await page.evaluate((before) => {
        const row = document.querySelector(`[data-row-key="session:${CSS.escape(before)}"]`)
        return row === null || getComputedStyle(row).display === 'none'
      }, resting.sessionId)
      // 分岔的收尾行先挂上页面，宿主把 forked 结束发布进 timeline 后它才隐去：
      // 等这个落定的状态，再读时间线，不在发布途中取值（云端的一帧慢得多）。
      await page.waitForFunction(() => {
        const inherited = document.querySelectorAll('[data-chat-flow-kind="inherited-history"]')
        if (inherited.length === 0) return false
        const visible = selector => [...document.querySelectorAll(selector)].filter(row => getComputedStyle(row).display !== 'none').length
        return visible('[data-chat-flow-kind="inherited-history"]') === 0 && visible('[data-chat-flow-kind="turn-tail"]') === 0
      }, null, { timeout: 15000 }).catch(() => {})
      const artifactState = await page.evaluate(async ({ before, after }) => {
        const response = await fetch('/dsh-claude-style/session-revisions')
        const answer = await response.json()
        const conversation = Array.isArray(answer.value) ? answer.value.find(item => item.activeSessionId === after) : undefined
        const source = conversation?.revisions.find(revision => revision.sessionId === before)
        const active = conversation?.revisions.find(revision => revision.sessionId === after)
        const visible = selector => [...document.querySelectorAll(selector)].filter(row => getComputedStyle(row).display !== 'none').length
        return {
          inheritedVisible: visible('[data-chat-flow-kind="inherited-history"]'),
          tailVisible: visible('[data-chat-flow-kind="turn-tail"]'),
          sourceArchived: source?.archived,
          activeArchived: active?.archived,
          revisionStatus: response.status,
          revisionAnswer: answer,
        }
      }, { before: resting.sessionId, after: rewound.sessionId })
      await sanitizePage((expression) => page.evaluate(expression))
      await page.screenshot({ path: path.join(out, 'rewound-timeline-dark.png') })
      // 放回输入框的原文再发一次，再点编辑改过之后按 Enter：改过的文字在原位置直接发出。
      await page.evaluate((selector) => document.querySelector(selector)?.focus(), '[data-composer-input]')
      await page.keyboard.press('Enter')
      // 分岔出来的会话自己带着一个合成的收尾行，所以这里等的是新消息那一轮的收尾
      // （下一轮），而不是「有收尾行就算结束」。
      await page.waitForSelector('[data-chat-turn="2"][data-chat-flow-kind="turn-tail"]', { timeout: 90000 })
      await page.hover(ROW)
      await editButton.click()
      await page.waitForSelector(EDITOR, { timeout: 5000 })
      // 文字清空时没有可发的消息：保存按钮先站起来。
      await page.fill(EDITOR, '')
      const emptySaveOff = await page.isDisabled(`${EDITOR} ~ div > button:last-child`)
      await page.fill(EDITOR, 'hello there, edited')
      await page.keyboard.press('Enter')
      await page.getByRole('button', { name: /^(确认回退|Confirm rewind)$/ }).click()
      await page.waitForFunction((before) => document.querySelector('[data-conversation-session]')?.getAttribute('data-conversation-session') !== before, rewound.sessionId, { timeout: 30000 }).catch(() => {})
      await page.waitForFunction(() => {
        const bubble = document.querySelector('[data-chat-flow-kind="user"] [data-message-bubble]')
        return (bubble?.textContent ?? '').trim() === 'hello there, edited'
      }, { timeout: 30000 }).catch(() => {})
      await page.waitForFunction(() => (document.querySelector('[data-composer-input]')?.innerText ?? '').trim() === '', { timeout: 10000 }).catch(() => {})
      const committed = await read()
      // dsh-rewind arriving mid-session mounts its tagged sheet: the four write actions leave the
      // rows while revision history stays, an open confirmation closes as cancelled, and the
      // actions come back once the sheet goes (D111).
      const confirmRewindButton = page.getByRole('button', { name: new RegExp(`^(${actionCopy.confirmRewind.zh}|${actionCopy.confirmRewind.en})$`) })
      // The edited message is still being answered until its answer row carries the rerun action:
      // a press on a running turn only raises the "still running" note.
      let settled = await countActions(page)
      for (const until = Date.now() + 60000; settled.rerun === 0 && Date.now() < until; settled = await countActions(page)) await page.waitForTimeout(200)
      await page.hover(ROW)
      await retractButton.click()
      await confirmRewindButton.waitFor({ timeout: 20000 })
      const peerMounted = await page.evaluate(({ owner, selector }) => {
        const sheet = document.createElement('style')
        sheet.setAttribute('data-plugin', owner)
        document.head.append(sheet)
        return document.head.querySelector(selector) === sheet
      }, { owner: REWIND_PEER_PACKAGE, selector: REWIND_PEER_SHEET_SELECTOR })
      const writeActions = (counts) => counts.retract + counts.edit + counts.rerun + counts.delete
      let withPeer = await countActions(page)
      for (const until = Date.now() + 10000; writeActions(withPeer) > 0 && Date.now() < until; withPeer = await countActions(page)) await page.waitForTimeout(100)
      await confirmRewindButton.waitFor({ state: 'detached', timeout: 5000 }).catch(() => {})
      const confirmationLeft = await confirmRewindButton.count()
      const sessionWithPeer = (await read()).sessionId
      await page.evaluate((selector) => { document.head.querySelector(selector)?.remove() }, REWIND_PEER_SHEET_SELECTOR)
      let peerGone = await countActions(page)
      for (const until = Date.now() + 10000; (peerGone.retract === 0 || peerGone.edit === 0) && Date.now() < until; peerGone = await countActions(page)) await page.waitForTimeout(100)
      // The dismissed confirmation ended its action, so the next press opens the editor again.
      await page.hover(ROW)
      await editButton.click()
      const editorAfterPeer = await page.waitForSelector(EDITOR, { timeout: 5000 }).then(() => true, () => false)
      await page.keyboard.press('Escape')
      await page.waitForSelector(EDITOR, { state: 'detached', timeout: 5000 }).catch(() => {})
      await page.getByRole('button', { name: /^(查看版本历史|View revision history)$/ }).click()
      await page.getByRole('dialog', { name: /^(版本历史|Revision history)$/ }).waitFor({ timeout: 10000 })
      const historyCount = await page.locator('.dsh-claude-history-item').count()
      await page.getByRole('button', { name: /^(取消归档并打开|Unarchive and open)$/ }).last().click()
      await page.waitForFunction(before => document.querySelector('[data-conversation-session]')?.getAttribute('data-conversation-session') === before, resting.sessionId, { timeout: 15000 }).catch(() => {})
      const openedOriginal = (await read()).sessionId === resting.sessionId
      await page.waitForFunction(before => {
        const row = document.querySelector(`[data-row-key="session:${CSS.escape(before)}"]`)
        return row !== null && getComputedStyle(row).display !== 'none'
      }, resting.sessionId, { timeout: 10000 }).catch(() => {})
      const openedState = await page.evaluate(async (before) => {
        const response = await fetch('/dsh-claude-style/session-revisions')
        const answer = await response.json()
        const conversation = Array.isArray(answer.value) ? answer.value.find(item => item.revisions.some(revision => revision.sessionId === before)) : undefined
        const revision = conversation?.revisions.find(row => row.sessionId === before)
        const row = document.querySelector(`[data-row-key="session:${CSS.escape(before)}"]`)
        return {
          activeSessionId: conversation?.activeSessionId,
          archived: revision?.archived,
          rowVisible: row !== null && getComputedStyle(row).display !== 'none',
        }
      }, resting.sessionId)
      return [
        check('回答行提供重跑与删除此轮', answerButtons.rerun === 1 && answerButtons.delete === 1, `${JSON.stringify(answerButtons)} rows=${JSON.stringify(answerState)} clocks=${JSON.stringify(clockState)}`),
        check('控件行末尾长出撤回与编辑两个按钮', resting.buttons === 3, `${resting.buttons} 个按钮（宿主的时间与复制之外）`),
        check('控件行在指针离开时隐去、落上去显现', resting.opacity === '0' && hovered.opacity === '1', `resting=${resting.opacity} hovered=${hovered.opacity}`),
        check('撤回按钮的提示是宿主那份 Tooltip', ourTip !== null && ourTip.text === retractLabel && hostTip !== null && ourTip.background === hostTip.background && ourTip.color === hostTip.color && ourTip.radius === hostTip.radius && ourTip.size === hostTip.size, `ours=${JSON.stringify(ourTip)} host=${JSON.stringify(hostTip)}`),
        check('首页统计数值的提示也是宿主那份 Tooltip', notes.homeTip !== null && notes.homeTitle === null && notes.homeTip.text === notes.homeText && hostTip !== null && notes.homeTip.background === hostTip.background && notes.homeTip.radius === hostTip.radius, `title=${notes.homeTitle} home=${JSON.stringify(notes.homeTip)} host=${JSON.stringify(hostTip)}`),
        check('编辑框打开时带着那条消息的原文', edited.trim() === 'hello there', edited.slice(0, 80)),
        check('编辑期间原来的气泡让位', whileEditing.bubbleShown === false, `bubbleShown=${whileEditing.bubbleShown}`),
        check('编辑框按 Esc 收起，气泡回来', cancelled.bubbleShown === true && cancelled.bubbleText.includes('hello there'), `bubbleShown=${cancelled.bubbleShown} bubble=${cancelled.bubbleText.slice(0, 60)}`),
        check('撤回后打开同一逻辑对话的活动版本', rewound.sessionId !== resting.sessionId && rewound.sessionId !== null && sourceRowHidden, `before=${resting.sessionId} after=${rewound.sessionId} sourceHidden=${sourceRowHidden}`),
        check('继承分隔行与 fork 收尾行不再出现在时间线', artifactState.inheritedVisible === 0 && artifactState.tailVisible === 0, JSON.stringify(artifactState)),
        check('原版本进入归档而活动版本保持未归档', artifactState.sourceArchived === true && artifactState.activeArchived === false, JSON.stringify(artifactState)),
        check('原文回到活动版本的输入框', rewound.draft === 'hello there', rewound.draft.slice(0, 80)),
        check('文字清空时保存按钮不可按', emptySaveOff === true, `disabled=${emptySaveOff}`),
        check('编辑保存后改过的文字在原历史位置直接发出', committed.sessionId !== rewound.sessionId && committed.bubbleText === 'hello there, edited' && committed.draft === '', `session=${committed.sessionId} draft=${committed.draft.slice(0, 40)} bubble=${committed.bubbleText.slice(0, 60)}`),
        check('dsh-rewind 在页面上时撤回、编辑、重跑与删除让出，版本历史保留', peerMounted && writeActions(withPeer) === 0 && withPeer.history > 0, `mounted=${peerMounted} ${JSON.stringify(withPeer)}`),
        check('dsh-rewind 到来时打开着的确认窗口按取消收起', confirmationLeft === 0 && sessionWithPeer === committed.sessionId, `left=${confirmationLeft} session=${sessionWithPeer} expected=${committed.sessionId}`),
        check('dsh-rewind 离开后撤回与编辑回到控件行，编辑照常打开', peerGone.retract > 0 && peerGone.edit > 0 && peerGone.history > 0 && editorAfterPeer, `${JSON.stringify(peerGone)} editor=${editorAfterPeer}`),
        check('版本历史保留原会话、撤回版本与编辑版本', historyCount === 3, `revisions=${historyCount}`),
        check('历史弹窗可以取消归档并打开最初会话', openedOriginal, `session=${(await read()).sessionId} expected=${resting.sessionId}`),
        check('打开旧版本后它成为活动版本并回到侧边栏', openedState.activeSessionId === resting.sessionId && openedState.archived === false && openedState.rowVisible, JSON.stringify(openedState)),
        check('控制台没有异常', session.problems.length === 0, session.problems.slice(0, 3).join(' | ')),
      ]
    },
  }
}

export { messageActionsScenario }
