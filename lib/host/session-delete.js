// packages/engine/node/http.ts
function refusalOf(ctx, req, peer) {
  if (peer !== void 0) {
    if (peer === null || typeof peer !== "object" || peer.signal?.aborted === true) return 403;
    return peer.principal?.kind === "owner" ? void 0 : 403;
  }
  const connection = ctx.get("connection");
  if (typeof connection?.requestRejection === "function") return connection.requestRejection(req);
  if (!isLoopbackPeer(req.socket.remoteAddress)) return 403;
  const host = req.headers.host;
  if (host === void 0 || host === "" || /[@/?#\\\s]/.test(host) || !URL.canParse(`http://${host}`)) return 403;
  const parsedHost = new URL(`http://${host}`);
  if (parsedHost.username !== "" || parsedHost.password !== "" || parsedHost.pathname !== "/") return 403;
  const name = parsedHost.hostname;
  if (name !== "localhost" && name !== "[::1]" && !/^127\.\d+\.\d+\.\d+$/.test(name)) return 403;
  const site = req.headers["sec-fetch-site"];
  if (site !== void 0 && site !== "same-origin" && site !== "none") return 403;
  const origin = req.headers.origin;
  if (origin === void 0) return void 0;
  if (!URL.canParse(origin)) return 403;
  return new URL(origin).host === parsedHost.host ? void 0 : 403;
}
function isLoopbackPeer(address) {
  if (address === void 0) return false;
  const plain = address.startsWith("::ffff:") ? address.slice("::ffff:".length) : address;
  return plain === "::1" || /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(plain);
}
function sendJson(res, status, payload, method) {
  const body = Buffer.from(JSON.stringify(payload));
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "content-length": String(body.byteLength),
    "cache-control": "no-store"
  });
  res.end(method === "HEAD" ? void 0 : body);
}
function fenceRefused(ctx, req, res, peer) {
  const refused = refusalOf(ctx, req, peer);
  if (refused === void 0) return false;
  sendJson(res, refused, { ok: false, error: refused === 401 ? "unauthorized" : "forbidden" });
  return true;
}
async function streamRequestBody(req, limit, consume) {
  let size = 0;
  try {
    if (Number(req.headers?.["content-length"]) > limit) return "overflow";
    for await (const chunk of req.iterator({ destroyOnReturn: false })) {
      const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      size += bytes.byteLength;
      if (size > limit) return "overflow";
      await consume(bytes);
    }
    return "end";
  } catch (error) {
    if (req.errored || req.destroyed) return "error";
    throw error;
  } finally {
    if (!req.readableEnded) req.resume();
  }
}
async function readBoundedBody(req, limit) {
  const chunks = [];
  const end = await streamRequestBody(req, limit, (bytes) => {
    chunks.push(bytes);
  });
  return end === "end" ? { ok: true, body: Buffer.concat(chunks) } : { ok: false, reason: end };
}
function refuseOversized(req, res, error) {
  res.shouldKeepAlive = false;
  res.once("finish", () => req.destroy());
  sendJson(res, 413, { ok: false, error });
}
async function readJsonBody(req, res, limit) {
  const read = await readBoundedBody(req, limit);
  if (!read.ok) {
    if (read.reason === "overflow") {
      refuseOversized(req, res, "request body too large");
    } else if (!res.headersSent) {
      sendJson(res, 400, { ok: false, error: "request body unreadable" });
    }
    return { ok: false };
  }
  try {
    return { ok: true, value: JSON.parse(read.body.toString("utf8")) };
  } catch {
    sendJson(res, 400, { ok: false, error: "request body is not JSON" });
    return { ok: false };
  }
}

