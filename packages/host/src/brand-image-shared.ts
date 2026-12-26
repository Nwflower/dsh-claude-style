/** Security headers, storage helpers and byte checks shared by legacy and named brand images. */

import { readFileSync, rmSync, statSync } from 'node:fs'
import { BRAND_IMAGE_MAX_BYTES, BRAND_IMAGE_TYPES } from '@dsh-claude-style/contracts/brand'
import type { BrandImageState } from '@dsh-claude-style/contracts/brand'
import { writeAtomicFile } from '@dsh-claude-style/engine/node/cache-file'
import { fenceRefused, methodRefused, readRequestBody, refuseOversized, routeFailure, sendJson } from '@dsh-claude-style/engine/node/http'
import type { DshContext, DshRequest, DshResponse, DshRoute } from '@dsh-claude-style/engine/node/dsh'

const IMAGE_HEADERS = {
  'cache-control': 'no-cache',
  'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox",
  'x-content-type-options': 'nosniff',
}

const SIGNATURES: Readonly<Record<string, readonly { offset: number, bytes: Buffer }[]>> = {
  'image/png': [{ offset: 0, bytes: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]) }],
  'image/webp': [{ offset: 0, bytes: Buffer.from('RIFF', 'latin1') }, { offset: 8, bytes: Buffer.from('WEBP', 'latin1') }],
}

function matchesSignature(type: string, bytes: Buffer) {
  const marks = SIGNATURES[type]
  if (marks === undefined) return true
  return marks.every(({ offset, bytes: expected }) => bytes.subarray(offset, offset + expected.length).equals(expected))
}

export function imageBytesValid(type: string, bytes: Buffer) {
  return bytes.length > 0 && bytes.length <= BRAND_IMAGE_MAX_BYTES && matchesSignature(type, bytes)
}

/** Read and validate one upload, answering a refusal before any storage write. */
async function readImageUpload(req: DshRequest, res: DshResponse) {
  const type = (req.headers['content-type'] ?? '').split(';')[0].trim().toLowerCase()
  if (!Object.hasOwn(BRAND_IMAGE_TYPES, type)) {
    sendJson(res, 415, { ok: false, error: 'unsupported image type' })
    return null
  }
  const bytes = await readRequestBody(req, BRAND_IMAGE_MAX_BYTES)
  if (bytes === null) {
    refuseOversized(req, res, 'image too large')
    return null
  }
  if (!imageBytesValid(type, bytes)) {
    sendJson(res, 400, { ok: false, error: 'not an image of the declared type' })
    return null
  }
  return { type, bytes }
}

type ImagePath = (extension: string) => string

export function brandImageFile(path: string, type: string) {
  const stat = statSync(path, { throwIfNoEntry: false })
  if (!stat?.isFile()) return null
  const state: BrandImageState = { type, version: `${Math.round(stat.mtimeMs)}-${stat.size}` }
  return { path, state, size: stat.size }
}

/** Manually installed images use the same extension priority as uploaded slots. */
export function findBrandImage(pathFor: ImagePath) {
  for (const [type, extension] of Object.entries(BRAND_IMAGE_TYPES)) {
    const file = brandImageFile(pathFor(extension), type)
    if (file) return file
  }
  return null
}

/** Atomically replace one image slot and remove sibling extensions afterwards. */
function writeBrandImage(pathFor: ImagePath, type: string, bytes: Buffer): string {
  const extension = BRAND_IMAGE_TYPES[type]
  const target = pathFor(extension)
  const siblings = Object.values(BRAND_IMAGE_TYPES).filter(other => other !== extension).map(pathFor)
  writeAtomicFile(target, bytes, siblings)
  return target
}

interface ImageSlot {
  pathFor: ImagePath
  read?(): { state: BrandImageState, bytes: Buffer } | null
  written(path: string, type: string): unknown
  removed(): unknown
}

/** Legacy files may be installed by hand. Preset references supply their own strict reader. */
function serveImage(slot: ImageSlot, req: DshRequest, res: DshResponse) {
  let image
  if (slot.read) {
    try {
      image = slot.read()
    } catch {
      // Preset status carries diagnostics. A missing or invalid reference serves no bytes.
      image = null
    }
  } else {
    const file = findBrandImage(slot.pathFor)
    if (file) image = { state: file.state, bytes: readFileSync(file.path) }
  }
  if (!image) {
    res.writeHead(404, { 'cache-control': 'no-store' })
    res.end()
    return
  }
  res.writeHead(200, { ...IMAGE_HEADERS, 'content-type': image.state.type, 'content-length': String(image.bytes.byteLength) })
  res.end(req.method === 'HEAD' ? undefined : image.bytes)
}

/** Resolve the slot only after the host fence (D75). Each API owns its JSON answers. */
export function brandImageRoute(ctx: DshContext, path: string, resolveSlot: (req: DshRequest) => ImageSlot | null): DshRoute {
  return {
    kind: 'exact', path,
    async handler(req, res, peer) {
      if (methodRefused(req, res, ['GET', 'HEAD', 'PUT', 'DELETE']) || fenceRefused(ctx, req, res, peer)) return
      const slot = resolveSlot(req)
      if (!slot) return sendJson(res, 400, { ok: false, error: 'invalid preset id or slot' })
      try {
        if (req.method === 'PUT') {
          const upload = await readImageUpload(req, res)
          if (!upload) return
          const target = writeBrandImage(slot.pathFor, upload.type, upload.bytes)
          sendJson(res, 200, slot.written(target, upload.type))
        } else if (req.method === 'DELETE') {
          for (const extension of Object.values(BRAND_IMAGE_TYPES)) rmSync(slot.pathFor(extension), { force: true })
          sendJson(res, 200, slot.removed())
        } else serveImage(slot, req, res)
      } catch (error) {
        routeFailure(res, error)
      }
    },
  }
}
