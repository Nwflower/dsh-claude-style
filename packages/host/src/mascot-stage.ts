/**
 * One mascot import's private directory. Entries are named, measured and checked
 * as their bytes arrive, so an upload costs the memory of one network chunk.
 */
import { mkdtempSync } from 'node:fs'
import { mkdir, open as openFile, rm, rmdir, type FileHandle } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type { MultipartSink } from '@dsh-claude-style/engine/node/multipart'
import { PACK_HEADER, PACK_MEDIA, mediaFormat } from './mascot-catalog.js'

/** Most file bytes one import may carry. */
export const MAX_IMPORT = 448 * 1024 * 1024
/** Most bytes of one file in a pack. */
export const MAX_ENTRY = 12 * 1024 * 1024
const MAX_ENTRIES = 1100
/** Leading bytes `mediaFormat` reads a signature from. */
const SIGNATURE_BYTES = 12

export class PackTooLarge extends Error {}

/** Open a staging directory beside the installed packs, so publishing it is one rename. */
export function createPackStage(root: string) {
  const path = mkdtempSync(join(root, '.incoming-'))
  const files: string[] = []
  const directories: string[] = []
  const names = new Set<string>()
  let total = 0
  /** The entry being written; an upload that ends early leaves one open. */
  let descriptor: FileHandle | null = null

  async function close() {
    if (descriptor === null) return
    const open = descriptor
    descriptor = null
    await open.close()
  }

  /** Admit one entry by name and answer where its bytes go. */
  async function open(key: string, file: boolean): Promise<MultipartSink> {
    const canonical = key.normalize('NFC').toLowerCase()
    if (!file || files.length >= MAX_ENTRIES || /[\0-\x1f\\:]/.test(key) ||
        key.split('/').some(part => part === '.' || part === '..' || !part) || names.has(canonical))
      throw new Error('Invalid pack entry')
    names.add(canonical)
    if (!(PACK_HEADER.test(key) || PACK_MEDIA.test(key))) throw new Error('Unexpected pack path')
    const target = join(path, key)
    const parent = dirname(target)
    if (parent !== path && !directories.includes(parent)) {
      await mkdir(parent, { mode: 0o700 })
      directories.push(parent)
    }
    const output = await openFile(target, 'wx', 0o600)
    files.push(target)
    descriptor = output
    let size = 0
    /** The signature gathered so far; null once it is checked, or for a file that has none. */
    let signature: Buffer | null = PACK_MEDIA.test(key) || key === 'avatar.webp' ? Buffer.alloc(0) : null
    return {
      write(bytes) {
        size += bytes.length
        total += bytes.length
        if (total > MAX_IMPORT) throw new PackTooLarge('Pack exceeds 448 MiB')
        if (size > MAX_ENTRY) throw new PackTooLarge('Invalid pack entry')
        if (signature !== null) {
          signature = Buffer.concat([signature, bytes.subarray(0, SIGNATURE_BYTES - signature.length)])
          if (signature.length === SIGNATURE_BYTES) {
            mediaFormat(signature, key)
            signature = null
          }
        }
        return output.writeFile(bytes)
      },
      end() {
        if (size === 0) throw new Error('Invalid pack entry')
        if (signature !== null) mediaFormat(signature, key)
        return close()
      },
    }
  }

  /** Remove only the files and directories this import created, never a recursive tree. */
  async function clear() {
    await close()
    for (const file of files.reverse()) await rm(file, { force: true })
    for (const directory of [path, ...directories].reverse()) await rmdir(directory)
  }

  return { path, open, clear }
}