// packages/host/src/session-delete.ts
import { SESSION_ID_RE } from "./session-name.js";
var DELETE_BODY_MAX = 4096;
var UNSUPPORTED_DELETE_MESSAGE = "session persistence does not support session deletion (SESSION_DELETE_UNSUPPORTED); SQLite session storage cannot delete individual sessions";
function errorMessage(error) {
  return error instanceof Error ? error.message : String(error);
}
function errorField(error, field) {
  if (error === null || typeof error !== "object") return void 0;
  const value = error[field];
  return typeof value === "string" ? value : void 0;
}
function unsupportedError(error) {
  return errorField(error, "code") === "SESSION_DELETE_UNSUPPORTED" || errorMessage(error).includes("SESSION_DELETE_UNSUPPORTED");
}
function writeLockConflict(error) {
  return errorField(error, "name") === "SessionAlreadyOwnedError" || errorField(error, "code") === "SESSION_ALREADY_OWNED";
}
function unknownSessionError(error) {
  return errorField(error, "name") === "WorkspaceUnknownSessionError" || errorField(error, "code") === "WORKSPACE_UNKNOWN_SESSION";
}
function releaseTimeoutError(error) {
  return errorField(error, "name") === "WorkspaceSessionReleaseTimeoutError" || errorField(error, "code") === "WORKSPACE_SESSION_RELEASE_TIMEOUT";
}
function deleteOriginError(error) {
  return errorField(error, "name") === "WorkspaceSessionDeleteOriginError" || errorField(error, "code") === "WORKSPACE_SESSION_DELETE_ORIGIN";
}
function sessionIsLive(ctx, sessionId) {
  const sessions = ctx.get("sessions");
  if (sessions === null || sessions === void 0) return false;
  if (typeof sessions.get === "function") {
    const found = sessions.get(sessionId);
    return found !== void 0 && found !== null;
  }
  if (typeof sessions.list === "function") {
    const listed = sessions.list();
    if (Array.isArray(listed)) {
      return listed.some((item) => (typeof item === "string" ? item : item?.id ?? item?.sessionId) === sessionId);
    }
  }
  return true;
}
function sessionIsArchived(ctx, sessionId) {
  const registry = ctx.get("workspaceRegistry");
  return Array.isArray(registry?.archivedSessionIds) && registry.archivedSessionIds.includes(sessionId);
}
async function unarchiveSession(ctx, sessionId) {
  const registry = ctx.get("workspaceRegistry");
  if (typeof registry?.unarchiveSession !== "function") return;
  await registry.unarchiveSession(sessionId);
}
function registryDeleteError(res, error) {
  if (unsupportedError(error)) {
    sendJson(res, 501, { ok: false, code: "SESSION_DELETE_UNSUPPORTED", error: errorMessage(error) || UNSUPPORTED_DELETE_MESSAGE });
    return true;
  }
  if (writeLockConflict(error) || releaseTimeoutError(error)) {
    sendJson(res, 409, { ok: false, code: "SESSION_DELETE_CONFLICT", retryable: true, error: errorMessage(error) || "session is locked or busy" });
    return true;
  }
  if (deleteOriginError(error)) {
    sendJson(res, 409, { ok: false, code: "SESSION_DELETE_CONFLICT", retryable: false, error: errorMessage(error) || "session cannot be deleted" });
    return true;
  }
  return false;
}
async function deleteSession(ctx, req, res, peer) {
  if (fenceRefused(ctx, req, res, peer)) return;
  const body = await readJsonBody(req, res, DELETE_BODY_MAX);
  if (!body.ok) return;
  const request = body.value !== null && typeof body.value === "object" ? body.value : null;
  const sessionId = typeof request?.sessionId === "string" ? request.sessionId : "";
  if (!SESSION_ID_RE.test(sessionId)) {
    sendJson(res, 400, { ok: false, error: "invalid session id" });
    return;
  }
  const persistence = ctx.get("sessionPersistence");
  if (persistence !== null && persistence !== void 0 && typeof persistence.capabilities === "function" && persistence.capabilities().delete !== true) {
    sendJson(res, 501, { ok: false, code: "SESSION_DELETE_UNSUPPORTED", error: UNSUPPORTED_DELETE_MESSAGE });
    return;
  }
  const registry = ctx.get("workspaceRegistry");
  if (typeof registry?.deleteSession !== "function") {
    sendJson(res, 501, { ok: false, code: "SESSION_DELETE_UNSUPPORTED", error: UNSUPPORTED_DELETE_MESSAGE });
    return;
  }
  if (sessionIsLive(ctx, sessionId)) {
    if (!sessionIsArchived(ctx, sessionId)) {
      sendJson(res, 409, { ok: false, error: "session is open" });
      return;
    }
    const events = ctx;
    if (typeof events.waterfall === "function") {
      const activity = await events.waterfall("workspace/session-activity", { sessionId }, () => Promise.resolve([]));
      if (!Array.isArray(activity) || activity.length !== 0) {
        sendJson(res, 409, { ok: false, error: "session is open" });
        return;
      }
    }
    if (!sessionIsArchived(ctx, sessionId)) {
      sendJson(res, 409, { ok: false, error: "session is open" });
      return;
    }
  }
  try {
    await registry.deleteSession(sessionId);
    sendJson(res, 200, { ok: true, ghost: false });
  } catch (error) {
    if (unknownSessionError(error)) {
      await unarchiveSession(ctx, sessionId);
      sendJson(res, 200, { ok: true, ghost: true });
      return;
    }
    if (registryDeleteError(res, error)) return;
    throw error;
  }
}
export {
  deleteSession
};
