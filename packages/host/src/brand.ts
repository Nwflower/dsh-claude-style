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
import { BRAND_IMAGE_KINDS, type BrandAnswer, type BrandImageKind } from '@dsh-claude-style/contracts/brand'
import { BRAND_MARK_PATH, BRAND_PATH, BRAND_WORDMARK_PATH } from '@dsh-claude-style/contracts/routes'
import type { DshContext, DshPeerScope, DshRoute } from '@dsh-claude-style/engine/node/dsh'
import { fenceRefused, methodRefused, sendJson } from '@dsh-claude-style/engine/node/http'
import { pluginPath } from './paths.js'
import { brandImageRoute, findBrandImage } from './brand-image-shared.js'
import { brandingPresetRoutes } from './branding-presets.js'

const IMAGE_PATHS: Record<BrandImageKind, string> = { mark: BRAND_MARK_PATH, wordmark: BRAND_WORDMARK_PATH }

export function brandRoutes(ctx: DshContext): { label: string, route: DshRoute }[] {
  const pathFor = (kind: BrandImageKind) => (extension: string) => pluginPath(ctx, 'brand', `${kind}.${extension}`)
  const state = (kind: BrandImageKind) => findBrandImage(pathFor(kind))?.state ?? null
  const answer = (): BrandAnswer => ({ ok: true, mark: state('mark'), wordmark: state('wordmark') })
  const status: DshRoute = {
    kind: 'exact',
    path: BRAND_PATH,
    handler: (req, res, peer?: DshPeerScope) => {
      if (methodRefused(req, res, ['GET'])) return
      if (fenceRefused(ctx, req, res, peer)) return
      sendJson(res, 200, answer())
    },
  }
  const images = BRAND_IMAGE_KINDS.map(kind => ({
    label: `brand ${kind}`,
    route: brandImageRoute(ctx, IMAGE_PATHS[kind], () => ({ pathFor: pathFor(kind), written: answer, removed: answer })),
  }))
  return [{ label: 'brand status', route: status }, ...images, ...brandingPresetRoutes(ctx)]
}
