// packages/host/src/brand-image-shared.ts
import { readFileSync as readFileSync2, rmSync as rmSync2, statSync } from "node:fs";

// packages/contracts/src/brand.ts
var BRAND_IMAGE_TYPES = {
  "image/png": "png",
  "image/svg+xml": "svg",
  "image/webp": "webp"
};
var BRAND_IMAGE_MAX_BYTES = 2 * 1024 * 1024;

// packages/engine/node/cache-file.ts
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join as join2, sep } from "node:path";

// packages/engine/node/harness-home.ts
import { homedir } from "node:os";
import { join } from "node:path";

// packages/engine/node/cache-file.ts
function writeAtomicFile(target, bytes, older = []) {
  const dir = dirname(target);
  mkdirSync(dir, { recursive: true, mode: 448 });
  chmodSync(dir, 448);
  const temporary = `${target}.${process.pid}.tmp`;
  try {
    writeFileSync(temporary, bytes, { mode: 384 });
    chmodSync(temporary, 384);
    renameSync(temporary, target);
  } catch (error) {
    try {
      rmSync(temporary, { force: true });
    } catch {
    }
    throw error;
  }
  for (const path of older) rmSync(path, { force: true });
}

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
function routeFailure(res, error) {
  if (res.headersSent) res.destroy();
  else sendJson(res, 500, { ok: false, error: error instanceof Error ? error.message : String(error) });
}
function methodRefused(req, res, methods) {
  if (req.method !== void 0 && methods.includes(req.method)) return false;
  res.writeHead(405, { allow: methods.join(", ") });
  res.end();
  return true;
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
async function readRequestBody(req, limit) {
  const read = await readBoundedBody(req, limit);
  return read.ok ? read.body : null;
}

// packages/host/src/brand-image-shared.ts
var IMAGE_HEADERS = {
  "cache-control": "no-cache",
  "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; sandbox",
  "x-content-type-options": "nosniff"
};
var SIGNATURES = {
  "image/png": [{ offset: 0, bytes: Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]) }],
  "image/webp": [{ offset: 0, bytes: Buffer.from("RIFF", "latin1") }, { offset: 8, bytes: Buffer.from("WEBP", "latin1") }]
};
function matchesSignature(type, bytes) {
  const marks = SIGNATURES[type];
  if (marks === void 0) return true;
  return marks.every(({ offset, bytes: expected }) => bytes.subarray(offset, offset + expected.length).equals(expected));
}
function imageBytesValid(type, bytes) {
  return bytes.length > 0 && bytes.length <= BRAND_IMAGE_MAX_BYTES && matchesSignature(type, bytes);
}
async function readImageUpload(req, res) {
  const type = (req.headers["content-type"] ?? "").split(";")[0].trim().toLowerCase();
  if (!Object.hasOwn(BRAND_IMAGE_TYPES, type)) {
    sendJson(res, 415, { ok: false, error: "unsupported image type" });
    return null;
  }
  const bytes = await readRequestBody(req, BRAND_IMAGE_MAX_BYTES);
  if (bytes === null) {
    refuseOversized(req, res, "image too large");
    return null;
  }
  if (!imageBytesValid(type, bytes)) {
    sendJson(res, 400, { ok: false, error: "not an image of the declared type" });
    return null;
  }
  return { type, bytes };
}
function brandImageFile(path, type) {
  const stat = statSync(path, { throwIfNoEntry: false });
  if (!stat?.isFile()) return null;
  const state = { type, version: `${Math.round(stat.mtimeMs)}-${stat.size}` };
  return { path, state, size: stat.size };
}
function findBrandImage(pathFor) {
  for (const [type, extension] of Object.entries(BRAND_IMAGE_TYPES)) {
    const file = brandImageFile(pathFor(extension), type);
    if (file) return file;
  }
  return null;
}
function writeBrandImage(pathFor, type, bytes) {
  const extension = BRAND_IMAGE_TYPES[type];
  const target = pathFor(extension);
  const siblings = Object.values(BRAND_IMAGE_TYPES).filter((other) => other !== extension).map(pathFor);
  writeAtomicFile(target, bytes, siblings);
  return target;
}
function serveImage(slot, req, res) {
  let image;
  if (slot.read) {
    try {
      image = slot.read();
    } catch {
      image = null;
    }
  } else {
    const file = findBrandImage(slot.pathFor);
    if (file) image = { state: file.state, bytes: readFileSync2(file.path) };
  }
  if (!image) {
    res.writeHead(404, { "cache-control": "no-store" });
    res.end();
    return;
  }
  res.writeHead(200, { ...IMAGE_HEADERS, "content-type": image.state.type, "content-length": String(image.bytes.byteLength) });
  res.end(req.method === "HEAD" ? void 0 : image.bytes);
}
function brandImageRoute(ctx, path, resolveSlot) {
  return {
    kind: "exact",
    path,
    async handler(req, res, peer) {
      if (methodRefused(req, res, ["GET", "HEAD", "PUT", "DELETE"]) || fenceRefused(ctx, req, res, peer)) return;
      const slot = resolveSlot(req);
      if (!slot) return sendJson(res, 400, { ok: false, error: "invalid preset id or slot" });
      try {
        if (req.method === "PUT") {
          const upload = await readImageUpload(req, res);
          if (!upload) return;
          const target = writeBrandImage(slot.pathFor, upload.type, upload.bytes);
          sendJson(res, 200, slot.written(target, upload.type));
        } else if (req.method === "DELETE") {
          for (const extension of Object.values(BRAND_IMAGE_TYPES)) rmSync2(slot.pathFor(extension), { force: true });
          sendJson(res, 200, slot.removed());
        } else serveImage(slot, req, res);
      } catch (error) {
        routeFailure(res, error);
      }
    }
  };
}
export {
  brandImageFile,
  brandImageRoute,
  findBrandImage,
  imageBytesValid
};
