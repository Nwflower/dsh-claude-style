import { lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmdirSync } from 'node:fs'
import { join } from 'node:path'
import { editScene, normalizeOptions, packId } from '@dsh-claude-style/contracts/mascot-packs'
import type { WorkshopEdit } from '@dsh-claude-style/contracts/mascot-packs'
import { MASCOT_PACK_PATH } from '@dsh-claude-style/contracts/routes'
import type { DshContext, DshRequest, DshResponse } from '@dsh-claude-style/engine/node/dsh'
import { readJsonBody, refuseOversized, routeFailure, sendJson, streamRequestBody } from '@dsh-claude-style/engine/node/http'
import { createMultipartParser, multipartBoundary } from '@dsh-claude-style/engine/node/multipart'
import { writeAtomicFile } from '@dsh-claude-style/engine/node/cache-file'
import { pluginPath } from './paths.js'
import { mediaFormat, readPack, safeFile, safePath } from './mascot-catalog.js'
import { MAX_ENTRY, MAX_IMPORT, createPackStage } from './mascot-stage.js'

/** What the boundaries and part headers of a full import may add to its files. */
const FRAMING_BYTES = 1024 * 1024
const MAX_PREFS = 2 * 1024 * 1024

/** Revision checks and renames run together; keep the previous files out of catalogue scans. */
function archiveGemini(root: string, revision: string) {
  const current = join(root, 'gemini')
  if (!lstatSync(root).isDirectory() || !lstatSync(current).isDirectory()) throw new Error('Missing Gemini')
  const { summary } = readPack(current, 'gemini')
  if (revision !== summary.rev || !summary.sourceVersion) throw new Error('Gemini changed')
  const backup = mkdtempSync(join(root, '.backup-'))
  const archived = join(backup, 'gemini')
  try {
    renameSync(current, archived)
  } catch (error) {
    rmdirSync(backup)
    throw error
  }
  return () => { renameSync(archived, current); rmdirSync(backup) }
}

/**
 * Install one uploaded pack; null when the body exceeds the import limit. The
 * browser unpacks ZIPs, so directory and archive uploads share this boundary.
 */
async function importPack(root: string, req: DshRequest, replace: string | null): Promise<string | null> {
  const boundary = multipartBoundary(req.headers['content-type'])
  if (boundary === null) throw new Error('Expected a mascot folder')
  const stage = createPackStage(root)
  let installed = false
  try {
    const parser = createMultipartParser(boundary, stage.open)
    const end = await streamRequestBody(req, MAX_IMPORT + FRAMING_BYTES, parser.write)
    if (end === 'overflow') return null
    if (end === 'error') throw new Error('The upload was interrupted')
    parser.end()
    const manifest = JSON.parse(readFileSync(safePath(stage.path, 'manifest.json'), 'utf8'))
    const id = manifest.id
    if (!packId(id)) throw new Error('Invalid mascot id')
    const { summary } = readPack(stage.path, id, true)
    const path = join(root, id)
    if (replace === null && lstatSync(path, { throwIfNoEntry: false })) throw new Error('This mascot id already exists')
    if (replace !== null && !summary.sourceVersion) throw new Error('Unknown Gemini version')
    const restore = replace === null ? undefined : archiveGemini(root, replace)
    try {
      renameSync(stage.path, path)
    } catch (error) {
      restore?.()
      throw error
    }
    installed = true
    return id
  } finally {
    if (!installed) stage.clear()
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
    sendJson(res, 200, { ok: true, singlePool: true, packs: [...cache.values()].map(entry => entry.summary), options: options(), problems, added })
  }

  async function handle(req: DshRequest, res: DshResponse) {
    const query = new URL(req.url ?? '/', 'http://local').searchParams
    if (req.method === 'DELETE') {
      try {
        archiveGemini(root, query.get('rev') ?? '')
      } catch {
        // Another client may have removed or upgraded the pack while the confirmation was open.
        return sendJson(res, 409, { ok: false, error: 'Gemini changed' })
      }
      scan()
      return catalogue(res)
    }
    if (req.method === 'PUT' || req.method === 'PATCH') {
      const data = await readJsonBody(req, res, MAX_PREFS)
      if (!data.ok) return
      if (!data.value || typeof data.value !== 'object' || Array.isArray(data.value)) return sendJson(res, 400, { ok: false })
      const edit = data.value as WorkshopEdit
      if (req.method === 'PATCH' && !scanned) scan()
      const pack = cache.get(edit.id)?.pack
      const value = req.method === 'PUT'
        ? normalizeOptions({ ...options(), ...data.value })
        : pack && editScene(pack, options(), edit)
      if (!value) return sendJson(res, 400, { ok: false })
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
        const added = await importPack(root, req, query.get('replace'))
        if (added === null) refuseOversized(req, res, 'Pack exceeds 448 MiB')
        else catalogue(res, added)
      } catch (error) {
        sendJson(res, 400, {
          ok: false,
          error: error instanceof Error && !('code' in error) ? error.message : 'Invalid mascot folder',
        })
      }
      return
    }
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
