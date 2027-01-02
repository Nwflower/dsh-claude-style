// packages/host/src/mascot-routes.ts
import { lstatSync, mkdirSync as mkdirSync2, mkdtempSync, readFileSync as readFileSync2, readdirSync, renameSync as renameSync2, rmdirSync } from "node:fs";
import { join as join3 } from "node:path";

// packages/contracts/src/mascot-packs.ts
var PACK_STATES = [
  "idle",
  "extra",
  "waiting",
  "thinking",
  "writing",
  "preparing",
  "read",
  "write",
  "edit",
  "terminal",
  "search",
  "web",
  "tool",
  "typing",
  "music",
  "building",
  "assisting",
  "conducting",
  "compacting",
  "notification",
  "happy",
  "error",
  "sleeping",
  "waking",
  "poke-left",
  "poke-right",
  "tickle",
  "drag",
  "landing",
  "input"
];
var packId = (value) => typeof value === "string" && /^[a-z0-9][a-z0-9_-]{0,47}$/.test(value) && !Object.hasOwn(Object.prototype, value);
var defaultOptions = () => ({ id: "", size: 100, sound: false, routes: {}, pools: {}, clips: {} });
var validAction = (value) => typeof value === "string" && value.length > 0 && value.length <= 150;
function validClip(value, length) {
  return Array.isArray(value) && value.length === 2 && value.every(Number.isInteger) && value[0] >= 0 && value[0] < value[1] && value[1] <= length;
}
function cycleLength(action) {
  return action.mode === "pingpong" ? Math.max(action.frames, 2 * action.frames - 2) : action.frames;
}
function readClips(raw, preferred) {
  const clips = /* @__PURE__ */ new Map();
  function collect(entries) {
    if (!entries || typeof entries !== "object" || Array.isArray(entries)) return;
    for (const [name, value] of Object.entries(entries)) {
      if (clips.size >= 512) break;
      if (validAction(name) && validClip(value, 958) && !clips.has(name)) clips.set(name, value);
    }
  }
  collect(raw);
  const legacy = raw;
  for (const mode of [preferred, preferred === "quiet" ? "active" : "quiet"]) {
    const states = legacy?.[mode];
    if (!states || typeof states !== "object" || Array.isArray(states)) continue;
    for (const state of PACK_STATES) collect(states[state]);
  }
  return Object.fromEntries(clips);
}
function normalizeOptions(input) {
  const clean = defaultOptions();
  if (!input || typeof input !== "object") return clean;
  const data = input;
  for (const [id, raw] of Object.entries(data.clips ?? {})) {
    if (!packId(id)) continue;
    const clips = readClips(raw, data.behavior === "quiet" ? "quiet" : "active");
    if (Object.keys(clips).length) clean.clips[id] = clips;
  }
  if (packId(data.id)) clean.id = data.id;
  if (Number.isFinite(data.size)) clean.size = Math.round(Math.min(160, Math.max(60, data.size)));
  clean.sound = data.sound === true;
  for (const [model, id] of Object.entries(data.routes ?? {})) {
    if (model.trim() && model.length <= 150 && model !== "__proto__" && packId(id)) clean.routes[model.trim().toLowerCase()] = id;
  }
  const ids = /* @__PURE__ */ new Set([...Object.keys(data.pools ?? {}), ...Object.keys(data.quiet ?? {})]);
  for (const id of ids) {
    if (!packId(id)) continue;
    const dest = {};
    for (const state of PACK_STATES) {
      const legacy = data.quiet?.[id]?.[state];
      const pool = data.pools?.[id]?.[state] ?? (legacy === null ? { actions: [] } : validAction(legacy) ? { actions: [legacy] } : void 0);
      if (!pool || !Array.isArray(pool.actions)) continue;
      const actions = [...new Set(pool.actions.filter(validAction))].slice(0, 512);
      if (actions.length || !pool.actions.length) dest[state] = { actions };
    }
    clean.pools[id] = dest;
  }
  return clean;
}
function poolFor(pack, options, state) {
  const choice = options.pools[pack.id]?.[state];
  const defaults = pack.defaults[state] ?? [];
  if (!choice) return { actions: defaults };
  if (!choice.actions.length) return { actions: [] };
  const available = new Set(pack.actions.map((action) => action.id));
  const actions = choice.actions.filter((id) => available.has(id));
  return { actions: actions.length ? actions : defaults };
}
function editScene(pack, options, edit) {
  const { state, id, rev } = edit;
  if (pack.id !== id || rev !== pack.rev || !PACK_STATES.includes(state)) return null;
  const next = normalizeOptions(options);
  const pool = poolFor(pack, next, state);
  if (edit.op === "reset") {
    delete next.pools[id]?.[state];
  } else {
    const action = pack.actions.find((a) => a.id === edit.action);
    if (!action) return null;
    if (edit.op === "select" && typeof edit.checked === "boolean") {
      const actions = new Set(pool.actions);
      if (edit.checked) actions.add(action.id);
      else actions.delete(action.id);
      const own = next.pools[id] ??= {};
      own[state] = { actions: [...actions] };
    } else if (edit.op === "trim") {
      const length = cycleLength(action);
      const clip = edit.clip;
      if (clip !== void 0 && !validClip(clip, length)) return null;
      const base = pack.defaultClips?.[action.id] ?? [0, length];
      const range = clip ?? [0, length];
      if (range[0] === base[0] && range[1] === base[1]) delete next.clips[id]?.[action.id];
      else next.clips[id] = { ...next.clips[id], [action.id]: range };
    } else return null;
  }
  return normalizeOptions(next);
}

