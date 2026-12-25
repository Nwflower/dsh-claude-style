/**
 * What the waiting line says the model is doing, read off the host's chat
 * snapshot: thinking, drawing up a call, writing, running tools or touching a
 * named file — and the brand's own word where nothing can be read.
 *
 * @capability waiting-line
 * @features chat-wait, shared
 * @risk The line under a running answer claims the model is writing while it thinks, names a file from another turn, or shows the host's word under the Claude brand.
 */
import { expect, test } from 'vitest'
import { ACTIVITY_THINKING, activityChoice, activityWords, openTurn, waitStart, waitingWord } from '@dsh-claude-style/client/pure'
import { readTurnActivity } from '@dsh-claude-style/engine/host'
import { BRAND_CLAUDE, BRAND_DEEPSEEK } from '@dsh-claude-style/contracts/prefs'
import type { HostChatNode, HostChatSnapshot, HostTurn } from '@dsh-claude-style/contracts/services'

type ToolRoot = NonNullable<NonNullable<HostChatNode['data']>['root']>

function step(status: string, blocks: (string | { kind: string, text: string })[]) {
  const assistant = { status, blocks: blocks.map(block => typeof block === 'string' ? { kind: block } : block) }
  return { data: { get: (kind: string) => kind === 'assistant-step' ? assistant : undefined } }
}

function turn(number: number, status: string, steps: ReturnType<typeof step>[], start = 1000): HostTurn {
  return { turn: number, status, steps, start: { time: start } }
}

function snapshot(turns: HostTurn[], runningCalls: object[] = []): HostChatSnapshot {
  return { timeline: { turns: new Map(turns.map(entry => [entry.turn, entry])), turnOrder: turns.map(entry => entry.turn) }, legacy: { runningCalls } } as HostChatSnapshot
}

function nodesSnapshot(turns: HostTurn[], nodes: HostChatNode[]): HostChatSnapshot {
  return { timeline: { turns: new Map(turns.map(entry => [entry.turn, entry])), turnOrder: turns.map(entry => entry.turn) }, nodes: { values: () => nodes } } as HostChatSnapshot
}

function toolNode(key: string, anchorSeq: number, root?: ToolRoot, visibility?: string, kind = 'tool-call'): HostChatNode {
  return { key, kind, anchorSeq, visibility, data: root === undefined ? {} : { root } }
}

test('no state can be read before any step, and while a started step has written nothing', () => {
  const fresh = turn(1, 'open', [])
  expect(activityWords(snapshot([fresh]), fresh, true)).toBeNull()
  const started = turn(1, 'open', [step('running', [])])
  expect(activityWords(snapshot([started]), started, true)).toBeNull()
  expect(activityWords(null, fresh, true)).toBeNull()
  expect(activityWords(snapshot([fresh]), undefined, true)).toBeNull()
})

test('the newest block says what the model is doing: thinking, drawing up a call, writing', () => {
  const thinking = turn(1, 'open', [step('running', ['reasoning'])])
  expect(activityWords(snapshot([thinking]), thinking, true)).toBe(ACTIVITY_THINKING)
  const drawing = turn(1, 'open', [step('running', ['reasoning', 'tool-call'])])
  expect(activityWords(snapshot([drawing]), drawing, true)?.key).toBe('chatWaitToolCall')
  const writing = turn(1, 'open', [step('running', ['reasoning', 'tool-call', 'text'])])
  expect(activityWords(snapshot([writing]), writing, true)?.key).toBe('chatWaitWriting')
})

test('a running tool call is its own state, and one from another turn does not count', () => {
  const tooling = turn(1, 'open', [step('settled', ['reasoning', 'tool-call'])])
  expect(activityWords(snapshot([tooling], [{ turn: 1 }]), tooling, true)?.key).toBe('chatWaitTools')
  expect(activityWords(snapshot([tooling], [{ turn: 2 }]), tooling, true)).toBeNull()
})

test('a running call names its file, and the newest of several calls names the line', () => {
  const tooling = turn(1, 'open', [step('settled', ['reasoning', 'tool-call'])])
  const read = { turn: 1, phase: 'start', name: 'read', argsRaw: '{"file_path":"C:\\\\work\\\\app.js"}' }
  const edit = { turn: 1, phase: 'start', name: 'edit', argsRaw: '{"file_path":"/work/notes.md"}' }
  const words = activityWords(snapshot([tooling], [read]), tooling, true)
  expect(words?.key).toBe('chatWaitReading')
  expect(words?.params).toEqual({ file: 'app.js' })
  expect(activityWords(snapshot([tooling], [read, edit]), tooling, true)?.params).toEqual({ file: 'notes.md' })
})

test('a call that names no file keeps the tool state, and one still arriving names nothing yet', () => {
  const tooling = turn(1, 'open', [step('settled', ['reasoning', 'tool-call'])])
  const command = { turn: 1, phase: 'start', name: 'pwsh', argsRaw: '{"command":"ls"}' }
  const arriving = { turn: 1, phase: 'preparing', name: 'read', argsRaw: '{"file_path":"app' }
  expect(activityWords(snapshot([tooling], [command]), tooling, true)?.key).toBe('chatWaitTools')
  expect(activityWords(snapshot([tooling], [arriving]), tooling, true)?.key).toBe('chatWaitTools')
})

