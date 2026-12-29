/**
 * The outputs section's latest human-input round (D113).
 *
 * A host turn may start for a notification or an automatic continuation. Only
 * an appended user-sourced message starts a new reading round. Calls retain
 * their round until results arrive, so a late result cannot enter a newer one.
 * The same ordered fold handles a restored log and incremental poll batches.
 */
import type { PanelOutput } from '@dsh-claude-style/contracts/session-panel'
import type { PanelEvent } from './session-panel-event.js'
import { panelArguments } from './session-panel-event.js'

const IMAGE_EXT = /\.(?:png|jpe?g|webp|gif|svg|avif|bmp)$/i
const DOCUMENT_EXT = /\.(?:md|markdown|txt|pdf|docx?|xlsx?|pptx?|csv|json|jsonl|yaml|yml|html?)$/i
const WRITE_TOOLS = new Set(['write', 'edit', 'str_replace_editor'])
/** Upper bound on in-flight tool calls kept across rounds in case a call never settles. */
const MAX_TRACKED_CALLS = 512

interface RoundCall {
  round: number
  written: string | null
}

/** Latest-round rows and durable attribution retained across poll boundaries. */
export interface PanelRoundState {
  round: number
  since: number
  outputs: PanelOutput[]
  calls: Map<string, RoundCall>
}

export function createPanelRound(): PanelRoundState {
  return { round: 0, since: 0, outputs: [], calls: new Map() }
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value !== '' ? value : null
}

function outputOf(path: string, origin: PanelOutput['origin'], directory: string | null): PanelOutput {
  const normalized = path.replaceAll('\\', '/')
  const base = directory?.replaceAll('\\', '/')
  const display = base !== undefined && base !== '' && normalized.startsWith(`${base}/`) ? normalized.slice(base.length + 1) : normalized
  const name = display.slice(display.lastIndexOf('/') + 1)
  return { path: normalized, display, name, kind: IMAGE_EXT.test(name) ? 'image' : DOCUMENT_EXT.test(name) ? 'document' : 'file', origin }
}

function rememberOutput(state: PanelRoundState, path: string, origin: PanelOutput['origin'], directory: string | null) {
  const output = outputOf(path, origin, directory)
  const index = state.outputs.findIndex(known => known.path === output.path)
  if (index !== -1) {
    // Presentation upgrades a written file; touching it again makes it newest.
    if (state.outputs[index].origin === 'presented') output.origin = 'presented'
    state.outputs.splice(index, 1)
  }
  state.outputs.push(output)
}

function writtenPathOf(name: unknown, rawArgs: unknown): string | null {
  if (!WRITE_TOOLS.has(String(name))) return null
  const args = panelArguments(rawArgs)
  if (args === null) return null
  return text(args.path) ?? text(args.file_path) ?? text(args.target_file) ?? text(args.filePath)
}

/** Fold round boundaries before attributing each event's own work (D113). */
export function foldPanelRound(state: PanelRoundState, events: readonly PanelEvent[], directory: string | null) {
  for (const event of events) {
    const data = event.data
    if (data === undefined) continue
    if (event.type === 'user/message' && (event.surfaceOp === 'append' || event.surfaceOp === undefined)
      && (data.source ?? data.message?.source)?.kind === 'user') {
      state.round += 1
      state.since = event.time ?? 0
      state.outputs = []
      continue
    }
    if (event.type === 'tool/call') {
      const id = text(data.callId)
      if (id === null) continue
      const written = writtenPathOf(data.name, data.arguments)
      state.calls.delete(id)
      if (state.calls.size >= MAX_TRACKED_CALLS) {
        const oldest = state.calls.keys().next().value
        if (oldest !== undefined) state.calls.delete(oldest)
      }
      state.calls.set(id, { round: state.round, written })
      continue
    }
    if (event.type === 'tool/ptc-dispatch') {
      if (data.error !== undefined || data.isError === true) continue
      const rootId = text(data.rootCallId)
      const round = rootId === null ? state.round : state.calls.get(rootId)?.round ?? state.round
      if (round !== state.round) continue
      const written = writtenPathOf(data.name, data.arguments)
      if (written !== null) rememberOutput(state, written, 'written', directory)
      continue
    }
    if (event.type === 'deliverables/presented') {
      const callId = text(data.callId)
      const round = callId === null ? state.round : state.calls.get(callId)?.round ?? state.round
      if (round !== state.round) continue
      for (const file of data.files ?? []) {
        const path = text(file?.path)
        if (path !== null) rememberOutput(state, path, 'presented', directory)
      }
      continue
    }
    if (event.type === 'tool/result') {
      const id = text(data.message?.source?.callId)
      const call = id === null ? undefined : state.calls.get(id)
      if (id !== null) state.calls.delete(id)
      if (call === undefined || data.error !== undefined || data.message?.isError === true) continue
      if (call.round === state.round && call.written !== null) rememberOutput(state, call.written, 'written', directory)
    }
  }
}