// packages/contracts/src/package.ts
var PACKAGE_NAME = "dsh-claude-style";

// packages/contracts/src/routes.ts
var ROUTE_ROOT = `/${PACKAGE_NAME}`;
function deployRootOf(documentBase) {
  return new URL(".", documentBase).href;
}
var DOCUMENT_BASE = globalThis.document?.baseURI;
var DEPLOY_ROOT = typeof DOCUMENT_BASE === "string" ? deployRootOf(DOCUMENT_BASE) : null;
function routePrefixUnder(deployRoot) {
  return deployRoot === null ? ROUTE_ROOT : new URL(ROUTE_ROOT.slice(1), deployRoot).pathname;
}
var ROUTE_PREFIX = routePrefixUnder(DEPLOY_ROOT);
var MASCOT_PACK_PATH = `${ROUTE_PREFIX}/mascot-packs`;
var USERNAME_PATH = `${ROUTE_PREFIX}/username`;
var SESSION_DELETE_PATH = `${ROUTE_PREFIX}/session-delete`;
var USAGE_PATH = `${ROUTE_PREFIX}/usage`;
var SESSION_SEARCH_PATH = `${ROUTE_PREFIX}/session-search`;
var BRAND_PATH = `${ROUTE_PREFIX}/brand`;
var BRAND_MARK_PATH = `${ROUTE_PREFIX}/brand/mark`;
var BRAND_WORDMARK_PATH = `${ROUTE_PREFIX}/brand/wordmark`;
var BRANDING_ASSET_PATH = `${ROUTE_PREFIX}/branding/asset`;
var BRANDING_STATUS_PATH = `${ROUTE_PREFIX}/branding/status`;
var APPEARANCE_OVERLAY_PATH = `${ROUTE_PREFIX}/appearance-overlays`;
var PEAKRATE_PATH = `${ROUTE_PREFIX}/peakrate`;
var PRICES_PATH = `${ROUTE_PREFIX}/prices`;
var SESSION_COST_PATH = `${ROUTE_PREFIX}/session-cost`;
var FONT_FILES_PATH = `${ROUTE_PREFIX}/fonts/`;
var WEBFONTS_PATH = `${ROUTE_PREFIX}/webfonts`;
var SOUND_PATH = `${ROUTE_PREFIX}/sound`;
var SESSION_PANEL_PATH = `${ROUTE_PREFIX}/session-panel`;
var SESSION_COMPACT_PATH = `${ROUTE_PREFIX}/session-compact`;
var SESSION_REVISIONS_PATH = `${ROUTE_PREFIX}/session-revisions`;
var SESSION_REWIND_PLAN_PATH = `${ROUTE_PREFIX}/session-rewind-plan`;
var SESSION_REWIND_COMMIT_PATH = `${ROUTE_PREFIX}/session-rewind-commit`;
var SESSION_REWIND_ACTIVATE_PATH = `${ROUTE_PREFIX}/session-rewind-activate`;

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
function routeFailure(res, error) {
  if (res.headersSent) res.destroy();
  else sendJson(res, 500, { ok: false, error: error instanceof Error ? error.message : String(error) });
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

// packages/engine/node/multipart.ts
import { MIMEType } from "node:util";
var CRLF = Buffer.from("\r\n");
var HEADERS_END = Buffer.from("\r\n\r\n");
var CLOSING = Buffer.from("--");
var HEADERS_MAX = 16 * 1024;
var DISPOSITION = /^content-disposition: *form-data; *name="([^"]*)"(; *filename="[^"]*")? *$/im;
function multipartBoundary(contentType) {
  if (!contentType) return null;
  try {
    const type = new MIMEType(contentType);
    const boundary = type.params.get("boundary");
    if (type.essence !== "multipart/form-data" || !boundary || boundary.length > 70) return null;
    return boundary;
  } catch {
    return null;
  }
}
function unescapeName(value) {
  return value.replace(/%0a/gi, "\n").replace(/%0d/gi, "\r").replace(/%22/g, '"');
}
function createMultipartParser(boundary, open) {
  const delimiter = Buffer.from(`\r
--${boundary}`);
  let held = CRLF;
  let sink = null;
  let state = "start";
  const malformed = () => new Error("Malformed multipart body");
  async function step() {
    if (state === "start") {
      if (held.length < delimiter.length) return false;
      if (!held.subarray(0, delimiter.length).equals(delimiter)) throw malformed();
      held = held.subarray(delimiter.length);
      state = "delimited";
      return true;
    }
    if (state === "delimited") {
      if (held.length < 2) return false;
      const mark = held.subarray(0, 2);
      if (mark.equals(CLOSING)) state = "closed";
      else if (mark.equals(CRLF)) state = "headers";
      else throw malformed();
      held = held.subarray(2);
      return true;
    }
    if (state === "headers") {
      const end = held.indexOf(HEADERS_END);
      if (end > HEADERS_MAX || end === -1 && held.length >= HEADERS_MAX + HEADERS_END.length) throw malformed();
      if (end === -1) return false;
      const match = DISPOSITION.exec(held.toString("utf8", 0, end).replaceAll("\r\n", "\n"));
      if (match === null) throw malformed();
      sink = await open(unescapeName(match[1]), match[2] !== void 0);
      held = held.subarray(end + HEADERS_END.length);
      state = "body";
      return true;
    }
    if (state === "body") {
      let end = held.indexOf(delimiter);
      while (end !== -1) {
        const mark = held.subarray(end + delimiter.length, end + delimiter.length + 2);
        if (mark.length < 2 || mark.equals(CLOSING) || mark.equals(CRLF)) break;
        end = held.indexOf(delimiter, end + 1);
      }
      let settled = end;
      if (end === -1) {
        settled = held.length;
        const from = Math.max(0, held.length - delimiter.length + 1);
        const tail = held.indexOf(13, from);
        if (tail !== -1) settled = tail;
      }
      if (settled > 0) {
        await sink?.write(held.subarray(0, settled));
        held = held.subarray(settled);
      }
      if (end === -1 || held.length < delimiter.length + 2) return false;
      await sink?.end();
      sink = null;
      held = held.subarray(delimiter.length);
      state = "delimited";
      return true;
    }
    held = held.subarray(held.length);
    return false;
  }
  return {
    async write(chunk) {
      held = held.length === 0 ? chunk : Buffer.concat([held, chunk]);
      while (await step()) ;
    },
    /** Refuse a body that stopped before its closing delimiter. */
    end() {
      if (state !== "closed") throw malformed();
    }
  };
}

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

