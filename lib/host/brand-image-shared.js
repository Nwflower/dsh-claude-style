// packages/contracts/src/brand.ts
var BRAND_IMAGE_MAX_BYTES = 2 * 1024 * 1024;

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
      size += chunk.length;
      if (size > limit) {
        done = true;
        settle({ ok: false, reason: "overflow" });
        return;
      }
      chunks.push(Buffer.from(chunk));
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
export {
  IMAGE_HEADERS,
  imageBytesValid,
  matchesSignature,
  readImageUpload
};
