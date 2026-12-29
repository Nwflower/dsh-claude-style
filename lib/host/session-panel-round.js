// packages/host/src/session-panel-round.ts
import { panelArguments } from "./session-panel-event.js";
var IMAGE_EXT = /\.(?:png|jpe?g|webp|gif|svg|avif|bmp)$/i;
var DOCUMENT_EXT = /\.(?:md|markdown|txt|pdf|docx?|xlsx?|pptx?|csv|json|jsonl|yaml|yml|html?)$/i;
var WRITE_TOOLS = /* @__PURE__ */ new Set(["write", "edit", "str_replace_editor"]);
var MAX_TRACKED_CALLS = 512;
function createPanelRound() {
  return { round: 0, since: 0, outputs: [], calls: /* @__PURE__ */ new Map() };
}
function text(value) {
  return typeof value === "string" && value !== "" ? value : null;
}
function outputOf(path, origin, directory) {
  const normalized = path.replaceAll("\\", "/");
  const base = directory?.replaceAll("\\", "/");
  const display = base !== void 0 && base !== "" && normalized.startsWith(`${base}/`) ? normalized.slice(base.length + 1) : normalized;
  const name = display.slice(display.lastIndexOf("/") + 1);
  return { path: normalized, display, name, kind: IMAGE_EXT.test(name) ? "image" : DOCUMENT_EXT.test(name) ? "document" : "file", origin };
}
function rememberOutput(state, path, origin, directory) {
  const output = outputOf(path, origin, directory);
  const index = state.outputs.findIndex((known) => known.path === output.path);
  if (index !== -1) {
    if (state.outputs[index].origin === "presented") output.origin = "presented";
    state.outputs.splice(index, 1);
  }
  state.outputs.push(output);
}
function writtenPathOf(name, rawArgs) {
  if (!WRITE_TOOLS.has(String(name))) return null;
  const args = panelArguments(rawArgs);
  if (args === null) return null;
  return text(args.path) ?? text(args.file_path) ?? text(args.target_file) ?? text(args.filePath);
}
function foldPanelRound(state, events, directory) {
  for (const event of events) {
    const data = event.data;
    if (data === void 0) continue;
    if (event.type === "user/message" && (event.surfaceOp === "append" || event.surfaceOp === void 0) && (data.source ?? data.message?.source)?.kind === "user") {
      state.round += 1;
      state.since = event.time ?? 0;
      state.outputs = [];
      continue;
    }
    if (event.type === "tool/call") {
      const id = text(data.callId);
      if (id === null) continue;
      const written = writtenPathOf(data.name, data.arguments);
      state.calls.delete(id);
      if (state.calls.size >= MAX_TRACKED_CALLS) {
        const oldest = state.calls.keys().next().value;
        if (oldest !== void 0) state.calls.delete(oldest);
      }
      state.calls.set(id, { round: state.round, written });
      continue;
    }
    if (event.type === "tool/ptc-dispatch") {
      if (data.error !== void 0 || data.isError === true) continue;
      const rootId = text(data.rootCallId);
      const round = rootId === null ? state.round : state.calls.get(rootId)?.round ?? state.round;
      if (round !== state.round) continue;
      const written = writtenPathOf(data.name, data.arguments);
      if (written !== null) rememberOutput(state, written, "written", directory);
      continue;
    }
    if (event.type === "deliverables/presented") {
      const callId = text(data.callId);
      const round = callId === null ? state.round : state.calls.get(callId)?.round ?? state.round;
      if (round !== state.round) continue;
      for (const file of data.files ?? []) {
        const path = text(file?.path);
        if (path !== null) rememberOutput(state, path, "presented", directory);
      }
      continue;
    }
    if (event.type === "tool/result") {
      const id = text(data.message?.source?.callId);
      const call = id === null ? void 0 : state.calls.get(id);
      if (id !== null) state.calls.delete(id);
      if (call === void 0 || data.error !== void 0 || data.message?.isError === true) continue;
      if (call.round === state.round && call.written !== null) rememberOutput(state, call.written, "written", directory);
    }
  }
}
export {
  createPanelRound,
  foldPanelRound
};
