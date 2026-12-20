/** tree-hash.mjs — hash source inputs so local verdicts and cloud caches name the same tree (D92). */
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { filesUnder } from './file-walk.mjs'

/** Build output and run artifacts are not verdict inputs. */
export const TREES = ['packages', 'scripts', 'locale', 'docs']

/** What no walk enters: the build output, the local scratch and the editor's own state under `.claude/`. */
export const SKIPPED = new Set(['.git', '.debug', '.claude', 'node_modules', 'lib'])

function hashFiles(baseDir, files) {
  const digest = crypto.createHash('sha256')
  for (const file of files) {
    digest.update(file)
    digest.update('\0')
    digest.update(crypto.createHash('sha256').update(fs.readFileSync(path.join(baseDir, file))).digest())
  }
  return digest.digest('hex')
}

/** Sort root-relative paths so equivalent trees hash identically. */
function treeFiles(root) {
  const files = []
  // An empty extension matches every name, which is what hashing the tree wants.
  for (const dir of TREES) files.push(...filesUnder(path.join(root, dir), [''], SKIPPED))
  for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
    if (entry.isFile()) files.push(path.join(root, entry.name))
  }
  return files.map((file) => path.relative(root, file).replace(/\\/g, '/')).sort()
}

/** Hash one directory tree deterministically by relative path and content; null when absent. */
export function hashDirectory(dir, skipped = new Set()) {
  if (!fs.existsSync(dir)) return null
  const files = filesUnder(dir, [''], skipped)
    .map((file) => path.relative(dir, file).replace(/\\/g, '/'))
    .sort()
  return files.length === 0 ? null : hashFiles(dir, files)
}

/** The hash of the tree: each file's own path and content hash. */
export function treeHash(root) {
  const files = treeFiles(root)
  return { hash: hashFiles(root, files), files: files.length }
}
