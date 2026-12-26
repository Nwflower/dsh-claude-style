/**
 * One mascot import's private directory. Entries are named, measured and checked
 * as their bytes arrive, so an upload costs the memory of one network chunk.
 */
import { closeSync, lstatSync, mkdirSync, mkdtempSync, openSync, rmSync, rmdirSync, writeFileSync } from 'node:fs'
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

/** Open a staging directory beside the installed packs, so publishing it is one rename. */
export function createPackStage(root: string) {
  const path = mkdtempSync(join(root, '.incoming-'))
  const files: string[] = []
  const directories: string[] = []
  const names = new Set<string>()
  let total = 0
  /** The entry being written; an upload that ends early leaves one open. */
  let descriptor: number | null = null

  function close() {
    if (descriptor === null) return
    const open = descriptor
    descriptor = null
    closeSync(open)
  }

  /** Admit one entry by name and answer where its bytes go. */
  function open(key: string, file: boolean): MultipartSink {
    const canonical = key.normalize('NFC').toLowerCase()
    if (!file || files.length >= MAX_ENTRIES || /[\0-\x1f\\:]/.test(key) ||
        key.split('/').some(part => part === '.' || part === '..' || !part) || names.has(canonical))
      throw new Error('Invalid pack entry')
    names.add(canonical)
    if (!(PACK_HEADER.test(key) || PACK_MEDIA.test(key))) throw new Error('Unexpected pack path')
    const target = join(path, key)
    const parent = dirname(target)
    if (parent !== path && !directories.includes(parent)) {
      mkdirSync(parent, { mode: 0o700 })
      directories.push(parent)
    }
    files.push(target)
    const output = openSync(target, 'wx', 0o600)
    descriptor = output
    let size = 0
    /** The signature gathered so far; null once it is checked, or for a file that has none. */
    let signature: Buffer | null = PACK_MEDIA.test(key) || key === 'avatar.webp' ? Buffer.alloc(0) : null
    return {
      write(bytes) {
        size += bytes.length
        total += bytes.length
        if (size > MAX_ENTRY || total > MAX_IMPORT) throw new Error('Invalid pack entry')
        if (signature !== null) {
          signature = Buffer.concat([signature, bytes.subarray(0, SIGNATURE_BYTES - signature.length)])
          if (signature.length === SIGNATURE_BYTES) {
            mediaFormat(signature, key)
            signature = null
          }
        }
        writeFileSync(output, bytes)
      },
      end() {
        if (size === 0) throw new Error('Invalid pack entry')
        if (signature !== null) mediaFormat(signature, key)
        close()
      },
    }
  }

  /** Remove only the files and directories this import created, never a recursive tree. */
  function clear() {
    close()
    for (const file of files.reverse()) rmSync(file, { force: true })
    for (const directory of [path, ...directories].reverse()) {
      if (lstatSync(directory, { throwIfNoEntry: false })?.isDirectory()) rmdirSync(directory)
    }
  }

  return { path, open, clear }
}
