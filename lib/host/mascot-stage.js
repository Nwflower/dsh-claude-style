// packages/host/src/mascot-stage.ts
import { mkdtempSync } from "node:fs";
import { mkdir, open as openFile, rm, rmdir } from "node:fs/promises";
import { dirname, join } from "node:path";
import { PACK_HEADER, PACK_MEDIA, mediaFormat } from "./mascot-catalog.js";
var MAX_IMPORT = 448 * 1024 * 1024;
var MAX_ENTRY = 12 * 1024 * 1024;
var MAX_ENTRIES = 1100;
var SIGNATURE_BYTES = 12;
var PackTooLarge = class extends Error {
};
function createPackStage(root) {
  const path = mkdtempSync(join(root, ".incoming-"));
  const files = [];
  const directories = [];
  const names = /* @__PURE__ */ new Set();
  let total = 0;
  let descriptor = null;
  async function close() {
    if (descriptor === null) return;
    const open2 = descriptor;
    descriptor = null;
    await open2.close();
  }
  async function open(key, file) {
    const canonical = key.normalize("NFC").toLowerCase();
    if (!file || files.length >= MAX_ENTRIES || /[\0-\x1f\\:]/.test(key) || key.split("/").some((part) => part === "." || part === ".." || !part) || names.has(canonical))
      throw new Error("Invalid pack entry");
    names.add(canonical);
    if (!(PACK_HEADER.test(key) || PACK_MEDIA.test(key))) throw new Error("Unexpected pack path");
    const target = join(path, key);
    const parent = dirname(target);
    if (parent !== path && !directories.includes(parent)) {
      await mkdir(parent, { mode: 448 });
      directories.push(parent);
    }
    const output = await openFile(target, "wx", 384);
    files.push(target);
    descriptor = output;
    let size = 0;
    let signature = PACK_MEDIA.test(key) || key === "avatar.webp" ? Buffer.alloc(0) : null;
    return {
      write(bytes) {
        size += bytes.length;
        total += bytes.length;
        if (total > MAX_IMPORT) throw new PackTooLarge("Pack exceeds 448 MiB");
        if (size > MAX_ENTRY) throw new PackTooLarge("Invalid pack entry");
        if (signature !== null) {
          signature = Buffer.concat([signature, bytes.subarray(0, SIGNATURE_BYTES - signature.length)]);
          if (signature.length === SIGNATURE_BYTES) {
            mediaFormat(signature, key);
            signature = null;
          }
        }
        return output.writeFile(bytes);
      },
      end() {
        if (size === 0) throw new Error("Invalid pack entry");
        if (signature !== null) mediaFormat(signature, key);
        return close();
      }
    };
  }
  async function clear() {
    await close();
    for (const file of files.reverse()) await rm(file, { force: true });
    for (const directory of [path, ...directories].reverse()) await rmdir(directory);
  }
  return { path, open, clear };
}
export {
  MAX_ENTRY,
  MAX_IMPORT,
  PackTooLarge,
  createPackStage
};
