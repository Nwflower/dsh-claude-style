// packages/host/src/brand-image-shared.ts
import { rmSync as rmSync2 } from "node:fs";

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
function sendJson(res, status, payload, method) {
  const body = Buffer.from(JSON.stringify(payload));
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "content-length": String(body.byteLength),
    "cache-control": "no-store"
  });
  res.end(method === "HEAD" ? void 0 : body);
}
function readBoundedBody(req, limit) {
  return new Promise((settle) => {
    const chunks = [];
    let size = 0;
    let done = false;
    req.on("data", (chunk) => {
      if (done) return;
      const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, "utf8");
      size += bytes.byteLength;
      if (size > limit) {
        done = true;
        settle({ ok: false, reason: "overflow" });
        return;
      }
      chunks.push(bytes);
    });
    req.on("end", () => {
      if (done) return;
      done = true;
      settle({ ok: true, body: Buffer.concat(chunks) });
    });
    req.on("error", () => {
      if (done) return;
      done = true;
      settle({ ok: false, reason: "error" });
    });
  });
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
  if (type !== "image/png" && type !== "image/svg+xml" && type !== "image/webp") {
    sendJson(res, 415, { ok: false, error: "unsupported image type" });
    return null;
  }
  const bytes = await readRequestBody(req, BRAND_IMAGE_MAX_BYTES);
  if (bytes === null) {
    res.once("finish", () => req.destroy());
    sendJson(res, 413, { ok: false, error: "image too large" });
    return null;
  }
  if (!imageBytesValid(type, bytes)) {
    sendJson(res, 400, { ok: false, error: "not an image of the declared type" });
    return null;
  }
  return { type, bytes };
}
function imageVersionOf(stat) {
  return `${Math.round(stat.mtimeMs)}-${stat.size}`;
}
function writeBrandImage(pathFor, type, bytes) {
  const extension = BRAND_IMAGE_TYPES[type];
  const target = pathFor(extension);
  const siblings = Object.values(BRAND_IMAGE_TYPES).filter((other) => other !== extension).map(pathFor);
  writeAtomicFile(target, bytes, siblings);
  return target;
}
function removeBrandImage(pathFor) {
  for (const extension of Object.values(BRAND_IMAGE_TYPES)) rmSync2(pathFor(extension), { force: true });
}
function sendImageResponse(req, res, type, bytes) {
  res.writeHead(200, { ...IMAGE_HEADERS, "content-type": type, "content-length": String(bytes.byteLength) });
  res.end(req.method === "HEAD" ? void 0 : bytes);
}
export {
  IMAGE_HEADERS,
  imageBytesValid,
  imageVersionOf,
  matchesSignature,
  readImageUpload,
  removeBrandImage,
  sendImageResponse,
  writeBrandImage
};