// packages/host/src/mascot-routes.ts
import { pluginPath } from "./paths.js";
import { mediaFormat, readPack, safeFile, safePath } from "./mascot-catalog.js";
import { MAX_ENTRY, MAX_IMPORT, PackTooLarge, createPackStage } from "./mascot-stage.js";
var FRAMING_BYTES = 1024 * 1024;
var MAX_PREFS = 2 * 1024 * 1024;
function archiveGemini(root, revision) {
  const current = join3(root, "gemini");
  if (!lstatSync(root).isDirectory() || !lstatSync(current).isDirectory()) throw new Error("Missing Gemini");
  const { summary } = readPack(current, "gemini");
  if (revision !== summary.rev || !summary.sourceVersion) throw new Error("Gemini changed");
  const backup = mkdtempSync(join3(root, ".backup-"));
  const archived = join3(backup, "gemini");
  try {
    renameSync2(current, archived);
  } catch (error) {
    rmdirSync(backup);
    throw error;
  }
  return () => {
    renameSync2(archived, current);
    rmdirSync(backup);
  };
}
async function importPack(root, req, replace) {
  const boundary = multipartBoundary(req.headers["content-type"]);
  if (boundary === null) throw new Error("Expected a mascot folder");
  const stage = createPackStage(root);
  let installed = false;
  try {
    const parser = createMultipartParser(boundary, stage.open);
    const end = await streamRequestBody(req, MAX_IMPORT + FRAMING_BYTES, parser.write);
    if (end === "overflow") throw new PackTooLarge("Pack exceeds 448 MiB");
    if (end === "error") throw new Error("The upload was interrupted");
    parser.end();
    const manifest = JSON.parse(readFileSync2(safePath(stage.path, "manifest.json"), "utf8"));
    const id = manifest.id;
    if (!packId(id)) throw new Error("Invalid mascot id");
    const { summary } = readPack(stage.path, id, true);
    const path = join3(root, id);
    if (replace === null && lstatSync(path, { throwIfNoEntry: false })) throw new Error("This mascot id already exists");
    if (replace !== null && !summary.sourceVersion) throw new Error("Unknown Gemini version");
    const restore = replace === null ? void 0 : archiveGemini(root, replace);
    try {
      renameSync2(stage.path, path);
    } catch (error) {
      restore?.();
      throw error;
    }
    installed = true;
    return id;
  } finally {
    if (!installed) await stage.clear();
  }
}
function mascotRoutes(ctx) {
  const root = pluginPath(ctx, "mascots");
  const prefs = pluginPath(ctx, "mascot-preferences.json");
  const cache = /* @__PURE__ */ new Map();
  const options = () => {
    if (!lstatSync(prefs, { throwIfNoEntry: false })) return normalizeOptions(null);
    safeFile(prefs, MAX_PREFS);
    return normalizeOptions(JSON.parse(readFileSync2(prefs, "utf8")));
  };
  const problems = [];
  let scanned = false;
  const scan = () => {
    problems.length = 0;
    cache.clear();
    if (lstatSync(root, { throwIfNoEntry: false })?.isDirectory()) {
      for (const name of readdirSync(root)) {
        if (!packId(name)) continue;
        try {
          cache.set(name, readPack(join3(root, name), name));
        } catch (error) {
          problems.push(name);
          console.warn("[dsh-claude-style] mascot unavailable", name, error);
        }
      }
    }
    scanned = true;
  };
  const catalogue = (res, added) => {
    if (!scanned || added) scan();
    sendJson(res, 200, { ok: true, singlePool: true, packs: [...cache.values()].map((entry) => entry.summary), options: options(), problems, added });
  };
  async function handle(req, res) {
    const query = new URL(req.url ?? "/", "http://local").searchParams;
    if (req.method === "DELETE") {
      try {
        archiveGemini(root, query.get("rev") ?? "");
      } catch {
        return sendJson(res, 409, { ok: false, error: "Gemini changed" });
      }
      scan();
      return catalogue(res);
    }
    if (req.method === "PUT" || req.method === "PATCH") {
      const data = await readJsonBody(req, res, MAX_PREFS);
      if (!data.ok) return;
      if (!data.value || typeof data.value !== "object" || Array.isArray(data.value)) return sendJson(res, 400, { ok: false });
      const edit = data.value;
      if (req.method === "PATCH" && !scanned) scan();
      const pack = cache.get(edit.id)?.pack;
      const value = req.method === "PUT" ? normalizeOptions({ ...options(), ...data.value }) : pack && editScene(pack, options(), edit);
      if (!value) return sendJson(res, 400, { ok: false });
      const bytes = Buffer.from(JSON.stringify(value));
      if (bytes.length > MAX_PREFS) return sendJson(res, 413, { ok: false });
      writeAtomicFile(prefs, bytes);
      sendJson(res, 200, { ok: true, options: value });
      return;
    }
    if (req.method === "POST") {
      mkdirSync2(root, { recursive: true, mode: 448 });
      if (!lstatSync(root).isDirectory()) throw new Error("Invalid mascot root");
      try {
        const added = await importPack(root, req, query.get("replace"));
        catalogue(res, added);
      } catch (error) {
        if (error instanceof PackTooLarge) return refuseOversized(req, res, error.message);
        sendJson(res, 400, {
          ok: false,
          error: error instanceof Error && !("code" in error) ? error.message : "Invalid mascot folder"
        });
      }
      return;
    }
    const id = query.get("id");
    if (id === null && query.has("refresh")) scan();
    if (id === null) return catalogue(res);
    if (!scanned) scan();
    const entry = cache.get(id);
    if (!entry || query.get("rev") !== entry.summary.rev) return sendJson(res, 404, { ok: false });
    const index = query.get("file");
    if (index === null) return sendJson(res, 200, { ok: true, pack: entry.pack });
    const item = /^\d{1,4}$/.test(index) ? entry.files[Number(index)] : void 0;
    const file = index === "avatar" ? "avatar.webp" : query.has("sound") ? item?.audio : item?.image;
    if (!file || !lstatSync(root, { throwIfNoEntry: false })?.isDirectory()) return sendJson(res, 404, { ok: false });
    try {
      const path = safePath(join3(root, id), file);
      safeFile(path, MAX_ENTRY);
      const data = readFileSync2(path);
      res.writeHead(200, {
        "content-type": mediaFormat(data, file),
        "content-length": String(data.length),
        "cache-control": "private, max-age=86400",
        "x-content-type-options": "nosniff"
      });
      res.end(data);
    } catch {
      sendJson(res, 404, { ok: false });
    }
  }
  return {
    path: MASCOT_PACK_PATH,
    handler: (req, res) => handle(req, res).catch((error) => routeFailure(res, error))
  };
}
export {
  mascotRoutes
};
