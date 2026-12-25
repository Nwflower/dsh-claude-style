import { resolve, sep } from 'node:path'
import { PACKAGE_NAME } from '@dsh-claude-style/contracts/package'
import { createCacheFiles } from '@dsh-claude-style/engine/node/cache-file'
import type { DshContext } from '@dsh-claude-style/engine/node/dsh'
import { harnessPath } from '@dsh-claude-style/engine/node/harness-home'
import { findPackageRoot } from '@dsh-claude-style/engine/node/package-root'

/** Derived JSON cache paths and tight-permission readers/writers for this plugin. */
export const { cachePath, readJsonDocument, writeJsonDocument } = createCacheFiles(PACKAGE_NAME)

/** Resolve a path inside `$DSH_HOME/dsh-claude-style/` (user fonts, brand assets, usage record). */
export function pluginPath(ctx: DshContext, ...segments: string[]): string {
  return harnessPath(ctx, PACKAGE_NAME, ...segments)
}

let cachedRoot: string | null = null

/** Locate the installed plugin package root once from this module's URL. */
export function packageRoot(): string {
  cachedRoot ??= findPackageRoot(import.meta.url, PACKAGE_NAME)
  return cachedRoot
}

/** Whether resolved path `target` lies inside `root` (case-insensitive on Windows, handles filesystem roots). */
export function insideRoot(target: string, root: string, strict = false): boolean {
  const normTarget = process.platform === 'win32' ? target.toLowerCase() : target
  const normRoot = process.platform === 'win32' ? root.toLowerCase() : root
  const prefix = normRoot.endsWith(sep) ? normRoot : normRoot + sep
  return strict ? normTarget.startsWith(prefix) : normTarget === normRoot || normTarget.startsWith(prefix)
}

/** Whether two paths resolve to the same location; Windows comparisons ignore case. */
export function sameDir(left: string, right: string): boolean {
  const a = resolve(left)
  const b = resolve(right)
  return process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b
}

/** Whether a filesystem error reports an absent path. */
export function missing(error: unknown): boolean {
  return (error as { code?: unknown } | null)?.code === 'ENOENT'
}
