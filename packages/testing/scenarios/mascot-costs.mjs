/** A real fork replays the parent's first step. Only its new settlements belong in the bubble (D80, D92). */
import { check } from '../lane.mjs'
import { surfaceAttribute, surfaceSelector } from '../surface.mjs'

const CRAB = surfaceSelector('mascot.crab-hit')
const LINE = surfaceSelector('stats.inline-cost')
const ROW = `${surfaceSelector('mascot.bubble-row')}[${surfaceAttribute('mascot.bubble-row-kind')}="session"]`
const FIGURE = surfaceSelector('mascot.bubble-figure')

export function mascotCostsScenario() {
  return {
    prompt: 'Delegate one check, then report the result.',
    script: {
      conversation: [
        { tool: { name: 'run_code', input: {
          description: '委派一项检查',
          code: "await tools.subagent_fork({ description: '检查结果', prompt: 'Respond with a short confirmation.' })",
        } } },
        { text: ['Check complete.'] },
        { text: ['Acknowledged.'] },
        { text: ['Done.'] },
      ],
      auxiliary: { text: ['Delegated check'] },
    },
    patch: [
      '- id: agent-preset-registry', '  config:', '    default: ptc',
      '- id: ui-skin-claude-style', '  config:', '    mascot: crab', '    mascotScope: all',
      '    statsPosition: inline', '    statsFooterCost: true', '    billingCurrency: CNY', '    motion: reduced',
    ],
    async afterTurn({ page, notes }) {
      await page.locator(CRAB).hover()
      const figures = await page.waitForFunction(([line, row, figure]) => {
        const amount = el => Number(el?.innerText?.replace(/[^0-9.]/g, ''))
        const main = amount(document.querySelector(line))
        const session = document.querySelector(row)
        const total = amount(session?.querySelector(figure))
        return main > 0 && total > main && session.firstElementChild?.textContent.includes('1') && { main, total }
      }, [LINE, ROW, FIGURE], { timeout: 20000 })
      notes.cost = await figures.jsonValue()
    },
    async assert({ session, notes }) {
      return [
        check('会话费用包含派生子智能体，输入区保留主会话费用', notes.cost?.total > notes.cost?.main, JSON.stringify(notes.cost)),
        check('控制台没有异常', session.problems.length === 0, session.problems.slice(0, 3).join(' | ')),
      ]
    },
  }
}