test('the loader follows the real activity: think, write, read, search, code or default', () => {
  const thinking = turn(1, 'open', [step('running', ['reasoning'])])
  expect(activityChoice(snapshot([thinking]), thinking, true).state).toBe('think')
  const drawing = turn(1, 'open', [step('running', ['reasoning', 'tool-call'])])
  expect(activityChoice(snapshot([drawing]), drawing, true).state).toBe('default')
  const writing = turn(1, 'open', [step('running', ['reasoning', { kind: 'text', text: 'Answering' }])])
  expect(activityChoice(snapshot([writing]), writing, true).state).toBe('write')
  const waiting = turn(1, 'open', [])
  expect(activityChoice(snapshot([waiting]), waiting, true).state).toBe('think')
  expect(activityChoice(null, waiting, true).state).toBe('default')
  expect(activityChoice(snapshot([waiting]), undefined, true).state).toBe('default')

  const tooling = turn(1, 'open', [step('settled', ['reasoning', 'tool-call'])])
  const cases: { call: { name: string } & Record<string, unknown>, state: string }[] = [
    { call: { turn: 1, phase: 'start', name: 'read', argsRaw: '{"file_path":"/work/app.js"}' }, state: 'read' },
    { call: { turn: 1, phase: 'start', name: 'write', argsRaw: '{"file_path":"/work/app.js"}' }, state: 'write' },
    { call: { turn: 1, phase: 'start', name: 'edit', argsRaw: '{"file_path":"/work/app.js"}' }, state: 'code' },
    { call: { turn: 1, phase: 'start', name: 'grep', argsRaw: '{"pattern":"x"}' }, state: 'search' },
    { call: { turn: 1, phase: 'start', name: 'glob', argsRaw: '{"pattern":"**/*.ts"}' }, state: 'search' },
    { call: { turn: 1, phase: 'start', name: 'web_search', argsRaw: '{"query":"x"}' }, state: 'search' },
    { call: { turn: 1, phase: 'start', name: 'read_image', argsRaw: '{"path":"/work/a.png"}' }, state: 'read' },
    { call: { turn: 1, phase: 'start', name: 'run_code', argsRaw: '{"code":"1"}' }, state: 'code' },
    { call: { turn: 1, phase: 'start', name: 'pwsh', argsRaw: '{"command":"ls"}' }, state: 'code' },
    { call: { turn: 1, phase: 'start', name: 'todo_write', argsRaw: '{}' }, state: 'write' },
    { call: { turn: 1, phase: 'start', name: 'unknown_tool', argsRaw: '{}' }, state: 'default' },
  ]
  for (const entry of cases) {
    expect(activityChoice(snapshot([tooling], [entry.call]), tooling, true).state, entry.call.name as string).toBe(entry.state)
  }
  const reading = { turn: 1, phase: 'start', name: 'read', argsRaw: '{"file_path":"/work/app.js"}' }
  expect(activityChoice(snapshot([tooling], [reading]), tooling, false).state).toBe('read')
  expect(activityChoice(snapshot([tooling], [reading]), tooling, false).words?.key).toBe('chatWaitTools')
})

test('reasoning that says what it is doing hands the line its own clause', () => {
  const thinking = turn(1, 'open', [step('running', [{ kind: 'reasoning', text: 'Let me look. I am checking the file is true. ' }])])
  const words = activityWords(snapshot([thinking]), thinking, true)
  expect(words?.key).toBeNull()
  expect(words?.text).toBe('Checking the file is true')
  const quiet = turn(1, 'open', [step('running', [{ kind: 'reasoning', text: '先看清工作区。' }])])
  expect(activityWords(snapshot([quiet]), quiet, true)).toBe(ACTIVITY_THINKING)
})

test('the first wait of a turn counts from its start, a later one from when it was seen', () => {
  expect(waitStart(turn(1, 'open', [], 1000), 5000)).toBe(1000)
  expect(waitStart(turn(1, 'open', [step('running', [])], 1000), 5000)).toBe(1000)
  expect(waitStart(turn(1, 'open', [step('settled', ['tool-call']), step('running', [])], 1000), 5000)).toBe(5000)
})

test('the running row speaks for the newest open turn', () => {
  const closed = turn(1, 'closed', [])
  const open = turn(2, 'open', [])
  expect(openTurn(snapshot([closed, open]))).toBe(open)
  expect(openTurn(snapshot([closed]))).toBeUndefined()
})

test('legacy runningCalls win over nodes when the snapshot carries both', () => {
  const tooling = turn(1, 'open', [step('settled', ['reasoning', 'tool-call'])])
  const legacyCall = { turn: 1, phase: 'start', name: 'read', argsRaw: '{"file_path":"/work/legacy.ts"}' }
  const nodeCall: ToolRoot = { turn: 1, phase: 'start', name: 'edit', argsRaw: '{"file_path":"/work/node.ts"}' }
  const nodes = { values: () => [toolNode('n1', 20, nodeCall, 'visible')] }
  const activity = readTurnActivity({ ...snapshot([tooling], [legacyCall]), nodes }, tooling)
  expect(activity?.kind).toBe('tools')
  if (activity?.kind === 'tools') expect(activity.call).toBe(legacyCall)
  expect(readTurnActivity({ ...snapshot([tooling], []), nodes }, tooling)).toBeNull()
})

