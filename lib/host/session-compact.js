// packages/contracts/src/compaction.ts
var positive = (value) => typeof value === "number" && Number.isFinite(value) && value > 0 ? value : null;
var nonNegative = (value) => typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;
function compactionThreshold(inputs) {
  const window = positive(inputs.contextWindow);
  const ratio = positive(inputs.policy?.thresholdRatio);
  if (window === null || ratio === null || ratio > 1) return null;
  const headroom = nonNegative(inputs.policy?.headroomTokens) ?? 0;
  let reserved = 0;
  if (inputs.deductReservedOutput !== false) {
    reserved = nonNegative(inputs.reservedOutput) ?? nonNegative(inputs.policy?.maxTokens) ?? 0;
  }
  const pressureBudget = window - reserved - headroom;
  if (pressureBudget <= 0) return null;
  return Math.floor(Math.min(window * ratio, pressureBudget));
}
var DEFAULT_COMPACTION_POLICY = { thresholdRatio: 0.8, headroomTokens: 65536 };
var CURRENT_COMPACTION_POLICY = { thresholdRatio: 0.9, headroomTokens: 32768 };

// packages/host/src/session-compact.ts
var COMPACT_COMMAND = "compact";
function compactTarget(ctx, sessionId) {
  const agents = ctx.get("agents");
  const commands = ctx.get("commands");
  return { agent: agents?.get?.(sessionId), commands };
}
var isRecord = (value) => value !== null && typeof value === "object";
function policyOf(config, provider, model, manual, defaults) {
  if (!isRecord(config)) return manual ? defaults : null;
  if (config.auto === false) return null;
  const overrides = Array.isArray(config.modelPolicies) ? config.modelPolicies : [];
  const match = overrides.find((entry) => isRecord(entry) && entry.provider === provider && entry.model === model);
  const stated = isRecord(match) ? match : {};
  return {
    thresholdRatio: stated.thresholdRatio ?? config.thresholdRatio ?? defaults.thresholdRatio,
    headroomTokens: stated.headroomTokens ?? config.headroomTokens ?? defaults.headroomTokens,
    maxTokens: stated.maxTokens ?? config.maxTokens ?? defaults.maxTokens
  };
}
function backendOf(ctx, agent) {
  const agentScope = agent?.ctx;
  const fromAgent = agentScope?.get?.("compaction");
  if (isRecord(fromAgent)) return fromAgent;
  const fromRoot = ctx.get?.("compaction");
  return isRecord(fromRoot) ? fromRoot : void 0;
}
function usesWindowHeadroomOnly(ctx, backend) {
  if (backend !== void 0) {
    if (typeof backend.compactRange === "function") return true;
    const config = backend.config;
    if (!isRecord(config)) return false;
    return typeof config.minSummaryTokens === "number" || typeof config.retainTail === "boolean" || typeof config.quoteTokens === "number";
  }
  const workspaces = ctx.get("workspaceRegistry");
  if (isRecord(workspaces?.environments)) return true;
  if (ctx.get("sessionSearch") !== void 0 && ctx.get("sessionSearch") !== null) return true;
  const timer = ctx.get("std:timer");
  return timer !== void 0 && timer !== null;
}
function panelCompactionOf(ctx, sessionId, state, window) {
  const { agent, commands } = compactTarget(ctx, sessionId);
  const manual = agent !== void 0 && typeof commands?.execute === "function" && isRecord(commands.find?.(agent, COMPACT_COMMAND));
  const backend = backendOf(ctx, agent);
  const windowHeadroomOnly = usesWindowHeadroomOnly(ctx, backend);
  const defaults = windowHeadroomOnly ? CURRENT_COMPACTION_POLICY : DEFAULT_COMPACTION_POLICY;
  const policy = policyOf(backend?.config, state.provider, state.model, manual, defaults);
  const thresholdTokens = compactionThreshold({
    contextWindow: window,
    reservedOutput: state.reservedOutput,
    policy,
    deductReservedOutput: !windowHeadroomOnly
  });
  return thresholdTokens !== null && thresholdTokens > 0 ? { thresholdTokens, manual } : void 0;
}
async function compactSession(ctx, sessionId) {
  const { agent, commands } = compactTarget(ctx, sessionId);
  if (agent === void 0) return { ok: false, code: "no-agent" };
  if (typeof commands?.execute !== "function") return { ok: false, code: "unavailable" };
  const execution = await commands.execute(agent, `/${COMPACT_COMMAND}`, [], new AbortController().signal);
  if (execution === void 0) return { ok: false, code: "unavailable" };
  const result = execution.result ?? {};
  const text = typeof result.text === "string" && result.text !== "" ? result.text : void 0;
  return result.kind === "success" ? { ok: true, ...text === void 0 ? {} : { text } } : { ok: false, ...text === void 0 ? {} : { text } };
}
export {
  compactSession,
  panelCompactionOf
};
