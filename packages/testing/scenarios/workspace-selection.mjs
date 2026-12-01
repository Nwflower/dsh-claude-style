import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { COMPOSER_INPUT_SELECTOR, CONVERSATION_SESSION_ATTRIBUTE, MODEL_SLOT_SELECTOR, PERMISSION_SLOT_SELECTOR } from '@dsh-claude-style/contracts/dom'
import { check } from '../lane.mjs'

const DRAFT = 'Workspace selection draft'

async function createWorkspace({ page, home, url }, name) {
  const directory = fs.mkdtempSync(path.join(home, `${name}-`))
  const response = await page.request.post(new URL('/api/workspace/create', url).href, {
    headers: { origin: new URL(url).origin },
    data: { type: 'client-request', rpcId: randomUUID(), method: 'workspace/create', payload: { args: { request: { path: directory } } } },
  })
  const reply = await response.json()
  const workspace = reply.result?.value?.workspace
  if (!response.ok() || workspace === undefined) throw new Error(`Workspace creation failed: ${JSON.stringify(reply)}`)
  return workspace
}

async function holdCreation(page, workspaceId) {
  const reply = Promise.withResolvers()
  const release = Promise.withResolvers()
  const handled = Promise.withResolvers()
  let intercepted = false
  const matches = request => request.postDataJSON()?.payload?.args?.request?.workspaceId === workspaceId
  const endpoint = '**/api/session/create'
  const handle = async route => {
    if (!matches(route.request())) return route.fallback()
    intercepted = true
    try {
      const response = await route.fetch({ timeout: 15000 })
      reply.resolve(await response.json())
      await release.promise
      await route.fulfill({ response })
    } catch (error) {
      reply.reject(error)
      throw error
    } finally {
      handled.resolve()
    }
  }
  await page.route(endpoint, handle)
  return {
    async pick(select) {
      const deadline = AbortSignal.timeout(20000)
      const timeout = new Promise((_, reject) => {
        deadline.addEventListener('abort', () => reject(new Error('The workspace create reply was not intercepted')), { once: true })
      })
      const [response] = await Promise.all([Promise.race([reply.promise, timeout]), select()])
      return response
    },
    async deliver() {
      const delivered = page.waitForResponse(response => response.url().endsWith('/api/session/create') && matches(response.request()))
      release.resolve()
      await (await delivered).finished()
    },
    async stop() {
      release.resolve()
      if (intercepted) await handled.promise
      await page.unroute(endpoint, handle)
    },
  }
}

async function press(page, button) {
  const box = await button.boundingBox()
  if (box === null) throw new Error('The trigger has no hitbox')
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
}