test('without legacy, running calls come from visible unsettled tool-call nodes in anchorSeq order', () => {
  const tooling = turn(1, 'open', [step('settled', ['reasoning', 'tool-call'])])
  const earlier: ToolRoot = { turn: 1, phase: 'start', name: 'read', argsRaw: '{"file_path":"/work/earlier.ts"}' }
  const later: ToolRoot = { turn: 1, phase: 'start', name: 'edit', argsRaw: '{"file_path":"/work/later.ts"}' }
  const otherTurn: ToolRoot = { turn: 2, phase: 'start', name: 'read', argsRaw: '{"file_path":"/work/other-turn.ts"}' }
  // The store hands its nodes in key insertion order; the turn's newest call has anchorSeq 30 and sits first.
  const snap = nodesSnapshot([tooling], [toolNode('t1-late', 30, later, 'visible'), toolNode('t2', 50, otherTurn, 'visible'), toolNode('t1-early', 10, earlier, 'visible')])
  const activity = readTurnActivity(snap, tooling)
  expect(activity?.kind).toBe('tools')
  if (activity?.kind === 'tools') expect(activity.call).toBe(later)
  const words = activityWords(snap, tooling, true)
  expect(words?.key).toBe('chatWaitEditing')
  expect(words?.params).toEqual({ file: 'later.ts' })

  const otherOnly = nodesSnapshot([tooling], [toolNode('t2', 50, otherTurn, 'visible')])
  expect(readTurnActivity(otherOnly, tooling)).toBeNull()
  expect(activityWords(otherOnly, tooling, true)).toBeNull()
  expect(activityChoice(otherOnly, tooling, true).state).toBe('think')
})

test('hidden, settled, non-tool and rootless nodes never count as a running call', () => {
  const tooling = turn(1, 'open', [step('settled', ['tool-call'])])
  const running: ToolRoot = { turn: 1, phase: 'start', name: 'grep', argsRaw: '{"pattern":"needle"}' }
  const noise: HostChatNode[] = [
    toolNode('hidden', 40, { turn: 1, phase: 'start', name: 'edit', argsRaw: '{"file_path":"/work/hidden.ts"}' }, 'hidden'),
    toolNode('settled', 35, { kind: 'tool-result', name: 'edit', callId: 'c-settled' }, 'visible'),
    toolNode('other-kind', 30, { turn: 1, phase: 'start', name: 'edit', argsRaw: '{}' }, 'visible', 'turn-process'),
    toolNode('no-root', 25, undefined, 'visible'),
    { key: 'no-visibility', kind: 'tool-call', anchorSeq: 20, data: { root: { turn: 1, phase: 'start', name: 'read' } } },
  ]
  const liveNode = toolNode('running', 10, running, 'visible')
  const withRunning = nodesSnapshot([tooling], [...noise, liveNode])
  const activity = readTurnActivity(withRunning, tooling)
  expect(activity?.kind).toBe('tools')
  if (activity?.kind === 'tools') expect(activity.call).toBe(running)
  expect(activityChoice(withRunning, tooling, true).state).toBe('search')
  expect(readTurnActivity(nodesSnapshot([tooling], noise), tooling)).toBeNull()

  const preparing = nodesSnapshot([tooling], [toolNode('prep', 11, { turn: 1, phase: 'preparing', name: 'read' }, 'visible')])
  expect(activityWords(preparing, tooling, true)?.key).toBe('chatWaitTools')
})

test('an assistant step still streaming outranks tool calls derived from nodes', () => {
  const streaming = turn(1, 'open', [step('running', ['reasoning', { kind: 'text', text: 'Working' }])])
  const running: ToolRoot = { turn: 1, phase: 'start', name: 'read', argsRaw: '{"file_path":"/work/a.ts"}' }
  const snap = nodesSnapshot([streaming], [toolNode('t1', 10, running, 'visible')])
  expect(readTurnActivity(snap, streaming)?.kind).toBe('assistant')
  expect(activityChoice(snap, streaming, true).state).toBe('write')
})

test('the one word a wait stands on is the brand\'s own, whichever word the host would have said', () => {
  // Claude: the skin's own word, so a wait does not change places when its state stops being readable.
  expect(waitingWord(BRAND_CLAUDE, 'Deep diving', 'Thinking…')).toBe('Thinking…')
  expect(waitingWord(BRAND_CLAUDE, '深度求索中', 'Thinking…')).toBe('Thinking…')
  // DeepSeek: the host's own word, in the host's own language.
  expect(waitingWord(BRAND_DEEPSEEK, 'Deep diving', 'Thinking…')).toBe('Deep diving')
  expect(waitingWord(BRAND_DEEPSEEK, '深度求索中', 'Thinking…')).toBe('深度求索中')
})
