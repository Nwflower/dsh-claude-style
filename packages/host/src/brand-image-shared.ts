/** Security headers, storage helpers and byte checks shared by legacy and named brand images. */

import { rmSync } from 'node:fs'
import type { Stats } from 'node:fs'
import { BRAND_IMAGE_MAX_BYTES, BRAND_IMAGE_TYPES } from '@dsh-claude-style/contracts/brand'
import { writeAtomicFile } from '@dsh-claude-style/engine/node/cache-file'
import { readRequestBody, sendJson } from '@dsh-claude-style/engine/node/http'
import type { DshRequest, DshResponse } from '@dsh-claude-style/engine/node/dsh'

export const IMAGE_HEADERS = {
  'cache-control': 'no-cache',
  'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox",
  'x-content-type-options': 'nosniff',
}

const SIGNATURES: Readonly<Record<string, readonly { offset: number, bytes: Buffer }[]>> = {
  'image/png': [{ offset: 0, bytes: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]) }],
  'image/webp': [{ offset: 0, bytes: Buffer.from('RIFF', 'latin1') }, { offset: 8, bytes: Buffer.from('WEBP', 'latin1') }],
}

export function matchesSignature(type: string, bytes: Buffer) {
  const marks = SIGNATURES[type]
  if (marks === undefined) return true
  return marks.every(({ offset, bytes: expected }) => bytes.subarray(offset, offset + expected.length).equals(expected))
}

export function imageBytesValid(type: string, bytes: Buffer) {
  return bytes.length > 0 && bytes.length <= BRAND_IMAGE_MAX_BYTES && matchesSignature(type, bytes)
}

/** Read and validate one upload, answering a refusal before any storage write. */
export async function readImageUpload(req: DshRequest, res: DshResponse) {
  const type = (req.headers['content-type'] ?? '').split(';')[0].trim().toLowerCase()
  if (type !== 'image/png' && type !== 'image/svg+xml' && type !== 'image/webp') {
    sendJson(res, 415, { ok: false, error: 'unsupported image type' })
    return null
  }
  const bytes = await readRequestBody(req, BRAND_IMAGE_MAX_BYTES)
  if (bytes === null) {
    res.once('finish', () => req.destroy())
    sendJson(res, 413, { ok: false, error: 'image too large' })
    return null
  }
  if (!imageBytesValid(type, bytes)) {
    sendJson(res, 400, { ok: false, error: 'not an image of the declared type' })
    return null
  }
  return { type, bytes }
}

/** Version stamp derived from an image file's mtime and size. */
export function imageVersionOf(stat: Pick<Stats, 'mtimeMs' | 'size'>) {
  return `${Math.round(stat.mtimeMs)}-${stat.size}`
}

/** Atomically replace one image slot and remove sibling extensions afterwards. */
export function writeBrandImage(pathFor: (extension: string) => string, type: string, bytes: Buffer): string {
  const extension = BRAND_IMAGE_TYPES[type]
  const target = pathFor(extension)
  const siblings = Object.values(BRAND_IMAGE_TYPES).filter(other => other !== extension).map(pathFor)
  writeAtomicFile(target, bytes, siblings)
  return target
}

/** Delete every extension variant of one image slot. */
export function removeBrandImage(pathFor: (extension: string) => string) {
  for (const extension of Object.values(BRAND_IMAGE_TYPES)) rmSync(pathFor(extension), { force: true })
}

/** Send an image payload (or headers only for HEAD) with the shared security headers. */
export function sendImageResponse(req: DshRequest, res: DshResponse, type: string, bytes: Buffer) {
  res.writeHead(200, { ...IMAGE_HEADERS, 'content-type': type, 'content-length': String(bytes.byteLength) })
  res.end(req.method === 'HEAD' ? undefined : bytes)
}
