// packages/host/src/session-rewind-boundary.ts
function forkBoundaryBeforeTurn(events, turn) {
  const start = events.findIndex((event) => event.type === "turn/start" && event.data?.turn === turn);
  if (start <= 0) return void 0;
  let boundary = -1;
  for (let at = start - 1; at >= 0; at -= 1) {
    if (events[at]?.type === "turn/end") {
      boundary = at;
      break;
    }
  }
  if (boundary === -1) return void 0;
  for (let at = boundary + 1; at < start; at += 1) {
    const event = events[at];
    if (event === void 0) break;
    if (event.type === "turn/start" || event.type === "agent/inbox/spliced" || event.type === "user/message" && event.surfaceOp === "append") break;
    boundary = at;
  }
  const seq = events[boundary]?.seq;
  if (typeof seq !== "number" || !Number.isSafeInteger(seq) || seq < 0) {
    throw new Error("session rewind: the closed prefix before the target turn has no valid sequence number");
  }
  return seq;
}
export {
  forkBoundaryBeforeTurn
};
