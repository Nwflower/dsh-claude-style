// packages/host/src/host-services.ts
function liveSessionOf(ctx, sessionId) {
  const sessions = ctx.get("sessions");
  const live = sessions?.get?.(sessionId);
  return live !== void 0 && live !== null && typeof live === "object" ? live : null;
}
export {
  liveSessionOf
};
