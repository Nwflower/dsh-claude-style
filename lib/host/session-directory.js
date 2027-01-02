// packages/contracts/src/working-directory.ts
function workingDirectoryHostOf(value) {
  if (value === null || typeof value !== "object") return null;
  const id = value.id;
  const cwd = value.cwd;
  return typeof id === "string" && id !== "" && typeof cwd === "string" && cwd !== "" ? { id, cwd } : null;
}

// packages/host/src/session-directory.ts
var DIRECTORY_KEYS = ["workingDirectory", "workingDirectoryHost"];
function directoryText(value) {
  return typeof value === "string" && value !== "" ? value : null;
}
function localWorkingDirectory(projected, headerCwd) {
  return directoryText(projected) ?? directoryText(headerCwd);
}
function directoryReadingOf(values, headerCwd) {
  return {
    directory: localWorkingDirectory(values?.workingDirectory, headerCwd),
    host: workingDirectoryHostOf(values?.workingDirectoryHost)
  };
}
function liveDirectoryReading(ctx, session) {
  const registry = ctx.get("sessionProjections");
  let values;
  if (session !== void 0 && typeof registry?.getProjections === "function") values = registry.getProjections(session, DIRECTORY_KEYS)?.values;
  else if (session !== void 0 && typeof registry?.snapshot === "function") values = registry.snapshot(session, DIRECTORY_KEYS)?.values;
  return directoryReadingOf(values, session?.header?.cwd);
}
function rewindTurnTarget(ctx, session) {
  const reading = liveDirectoryReading(ctx, session);
  if (reading.directory === null || session.header?.origin === "subagent") return null;
  return { cwd: reading.directory, remote: reading.host !== null };
}
export {
  directoryReadingOf,
  rewindTurnTarget
};
