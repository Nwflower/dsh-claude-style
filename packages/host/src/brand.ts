/**
 * The reader's own brand images (D97), kept under the harness home's
 * `dsh-claude-style/brand/` as `mark.<ext>` and `wordmark.<ext>`.
 *
 * The status route answers which images are in place; each image's route serves,
 * replaces or removes its bytes. The files are the reader's and a write changes
 * what every page of this host paints, so every request runs the fence. The
 * directory is read per request, so a file dropped in by hand shows up on the
 * next status read.
 */
import { BRAND_IMAGE_KINDS, BRAND_IMAGE_TYPES } from '@dsh-claude-style/contracts/brand'
import type { BrandAnswer, BrandImageKind, BrandImageState } from '@dsh-claude-style/contracts/brand'
import { BRAND_MARK_PATH, BRAND_PATH, BRAND_WORDMARK_PATH } from '@dsh-claude-style/contracts/routes'
import { readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import type { DshContext, DshPeerScope, DshRequest, DshResponse, DshRoute } from '@dsh-claude-style/engine/node/dsh'
import { pluginPath } from './paths.js'
import { imageVersionOf, readImageUpload, removeBrandImage, sendImageResponse, writeBrandImage } from './brand-image-shared.js'
import { brandingPresetRoutes } from './branding-presets.js'
import { fenceRefused, methodRefused, routeFailure, sendJson } from '@dsh-claude-style/engine/node/http'

const IMAGE_PATHS: Record<BrandImageKind, string> = { mark: BRAND_MARK_PATH, wordmark: BRAND_WORDMARK_PATH }

interface StoredImage {
  path: string
  type: string
  state: BrandImageState
}

/**
 * The brand image directory and the reads and writes on it.
 *
 * @param ctx - host plugin context, for the harness home.
 */
function createBrandStore(ctx: DshContext) {
  const dir = () => pluginPath(ctx, 'brand')
  const pathFor = (kind: BrandImageKind) => (extension: string) => join(dir(), `${kind}.${extension}`)

  /** The file holding one image, in the type table's order, or null when there is none. */
  const find = (kind: BrandImageKind): StoredImage | null => {
    for (const [type, extension] of Object.entries(BRAND_IMAGE_TYPES)) {
      const path = pathFor(kind)(extension)
      const stat = statSync(path, { throwIfNoEntry: false })
      if (stat?.isFile() !== true) continue
      return { path, type, state: { type, version: imageVersionOf(stat) } }
    }
    return null
  }

  const answer = (): BrandAnswer => ({ ok: true, mark: find('mark')?.state ?? null, wordmark: find('wordmark')?.state ?? null })
  const write = (kind: BrandImageKind, type: string, bytes: Buffer) => { writeBrandImage(pathFor(kind), type, bytes) }
  const remove = (kind: BrandImageKind) => { removeBrandImage(pathFor(kind)) }

  return { find, answer, write, remove }
}

/**
 * Store one uploaded image: the content type names the format, and the body is
 * held to the size limit and, for a raster format, to its signature.
 */
async function storeImage(store: ReturnType<typeof createBrandStore>, kind: BrandImageKind, req: DshRequest, res: DshResponse) {
  const upload = await readImageUpload(req, res)
  if (upload === null) return
  store.write(kind, upload.type, upload.bytes)
  sendJson(res, 200, store.answer())
}

/**
 * The brand routes, for the caller to register one by one.
 *
 * @param ctx - host plugin context.
 * @returns each route with the label its registration failure is reported under.
 */
export function brandRoutes(ctx: DshContext): { label: string, route: DshRoute }[] {
  const store = createBrandStore(ctx)
  const status: DshRoute = {
    kind: 'exact',
    path: BRAND_PATH,
    handler: (req, res, peer?: DshPeerScope) => {
      if (methodRefused(req, res, ['GET'])) return
      if (fenceRefused(ctx, req, res, peer)) return
      sendJson(res, 200, store.answer())
    },
  }
  const images = BRAND_IMAGE_KINDS.map((kind): { label: string, route: DshRoute } => ({
    label: `brand ${kind}`,
    route: {
      kind: 'exact',
      path: IMAGE_PATHS[kind],
      handler: (req, res, peer?: DshPeerScope) => {
        if (methodRefused(req, res, ['GET', 'HEAD', 'PUT', 'DELETE'])) return
        if (fenceRefused(ctx, req, res, peer)) return
        if (req.method === 'PUT' || req.method === 'DELETE') {
          // A storage fault answers 500 with the OS error (D12).
          const done = req.method === 'PUT'
            ? storeImage(store, kind, req, res)
            : Promise.resolve().then(() => {
              store.remove(kind)
              sendJson(res, 200, store.answer())
            })
          void done.catch((error: unknown) => { routeFailure(res, error) })
          return
        }
        const found = store.find(kind)
        if (found === null) {
          res.writeHead(404, { 'cache-control': 'no-store' })
          res.end()
          return
        }
        sendImageResponse(req, res, found.type, readFileSync(found.path))
      },
    },
  }))
  return [{ label: 'brand status', route: status }, ...images, ...brandingPresetRoutes(ctx)]
}