function workspaceSelectionScenario() {
  return {
    script: 'greeting',
    prompt: 'hello there',
    trace: false,
    patch: ['- id: ui-skin-claude-style', '  config:', '    brand: deepseek', '    autoPopover: account', '    modelPicker: false'],
    async beforeSend(context) {
      const { page, notes } = context
      const canceled = await createWorkspace(context, 'workspace-canceled')
      const rejected = await createWorkspace(context, 'workspace-retry')
      const target = await createWorkspace(context, 'workspace-target')
      const chip = page.getByRole('button', { name: '选择工作区', exact: true }).first()
      const model = page.locator(`${MODEL_SLOT_SELECTOR} button[aria-haspopup="menu"]`).filter({ visible: true }).first()
      const permission = page.locator(`${PERMISSION_SLOT_SELECTOR} button`).filter({ visible: true }).first()
      const editor = page.locator(COMPOSER_INPUT_SELECTOR).first()
      const currentSession = () => editor.evaluate((input, attribute) => input.closest(`[${attribute}]`)?.getAttribute(attribute), CONVERSATION_SESSION_ATTRIBUTE)
      const label = async () => (await chip.innerText()).trim()
      const pick = async workspace => {
        await chip.click()
        await page.getByRole('menuitem', { name: workspace.title, exact: true }).click()
      }
      const canFocus = button => button.evaluate(element => {
        element.focus()
        return element === document.activeElement
      })
      const testModel = async () => {
        await press(page, model)
        const open = await model.getAttribute('aria-expanded') === 'true'
        if (open) await page.keyboard.press('Escape')
        return open
      }
      const waitForLabel = title => chip.filter({ hasText: title }).waitFor()
      const waitForBinding = sessionId => page.locator(`[${CONVERSATION_SESSION_ATTRIBUTE}="${sessionId}"]`).waitFor()

      await editor.fill(DRAFT)
      const origin = await currentSession()
      const originTitle = await label()
      const canceledCreation = await holdCreation(page, canceled.workspaceId)
      try {
        const { result } = await canceledCreation.pick(() => pick(canceled))
        await page.getByRole('button', { name: '新建会话', exact: true }).first().click()
        const restored = await chip.getByText(originTitle, { exact: true }).filter({ visible: true }).waitFor({ timeout: 5000 })
          .then(() => testModel(), () => false)
        await canceledCreation.deliver()
        await page.evaluate(() => new Promise(resolve => requestAnimationFrame(resolve)))
        const modelReopened = await testModel()
        notes.workspaceSelection = [
          check('侧栏取消切换后立即恢复当前工作区和模型菜单', result?.ok === true && restored && modelReopened && await currentSession() === origin && await label() === originTitle, `beforeReply=${restored} afterReply=${modelReopened}`),
        ]
      } finally {
        await canceledCreation.stop()
      }

      const parked = `${rejected.path}.directory`
      fs.renameSync(rejected.path, parked)
      fs.writeFileSync(rejected.path, 'The registered workspace is temporarily unavailable.\n')
      const refused = await holdCreation(page, rejected.workspaceId)
      try {
        const { result } = await refused.pick(() => pick(rejected))
        const during = await currentSession()
        const modelOpen = await testModel()
        const permissionFocused = await canFocus(permission)
        const editorFocused = await canFocus(editor)
        await refused.deliver()
        await waitForLabel(originTitle)
        const modelReopened = await testModel()
        notes.workspaceSelection.push(
          check('宿主真实拒绝创建，等待响应时仍在原会话', result?.ok === false && typeof origin === 'string' && during === origin, ''),
          check('绑定前原生模型按钮无法打开菜单', modelOpen === false, `menuOpen=${modelOpen}`),
          check('绑定前权限按钮和输入框无法获得焦点', !permissionFocused && !editorFocused, `permission=${permissionFocused} editor=${editorFocused}`),
          check('切换失败后恢复原工作区的模型菜单和草稿', modelReopened && await currentSession() === origin && await editor.textContent() === DRAFT, ''),
        )
      } finally {
        await refused.stop()
        fs.renameSync(rejected.path, `${rejected.path}.blocker`)
        fs.renameSync(parked, rejected.path)
      }

      const retry = await holdCreation(page, rejected.workspaceId)
      const latest = await holdCreation(page, target.workspaceId)
      try {
        const earlier = await retry.pick(() => pick(rejected))
        const next = await latest.pick(() => pick(target))
        const nextId = next.result?.value?.sessionId
        if (typeof nextId !== 'string') throw new Error(`Target session creation failed: ${JSON.stringify(next.result)}`)
        await retry.deliver()
        const blocked = !await testModel()
        notes.workspaceSelection.push(check('重试成功的旧响应不会提前开放模型菜单', earlier.result?.ok === true && await currentSession() === origin && blocked, `blocked=${blocked}`))
        await latest.deliver()
        await waitForBinding(nextId)
        await editor.filter({ hasText: DRAFT }).waitFor()
        const modelReopened = await testModel()
        notes.workspaceSelection.push(check('最新工作区绑定后可以打开模型菜单，草稿随会话迁移', modelReopened && await label() === target.title && await editor.textContent() === DRAFT, ''))
        await editor.fill('')
      } finally {
        await retry.stop()
        await latest.stop()
      }
    },
    async assert({ notes }) {
      return notes.workspaceSelection
    },
  }
}

export { workspaceSelectionScenario }
