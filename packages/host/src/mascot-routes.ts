import { lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, rmdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { normalizeOptions, packId } from '@dsh-claude-style/contracts/mascot-packs'
import { MASCOT_PACK_PATH } from '@dsh-claude-style/contracts/routes'
import type { DshContext, DshRequest, DshResponse } from '@dsh-claude-style/engine/node/dsh'
import { readJsonBody, readRequestBody, routeFailure, sendJson } from '@dsh-claude-style/engine/node/http'
import { writeAtomicFile } from '@dsh-claude-style/engine/node/cache-file'
import { pluginPath } from './paths.js'
import { PACK_HEADER, PACK_MEDIA, mediaFormat, readPack, safeFile, safePath } from './mascot-catalog.js'

const MAX_IMPORT = 448 * 1024 * 1024
const MAX_ENTRY = 12 * 1024 * 1024
const MAX_PREFS = 2 * 1024 * 1024

/** Remove only the files and directories this import created, never a recursive tree. */
function clearStage(stage: string, files: string[], directories: string[]) {
  for (const path of files.reverse()) rmSync(path, { force: true })
  for (const path of directories.reverse()) {
    if (lstatSync(path, { throwIfNoEntry: false })?.isDirectory()) rmdirSync(path)
  }
  if (lstatSync(stage, { throwIfNoEntry: false })?.isDirectory()) rmdirSync(stage)
}

/** The browser unpacks ZIPs. Directory and archive uploads share this bounded media boundary. */
async function importPack(root: string, req: DshRequest) {
  const type = req.headers['content-type'] ?? ''
  if (!type.startsWith('multipart/form-data;')) throw new Error('Expected a mascot folder')
  const body = await readRequestBody(req, MAX_IMPORT + 1024 * 1024)
  if (!body) throw new Error('Pack exceeds 448 MiB')
  const data = await new Response(new Uint8Array(body), { headers: { 'Content-Type': type } }).formData()
  const stage = mkdtempSync(join(root, '.incoming-'))
  const files: string[] = []
  const directories: string[] = []
  let installed = false
  try {
    let count = 0
    let total = 0
    const names = new Set<string>()
    for (const [key, value] of data.entries()) {
      total += typeof value === 'string' ? 0 : value.size
      const canonical = key.normalize('NFC').toLowerCase()
      if (typeof value === 'string' || ++count > 1100 || !value.size || value.size > MAX_ENTRY || total > MAX_IMPORT ||
          /[\0-\x1f\\:]/.test(key) || key.split('/').some(part => part === '.' || part === '..' || !part) || names.has(canonical))
        throw new Error('Invalid pack entry')
      names.add(canonical)
      if (!(PACK_HEADER.test(key) || PACK_MEDIA.test(key))) throw new Error('Unexpected pack path')
      const bytes = Buffer.from(await value.arrayBuffer())
      if (PACK_MEDIA.test(key) || key === 'avatar.webp') mediaFormat(bytes, key)
      const file = join(stage, key)
      const parent = dirname(file)
      if (parent !== stage && !directories.includes(parent)) {
        mkdirSync(parent, { mode: 0o700 })
        directories.push(parent)
      }
      files.push(file)
      writeFileSync(file, bytes, { flag: 'wx', mode: 0o600 })
    }
    const manifest = JSON.parse(readFileSync(safePath(stage, 'manifest.json'), 'utf8'))
    const id = manifest.id
    if (!packId(id)) throw new Error('Invalid mascot id')
    readPack(stage, id, true)
    const path = join(root, id)
    if (lstatSync(path, { throwIfNoEntry: false })) throw new Error('This mascot id already exists')
    renameSync(stage, path)
    installed = true
    return id
  } finally {
    if (!installed) clearStage(stage, files, directories)
  }
}

export function mascotRoutes(ctx: DshContext) {
  const root = pluginPath(ctx, 'mascots')
  const prefs = pluginPath(ctx, 'mascot-preferences.json')
  const cache = new Map<string, ReturnType<typeof readPack>>
  const options = () => {
    if (!lstatSync(prefs, { throwIfNoEntry: false })) return normalizeOptions(null)
    safeFile(prefs, MAX_PREFS)
    return normalizeOptions(JSON.parse(readFileSync(prefs, 'utf8')))
  }
  const problems: string[] = []
  let scanned = false
  const scan = () => {
    problems.length = 0
    cache.clear()
    if (lstatSync(root, { throwIfNoEntry: false })?.isDirectory()) {
      for (const name of readdirSync(root)) {
        if (!packId(name)) continue
        try {
          cache.set(name, readPack(join(root, name), name))
        } catch (error) {
          problems.push(name)
          console.warn('[dsh-claude-style] mascot unavailable', name, error)
        }
      }
    }
    scanned = true
  }
  const catalogue = (res: DshResponse, added?: string) => {
    if (!scanned || added) scan()
    sendJson(res, 200, { ok: true, packs: [...cache.values()].map(entry => entry.summary), options: options(), problems, added })
  }

  async function handle(req: DshRequest, res: DshResponse) {
    if (req.method === 'PUT') {
      const data = await readJsonBody(req, res, MAX_PREFS)
      if (!data.ok) return
      if (!data.value || typeof data.value !== 'object' || Array.isArray(data.value)) return sendJson(res, 400, { ok: false })
      const value = normalizeOptions({ ...options(), ...data.value })
      const bytes = Buffer.from(JSON.stringify(value))
      if (bytes.length > MAX_PREFS) return sendJson(res, 413, { ok: false })
      writeAtomicFile(prefs, bytes)
      sendJson(res, 200, { ok: true, options: value })
      return
    }
    if (req.method === 'POST') {
      mkdirSync(root, { recursive: true, mode: 0o700 })
      if (!lstatSync(root).isDirectory()) throw new Error('Invalid mascot root')
      try {
        const added = await importPack(root, req)
        catalogue(res, added)
      } catch (error) {
        sendJson(res, 400, {
          ok: false,
          error: error instanceof Error && !('code' in error) ? error.message : 'Invalid mascot folder',
        })
      }
      return
    }
    const query = new URL(req.url ?? '/', 'http://local').searchParams
    const id = query.get('id')
    if (id === null && query.has('refresh')) scan()
    if (id === null) return catalogue(res)
    if (!scanned) scan()
    const entry = cache.get(id)
    if (!entry || query.get('rev') !== entry.summary.rev) return sendJson(res, 404, { ok: false })
    const index = query.get('file')
    if (index === null) return sendJson(res, 200, { ok: true, pack: entry.pack })
    const item = /^\d{1,4}$/.test(index) ? entry.files[Number(index)] : undefined
    const file = index === 'avatar' ? 'avatar.webp' : query.has('sound') ? item?.audio : item?.image
    if (!file || !lstatSync(root, { throwIfNoEntry: false })?.isDirectory()) return sendJson(res, 404, { ok: false })
    try {
      const path = safePath(join(root, id), file)
      safeFile(path, MAX_ENTRY)
      const data = readFileSync(path)
      res.writeHead(200, {
        'content-type': mediaFormat(data, file),
        'content-length': String(data.length),
        'cache-control': 'private, max-age=86400',
        'x-content-type-options': 'nosniff',
      })
      res.end(data)
    } catch {
      // A removed or replaced file is absent to the reader; catalogue refresh reports a damaged pack.
      sendJson(res, 404, { ok: false })
    }
  }
  return {
    path: MASCOT_PACK_PATH,
    handler: (req: DshRequest, res: DshResponse) => handle(req, res).catch(error => routeFailure(res, error)),
  }
}