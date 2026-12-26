/** The host's compaction answer, read for the rail's context section (D118).
 *
 * Two questions live here. Where does automatic compaction fire: the threshold is the
 * backend's policy scaled to the session's own window and output reservation, and the
 * backend's own defaults stand in where a host keeps that policy to itself. And can a
 * reader ask for it now: the rail runs the host's own `/compact` command through the
 * command registry, so one press goes through the seam's own admission, lock and
 * summary rather than imitating any of it.
 *
 * When the backend lives in an isolated scope, the effective command for this
 * agent is the only evidence that the default policy applies (D118). A registry
 * can remain mounted with neither compaction plugin active.
 */
import { CURRENT_COMPACTION_POLICY, DEFAULT_COMPACTION_POLICY, compactionThreshold } from '@dsh-claude-style/contracts/compaction'
import type { CompactionPolicy, PanelCompactAnswer } from '@dsh-claude-style/contracts/compaction'
import type { DshContext } from '@dsh-claude-style/engine/node/dsh'
import type { PanelCompaction } from '@dsh-claude-style/contracts/session-panel'
import type { HostAgentRegistry } from './host-services.js'
import type { PanelContextState } from './session-panel-context.js'

interface CommandExecution {
  result?: { kind?: string, text?: string }
}

interface CommandRegistry {
  find?(agent: unknown, name: string): unknown
  execute?(agent: unknown, line: string, attachments: readonly unknown[], signal: AbortSignal): Promise<CommandExecution | undefined>
}

interface ServiceScope {
  get?(name: string): unknown
}

const COMPACT_COMMAND = 'compact'

/** Discovery and execution both use the receiving agent, including scoped overrides. */
function compactTarget(ctx: DshContext, sessionId: string) {
  const agents = ctx.get('agents') as HostAgentRegistry | null | undefined
  const commands = ctx.get('commands') as CommandRegistry | null | undefined
  return { agent: agents?.get?.(sessionId), commands }
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object'

/**
 * The policy the backend states for one routed model, over the defaults it would
 * apply when it states nothing.
 *
 * @param config - the backend's resolved configuration, when its scope is readable.
 * @param provider - the provider the latest request was sent to.
 * @param model - the model the latest request named.
 * @param manual - whether /compact confirms a backend in an isolated scope.
 * @param defaults - default policy matching the detected compaction engine generation.
 * @returns the merged policy, or null without evidence of automatic compaction.
 */
function policyOf(config: unknown, provider: string, model: string, manual: boolean, defaults: CompactionPolicy): CompactionPolicy | null {
  if (!isRecord(config)) return manual ? defaults : null
  if (config.auto === false) return null
  const overrides = Array.isArray(config.modelPolicies) ? config.modelPolicies : []
  const match = overrides.find(entry => isRecord(entry) && entry.provider === provider && entry.model === model)
  const stated = isRecord(match) ? match : {}
  return {
    thresholdRatio: stated.thresholdRatio ?? config.thresholdRatio ?? defaults.thresholdRatio,
    headroomTokens: stated.headroomTokens ?? config.headroomTokens ?? defaults.headroomTokens,
    maxTokens: stated.maxTokens ?? config.maxTokens ?? defaults.maxTokens,
  }
}

/** The backend service itself, when the host lets a plugin see it. */
function backendOf(ctx: DshContext, agent: unknown): Record<string, unknown> | undefined {
  const agentScope = (agent as { ctx?: ServiceScope } | null | undefined)?.ctx
  const fromAgent = agentScope?.get?.('compaction')
  if (isRecord(fromAgent)) return fromAgent
  const fromRoot = (ctx as unknown as ServiceScope).get?.('compaction')
  return isRecord(fromRoot) ? fromRoot : undefined
}

/**
 * Whether the compaction engine follows DSH 0.4.0-alpha.1+ pressure semantics
 * (`0.9 / 32768`, comparing against `window - headroom` without deducting output reservation).
 */
function usesWindowHeadroomOnly(ctx: DshContext, backend: Record<string, unknown> | undefined): boolean {
  if (backend !== undefined) {
    if (typeof backend.compactRange === 'function') return true
    const config = backend.config
    if (!isRecord(config)) return false
    return typeof config.minSummaryTokens === 'number'
      || typeof config.retainTail === 'boolean'
      || typeof config.quoteTokens === 'number'
  }
  const workspaces = ctx.get('workspaceRegistry') as Record<string, unknown> | null | undefined
  if (isRecord(workspaces?.environments)) return true
  if (ctx.get('sessionSearch') !== undefined && ctx.get('sessionSearch') !== null) return true
  const timer = ctx.get('std:timer')
  return timer !== undefined && timer !== null
}

/**
 * Where automatic compaction fires for one session.
 *
 * @param ctx - host plugin context.
 * @param sessionId - the session the rail shows.
 * @param state - the session's folded context state, read for its route and reservation.
 * @param window - the route's context window in tokens.
 * @returns the threshold and manual capability, absent without an automatic policy.
 */
export function panelCompactionOf(
  ctx: DshContext,
  sessionId: string,
  state: PanelContextState,
  window: number,
): PanelCompaction | undefined {
  const { agent, commands } = compactTarget(ctx, sessionId)
  const manual = agent !== undefined && typeof commands?.execute === 'function'
    && isRecord(commands.find?.(agent, COMPACT_COMMAND))
  const backend = backendOf(ctx, agent)
  const windowHeadroomOnly = usesWindowHeadroomOnly(ctx, backend)
  const defaults = windowHeadroomOnly ? CURRENT_COMPACTION_POLICY : DEFAULT_COMPACTION_POLICY
  const policy = policyOf(backend?.config, state.provider, state.model, manual, defaults)
  const thresholdTokens = compactionThreshold({
    contextWindow: window,
    reservedOutput: state.reservedOutput,
    policy,
    deductReservedOutput: !windowHeadroomOnly,
  })
  return thresholdTokens !== null && thresholdTokens > 0 ? { thresholdTokens, manual } : undefined
}

/**
 * Compact one session's history through the host's own command.
 *
 * @param ctx - host plugin context.
 * @param sessionId - the session to compact.
 * @returns the host's own sentence about the attempt, or the reason it never ran.
 *   A registry fault propagates to the route's 500 answer.
 */
export async function compactSession(ctx: DshContext, sessionId: string): Promise<PanelCompactAnswer> {
  const { agent, commands } = compactTarget(ctx, sessionId)
  if (agent === undefined) return { ok: false, code: 'no-agent' }
  if (typeof commands?.execute !== 'function') return { ok: false, code: 'unavailable' }
  const execution = await commands.execute(agent, `/${COMPACT_COMMAND}`, [], new AbortController().signal)
  // A command the host never registered leaves no execution: nothing was admitted.
  if (execution === undefined) return { ok: false, code: 'unavailable' }
  const result = execution.result ?? {}
  const text = typeof result.text === 'string' && result.text !== '' ? result.text : undefined
  return result.kind === 'success'
    ? { ok: true, ...(text === undefined ? {} : { text }) }
    : { ok: false, ...(text === undefined ? {} : { text }) }
}
