// packages/host/src/mascot-catalog.ts
import { createHash } from "node:crypto";
import { lstatSync, readFileSync } from "node:fs";
import { join } from "node:path";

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
function cycleLength(action) {
  return action.mode === "pingpong" ? Math.max(action.frames, 2 * action.frames - 2) : action.frames;
}

// packages/host/src/mascot-catalog.ts
var hints = {
  idle: /呼吸|待机休闲|^idle$/i,
  extra: /哼歌|摇扇|照镜子|伸懒腰|泡泡|跳舞|喝茶|零食|撸猫|摇摆|挥手|踢毽|魔术|乐器/,
  waiting: /张望|发呆|等待|哼歌/,
  thinking: /思考|魔方|五子棋|踱步/,
  writing: /记录|写字|写代码|打字/,
  preparing: /忙碌|点按|准备/,
  read: /看书|阅读|清点|记录/,
  write: /写代码|写字|打字/,
  edit: /写代码|忙碌|点按/,
  terminal: /忙碌|点按|工作加班/,
  search: /张望|寻找|搜索|清点/,
  web: /张望|思考冒泡|寻找/,
  tool: /忙碌|记录|写代码/,
  typing: /写代码|记录|忙碌|打字/,
  music: /演奏|哼歌|弹琴|吉他|小提琴/,
  building: /清点|工作加班|忙碌/,
  assisting: /指挥|哼歌|忙碌/,
  conducting: /指挥|舞$|三球|魔术|魔法/,
  compacting: /清点|归档|整理|收拾|擦桌/,
  notification: /挥手|惊讶|张望|招呼|提醒/,
  happy: /庆祝|开心跃动|雀跃|烟花|开心|胜利/,
  error: /生气|叹气|失败|气急败坏|被吓|沮丧|哭/,
  sleeping: /沉眠|睡觉|熟睡|小憩/,
  waking: /惊醒|伸懒腰|睡醒/,
  "poke-left": /害羞|惊讶|点击回应.*挥手/,
  "poke-right": /点击回应|开心跃动/,
  tickle: /开心跃动|被吓|害羞|跳跃/,
  drag: /拖拽|悬空/,
  landing: /落地|重力下蹲/,
  input: /张望|发呆|哼歌/
};
function safeFile(path, max) {
  const stat = lstatSync(path);
  if (!stat.isFile() || stat.size === 0 || stat.size > max) throw new Error("Invalid pack file");
  return stat;
}
var PACK_HEADER = /^(manifest\.json|actions\.json|mappings\.json|avatar\.webp|LICENSE(?:\.txt)?)$/;
var PACK_MEDIA = /^(?:spritesheet\/[^/\\:\x00-\x1f]{1,156}\.webp|audio\/[^/\\:\x00-\x1f]{1,156}\.(?:m4a|mp3|aac|ogg|wav))$/i;
function safePath(dir, name) {
  if (!PACK_HEADER.test(name) && !PACK_MEDIA.test(name)) throw new Error("Invalid pack path");
  if (!lstatSync(dir).isDirectory() || name.includes("/") && !lstatSync(join(dir, name.split("/")[0])).isDirectory())
    throw new Error("Invalid pack directory");
  return join(dir, name);
}
function integer(value, max) {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1 || value > max) throw new Error("Invalid frame geometry");
  return value;
}
function mediaFormat(data, name) {
  if (/\.webp$/i.test(name)) {
    if (data.toString("ascii", 0, 4) !== "RIFF" || data.toString("ascii", 8, 12) !== "WEBP") throw new Error("Expected WebP");
    return "image/webp";
  }
  if (data.toString("ascii", 4, 8) === "ftyp") return "audio/mp4";
  if (data.toString("ascii", 0, 4) === "OggS") return "audio/ogg";
  if (data.toString("ascii", 8, 12) === "WAVE") return "audio/wav";
  if (data.toString("ascii", 0, 3) === "ID3" || data[0] === 255 && (data[1] & 224) === 224)
    return name.endsWith(".aac") ? "audio/aac" : "audio/mpeg";
  throw new Error("Invalid audio");
}
function readPack(dir, id, strict = false) {
  if (!packId(id)) throw new Error("Invalid pack id");
  const hash = createHash("sha256");
  function json(file) {
    const path = safePath(dir, file);
    safeFile(path, 12 * 1024 * 1024);
    const bytes = readFileSync(path);
    hash.update(bytes);
    return JSON.parse(bytes.toString("utf8"));
  }
  const avatarPath = safePath(dir, "avatar.webp");
  safeFile(avatarPath, 12 * 1024 * 1024);
  const avatar = readFileSync(avatarPath);
  mediaFormat(avatar, "avatar.webp");
  hash.update(avatar);
  const manifest = json("manifest.json");
  const source = json("actions.json");
  const maps = lstatSync(join(dir, "mappings.json"), { throwIfNoEntry: false }) ? json("mappings.json") : {};
  if (manifest.schemaVersion !== 1 || manifest.id !== id || source.schemaVersion !== 1 || !Array.isArray(source.animations) || source.animations.length === 0 || source.animations.length > 512 || !maps || typeof maps !== "object" || Array.isArray(maps)) throw new Error("Unknown mascot manifest");
  const actions = [];
  const files = [];
  const ids = /* @__PURE__ */ new Set();
  for (const row of source.animations) {
    try {
      if (!row || typeof row.id !== "string" || !row.id.trim() || row.id.length > 150 || ids.has(row.id))
        throw new Error("Invalid action id");
      const image = String(row.sources?.webp ?? "");
      if (!PACK_MEDIA.test(image) || !image.startsWith("spritesheet/")) throw new Error("Invalid image path");
      const stat = safeFile(safePath(dir, image), 12 * 1024 * 1024);
      hash.update(image).update(String(stat.size)).update(String(stat.mtimeMs));
      const meta = row.spritesheet;
      const frames = integer(meta.frameCount, 480);
      const columns = integer(meta.columns, 128);
      const width = integer(meta.frameWidth, 1280);
      const height = integer(meta.frameHeight, 1280);
      const rows = Math.ceil(frames / columns);
      if (width * columns > 16383 || height * rows > 16383 || width * height * columns * rows > 9e7)
        throw new Error("Sheet too large");
      const fps = Number(meta.fps);
      if (!(fps >= 1 && fps <= 60)) throw new Error("Invalid frame rate");
      const audio = row.sources?.audio;
      if (audio !== void 0) {
        if (!PACK_MEDIA.test(audio) || !audio.startsWith("audio/")) throw new Error("Invalid audio path");
        safeFile(safePath(dir, audio), 12 * 1024 * 1024);
      }
      const poses = Array.isArray(row.poses) && row.poses.length === frames && row.poses.every((value) => typeof value === "string" && /^[0-9a-f]{48}$/.test(value)) ? row.poses : void 0;
      const durs = Array.isArray(row.durs) && row.durs.length === frames && row.durs.every((value) => typeof value === "number" && value >= 8 && value <= 5e3) ? row.durs : void 0;
      const mode = row.mode === "pingpong" || row.mode === "once" ? row.mode : "loop";
      actions.push({
        id: row.id,
        name: String(row.name ?? row.id).slice(0, 150),
        category: String(row.category ?? "").slice(0, 60),
        frames,
        columns,
        width,
        height,
        fps,
        audio: audio !== void 0,
        poses,
        durs,
        mode,
        still: Number.isInteger(row.still) && row.still >= 0 && row.still < frames ? row.still : 0
      });
      files.push({ image, audio });
      ids.add(row.id);
    } catch (error) {
      if (strict) throw error;
      console.warn("[dsh-claude-style] skipped invalid mascot action", id, error);
    }
  }
  const defaults = {};
  for (const state of PACK_STATES) {
    const declared = maps[state];
    if (Array.isArray(declared)) {
      const chosen = declared.filter((name) => ids.has(name));
      if (chosen.length || !declared.length) {
        defaults[state] = [...new Set(chosen)];
        continue;
      }
    }
    const matches = actions.filter((action) => action.id === state || hints[state]?.test(action.name)).map((action) => action.id);
    if (matches.length) defaults[state] = matches;
  }
  const neutralId = ids.has(manifest.idleAnimationId) ? manifest.idleAnimationId : defaults.idle?.[0];
  if (!neutralId) throw new Error("An idle action is required");
  if (!maps.idle || !defaults.idle) defaults.idle = [neutralId];
  const cuts = /* @__PURE__ */ new Map();
  for (const action of actions) {
    const clip = maps.clips?.[action.id];
    if (clip === void 0) continue;
    if (!Array.isArray(clip) || clip.length !== 2 || !clip.every(Number.isInteger) || clip[0] < 0 || clip[0] >= clip[1] || clip[1] > cycleLength(action)) {
      if (strict) throw new Error("Invalid default clip");
      continue;
    }
    cuts.set(action.id, [clip[0], clip[1]]);
  }
  const models = (Array.isArray(manifest.models) ? manifest.models : [id.replace(/-pet$/, "")]).filter(
    (value) => typeof value === "string" && !!value.trim() && value.length <= 100
  ).map((value) => value.trim());
  const sourceVersion = id === "gemini" && manifest.source === "https://github.com/hunmer/aboutme-pets" && typeof manifest.version === "string" && /^[0-9a-f]{10}$/.test(manifest.version) ? manifest.version : void 0;
  const summary = { id, sourceVersion, name: String(manifest.name || id).slice(0, 60), models, count: actions.length, rev: hash.digest("hex").slice(0, 16) };
  return { summary, pack: { ...summary, actions, defaults, neutralId, defaultClips: Object.fromEntries(cuts) }, files };
}
export {
  PACK_HEADER,
  PACK_MEDIA,
  mediaFormat,
  readPack,
  safeFile,
  safePath
};
